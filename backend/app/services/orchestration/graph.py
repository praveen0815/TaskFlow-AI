from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable, Sequence
from typing import Any, Literal, TypedDict
from uuid import uuid4

from langgraph.graph import END, START, StateGraph

from app.schemas.orchestration import (
    AgentInput,
    AgentOutput,
    HandoffTrace,
    OrchestrationRequest,
    OrchestrationResult,
)
from app.schemas.planning import ToolCatalogEntry
from app.services.orchestration.agents import (
    AgentProtocol,
    PlannerAgent,
    ResearchAgent,
    ReviewAgent,
    TaskAgent,
    TaskRunner,
    ValidationAgent,
)
from app.services.planning.graph import WorkflowPlanningGraph


AuditCallback = Callable[[AgentOutput, int, str], None]
HandoffCallback = Callable[[HandoffTrace], None]


class OrchestrationState(TypedDict, total=False):
    requirement: str
    workflow_id: str | None
    trigger_data: dict[str, Any]
    completion_criteria: tuple[str, ...]
    max_iterations: int
    timeout_seconds: float
    iteration: int
    trace_id: str
    trace: list[HandoffTrace]
    agent_outputs: dict[str, AgentOutput]
    task_output: dict[str, Any]
    validation_output: dict[str, Any]
    failure: dict[str, str]
    result_status: Literal["completed", "failed", "planned"]
    summary: str


class MultiAgentOrchestrator:
    def __init__(
        self,
        *,
        planning_graph: WorkflowPlanningGraph | None = None,
        tool_catalog: Sequence[ToolCatalogEntry] = (),
        task_runner: TaskRunner | None = None,
        audit: AuditCallback | None = None,
        handoff: HandoffCallback | None = None,
        agents: dict[str, AgentProtocol] | None = None,
    ) -> None:
        self.audit = audit
        self.handoff = handoff
        self.agents: dict[str, AgentProtocol] = {
            "planner": PlannerAgent(planning_graph),
            "research": ResearchAgent(tool_catalog),
            "task": TaskAgent(task_runner),
            "validation": ValidationAgent(),
            "review": ReviewAgent(),
        }
        if agents:
            self.agents.update(agents)
        self._graph = self._build_graph()

    async def run(
        self,
        payload: OrchestrationRequest,
    ) -> OrchestrationResult:
        trace_id = payload.idempotency_key or str(uuid4())
        state: OrchestrationState = {
            "requirement": payload.requirement,
            "workflow_id": str(payload.workflow_id) if payload.workflow_id else None,
            "trigger_data": dict(payload.trigger_data),
            "completion_criteria": payload.completion_criteria,
            "max_iterations": payload.max_iterations,
            "timeout_seconds": payload.timeout_seconds,
            "iteration": 1,
            "trace_id": trace_id,
            "trace": [],
            "agent_outputs": {},
            "task_output": {},
            "validation_output": {},
        }
        try:
            final = await asyncio.wait_for(
                self._graph.ainvoke(state),
                timeout=payload.timeout_seconds,
            )
        except asyncio.TimeoutError:
            final = {
                **state,
                "failure": {
                    "code": "agent_timeout",
                    "message": f"Multi-agent orchestration exceeded {payload.timeout_seconds:g} seconds.",
                },
                "result_status": "failed",
                "summary": "Multi-agent orchestration timed out.",
            }

        failure = final.get("failure")
        status = final.get("result_status", "failed")
        summary = final.get(
            "summary",
            failure["message"] if failure else "Orchestration did not produce a result.",
        )
        workflow_execution_id = None
        execution = final.get("task_output", {}).get("execution")
        if isinstance(execution, dict) and execution.get("id"):
            from uuid import UUID

            workflow_execution_id = UUID(str(execution["id"]))

        return OrchestrationResult(
            trace_id=trace_id,
            status=status,
            workflow_id=payload.workflow_id,
            workflow_execution_id=workflow_execution_id,
            summary=summary,
            iterations=int(final.get("iteration", 1)),
            trace=tuple(final["trace"]),
            agent_outputs=final["agent_outputs"],
        )

    def _build_graph(self):
        builder = StateGraph(OrchestrationState)
        builder.add_node("coordinator_start", self._coordinator_start)
        builder.add_node("planner", self._planner)
        builder.add_node("research", self._research)
        builder.add_node("task", self._task)
        builder.add_node("validation", self._validation)
        builder.add_node("review", self._review)
        builder.add_node("coordinator_finish", self._coordinator_finish)
        builder.add_node("coordinator_fail", self._coordinator_fail)

        builder.add_edge(START, "coordinator_start")
        builder.add_conditional_edges(
            "coordinator_start",
            lambda state: "coordinator_fail" if "failure" in state else "planner",
            {"planner": "planner", "coordinator_fail": "coordinator_fail"},
        )
        builder.add_edge("planner", "research")
        builder.add_edge("research", "task")
        builder.add_edge("task", "validation")
        builder.add_edge("validation", "review")
        builder.add_conditional_edges(
            "review",
            self._route_review,
            {
                "finish": "coordinator_finish",
                "retry": "task",
                "fail": "coordinator_fail",
            },
        )
        builder.add_edge("coordinator_finish", END)
        builder.add_edge("coordinator_fail", END)
        return builder.compile()

    def _context(self, state: OrchestrationState) -> dict[str, Any]:
        context: dict[str, Any] = {}
        if state.get("task_output"):
            context["task_output"] = state["task_output"]
        if state.get("validation_output"):
            context["validation_output"] = state["validation_output"]
        return context

    def _input(
        self,
        state: OrchestrationState,
    ) -> AgentInput:
        from uuid import UUID

        workflow_id = UUID(state["workflow_id"]) if state.get("workflow_id") else None
        allowed_tools = set()
        for output in state.get("agent_outputs", {}).values():
            if output.role == "research":
                for name in output.data.get("authorized_tools", []):
                    allowed_tools.add(str(name))
        return AgentInput(
            trace_id=state["trace_id"],
            requirement=state["requirement"],
            workflow_id=workflow_id,
            trigger_data=state["trigger_data"],
            completion_criteria=state["completion_criteria"],
            iteration=state["iteration"],
            allowed_tool_names=tuple(sorted(allowed_tools)),
            context=self._context(state),
        )

    def _record_handoff(
        self,
        state: OrchestrationState,
        from_agent: str,
        to_agent: str,
        status: Literal["started", "completed", "failed"],
        detail: str,
        duration_ms: int = 0,
    ) -> HandoffTrace:
        roles = {
            "coordinator", "planner", "research", "task", "validation", "review",
        }
        if from_agent not in roles or to_agent not in roles:
            raise RuntimeError("Invalid agent handoff.")
        sequence = len(state["trace"]) + 1
        return HandoffTrace(
            sequence=sequence,
            from_agent=from_agent,
            to_agent=to_agent,
            status=status,
            detail=detail,
            iteration=state["iteration"],
            duration_ms=duration_ms,
        )

    async def _invoke_agent(
        self,
        state: OrchestrationState,
        role: str,
        from_agent: str,
    ) -> tuple[dict[str, Any], dict[str, str] | None]:
        started = time.perf_counter()
        handoff = self._record_handoff(
            state,
            from_agent,
            role,
            "started",
            f"{role} agent started.",
        )
        state["trace"].append(handoff)
        if self.handoff:
            self.handoff(handoff)
        try:
            result = await asyncio.wait_for(
                self.agents[role].run(self._input(state)),
                timeout=state["timeout_seconds"],
            )
            if not isinstance(result, AgentOutput):
                result = AgentOutput.model_validate(result)
            if result.role != role:
                raise ValueError(
                    f"Agent '{role}' returned invalid role '{result.role}'."
                )
            duration_ms = max(
                0,
                int((time.perf_counter() - started) * 1000),
            )
            handoff = self._record_handoff(
                state,
                from_agent,
                role,
                "completed",
                result.summary,
                duration_ms,
            )
            state["trace"].append(handoff)
            if self.handoff:
                self.handoff(handoff)
            state["agent_outputs"][role] = result
            if self.audit:
                self.audit(result, state["iteration"], "completed")
            return {}, None
        except Exception as exc:
            duration_ms = max(0, int((time.perf_counter() - started) * 1000))
            handoff = self._record_handoff(
                state,
                from_agent,
                role,
                "failed",
                str(exc),
                duration_ms,
            )
            state["trace"].append(handoff)
            if self.handoff:
                self.handoff(handoff)
            output = AgentOutput(
                role=role,
                status="failed",
                summary=f"{role} agent failed: {exc}",
                data={"error": str(exc)},
            )
            state["agent_outputs"][role] = output
            if self.audit:
                self.audit(output, state["iteration"], "failed")
            return {}, {
                "code": "agent_failed",
                "message": f"The {role} agent failed: {exc}",
            }

    def _coordinator_start(self, state: OrchestrationState) -> OrchestrationState:
        output = AgentOutput(
            role="coordinator",
            status="completed",
            summary="Coordinator initialized the orchestration handoff chain.",
            data={
                "handoffs": ["planner", "research", "task", "validation", "review"],
                "max_iterations": state["max_iterations"],
            },
        )
        state["agent_outputs"]["coordinator"] = output
        state["result_status"] = "planned"
        state["summary"] = "Multi-agent orchestration is in progress."
        if self.audit:
            self.audit(output, state["iteration"], "completed")
        return state

    async def _planner(self, state: OrchestrationState) -> OrchestrationState:
        _, failure = await self._invoke_agent(state, "planner", "coordinator")
        if failure:
            state["failure"] = failure
        return state

    async def _research(self, state: OrchestrationState) -> OrchestrationState:
        _, failure = await self._invoke_agent(state, "research", "planner")
        if failure:
            state["failure"] = failure
        return state

    async def _task(self, state: OrchestrationState) -> OrchestrationState:
        _, failure = await self._invoke_agent(state, "task", "research")
        if failure:
            state["failure"] = failure
            return state
        task_output = state["agent_outputs"]["task"]
        state["task_output"] = task_output.data
        return state

    async def _validation(self, state: OrchestrationState) -> OrchestrationState:
        _, failure = await self._invoke_agent(state, "validation", "task")
        if failure:
            state["failure"] = failure
            return state
        state["validation_output"] = dict(
            state["agent_outputs"]["validation"].data
        )
        return state

    async def _review(self, state: OrchestrationState) -> OrchestrationState:
        _, failure = await self._invoke_agent(state, "review", "validation")
        if failure:
            state["failure"] = failure
            return state
        review = state["agent_outputs"].get("review")
        if review and review.data.get("approved") is not True:
            if state["iteration"] < state["max_iterations"]:
                state["iteration"] += 1
            else:
                state["failure"] = {
                    "code": "iteration_limit_reached",
                    "message": "Maximum orchestration iteration count was reached.",
                }
        return state

    @staticmethod
    def _route_review(state: OrchestrationState) -> str:
        if "failure" in state:
            return "fail"
        review = state["agent_outputs"].get("review")
        if review and review.data.get("approved") is True:
            return "finish"
        if state["iteration"] > state["max_iterations"]:
            state["failure"] = {
                "code": "iteration_limit_reached",
                "message": "Maximum orchestration iteration count was reached.",
            }
            return "fail"
        if state["iteration"] >= state["max_iterations"]:
            state["failure"] = {
                "code": "iteration_limit_reached",
                "message": "Maximum orchestration iteration count was reached.",
            }
            return "fail"
        return "retry"

    def _coordinator_finish(self, state: OrchestrationState) -> OrchestrationState:
        task_output = state["agent_outputs"].get("task")
        if state["workflow_id"] is None:
            status: Literal["completed", "failed", "planned"] = "planned"
            summary = "A structured workflow plan is ready for human review."
        elif task_output and task_output.status == "completed":
            status = "completed"
            summary = "The workflow completed through the central execution engine."
        else:
            status = "failed"
            summary = "The task agent did not complete the workflow."
        output = AgentOutput(
            role="coordinator",
            status="completed",
            summary=summary,
            data={"status": status},
        )
        state["agent_outputs"]["coordinator"] = output
        state["result_status"] = status
        state["summary"] = summary
        if self.audit:
            self.audit(output, state["iteration"], "completed")
        return state

    def _coordinator_fail(self, state: OrchestrationState) -> OrchestrationState:
        failure = state.get("failure", {})
        review = state["agent_outputs"].get("review")
        if (
            not failure
            and review
            and review.data.get("approved") is not True
            and state["iteration"] >= state["max_iterations"]
        ):
            failure = {
                "code": "iteration_limit_reached",
                "message": "Maximum orchestration iteration count was reached.",
            }
        summary = failure.get(
            "message",
            "Multi-agent orchestration failed.",
        )
        output = AgentOutput(
            role="coordinator",
            status="failed",
            summary=summary,
            data={"code": failure.get("code", "orchestration_failed")},
        )
        state["agent_outputs"]["coordinator"] = output
        state["result_status"] = "failed"
        state["summary"] = summary
        if self.audit:
            self.audit(output, state["iteration"], "failed")
        return state

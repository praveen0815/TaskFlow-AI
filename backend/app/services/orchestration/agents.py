from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from typing import Any
from uuid import UUID

from app.schemas.orchestration import AgentInput, AgentOutput
from app.schemas.planning import ToolCatalogEntry
from app.services.planning.graph import WorkflowPlanningGraph


class AgentProtocol:
    async def run(self, payload: AgentInput) -> AgentOutput:
        raise NotImplementedError


class PlannerAgent:
    def __init__(self, planning_graph: WorkflowPlanningGraph | None = None) -> None:
        self.planning_graph = planning_graph

    async def run(self, payload: AgentInput) -> AgentOutput:
        if payload.workflow_id is not None:
            return AgentOutput(
                role="planner",
                status="completed",
                summary="The coordinator will execute the selected published workflow.",
                data={"mode": "existing_workflow", "workflow_id": str(payload.workflow_id)},
            )
        if self.planning_graph is None:
            raise RuntimeError("A planning provider is required to create a workflow plan.")
        state = await self.planning_graph.plan(payload.requirement)
        failure = state.get("failure")
        if failure is not None:
            raise RuntimeError(failure.message)
        plan = state["compiled_workflow"]
        return AgentOutput(
            role="planner",
            status="completed",
            summary="A structured workflow plan was created for review.",
            data={
                "plan": plan.model_dump(mode="json"),
                "dependency_order": list(state["dependency_order"]),
                "rationale": state["plan"].rationale,
            },
        )


class ResearchAgent:
    def __init__(self, tool_catalog: Sequence[ToolCatalogEntry]) -> None:
        self.tool_catalog = tuple(tool_catalog)

    async def run(self, payload: AgentInput) -> AgentOutput:
        allowed = set(payload.allowed_tool_names)
        authorized = [
            entry
            for entry in self.tool_catalog
            if entry.name in allowed and entry.availability_status == "available"
        ]
        return AgentOutput(
            role="research",
            status="completed",
            summary="Gathered only metadata for explicitly authorized registered tools.",
            data={
                "authorized_tools": [entry.name for entry in authorized],
                "completion_criteria": list(payload.completion_criteria),
            },
        )


TaskRunner = Callable[
    [UUID, dict[str, Any], str | None],
    Awaitable[Any],
]


class TaskAgent:
    def __init__(self, task_runner: TaskRunner | None = None) -> None:
        self.task_runner = task_runner

    async def run(self, payload: AgentInput) -> AgentOutput:
        if payload.workflow_id is None:
            return AgentOutput(
                role="task",
                status="completed",
                summary="No tool task was dispatched because no workflow was selected.",
                data={"mode": "planned"},
            )
        if self.task_runner is None:
            raise RuntimeError("The central workflow execution engine is unavailable.")
        execution = await self.task_runner(
            payload.workflow_id,
            dict(payload.trigger_data),
            payload.trace_id,
        )
        execution_data = execution.model_dump(mode="json") if hasattr(execution, "model_dump") else dict(execution)
        status = str(execution_data.get("status", "failed"))
        return AgentOutput(
            role="task",
            status="completed" if status in {"completed", "paused"} else "failed",
            summary=f"Central workflow engine returned status '{status}'.",
            data={
                "execution": execution_data,
                "execution_status": status,
            },
        )


def _get_path(value: Any, path: str) -> Any:
    current = value
    for segment in path.split("."):
        if isinstance(current, dict) and segment in current:
            current = current[segment]
        elif hasattr(current, segment):
            current = getattr(current, segment)
        else:
            return None
    return current


class ValidationAgent:
    async def run(self, payload: AgentInput) -> AgentOutput:
        task_output = payload.context.get("task_output", {})
        failures: list[str] = []
        execution = task_output.get("execution") if isinstance(task_output, dict) else None
        execution_status = task_output.get("execution_status") if isinstance(task_output, dict) else None
        mode = task_output.get("mode") if isinstance(task_output, dict) else None

        if mode == "planned":
            execution_valid = True
        else:
            execution_valid = execution_status in {"completed", "paused"}
            if not execution_valid:
                failures.append("The central workflow engine did not complete successfully.")

        if isinstance(execution, dict):
            for criterion in payload.completion_criteria:
                if criterion.startswith("status="):
                    expected = criterion.removeprefix("status=")
                    if execution.get("status") != expected:
                        failures.append(
                            f"Completion criterion 'status={expected}' was not met."
                        )
                elif criterion.startswith("step.") and ".status=" in criterion:
                    step_key, expected = criterion.removeprefix("step.").rsplit(
                        ".status=", 1
                    )
                    step_states = {
                        step.get("step_key"): step.get("status")
                        for step in execution.get("steps", [])
                        if isinstance(step, dict)
                    }
                    if step_states.get(step_key) != expected:
                        failures.append(
                            f"Completion criterion 'step.{step_key}.status={expected}' "
                            "was not met."
                        )
                else:
                    failures.append(
                        f"Completion criterion '{criterion}' could not be evaluated "
                        "against the execution output."
                    )
        elif payload.completion_criteria:
            failures.append(
                "Completion criteria require an execution result, but none was available."
            )

        return AgentOutput(
            role="validation",
            status="completed",
            summary="Validated the task result against available completion criteria.",
            data={
                "valid": not failures,
                "failures": failures,
            },
        )


class ReviewAgent:
    async def run(self, payload: AgentInput) -> AgentOutput:
        validation = payload.context.get("validation_output", {})
        failures = validation.get("failures", []) if isinstance(validation, dict) else []
        approved = validation.get("valid") is True if isinstance(validation, dict) else False
        if approved:
            summary = "Reviewed orchestration outputs and approved completion."
            corrections: list[str] = []
        else:
            summary = "Reviewed failed validation and recommended a bounded correction."
            corrections = [
                "Review the workflow input or published workflow definition.",
                *[str(failure) for failure in failures],
            ]
        return AgentOutput(
            role="review",
            status="completed",
            summary=summary,
            data={"approved": approved, "corrections": corrections},
        )

import asyncio
from uuid import uuid4

import pytest

from app.schemas.orchestration import AgentInput, AgentOutput, OrchestrationRequest
from app.services.orchestration.graph import MultiAgentOrchestrator


class StaticAgent:
    def __init__(self, role: str, data: dict | None = None) -> None:
        self.role = role
        self.data = data or {}

    async def run(self, payload: AgentInput) -> AgentOutput:
        return AgentOutput(
            role=self.role,
            status="completed",
            summary=f"{self.role} completed.",
            data=self.data,
        )


def orchestration_request(**changes):
    values = {
        "requirement": "Execute the approved account workflow.",
        "workflow_id": uuid4(),
        "trigger_data": {"account_id": "acct-123"},
        "completion_criteria": ("status=completed",),
        "max_iterations": 3,
        "timeout_seconds": 2,
    }
    values.update(changes)
    return OrchestrationRequest(**values)


@pytest.mark.asyncio
async def test_agent_handoffs_and_completed_execution():
    execution = {
        "id": str(uuid4()),
        "status": "completed",
        "steps": [{"step_key": "notify", "status": "completed"}],
    }

    class TaskAgent:
        async def run(self, payload: AgentInput) -> AgentOutput:
            return AgentOutput(
                role="task",
                status="completed",
                summary="The task agent dispatched through the central workflow engine.",
                data={"execution": execution, "execution_status": "completed"},
            )

    class ValidationAgent:
        async def run(self, payload: AgentInput) -> AgentOutput:
            return AgentOutput(
                role="validation",
                status="completed",
                summary="All completion criteria passed.",
                data={"valid": True, "failures": []},
            )

    orchestrator = MultiAgentOrchestrator(
        agents={
            "planner": StaticAgent("planner"),
            "research": StaticAgent("research", {"authorized_tools": ["text.extract"]}),
            "task": TaskAgent(),
            "validation": ValidationAgent(),
            "review": StaticAgent("review", {"approved": True, "corrections": []}),
        }
    )
    result = await orchestrator.run(orchestration_request())

    assert result.status == "completed"
    assert result.workflow_execution_id is not None
    assert [event.to_agent for event in result.trace if event.status == "started"] == [
        "planner",
        "research",
        "task",
        "validation",
        "review",
    ]
    assert set(result.agent_outputs) >= {
        "coordinator",
        "planner",
        "research",
        "task",
        "validation",
        "review",
    }


@pytest.mark.asyncio
async def test_invalid_agent_output_is_a_safe_failed_handoff():
    class InvalidAgent:
        async def run(self, payload: AgentInput):
            return {"role": "planner"}

    orchestrator = MultiAgentOrchestrator(
        agents={
            "planner": InvalidAgent(),
        }
    )
    result = await orchestrator.run(
        orchestration_request(workflow_id=None)
    )

    assert result.status == "failed"
    assert "invalid" in result.summary or "agent failed" in result.summary.lower()
    assert result.agent_outputs["planner"].status == "failed"


@pytest.mark.asyncio
async def test_failed_agent_is_reported_without_bypassing_the_engine():
    class FailedTask:
        async def run(self, payload: AgentInput) -> AgentOutput:
            raise RuntimeError("registered tool dispatch failed")

    orchestrator = MultiAgentOrchestrator(
        agents={
            "planner": StaticAgent("planner"),
            "research": StaticAgent("research"),
            "task": FailedTask(),
        }
    )
    result = await orchestrator.run(orchestration_request())

    assert result.status == "failed"
    assert "task agent failed" in result.summary.lower()
    assert result.agent_outputs["task"].status == "failed"


@pytest.mark.asyncio
async def test_iteration_limit_stops_correction_loop():
    class InvalidValidation:
        async def run(self, payload: AgentInput) -> AgentOutput:
            return AgentOutput(
                role="validation",
                status="completed",
                summary="Validation failed.",
                data={"valid": False, "failures": ["Output is not complete."]},
            )

    class CorrectionReview:
        async def run(self, payload: AgentInput) -> AgentOutput:
            return AgentOutput(
                role="review",
                status="completed",
                summary="Correction is required.",
                data={"approved": False, "corrections": ["Retry the task."]},
            )

    orchestrator = MultiAgentOrchestrator(
        agents={
            "planner": StaticAgent("planner"),
            "research": StaticAgent("research"),
            "task": StaticAgent(
                "task",
                {"execution": {"id": str(uuid4()), "status": "failed"}, "execution_status": "failed"},
            ),
            "validation": InvalidValidation(),
            "review": CorrectionReview(),
        }
    )
    result = await orchestrator.run(orchestration_request(max_iterations=2))

    assert result.status == "failed"
    assert result.iterations == 2
    assert "maximum" in result.summary.lower()


@pytest.mark.asyncio
async def test_agent_timeout_is_reported():
    class SlowPlanner:
        async def run(self, payload: AgentInput) -> AgentOutput:
            await asyncio.sleep(2)
            return StaticAgent("planner").data

    orchestrator = MultiAgentOrchestrator(
        agents={"planner": SlowPlanner()}
    )
    result = await orchestrator.run(
        orchestration_request(workflow_id=None, timeout_seconds=1)
    )

    assert result.status == "failed"
    assert "timed out" in result.summary.lower()

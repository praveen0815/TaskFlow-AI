from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from app.schemas.workflows import JsonObject


AgentRole = Literal[
    "planner",
    "research",
    "task",
    "validation",
    "review",
    "coordinator",
]


class AgentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trace_id: str
    requirement: str = Field(min_length=10, max_length=4000)
    workflow_id: UUID | None = None
    trigger_data: JsonObject = Field(default_factory=dict)
    completion_criteria: tuple[str, ...] = Field(default_factory=tuple, max_length=20)
    iteration: int = Field(default=1, ge=1, le=20)
    allowed_tool_names: tuple[str, ...] = Field(default_factory=tuple)
    context: dict[str, JsonValue] = Field(default_factory=dict)


class AgentOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: AgentRole
    status: Literal["completed", "failed", "skipped"]
    summary: str = Field(min_length=1, max_length=2000)
    data: dict[str, JsonValue] = Field(default_factory=dict)


class HandoffTrace(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sequence: int = Field(ge=1)
    from_agent: AgentRole
    to_agent: AgentRole
    status: Literal["started", "completed", "failed"]
    detail: str = Field(max_length=2000)
    iteration: int = Field(ge=1)
    duration_ms: int = Field(default=0, ge=0)


class OrchestrationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requirement: str = Field(min_length=10, max_length=4000)
    workflow_id: UUID | None = None
    trigger_data: JsonObject = Field(default_factory=dict)
    completion_criteria: tuple[str, ...] = Field(default_factory=tuple, max_length=20)
    max_iterations: int = Field(default=3, ge=1, le=10)
    timeout_seconds: float = Field(default=300, ge=1, le=300)
    idempotency_key: str | None = Field(default=None, max_length=120)


class OrchestrationResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trace_id: str
    status: Literal["completed", "failed", "planned"]
    workflow_id: UUID | None = None
    workflow_execution_id: UUID | None = None
    summary: str = Field(min_length=1, max_length=2000)
    iterations: int = Field(ge=1)
    trace: tuple[HandoffTrace, ...]
    agent_outputs: dict[str, AgentOutput] = Field(default_factory=dict)


class OrchestrationResponse(BaseModel):
    data: OrchestrationResult

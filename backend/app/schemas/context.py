from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue


JsonObject = dict[str, JsonValue]


class ContextPreferencesUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    memory_enabled: bool | None = None
    retention_hours: int | None = Field(default=None, ge=1, le=8760)
    max_context_entries: int | None = Field(default=None, ge=1, le=200)
    max_context_chars: int | None = Field(default=None, ge=1024, le=100000)


class ContextPreferencesRead(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    memory_enabled: bool
    retention_hours: int
    max_context_entries: int
    max_context_chars: int
    created_at: datetime
    updated_at: datetime


class ContextPreferencesResponse(BaseModel):
    data: ContextPreferencesRead


class WorkflowContextUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    variables: JsonObject = Field(default_factory=dict, max_length=100)
    summary: str | None = Field(default=None, max_length=2000)


class WorkflowContextRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workflow_id: UUID
    variables: JsonObject
    summary: str
    expires_at: datetime | None
    updated_at: datetime


class WorkflowContextResponse(BaseModel):
    data: WorkflowContextRead


class ExecutionContextRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workflow_id: UUID
    workflow_execution_id: UUID
    data: JsonObject
    summary: str
    prior_steps: list[JsonObject]
    expires_at: datetime | None
    updated_at: datetime


class ExecutionContextResponse(BaseModel):
    data: ExecutionContextRead


class StepContextRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workflow_execution_id: UUID
    step_key: str
    input_data: JsonObject | None
    output_data: JsonValue | None
    summary: str
    expires_at: datetime | None
    updated_at: datetime


class StepContextResponse(BaseModel):
    data: StepContextRead


class AgentConversationContextRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trace_id: str
    workflow_id: UUID | None
    workflow_execution_id: UUID | None
    messages: list[JsonObject]
    summary: str
    expires_at: datetime | None
    updated_at: datetime


class AgentConversationContextResponse(BaseModel):
    data: AgentConversationContextRead


class ContextCleanupResponse(BaseModel):
    data: dict[str, int]

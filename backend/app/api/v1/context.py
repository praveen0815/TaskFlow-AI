from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user, get_db
from app.core.errors import APIError
from app.models import (
    AgentConversationContext,
    StepContext,
    User,
)
from app.schemas.context import (
    AgentConversationContextRead,
    AgentConversationContextResponse,
    ContextCleanupResponse,
    ContextPreferencesRead,
    ContextPreferencesResponse,
    ContextPreferencesUpdate,
    ExecutionContextRead,
    ExecutionContextResponse,
    StepContextRead,
    StepContextResponse,
    WorkflowContextRead,
    WorkflowContextResponse,
    WorkflowContextUpdate,
)
from app.services.context import (
    cleanup_expired_context,
    get_execution_context,
    get_or_create_workflow_context,
    get_preferences,
    owned_execution,
    prior_step_contexts,
    update_workflow_context,
)


router = APIRouter(prefix="/context", tags=["context"])
CurrentUser = Annotated[User, Depends(get_current_user)]
DatabaseSession = Annotated[Session, Depends(get_db)]


@router.get("/preferences", response_model=ContextPreferencesResponse)
def read_preferences(user: CurrentUser, db: DatabaseSession) -> ContextPreferencesResponse:
    return ContextPreferencesResponse(
        data=ContextPreferencesRead.model_validate(get_preferences(db, user))
    )


@router.patch("/preferences", response_model=ContextPreferencesResponse)
def patch_preferences(
    payload: ContextPreferencesUpdate,
    response: Response,
    user: CurrentUser,
    db: DatabaseSession,
) -> ContextPreferencesResponse:
    preferences = get_preferences(db, user)
    if payload.memory_enabled is not None:
        preferences.memory_enabled = payload.memory_enabled
    if payload.retention_hours is not None:
        preferences.retention_hours = payload.retention_hours
    if payload.max_context_entries is not None:
        preferences.max_context_entries = payload.max_context_entries
    if payload.max_context_chars is not None:
        preferences.max_context_chars = payload.max_context_chars
    db.commit()
    db.refresh(preferences)
    response.headers["Cache-Control"] = "no-store"
    return ContextPreferencesResponse(
        data=ContextPreferencesRead.model_validate(preferences)
    )


@router.post("/cleanup", response_model=ContextCleanupResponse)
def cleanup_context(user: CurrentUser, db: DatabaseSession) -> ContextCleanupResponse:
    return ContextCleanupResponse(data={"removed": cleanup_expired_context(db, user)})


@router.get("/workflows/{workflow_id}", response_model=WorkflowContextResponse)
def read_workflow_context(
    workflow_id: UUID,
    user: CurrentUser,
    db: DatabaseSession,
) -> WorkflowContextResponse:
    context = get_or_create_workflow_context(db, user, workflow_id)
    return WorkflowContextResponse(
        data=WorkflowContextRead(
            workflow_id=context.workflow_id,
            variables=context.variables,
            summary=context.summary,
            expires_at=context.expires_at,
            updated_at=context.updated_at,
        )
    )


@router.put("/workflows/{workflow_id}", response_model=WorkflowContextResponse)
def write_workflow_context(
    workflow_id: UUID,
    payload: WorkflowContextUpdate,
    user: CurrentUser,
    db: DatabaseSession,
) -> WorkflowContextResponse:
    context = update_workflow_context(
        db,
        user,
        workflow_id,
        payload.variables,
        payload.summary,
    )
    return WorkflowContextResponse(
        data=WorkflowContextRead(
            workflow_id=context.workflow_id,
            variables=context.variables,
            summary=context.summary,
            expires_at=context.expires_at,
            updated_at=context.updated_at,
        )
    )


@router.get(
    "/workflows/{workflow_id}/executions/{execution_id}",
    response_model=ExecutionContextResponse,
)
def read_execution_context(
    workflow_id: UUID,
    execution_id: UUID,
    user: CurrentUser,
    db: DatabaseSession,
) -> ExecutionContextResponse:
    context = get_execution_context(db, user, workflow_id, execution_id)
    return ExecutionContextResponse(
        data=ExecutionContextRead(
            workflow_id=context.workflow_id,
            workflow_execution_id=context.workflow_execution_id,
            data=context.data,
            summary=context.summary,
            prior_steps=prior_step_contexts(db, user, execution_id),
            expires_at=context.expires_at,
            updated_at=context.updated_at,
        )
    )


@router.get(
    "/workflows/{workflow_id}/executions/{execution_id}/steps/{step_key}",
    response_model=StepContextResponse,
)
def read_step_context(
    workflow_id: UUID,
    execution_id: UUID,
    step_key: str,
    user: CurrentUser,
    db: DatabaseSession,
) -> StepContextResponse:
    owned_execution(db, user, workflow_id, execution_id)
    context = db.scalar(
        select(StepContext).where(
            StepContext.owner_id == user.id,
            StepContext.workflow_execution_id == execution_id,
            StepContext.step_key == step_key,
        )
    )
    if context is None:
        raise APIError(404, "step_context_not_found", "Step context not found.")
    return StepContextResponse(
        data=StepContextRead(
            workflow_execution_id=context.workflow_execution_id,
            step_key=context.step_key,
            input_data=context.input_data,
            output_data=context.output_data,
            summary=context.summary,
            expires_at=context.expires_at,
            updated_at=context.updated_at,
        )
    )


@router.get(
    "/agents/{trace_id}",
    response_model=AgentConversationContextResponse,
)
def read_agent_context(
    trace_id: str,
    user: CurrentUser,
    db: DatabaseSession,
) -> AgentConversationContextResponse:
    context = db.scalar(
        select(AgentConversationContext).where(
            AgentConversationContext.owner_id == user.id,
            AgentConversationContext.trace_id == trace_id,
        )
    )
    if context is None:
        raise APIError(404, "agent_context_not_found", "Agent conversation context not found.")
    return AgentConversationContextResponse(
        data=AgentConversationContextRead(
            trace_id=context.trace_id,
            workflow_id=context.workflow_id,
            workflow_execution_id=context.workflow_execution_id,
            messages=context.messages,
            summary=context.summary,
            expires_at=context.expires_at,
            updated_at=context.updated_at,
        )
    )

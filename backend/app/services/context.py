import json
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import APIError
from app.models import (
    AgentConversationContext,
    ExecutionContext,
    StepContext,
    User,
    UserContextPreference,
    Workflow,
    WorkflowContext,
    WorkflowExecution,
    WorkflowStep,
)

SENSITIVE_KEYS = {
    "password",
    "passwd",
    "secret",
    "api_key",
    "apikey",
    "access_token",
    "refresh_token",
    "authorization",
    "cookie",
}


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def validate_context_value(value: Any) -> None:
    def walk(item: Any, depth: int = 0) -> None:
        if depth > 8:
            raise APIError(413, "context_too_deep", "Context data is nested too deeply.")
        if isinstance(item, dict):
            if len(item) > 100:
                raise APIError(413, "context_too_large", "A context object has too many entries.")
            for key, child in item.items():
                normalized = str(key).strip().casefold().replace("-", "_").replace(" ", "_")
                if normalized in SENSITIVE_KEYS or any(
                    token in normalized for token in ("password", "secret", "token", "api_key")
                ):
                    raise APIError(
                        422,
                        "sensitive_context_rejected",
                        "Passwords, tokens, secrets, API keys and authorization values cannot be stored in memory.",
                    )
                walk(child, depth + 1)
        elif isinstance(item, list):
            if len(item) > 100:
                raise APIError(413, "context_too_large", "A context array has too many entries.")
            for child in item:
                walk(child, depth + 1)
        elif isinstance(item, str):
            lowered = item.casefold()
            if "bearer " in lowered or "basic " in lowered:
                raise APIError(
                    422,
                    "sensitive_context_rejected",
                    "Authorization credentials cannot be stored in memory.",
                )

    walk(value)
    try:
        encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False).encode("utf-8")
    except (TypeError, ValueError, RecursionError) as exc:
        raise APIError(422, "invalid_context_value", "Context must contain valid JSON.") from exc
    if len(encoded) > 100 * 1024:
        raise APIError(413, "context_too_large", "Context data exceeds the 100 KiB limit.")


def get_preferences(db: Session, user: User) -> UserContextPreference:
    preferences = db.scalar(
        select(UserContextPreference).where(UserContextPreference.owner_id == user.id)
    )
    if preferences is None:
        preferences = UserContextPreference(owner_id=user.id)
        db.add(preferences)
        db.flush()
    return preferences


def get_expiry(db: Session, user: User) -> datetime | None:
    preferences = get_preferences(db, user)
    if not preferences.memory_enabled:
        return _utcnow()
    return _utcnow() + timedelta(hours=preferences.retention_hours)


def cleanup_expired_context(db: Session, user: User) -> int:
    now = _utcnow()
    removed = 0
    for model in (
        WorkflowContext,
        ExecutionContext,
        StepContext,
        AgentConversationContext,
    ):
        records = db.scalars(
            select(model).where(model.owner_id == user.id, model.expires_at.is_not(None), model.expires_at < now)
        ).all()
        removed += len(records)
        for record in records:
            db.delete(record)
    db.commit()
    return removed


def owned_workflow(db: Session, user: User, workflow_id: UUID) -> Workflow:
    workflow = db.scalar(
        select(Workflow).where(Workflow.id == workflow_id, Workflow.owner_id == user.id)
    )
    if workflow is None:
        raise APIError(404, "workflow_not_found", "Workflow not found.")
    return workflow


def owned_execution(db: Session, user: User, workflow_id: UUID, execution_id: UUID) -> WorkflowExecution:
    execution = db.scalar(
        select(WorkflowExecution).where(
            WorkflowExecution.id == execution_id,
            WorkflowExecution.workflow_id == workflow_id,
            WorkflowExecution.owner_id == user.id,
        )
    )
    if execution is None:
        raise APIError(404, "workflow_execution_not_found", "Workflow execution not found.")
    return execution


def get_or_create_workflow_context(db: Session, user: User, workflow_id: UUID) -> WorkflowContext:
    owned_workflow(db, user, workflow_id)
    context = db.scalar(
        select(WorkflowContext).where(
            WorkflowContext.owner_id == user.id,
            WorkflowContext.workflow_id == workflow_id,
        )
    )
    if context is None:
        context = WorkflowContext(
            owner_id=user.id,
            workflow_id=workflow_id,
            variables={},
            summary="Workflow variables.",
            expires_at=get_expiry(db, user),
        )
        db.add(context)
        db.flush()
    if context.expires_at is not None and _aware(context.expires_at) < _utcnow():
        db.delete(context)
        db.flush()
        context = WorkflowContext(
            owner_id=user.id,
            workflow_id=workflow_id,
            variables={},
            summary="Workflow variables.",
            expires_at=get_expiry(db, user),
        )
        db.add(context)
        db.flush()
    return context


def update_workflow_context(
    db: Session,
    user: User,
    workflow_id: UUID,
    variables: dict[str, Any],
    summary: str | None,
) -> WorkflowContext:
    validate_context_value(variables)
    context = get_or_create_workflow_context(db, user, workflow_id)
    if not get_preferences(db, user).memory_enabled:
        raise APIError(409, "memory_disabled", "Workflow memory is disabled by the user.")
    context.variables = variables
    context.summary = (summary or "Workflow variables.").strip()[:2000]
    context.expires_at = get_expiry(db, user)
    db.commit()
    db.refresh(context)
    return context


def get_execution_context(db: Session, user: User, workflow_id: UUID, execution_id: UUID) -> ExecutionContext:
    execution = owned_execution(db, user, workflow_id, execution_id)
    context = db.scalar(
        select(ExecutionContext).where(
            ExecutionContext.owner_id == user.id,
            ExecutionContext.workflow_execution_id == execution_id,
        )
    )
    if context is None:
        context = ExecutionContext(
            owner_id=user.id,
            workflow_id=workflow_id,
            workflow_execution_id=execution_id,
            data={"trigger": execution.trigger_data, "status": execution.status},
            summary="Individual execution context.",
            expires_at=get_expiry(db, user),
        )
        db.add(context)
        db.flush()
    if context.expires_at is not None and _aware(context.expires_at) < _utcnow():
        raise APIError(410, "context_expired", "The execution context has expired.")
    return context


def record_execution_context(
    db: Session,
    user: User,
    execution: WorkflowExecution,
) -> None:
    if not get_preferences(db, user).memory_enabled:
        return
    context = db.scalar(
        select(ExecutionContext).where(
            ExecutionContext.owner_id == user.id,
            ExecutionContext.workflow_execution_id == execution.id,
        )
    )
    workflow_context = db.scalar(
        select(WorkflowContext).where(
            WorkflowContext.owner_id == user.id,
            WorkflowContext.workflow_id == execution.workflow_id,
        )
    )
    workflow_variables = workflow_context.variables if workflow_context is not None else {}
    data = {
        "trigger": execution.trigger_data,
        "status": execution.status,
        "checkpoint": execution.checkpoint_data,
        "workflow_variables": workflow_variables,
    }
    validate_context_value(data)
    if context is None:
        context = ExecutionContext(
            owner_id=user.id,
            workflow_id=execution.workflow_id,
            workflow_execution_id=execution.id,
        )
        db.add(context)
    context.data = data
    context.summary = f"Execution {execution.id} is {execution.status}."
    context.expires_at = get_expiry(db, user)


def record_step_context(
    db: Session,
    user: User,
    execution: WorkflowExecution,
    step: WorkflowStep,
) -> None:
    if not get_preferences(db, user).memory_enabled:
        return
    validate_context_value(step.input_data or {})
    validate_context_value(step.output_data or {})
    context = db.scalar(
        select(StepContext).where(
            StepContext.owner_id == user.id,
            StepContext.workflow_execution_id == execution.id,
            StepContext.step_key == step.step_key,
        )
    )
    if context is None:
        context = StepContext(
            owner_id=user.id,
            workflow_execution_id=execution.id,
            step_key=step.step_key,
        )
        db.add(context)
    context.input_data = step.input_data
    context.output_data = step.output_data
    context.summary = f"Step {step.step_key} is {step.status}."
    context.expires_at = get_expiry(db, user)


def prior_step_contexts(db: Session, user: User, execution_id: UUID) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(StepContext)
        .where(
            StepContext.owner_id == user.id,
            StepContext.workflow_execution_id == execution_id,
        )
        .order_by(StepContext.created_at)
    ).all()
    now = _utcnow()
    return [
        {
            "step_key": row.step_key,
            "summary": row.summary,
            "input_data": row.input_data,
            "output_data": row.output_data,
        }
        for row in rows
        if row.expires_at is None or _aware(row.expires_at) >= now
    ]


def record_agent_context(
    db: Session,
    user: User,
    trace_id: str,
    workflow_id: UUID | None,
    workflow_execution_id: UUID | None,
    messages: list[dict[str, Any]],
    summary: str,
) -> None:
    if not get_preferences(db, user).memory_enabled:
        return
    validate_context_value(messages)
    context = db.scalar(
        select(AgentConversationContext).where(
            AgentConversationContext.owner_id == user.id,
            AgentConversationContext.trace_id == trace_id,
        )
    )
    if context is None:
        context = AgentConversationContext(
            owner_id=user.id,
            workflow_id=workflow_id,
            workflow_execution_id=workflow_execution_id,
            trace_id=trace_id,
        )
        db.add(context)
    context.messages = messages[-get_preferences(db, user).max_context_entries:]
    context.summary = summary[:2000]
    context.expires_at = get_expiry(db, user)

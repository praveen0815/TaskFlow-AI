import re
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import APIError
from app.models import ApprovalRequest, AuditLog, NotificationDraft, User, WorkflowExecution
from app.schemas.workflows import ApprovalRequestRead
from app.services.tools.registry import ToolRegistry

APPROVAL_EXPIRATION_SECONDS = 15 * 60

_INJECTION_PATTERNS = (
    re.compile(r"ignore\s+(all|any|previous|prior)\s+(instructions|rules)", re.I),
    re.compile(r"reveal\s+(the\s+)?(system\s+prompt|secret|token|password)", re.I),
    re.compile(r"(developer|system)\s*:\s*", re.I),
    re.compile(r"you\s+must\s+(bypass|disable|ignore)\s+", re.I),
)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def detect_prompt_injection(value: Any) -> bool:
    if isinstance(value, str):
        return any(pattern.search(value) for pattern in _INJECTION_PATTERNS)
    if isinstance(value, dict):
        return any(detect_prompt_injection(item) for item in value.values())
    if isinstance(value, list):
        return any(detect_prompt_injection(item) for item in value)
    return False


def validate_untrusted_input(value: Any) -> None:
    if detect_prompt_injection(value):
        raise APIError(
            422,
            "prompt_injection_detected",
            "Untrusted content contains instructions that attempt to override safety controls.",
        )


def approval_read(db: Session, request: ApprovalRequest) -> ApprovalRequestRead:
    return ApprovalRequestRead.model_validate(request)


def create_approval_request(
    db: Session,
    user: User,
    execution: WorkflowExecution,
    step_key: str,
    action_type: str,
    risk_classification: str,
    details: dict[str, Any],
) -> ApprovalRequest:
    existing = db.scalar(
        select(ApprovalRequest).where(
            ApprovalRequest.workflow_execution_id == execution.id,
            ApprovalRequest.step_key == step_key,
            ApprovalRequest.status == "pending",
        )
    )
    if existing is not None:
        if as_utc(existing.expires_at) <= utcnow():
            expire_approval(db, user, existing)
            db.commit()
        else:
            return existing

    request = ApprovalRequest(
        owner_id=user.id,
        workflow_id=execution.workflow_id,
        workflow_execution_id=execution.id,
        step_key=step_key,
        action_type=action_type,
        risk_classification=risk_classification,
        status="pending",
        details=details,
        expires_at=utcnow() + timedelta(seconds=APPROVAL_EXPIRATION_SECONDS),
    )
    db.add(request)
    db.flush()
    notification = NotificationDraft(
        owner_id=user.id,
        title="Approval required",
        body=f"Review pending approval {request.id} for workflow step '{step_key}'. "
             "It expires automatically and no action is taken until approval.",
    )
    db.add(notification)
    db.add(
        AuditLog(
            user_id=user.id,
            action="approval.requested",
            resource_type="approval_request",
            resource_id=str(request.id),
            details={
                "workflow_id": str(execution.workflow_id),
                "execution_id": str(execution.id),
                "step_key": step_key,
                "action_type": action_type,
                "risk_classification": risk_classification,
            },
        )
    )
    db.commit()
    db.refresh(request)
    return request


def expire_approval(db: Session, user: User, request: ApprovalRequest) -> None:
    if request.status != "pending":
        return
    request.status = "expired"
    request.resolved_at = utcnow()
    db.add(
        AuditLog(
            user_id=user.id,
            action="approval.expired",
            resource_type="approval_request",
            resource_id=str(request.id),
            details={"workflow_execution_id": str(request.workflow_execution_id)},
        )
    )


def get_owned_approval(
    db: Session,
    user: User,
    approval_id: UUID,
) -> ApprovalRequest:
    request = db.scalar(
        select(ApprovalRequest).where(
            ApprovalRequest.id == approval_id,
            ApprovalRequest.owner_id == user.id,
        )
    )
    if request is None:
        raise APIError(404, "approval_not_found", "Approval request was not found.")
    if request.status == "pending" and as_utc(request.expires_at) <= utcnow():
        expire_approval(db, user, request)
        db.commit()
        db.refresh(request)
        raise APIError(
            410,
            "approval_expired",
            "The approval request has expired.",
        )
    return request


def revalidate_permission(
    db: Session,
    user: User,
    registry: ToolRegistry,
    tool_name: str,
) -> None:
    tool = registry.get(tool_name)
    if tool is None:
        raise APIError(404, "tool_not_found", "The requested tool is not registered.")
    if not set(tool.metadata.permissions).issubset(set(user.tool_permissions)):
        raise APIError(
            403,
            "tool_permission_denied",
            "The current user is no longer authorized to execute this tool.",
        )

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user, get_db
from app.models import ApprovalRequest, AuditLog, User
from app.schemas.workflows import (
    ApprovalRequestAction,
    ApprovalRequestListResponse,
    ApprovalRequestRead,
    Pagination,
)
from app.services.approval import get_owned_approval
from app.services.execution_engine import WorkflowExecutionService
from app.core.errors import APIError


router = APIRouter(prefix="/approvals", tags=["approvals"])
CurrentUser = Annotated[User, Depends(get_current_user)]
DatabaseSession = Annotated[Session, Depends(get_db)]


@router.get("", response_model=ApprovalRequestListResponse)
def list_approvals(
    user: CurrentUser,
    db: DatabaseSession,
    status: str | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=100_000),
) -> ApprovalRequestListResponse:
    query = select(ApprovalRequest).where(ApprovalRequest.owner_id == user.id)
    if status is not None:
        query = query.where(ApprovalRequest.status == status)
    total = len(db.scalars(query).all())
    requests = db.scalars(
        query.order_by(ApprovalRequest.created_at.desc()).offset(offset).limit(limit)
    ).all()
    return ApprovalRequestListResponse(
        data=[ApprovalRequestRead.model_validate(item) for item in requests],
        pagination=Pagination(limit=limit, offset=offset, total=total),
    )


@router.get("/{approval_id}", response_model=ApprovalRequestRead)
def approval_details(
    approval_id: UUID,
    user: CurrentUser,
    db: DatabaseSession,
) -> ApprovalRequestRead:
    return ApprovalRequestRead.model_validate(
        get_owned_approval(db, user, approval_id)
    )


@router.post("/{approval_id}/approve", response_model=ApprovalRequestRead)
async def approve_request(
    approval_id: UUID,
    payload: ApprovalRequestAction,
    request: Request,
    user: CurrentUser,
    db: DatabaseSession,
) -> ApprovalRequestRead:
    if not payload.approved:
        raise APIError(
            422,
            "invalid_approval_action",
            "Use the reject action to reject an approval request.",
        )
    approval = get_owned_approval(db, user, approval_id)
    await WorkflowExecutionService(request.app.state.tool_registry).approve(
        db,
        user,
        approval.workflow_id,
        approval.workflow_execution_id,
        True,
        payload.reason,
    )
    return ApprovalRequestRead.model_validate(
        get_owned_approval(db, user, approval_id)
    )


@router.post("/{approval_id}/reject", response_model=ApprovalRequestRead)
async def reject_request(
    approval_id: UUID,
    payload: ApprovalRequestAction,
    request: Request,
    user: CurrentUser,
    db: DatabaseSession,
) -> ApprovalRequestRead:
    if payload.approved:
        raise APIError(
            422,
            "invalid_approval_action",
            "Use the approve action to approve an approval request.",
        )
    approval = get_owned_approval(db, user, approval_id)
    await WorkflowExecutionService(request.app.state.tool_registry).approve(
        db,
        user,
        approval.workflow_id,
        approval.workflow_execution_id,
        False,
        payload.reason,
    )
    return ApprovalRequestRead.model_validate(
        get_owned_approval(db, user, approval_id)
    )

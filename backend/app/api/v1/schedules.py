from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status

from app.api.dependencies import get_current_user, get_db
from app.models import User
from app.schemas.workflows import (
    BackgroundJobRead,
    Pagination,
    WorkflowScheduleCreate,
    WorkflowScheduleListResponse,
    WorkflowScheduleRead,
    WorkflowScheduleUpdate,
)
from app.services.scheduling import (
    create_schedule,
    disable_schedule,
    delete_schedule,
    get_schedule,
    list_schedules,
    schedule_read,
    update_schedule,
)
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.models import BackgroundJob


router = APIRouter(tags=["schedules"])
CurrentUser = Annotated[User, Depends(get_current_user)]
DatabaseSession = Annotated[Session, Depends(get_db)]


@router.post("/workflows/{workflow_id}/schedules", response_model=WorkflowScheduleRead)
def create_workflow_schedule(
    workflow_id: UUID,
    payload: WorkflowScheduleCreate,
    user: CurrentUser,
    db: DatabaseSession,
) -> WorkflowScheduleRead:
    return create_schedule(db, user, workflow_id, payload)


@router.get("/workflows/{workflow_id}/schedules", response_model=WorkflowScheduleListResponse)
def list_workflow_schedules(
    workflow_id: UUID,
    user: CurrentUser,
    db: DatabaseSession,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=100_000),
) -> WorkflowScheduleListResponse:
    schedules, total = list_schedules(db, user, workflow_id, limit, offset)
    return WorkflowScheduleListResponse(
        data=[schedule_read(item) for item in schedules],
        pagination=Pagination(limit=limit, offset=offset, total=total),
    )


@router.get("/schedules/{schedule_id}", response_model=WorkflowScheduleRead)
def get_workflow_schedule(
    schedule_id: UUID,
    user: CurrentUser,
    db: DatabaseSession,
) -> WorkflowScheduleRead:
    return schedule_read(get_schedule(db, user, schedule_id))


@router.patch("/schedules/{schedule_id}", response_model=WorkflowScheduleRead)
def patch_workflow_schedule(
    schedule_id: UUID,
    payload: WorkflowScheduleUpdate,
    user: CurrentUser,
    db: DatabaseSession,
) -> WorkflowScheduleRead:
    return update_schedule(db, user, schedule_id, payload)


@router.post("/schedules/{schedule_id}/disable", response_model=WorkflowScheduleRead)
def disable_workflow_schedule(
    schedule_id: UUID,
    user: CurrentUser,
    db: DatabaseSession,
) -> WorkflowScheduleRead:
    return disable_schedule(db, user, schedule_id)


@router.post("/schedules/{schedule_id}/enable", response_model=WorkflowScheduleRead)
def enable_workflow_schedule(
    schedule_id: UUID,
    user: CurrentUser,
    db: DatabaseSession,
) -> WorkflowScheduleRead:
    return update_schedule(
        db,
        user,
        schedule_id,
        WorkflowScheduleUpdate(enabled=True),
    )


@router.delete("/schedules/{schedule_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workflow_schedule(
    schedule_id: UUID,
    user: CurrentUser,
    db: DatabaseSession,
) -> None:
    delete_schedule(db, user, schedule_id)


@router.get("/jobs", response_model=list[BackgroundJobRead])
def list_background_jobs(
    user: CurrentUser,
    db: DatabaseSession,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=100_000),
) -> list[BackgroundJobRead]:
    jobs = db.scalars(
        select(BackgroundJob)
        .where(BackgroundJob.owner_id == user.id)
        .order_by(BackgroundJob.created_at.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return [BackgroundJobRead.model_validate(job) for job in jobs]

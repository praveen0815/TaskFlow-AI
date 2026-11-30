from datetime import datetime, timedelta, timezone
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from croniter import croniter
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import APIError
from app.models import AuditLog, User, Workflow, WorkflowSchedule
from app.schemas.workflows import WorkflowScheduleCreate, WorkflowScheduleRead, WorkflowScheduleUpdate


def _utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _timezone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError as exc:
        raise APIError(422, "invalid_timezone", "The schedule timezone is not valid.") from exc


def _next_run(payload: WorkflowScheduleCreate, now: datetime) -> datetime:
    tz = _timezone(payload.timezone)
    if payload.schedule_type == "one_time":
        if payload.run_at is None:
            raise APIError(422, "schedule_run_at_required", "One-time schedules require run_at.")
        run_at = _utc(payload.run_at)
        if run_at <= now:
            raise APIError(422, "schedule_run_at_past", "One-time run_at must be in the future.")
        return run_at
    if payload.schedule_type == "interval":
        if payload.interval_seconds is None:
            raise APIError(422, "schedule_interval_required", "Interval schedules require interval_seconds.")
        return now + timedelta(seconds=payload.interval_seconds)
    if not payload.cron_expression:
        raise APIError(422, "schedule_cron_required", "Cron schedules require cron_expression.")
    if not croniter.is_valid(payload.cron_expression):
        raise APIError(422, "invalid_cron_expression", "The cron expression is not valid.")
    local_now = now.astimezone(tz)
    return croniter(payload.cron_expression, local_now).get_next(datetime).astimezone(timezone.utc)


def schedule_read(schedule: WorkflowSchedule) -> WorkflowScheduleRead:
    return WorkflowScheduleRead.model_validate(schedule)


def create_schedule(
    db: Session,
    user: User,
    workflow_id: UUID,
    payload: WorkflowScheduleCreate,
) -> WorkflowScheduleRead:
    workflow = db.scalar(
        select(Workflow).where(
            Workflow.id == workflow_id,
            Workflow.owner_id == user.id,
        )
    )
    if workflow is None:
        raise APIError(404, "workflow_not_found", "Workflow not found.")
    if workflow.archived_at is not None:
        raise APIError(409, "workflow_archived", "Archived workflows cannot be scheduled.")
    if workflow.published_version is None:
        raise APIError(409, "workflow_not_published", "Publish the workflow before scheduling it.")

    now = datetime.now(timezone.utc)
    next_run = _next_run(payload, now) if payload.enabled else None
    schedule = WorkflowSchedule(
        owner_id=user.id,
        workflow_id=workflow.id,
        name=payload.name,
        schedule_type=payload.schedule_type,
        timezone=payload.timezone,
        cron_expression=payload.cron_expression,
        interval_seconds=payload.interval_seconds,
        run_at=_utc(payload.run_at) if payload.run_at is not None else None,
        trigger_data=payload.trigger_data,
        enabled=payload.enabled,
        status="enabled" if payload.enabled else "disabled",
        next_run_at=next_run,
        end_at=_utc(payload.end_at) if payload.end_at is not None else None,
    )
    db.add(schedule)
    db.flush()
    db.add(
        AuditLog(
            user_id=user.id,
            action="workflow.schedule_created",
            resource_type="workflow_schedule",
            resource_id=str(schedule.id),
            details={"workflow_id": str(workflow.id), "schedule_type": payload.schedule_type},
        )
    )
    db.commit()
    db.refresh(schedule)
    return schedule_read(schedule)


def get_schedule(db: Session, user: User, schedule_id: UUID) -> WorkflowSchedule:
    schedule = db.scalar(
        select(WorkflowSchedule).where(
            WorkflowSchedule.id == schedule_id,
            WorkflowSchedule.owner_id == user.id,
        )
    )
    if schedule is None:
        raise APIError(404, "workflow_schedule_not_found", "Workflow schedule not found.")
    return schedule


def list_schedules(db: Session, user: User, workflow_id: UUID, limit: int, offset: int) -> tuple[list[WorkflowSchedule], int]:
    query = select(WorkflowSchedule).where(
        WorkflowSchedule.owner_id == user.id,
        WorkflowSchedule.workflow_id == workflow_id,
    )
    total = len(db.scalars(query).all())
    schedules = db.scalars(
        query.order_by(WorkflowSchedule.created_at.desc()).offset(offset).limit(limit)
    ).all()
    return schedules, total


def update_schedule(
    db: Session,
    user: User,
    schedule_id: UUID,
    payload: WorkflowScheduleUpdate,
) -> WorkflowScheduleRead:
    schedule = get_schedule(db, user, schedule_id)
    if payload.name is not None:
        schedule.name = payload.name
    if payload.timezone is not None:
        _timezone(payload.timezone)
        schedule.timezone = payload.timezone
    if payload.cron_expression is not None:
        schedule.cron_expression = payload.cron_expression
    if payload.interval_seconds is not None:
        schedule.interval_seconds = payload.interval_seconds
    if payload.run_at is not None:
        schedule.run_at = _utc(payload.run_at)
    if payload.trigger_data is not None:
        schedule.trigger_data = payload.trigger_data
    if payload.end_at is not None:
        schedule.end_at = _utc(payload.end_at)
    if payload.enabled is not None:
        schedule.enabled = payload.enabled
        schedule.status = "enabled" if payload.enabled else "disabled"
        if payload.enabled:
            now = datetime.now(timezone.utc)
            tz = _timezone(schedule.timezone)
            if schedule.schedule_type == "one_time":
                if schedule.run_at is None:
                    raise APIError(422, "schedule_run_at_required", "One-time schedules require run_at.")
                next_run = _utc(schedule.run_at)
                if next_run <= now:
                    raise APIError(422, "schedule_run_at_past", "One-time run_at must be in the future.")
                schedule.next_run_at = next_run
            elif schedule.schedule_type == "interval":
                schedule.next_run_at = now + timedelta(seconds=schedule.interval_seconds or 60)
            else:
                if not schedule.cron_expression or not croniter.is_valid(schedule.cron_expression):
                    raise APIError(422, "invalid_cron_expression", "The cron expression is not valid.")
                schedule.next_run_at = croniter(
                    schedule.cron_expression,
                    now.astimezone(tz),
                ).get_next(datetime).astimezone(timezone.utc)
        else:
            schedule.next_run_at = None
    db.add(schedule)
    db.commit()
    db.refresh(schedule)
    return schedule_read(schedule)


def disable_schedule(db: Session, user: User, schedule_id: UUID) -> WorkflowScheduleRead:
    schedule = get_schedule(db, user, schedule_id)
    schedule.enabled = False
    schedule.status = "disabled"
    schedule.next_run_at = None
    db.commit()
    db.refresh(schedule)
    return schedule_read(schedule)


def delete_schedule(db: Session, user: User, schedule_id: UUID) -> None:
    schedule = get_schedule(db, user, schedule_id)
    db.delete(schedule)
    db.commit()

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from uuid import UUID
from zoneinfo import ZoneInfo

from croniter import croniter
from celery import Task
from sqlalchemy import select

from app.celery_app import celery_app
from app.core.config import get_settings
from app.db import create_database_engine, create_session_factory
from app.models import (
    BackgroundJob,
    User,
    Workflow,
    WorkflowExecution,
    WorkflowSchedule,
    WorkflowStep,
)
from app.redis_client import create_redis_client
from app.services.execution_engine import WorkflowExecutionService
from app.services.events import record_workflow_event
from app.services.tools import create_default_tool_registry

logger = logging.getLogger(__name__)


def _aware(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


@celery_app.task(name="app.tasks.execute_workflow_execution", bind=True)
def execute_workflow_execution(
    self: Task,
    user_id: str,
    execution_id: str,
) -> str:
    settings = get_settings()
    engine = create_database_engine(settings.database_url)
    session_factory = create_session_factory(engine)
    try:
        with session_factory() as db:
            user = db.get(User, UUID(user_id))
            execution = db.scalar(
                select(WorkflowExecution).where(
                    WorkflowExecution.id == UUID(execution_id),
                    WorkflowExecution.owner_id == UUID(user_id),
                )
            )
            job = db.scalar(
                select(BackgroundJob)
                .where(
                    BackgroundJob.workflow_execution_id == UUID(execution_id),
                    BackgroundJob.owner_id == UUID(user_id),
                )
                .with_for_update()
            )
            if user is None or execution is None or job is None:
                logger.error(
                    "Workflow execution worker state is incomplete.",
                    extra={
                        "execution_id": execution_id,
                        "workflow_id": str(execution.workflow_id) if execution else None,
                        "correlation_id": execution.correlation_id if execution else None,
                        "error_code": "worker_state_missing",
                    },
                )
                raise RuntimeError("Queued workflow execution state is incomplete.")
            if job.status != "queued":
                return str(job.status)

            job.status = "running"
            job.attempt_count += 1
            db.commit()
            logger.info(
                "Workflow execution worker started.",
                extra={
                    "workflow_id": str(execution.workflow_id),
                    "execution_id": str(execution.id),
                    "correlation_id": execution.correlation_id,
                },
            )
            try:
                result = asyncio.run(
                    WorkflowExecutionService(create_default_tool_registry()).run_queued(
                        db,
                        user,
                        execution.id,
                    )
                )
            except Exception as exc:
                db.rollback()
                execution = db.get(WorkflowExecution, UUID(execution_id))
                job = db.scalar(
                    select(BackgroundJob).where(
                        BackgroundJob.workflow_execution_id == UUID(execution_id),
                        BackgroundJob.owner_id == UUID(user_id),
                    )
                )
                if execution is not None and execution.status in {"queued", "running"}:
                    now = datetime.now(timezone.utc)
                    execution.status = "failed"
                    execution.error_code = "execution_worker_failed"
                    execution.error_message = "The background execution worker failed."
                    execution.completed_at = now
                    execution.heartbeat_at = now
                    execution.run_started_at = None
                    for step in db.scalars(
                        select(WorkflowStep).where(
                            WorkflowStep.execution_id == execution.id,
                        )
                    ).all():
                        if step.status == "running":
                            step.status = "failed"
                            step.error_code = execution.error_code
                            step.error_message = execution.error_message
                            step.completed_at = now
                            record_workflow_event(
                                db,
                                owner_id=user.id,
                                workflow_id=execution.workflow_id,
                                execution_id=execution.id,
                                correlation_id=execution.correlation_id,
                                event_type="step.failed",
                                status="failed",
                                step_id=step.step_key,
                                error_code=execution.error_code,
                            )
                        elif step.status in {"pending", "ready", "waiting_approval"}:
                            step.status = "skipped"
                            step.completed_at = now
                    record_workflow_event(
                        db,
                        owner_id=user.id,
                        workflow_id=execution.workflow_id,
                        execution_id=execution.id,
                        correlation_id=execution.correlation_id,
                        event_type="workflow.failed",
                        status="failed",
                        error_code=execution.error_code,
                    )
                if job is not None:
                    job.status = "failed"
                    job.error_code = "execution_worker_failed"
                    job.error_message = "The background execution worker failed."
                db.commit()
                logger.error(
                    "Workflow execution worker failed.",
                    extra={
                        "workflow_id": str(execution.workflow_id) if execution else None,
                        "execution_id": execution_id,
                        "correlation_id": execution.correlation_id if execution else None,
                        "error_code": type(exc).__name__,
                    },
                )
                raise

            job = db.scalar(
                select(BackgroundJob).where(
                    BackgroundJob.workflow_execution_id == UUID(execution_id),
                    BackgroundJob.owner_id == UUID(user_id),
                )
            )
            if job is not None:
                if job.status != "cancelled":
                    job.status = (
                        "cancelled"
                        if result.status == "cancelled"
                        else "failed" if result.status == "failed" else "succeeded"
                    )
                    job.error_code = result.error_code
                    job.error_message = result.error_message
            db.commit()
            logger.info(
                "Workflow execution worker finished.",
                extra={
                    "workflow_id": str(result.workflow_id),
                    "execution_id": str(result.id),
                    "correlation_id": execution.correlation_id,
                },
            )
            return str(result.status)
    finally:
        engine.dispose()


@celery_app.task(name="app.tasks.poll_due_schedules", bind=True, max_retries=3)
def poll_due_schedules(self: Task) -> int:
    settings = get_settings()
    engine = create_database_engine(settings.database_url)
    session_factory = create_session_factory(engine)
    redis = create_redis_client(settings.redis_url)
    dispatched = 0
    try:
        with session_factory() as db:
            now = datetime.now(timezone.utc)
            schedules = db.scalars(
                select(WorkflowSchedule).where(
                    WorkflowSchedule.enabled.is_(True),
                    WorkflowSchedule.status == "enabled",
                    WorkflowSchedule.next_run_at.is_not(None),
                    WorkflowSchedule.next_run_at <= now,
                    (WorkflowSchedule.end_at.is_(None)) | (WorkflowSchedule.end_at >= now),
                )
            ).all()
            for schedule in schedules:
                lock_key = f"taskflow:schedule-lock:{schedule.id}:{schedule.next_run_at.isoformat()}"
                if not redis.set(lock_key, "1", nx=True, ex=300):
                    continue
                dispatched += 1
                execute_scheduled_workflow.apply_async(
                    args=(
                    str(schedule.owner_id),
                    str(schedule.id),
                    schedule.next_run_at.isoformat(),
                    ),
                    task_id=f"schedule:{schedule.id}:{schedule.next_run_at.isoformat()}",
                )
        return dispatched
    finally:
        redis.close()
        engine.dispose()


@celery_app.task(
    name="app.tasks.execute_scheduled_workflow",
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_backoff_max=300,
    retry_jitter=True,
    max_retries=3,
)
def execute_scheduled_workflow(
    self: Task,
    user_id: str,
    schedule_id: str,
    occurrence: str,
) -> str:
    settings = get_settings()
    engine = create_database_engine(settings.database_url)
    session_factory = create_session_factory(engine)
    try:
        with session_factory() as db:
            schedule = db.scalar(
                select(WorkflowSchedule).where(
                    WorkflowSchedule.id == UUID(schedule_id),
                    WorkflowSchedule.owner_id == UUID(user_id),
                )
            )
            user = db.get(User, UUID(user_id))
            if schedule is None or user is None or not schedule.enabled:
                return "cancelled"

            workflow = db.scalar(
                select(Workflow).where(
                    Workflow.id == schedule.workflow_id,
                    Workflow.owner_id == user.id,
                    Workflow.archived_at.is_(None),
                )
            )
            if workflow is None or workflow.published_version is None:
                return "cancelled"

            job_key = f"schedule:{schedule.id}:{occurrence}"
            existing = db.scalar(select(BackgroundJob).where(BackgroundJob.job_key == job_key))
            if existing is not None:
                return str(existing.status)

            job = BackgroundJob(
                owner_id=user.id,
                job_key=job_key,
                task_name="app.tasks.execute_scheduled_workflow",
                status="queued",
                attempt_count=1,
                max_attempts=3,
            )
            db.add(job)
            db.flush()

            try:
                job.status = "running"
                execution = asyncio.run(
                    WorkflowExecutionService(create_default_tool_registry()).start(
                        db,
                        user,
                        schedule.workflow_id,
                        schedule.trigger_data,
                        job_key,
                    )
                )
                job.workflow_execution_id = execution.id
                job.status = "succeeded" if execution.status != "failed" else "failed"
                if execution.status == "failed":
                    job.error_code = execution.error_code
                    job.error_message = execution.error_message

                schedule.last_run_at = datetime.now(timezone.utc)
                schedule.last_execution_id = execution.id
                now = datetime.now(timezone.utc)
                if schedule.schedule_type == "one_time":
                    schedule.enabled = False
                    schedule.status = "completed"
                    schedule.next_run_at = None
                elif schedule.schedule_type == "interval":
                    schedule.next_run_at = now + timedelta(seconds=schedule.interval_seconds or 60)
                else:
                    tz = ZoneInfo(schedule.timezone)
                    schedule.next_run_at = croniter(
                        schedule.cron_expression,
                        now.astimezone(tz),
                    ).get_next(datetime).astimezone(timezone.utc)
                db.commit()
                return str(job.status)
            except Exception as exc:
                job.attempt_count = self.request.retries + 1
                job.status = "retrying"
                job.error_code = exc.__class__.__name__
                job.error_message = str(exc)
                job.next_retry_at = datetime.now(timezone.utc) + timedelta(
                    seconds=min(300, 10 * (2 ** self.request.retries))
                )
                db.commit()
                raise
    finally:
        engine.dispose()

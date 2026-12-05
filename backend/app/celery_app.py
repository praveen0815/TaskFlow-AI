from celery import Celery

from app.core.config import get_settings


settings = get_settings()
celery_app = Celery(
    "taskflow",
    broker=settings.redis_url,
    backend=settings.redis_url,
    include=["app.tasks"],
)
celery_app.conf.update(
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_cancel_long_running_tasks_on_connection_loss=True,
    task_default_retry_delay=10,
    task_track_started=True,
    timezone="UTC",
    enable_utc=True,
)
celery_app.conf.beat_schedule = {
    "poll-due-workflow-schedules": {
        "task": "app.tasks.poll_due_schedules",
        "schedule": 30.0,
    },
}

import logging

import redis
from celery.exceptions import CeleryError
from sqlalchemy import Engine, text
from sqlalchemy.exc import SQLAlchemyError

from app.celery_app import celery_app

logger = logging.getLogger(__name__)


def is_database_ready(engine: Engine) -> bool:
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except SQLAlchemyError:
        logger.warning("Database readiness probe failed", exc_info=True)
        return False


def is_redis_ready(client: redis.Redis) -> bool:
    try:
        return bool(client.ping())
    except redis.exceptions.RedisError:
        logger.warning("Redis readiness probe failed", exc_info=True)
        return False


def is_worker_ready(timeout: float = 1.0) -> bool:
    try:
        workers = celery_app.control.inspect(timeout=timeout).ping()
        return bool(workers)
    except (CeleryError, redis.exceptions.RedisError, OSError, TimeoutError) as exc:
        logger.warning(
            "Worker health probe failed.",
            extra={"error_code": type(exc).__name__},
        )
        return False

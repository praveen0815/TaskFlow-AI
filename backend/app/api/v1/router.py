from fastapi import APIRouter

from app.api.v1.auth import router as auth_router
from app.api.v1.health import router as health_router
from app.api.v1.users import router as users_router
from app.api.v1.tools import router as tools_router
from app.api.v1.workflows import router as workflows_router
from app.api.v1.agents import router as agents_router
from app.api.v1.approvals import router as approvals_router
from app.api.v1.schedules import router as schedules_router
from app.api.v1.context import router as context_router
from app.api.v1.events import router as events_router

api_router = APIRouter()
api_router.include_router(auth_router)
api_router.include_router(health_router)
api_router.include_router(users_router)
api_router.include_router(tools_router)
api_router.include_router(workflows_router)
api_router.include_router(agents_router)
api_router.include_router(approvals_router)
api_router.include_router(schedules_router)
api_router.include_router(context_router)
api_router.include_router(events_router)

from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user, get_db
from app.models import AuditLog, User
from app.schemas.orchestration import (
    AgentOutput,
    HandoffTrace,
    OrchestrationRequest,
    OrchestrationResponse,
)
from app.services.execution_engine import WorkflowExecutionService
from app.services.orchestration import MultiAgentOrchestrator
from app.services.planning.providers import create_planning_provider
from app.services.planning.graph import WorkflowPlanningGraph
from app.services.workflows import get_workflow
from app.services.context import record_agent_context
from app.services.events import correlation_id_for, record_workflow_event


router = APIRouter(prefix="/agents", tags=["agents"])
CurrentUser = Annotated[User, Depends(get_current_user)]
DatabaseSession = Annotated[Session, Depends(get_db)]


@router.post(
    "/orchestrate",
    response_model=OrchestrationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def orchestrate(
    payload: OrchestrationRequest,
    request: Request,
    user: CurrentUser,
    db: DatabaseSession,
) -> OrchestrationResponse:
    if payload.idempotency_key is None:
        payload.idempotency_key = str(uuid4())

    if payload.workflow_id is not None:
        get_workflow(db, user, payload.workflow_id)

    provider = request.app.state.planning_provider
    if provider is None:
        provider = create_planning_provider(request.app.state.settings)
        request.app.state.planning_provider = provider

    planning_graph = WorkflowPlanningGraph(
        provider,
        request.app.state.tool_registry.available_catalog(),
    )

    trace_id = payload.idempotency_key or ""

    def audit(output: AgentOutput, iteration: int, result_status: str) -> None:
        db.add(
            AuditLog(
                user_id=user.id,
                action=f"agent.{output.role}.{result_status}",
                resource_type="agent_orchestration",
                resource_id=trace_id or None,
                details={
                    "agent_role": output.role,
                    "agent_status": output.status,
                    "iteration": iteration,
                    "summary": output.summary,
                    "data": output.data,
                    "workflow_id": str(payload.workflow_id) if payload.workflow_id else None,
                },
            )
        )
        db.commit()

    def publish_handoff(handoff: HandoffTrace) -> None:
        if payload.workflow_id is None:
            return
        record_workflow_event(
            db,
            owner_id=user.id,
            workflow_id=payload.workflow_id,
            correlation_id=correlation_id_for(trace_id),
            event_type="agent.handoff",
            status=handoff.status,
            agent_execution_id=correlation_id_for(trace_id),
            agent_role=handoff.to_agent,
            from_agent=handoff.from_agent,
            to_agent=handoff.to_agent,
        )
        db.commit()

    async def task_runner(workflow_id, trigger_data, idempotency_key):
        execution = await WorkflowExecutionService(
            request.app.state.tool_registry,
        ).start(
            db,
            user,
            workflow_id,
            trigger_data,
            idempotency_key,
        )
        return execution

    orchestrator = MultiAgentOrchestrator(
        planning_graph=planning_graph,
        tool_catalog=request.app.state.tool_registry.available_catalog(),
        task_runner=task_runner,
        audit=audit,
        handoff=publish_handoff,
    )
    result = await orchestrator.run(payload)
    execution_id = result.workflow_execution_id
    messages = [
        {
            "role": name,
            "status": output.status,
            "summary": output.summary,
        }
        for name, output in result.agent_outputs.items()
    ]
    record_agent_context(
        db,
        user,
        result.trace_id,
        payload.workflow_id,
        execution_id,
        messages,
        result.summary,
    )
    db.commit()
    return OrchestrationResponse(data=result)

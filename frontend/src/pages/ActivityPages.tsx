import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  Clock3,
  Play,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { Link, useParams } from "react-router-dom";
import {
  apiRequest,
  jsonBody,
  readWorkflowEvents,
  type Approval,
  type Page,
  type Schedule,
  type Workflow,
  type WorkflowEvent,
  type WorkflowExecution,
} from "../lib/api";
import { EmptyState, ErrorState, LoadingState, PageHeader, StatusPill } from "../components/UI";

type ActivityPage = "executions" | "execution-detail" | "approvals" | "schedules";

export default function ActivityPages({ page }: { page: ActivityPage }) {
  if (page === "execution-detail") return <ExecutionDetailPage />;
  if (page === "approvals") return <ApprovalsPage />;
  if (page === "schedules") return <SchedulesPage />;
  return <ExecutionsPage />;
}

interface ExecutionRow {
  execution: WorkflowExecution;
  workflow: Workflow;
}

function ExecutionsPage() {
  const [rows, setRows] = useState<ExecutionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [current, archived] = await Promise.all([
        apiRequest<Page<Workflow>>("/workflows?limit=100"),
        apiRequest<Page<Workflow>>("/workflows?archived=true&limit=100"),
      ]);
      const workflows = [...current.data, ...archived.data];
      const histories = await Promise.all(workflows.map(async (workflow) => {
        const result = await apiRequest<Page<WorkflowExecution>>(
          `/workflows/${workflow.id}/executions?limit=100`,
        );
        return result.data.map((execution) => ({ execution, workflow }));
      }));
      setRows(histories.flat().sort((a, b) => b.execution.created_at.localeCompare(a.execution.created_at)));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load executions.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <div className="page-content">
      <PageHeader eyebrow="RUN HISTORY" title="Executions" description="Inspect real workflow runs, their checkpoints, and outcomes." action={<button type="button" className="button button-secondary" onClick={() => void refresh()}><RefreshCw size={15} />Refresh</button>} />
      {error && <ErrorState message={error} retry={() => void refresh()} />}
      {loading ? <LoadingState label="Loading execution history..." /> : rows.length ? (
        <section className="panel execution-panel">
          <div className="execution-table">
            <div className="table-head execution-head"><span>Workflow</span><span>Execution</span><span>Status</span><span>Version</span><span>Started</span><span>Duration</span></div>
            {rows.map(({ execution, workflow }) => <Link className="table-row execution-row" key={execution.id} to={`/executions/${workflow.id}/${execution.id}`}>
              <span className="table-workflow"><span className="workflow-mini"><Play size={13} /></span><strong>{workflow.name}</strong></span>
              <span className="run-id">{execution.id.slice(0, 8)}...</span>
              <StatusPill status={execution.status} />
              <span>v{execution.workflow_version}</span>
              <span>{formatDate(execution.created_at)}</span>
              <span>{execution.active_duration_seconds.toFixed(1)}s</span>
            </Link>)}
          </div>
          <p className="data-footnote">Shows up to the latest 100 runs per workflow.</p>
        </section>
      ) : <EmptyState title="No workflow runs yet" description="Published workflows create execution records here when you run them or a schedule fires." href="/workflows" action="Browse workflows" />}
    </div>
  );
}

function ExecutionDetailPage() {
  const { workflowId = "", executionId = "" } = useParams();
  const [execution, setExecution] = useState<WorkflowExecution | null>(null);
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [streamStatus, setStreamStatus] = useState("connecting");
  const [clock, setClock] = useState(Date.now());
  const cursorRef = useRef("");
  const snapshotAtRef = useRef(Date.now());
  const executionStatusRef = useRef<WorkflowExecution["status"] | null>(null);

  const refresh = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError("");
    try {
      const [run, definition] = await Promise.all([
        apiRequest<{ data: WorkflowExecution }>(`/workflows/${workflowId}/executions/${executionId}`),
        apiRequest<{ data: Workflow }>(`/workflows/${workflowId}`),
      ]);
      setExecution(run.data);
      executionStatusRef.current = run.data.status;
      snapshotAtRef.current = Date.now();
      setWorkflow(definition.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load execution.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [executionId, workflowId]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    setEvents([]);
    cursorRef.current = "";
  }, [executionId]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!execution || !["queued", "running", "paused"].includes(execution.status)) {
      if (execution) setStreamStatus("complete");
      return;
    }

    const controller = new AbortController();
    let active = true;
    let retryDelay = 500;
    async function connect() {
      while (active && !controller.signal.aborted) {
        try {
          setStreamStatus(cursorRef.current ? "reconnecting" : "connecting");
          cursorRef.current = await readWorkflowEvents(
            executionId,
            cursorRef.current,
            (event) => {
              setEvents((current) => current.some((item) => item.id === event.id)
                ? current
                : [...current, event]);
              setStreamStatus("live");
              void refresh(true);
            },
            controller.signal,
          );
          if (!active) return;
          await refresh(true);
          if (!active) return;
          if (executionStatusRef.current && !["queued", "running", "paused"].includes(executionStatusRef.current)) {
            setStreamStatus("complete");
            return;
          }
          setStreamStatus("reconnecting");
        } catch (caught) {
          if (!active || controller.signal.aborted) return;
          if (caught instanceof Error && "status" in caught && [401, 403, 404].includes(Number(caught.status))) {
            setStreamStatus("disconnected");
            return;
          }
          setStreamStatus("reconnecting");
        }
        await new Promise((resolve) => window.setTimeout(resolve, retryDelay));
        retryDelay = Math.min(retryDelay * 2, 5000);
      }
    }
    void connect();
    return () => {
      active = false;
      controller.abort();
    };
  }, [execution?.status, executionId, refresh]);

  async function cancel() {
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ data: WorkflowExecution }>(`/workflows/${workflowId}/executions/${executionId}/cancel`, { method: "POST" });
      setExecution(result.data);
      executionStatusRef.current = result.data.status;
      snapshotAtRef.current = Date.now();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not cancel this execution.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="page-content"><LoadingState label="Loading live execution..." /></div>;
  const canCancel = execution && ["queued", "running", "paused"].includes(execution.status);
  const currentStep = execution?.steps.find((step) => ["running", "ready", "waiting_approval"].includes(step.status));
  const currentStepName = currentStep
    ? workflow?.steps.find((step) => step.id === currentStep.step_key)?.name ?? currentStep.step_key
    : execution?.status === "queued" ? "Waiting for worker" : "No active step";
  const approvalEvent = [...events].reverse().find((event) => (
    event.event_type === "approval.requested" || event.event_type === "workflow.resumed"
  ));
  const approvalStatus = execution?.error_code === "approval_rejected"
    ? "rejected"
    : approvalEvent?.event_type === "approval.requested"
      ? "pending"
      : approvalEvent?.status ?? "none";
  const duration = execution
    ? execution.active_duration_seconds + (
      execution.status === "running"
        ? Math.max(0, (clock - snapshotAtRef.current) / 1000)
        : 0
    )
    : 0;

  return (
    <div className="page-content">
      {workflow && execution && <>
        <Link to={`/workflows/${workflowId}`} className="back-link"><ArrowLeft size={15} />{workflow.name}</Link>
        <PageHeader eyebrow={`EXECUTION | VERSION ${execution.workflow_version}`} title="Live execution details" description={`Started ${formatDate(execution.created_at)} | ${execution.id}`} action={<div className="detail-actions"><span className={`event-connection connection-${streamStatus}`}><span />{streamStatus === "complete" ? "Complete" : streamStatus === "live" ? "Live" : streamStatus === "disconnected" ? "Disconnected" : "Reconnecting"}</span><StatusPill status={execution.status} />{canCancel && <button className="button button-danger" type="button" disabled={busy} onClick={() => void cancel()}>{busy ? "Cancelling..." : "Cancel execution"}</button>}<button className="button button-secondary" type="button" onClick={() => void refresh()}><RefreshCw size={15} />Refresh</button></div>} />
        {error && <ErrorState message={error} retry={() => void refresh()} />}
        <section className="execution-summary-grid">
          <div className="panel run-summary-card"><small>STATUS</small><StatusPill status={execution.status} /><p>{execution.error_message ?? (execution.status === "running" ? "The workflow is currently processing." : execution.status === "paused" ? "Waiting for a human approval." : execution.status === "completed" ? "All workflow steps completed." : "Execution status from the backend.")}</p></div>
          <div className="panel run-summary-card"><small>CURRENT STEP</small><strong className="current-step-value">{currentStepName}</strong><p>Approval: {approvalStatus}</p></div>
          <div className="panel run-summary-card"><small>ACTIVE DURATION</small><strong>{duration.toFixed(1)}<i>s</i></strong><p>Time spent in active execution.</p></div>
          <div className="panel run-summary-card"><small>TRIGGER DATA</small><pre>{JSON.stringify(execution.trigger_data, null, 2)}</pre></div>
        </section>
        <section className="panel timeline-panel">
          <div className="panel-heading"><div><h2>Step timeline</h2><p>Live updates from persisted workflow and agent events</p></div><span className="timeline-count">{execution.steps.length} steps</span></div>
          {execution.steps.length ? <div className="execution-timeline">
            {execution.steps.map((step, index) => {
              const definition = workflow.steps.find((item) => item.id === step.step_key);
              return <article className="timeline-row" key={step.step_key}>
                <div className={`timeline-marker marker-${step.status}`}><span>{index + 1}</span></div>
                <div className="timeline-content">
                  <div className="timeline-title"><div><strong>{definition?.name ?? step.step_key}</strong><small>{definition?.type ?? "step"}{definition?.tool ? ` | ${definition.tool}` : ""} | {step.attempt_count} attempt{step.attempt_count === 1 ? "" : "s"}</small></div><StatusPill status={step.status} /></div>
                  {step.error_message && <p className="timeline-error">{step.error_message}</p>}
                  {step.output_data !== null && step.output_data !== undefined && <details className="checkpoint-details"><summary>View step output</summary><pre>{JSON.stringify(step.output_data, null, 2)}</pre></details>}
                  <div className="timeline-times">{step.started_at && <span>Started {formatDate(step.started_at)}</span>}{step.completed_at && <span>Completed {formatDate(step.completed_at)}</span>}</div>
                </div>
              </article>;
            })}
          </div> : <EmptyState title="No step checkpoints" description="This execution has not persisted step details yet." />}
        </section>
        <section className="panel live-events-panel">
          <div className="panel-heading"><div><h2>Execution activity</h2><p>Ordered events from the workflow engine</p></div><span className="timeline-count">{events.length} events</span></div>
          {events.length ? <ol className="live-event-list">
            {events.map((event) => <li key={event.id}>
              <span className={`live-event-dot event-${event.event_type.split(".").pop()}`} />
              <div><strong>{eventLabel(event)}</strong><small>{event.step_id ? `Step ${event.step_id} | ` : ""}{event.agent_role ? `Agent ${event.agent_role} | ` : ""}{formatDate(event.created_at)}</small></div>
              {event.status && <StatusPill status={event.status} />}
            </li>)}
          </ol> : <EmptyState title="Waiting for workflow events" description="Persisted execution events will appear here as the engine advances." />}
        </section>
      </>}
      {error && !execution && <ErrorState message={error} retry={() => void refresh()} />}
    </div>
  );
}

function eventLabel(event: WorkflowEvent) {
  if (event.event_type === "agent.handoff") {
    return `${event.from_agent ?? "Agent"} handed off to ${event.to_agent ?? event.agent_role ?? "agent"}`;
  }
  if (event.event_type === "approval.requested") return "Approval requested";
  return event.event_type.replaceAll(".", " ");
}

function ApprovalsPage() {
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState("pending");
  const [offset, setOffset] = useState(0);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "100", offset: String(offset) });
      if (filter !== "all") params.set("status", filter);
      const result = await apiRequest<Page<Approval>>(`/approvals?${params}`);
      setApprovals(result.data);
      setTotal(result.pagination.total);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load approvals.");
    } finally {
      setLoading(false);
    }
  }, [filter, offset]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function resolve(approval: Approval, approved: boolean) {
    setBusy(approval.id);
    setError("");
    try {
      const action = approved ? "approve" : "reject";
      await apiRequest<Approval>(`/approvals/${approval.id}/${action}`, {
        method: "POST",
        body: jsonBody({ approved, reason: reasons[approval.id] || null }),
      });
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update approval.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page-content">
      <PageHeader eyebrow="HUMAN IN THE LOOP" title="Approval center" description="Review sensitive workflow actions before they continue." action={<div className="filter-tabs compact-tabs">{["pending", "all"].map((item) => <button key={item} type="button" className={`filter-tab${filter === item ? " selected" : ""}`} onClick={() => { setOffset(0); setFilter(item); }}>{item === "pending" ? "Pending" : "All requests"}</button>)}</div>} />
      {error && <ErrorState message={error} retry={() => void refresh()} />}
      {loading ? <LoadingState label="Loading approval requests..." /> : approvals.length ? (
        <div className="approval-cards">
          {approvals.map((approval) => <article key={approval.id} className="panel approval-card">
            <div className="approval-card-head"><span className="approval-icon"><ShieldCheck size={18} /></span><StatusPill status={approval.status} /><span className={`risk-chip risk-${approval.risk_classification}`}>{approval.risk_classification} risk</span></div>
            <h2>{approval.action_type.replaceAll("_", " ")}</h2>
            <p>{approval.reason || "This workflow step is waiting for your review."}</p>
            <dl className="approval-meta"><div><dt>Workflow</dt><dd><Link to={`/workflows/${approval.workflow_id}`}>View workflow<ArrowRight size={13} /></Link></dd></div><div><dt>Step</dt><dd>{approval.step_key}</dd></div><div><dt>Expires</dt><dd>{formatDate(approval.expires_at)}</dd></div></dl>
            {approval.status === "pending" && <><label className="field-label">Decision note (optional)<textarea value={reasons[approval.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [approval.id]: event.target.value }))} rows={2} maxLength={500} placeholder="Add context for this decision" /></label><div className="approval-actions"><button type="button" className="button button-secondary" disabled={busy === approval.id} onClick={() => void resolve(approval, false)}><X size={15} />Reject</button><button type="button" className="button button-primary" disabled={busy === approval.id} onClick={() => void resolve(approval, true)}><Check size={15} />Approve</button></div></>}
          </article>)}
        </div>
      ) : <EmptyState title={filter === "pending" ? "You're all caught up" : "No approval requests"} description={filter === "pending" ? "When a workflow pauses for your decision, it will appear here." : "Approval requests are created by workflow steps that require a human review."} />}
      {total > 100 && <div className="pagination-bar"><span>Showing {offset + 1} to {offset + approvals.length} of {total}</span><div><button type="button" className="button button-secondary" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - 100))}>Previous</button><button type="button" className="button button-secondary" disabled={offset + approvals.length >= total || loading} onClick={() => setOffset(offset + 100)}>Next</button></div></div>}
    </div>
  );
}

function SchedulesPage() {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [workflowId, setWorkflowId] = useState("");
  const [name, setName] = useState("");
  const [scheduleType, setScheduleType] = useState<Schedule["schedule_type"]>("interval");
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [interval, setInterval] = useState(3600);
  const [cron, setCron] = useState("0 9 * * 1-5");
  const [runAt, setRunAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const eligibleWorkflows = workflows.filter((workflow) => workflow.published_version !== null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [current, archived] = await Promise.all([
        apiRequest<Page<Workflow>>("/workflows?limit=100"),
        apiRequest<Page<Workflow>>("/workflows?archived=true&limit=100"),
      ]);
      const allWorkflows = [...current.data, ...archived.data];
      setWorkflows(allWorkflows);
      const schedulableWorkflows = current.data.filter((workflow) => workflow.published_version !== null);
      if (!schedulableWorkflows.some((workflow) => workflow.id === workflowId)) {
        setWorkflowId(schedulableWorkflows[0]?.id ?? "");
      }
      const responses = await Promise.all(allWorkflows.map((workflow) =>
        apiRequest<Page<Schedule>>(`/workflows/${workflow.id}/schedules?limit=100`).then((page) => page.data),
      ));
      setSchedules(responses.flat());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load workflow schedules.");
    } finally {
      setLoading(false);
    }
  }, [workflowId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function createSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const body: Record<string, unknown> = {
      name,
      schedule_type: scheduleType,
      timezone,
      enabled: true,
      trigger_data: {},
      ...(scheduleType === "interval" ? { interval_seconds: interval } : {}),
      ...(scheduleType === "cron" ? { cron_expression: cron } : {}),
      ...(scheduleType === "one_time" ? { run_at: new Date(runAt).toISOString() } : {}),
    };
    try {
      await apiRequest<Schedule>(`/workflows/${workflowId}/schedules`, { method: "POST", body: jsonBody(body) });
      setName("");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create schedule.");
    } finally {
      setBusy(false);
    }
  }

  async function changeSchedule(schedule: Schedule, action: "enable" | "disable" | "delete") {
    if (action === "delete" && !window.confirm(`Delete the schedule "${schedule.name}"?`)) return;
    setBusy(true);
    setError("");
    try {
      const method = action === "delete" ? "DELETE" : "POST";
      await apiRequest(`/schedules/${schedule.id}${action === "delete" ? "" : `/${action}`}`, { method });
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : `Could not ${action} schedule.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-content">
      <PageHeader eyebrow="AUTOMATION TIMING" title="Schedules" description="Set published workflows to run on a schedule. Times are calculated in your selected timezone." />
      {error && <ErrorState message={error} retry={() => void refresh()} />}
      <div className="schedule-layout">
        <section className="panel schedule-form-panel">
          <div className="panel-heading"><div><h2>Create a schedule</h2><p>Only published, active workflows can be scheduled.</p></div><CalendarClock size={17} className="muted-icon" /></div>
          {eligibleWorkflows.length ? <form className="form-stack" onSubmit={(event) => void createSchedule(event)}>
            <label className="field-label">Workflow<select value={workflowId} onChange={(event) => setWorkflowId(event.target.value)} required>{eligibleWorkflows.map((workflow) => <option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}</select></label>
            <label className="field-label">Schedule name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required placeholder="Weekday morning sync" /></label>
            <label className="field-label">Schedule type<select value={scheduleType} onChange={(event) => setScheduleType(event.target.value as Schedule["schedule_type"])}><option value="interval">Every interval</option><option value="cron">Cron expression</option><option value="one_time">One time</option></select></label>
            {scheduleType === "interval" && <label className="field-label">Interval in seconds<input type="number" min={1} max={31536000} value={interval} onChange={(event) => setInterval(Number(event.target.value))} required /></label>}
            {scheduleType === "cron" && <label className="field-label">Cron expression<input value={cron} onChange={(event) => setCron(event.target.value)} maxLength={120} required placeholder="0 9 * * 1-5" /></label>}
            {scheduleType === "one_time" && <label className="field-label">Run at<input type="datetime-local" value={runAt} onChange={(event) => setRunAt(event.target.value)} required /></label>}
            <label className="field-label">Timezone<input value={timezone} onChange={(event) => setTimezone(event.target.value)} maxLength={64} required /></label>
            <button type="submit" className="button button-primary button-wide" disabled={busy}>{busy ? "Creating..." : "Create schedule"}<ArrowRight size={15} /></button>
          </form> : <div className="config-tip"><ShieldCheck size={15} />Publish a workflow before creating a schedule.</div>}
        </section>
        <section className="panel schedules-list-panel">
          <div className="panel-heading"><div><h2>Your schedules</h2><p>{schedules.length} schedule{schedules.length === 1 ? "" : "s"} across published workflows</p></div><Clock3 size={17} className="muted-icon" /></div>
          {loading ? <LoadingState label="Loading schedules..." /> : schedules.length ? <div className="schedules-list">
            {schedules.map((schedule) => {
              const workflow = workflows.find((item) => item.id === schedule.workflow_id);
              return <article className="schedule-row" key={schedule.id}>
                <span className="schedule-icon"><CalendarClock size={17} /></span>
                <div className="schedule-copy"><strong>{schedule.name}</strong><small>{workflow?.name ?? "Workflow"} | {schedule.schedule_type.replace("_", " ")} | {schedule.timezone}</small><span className="next-run">{schedule.next_run_at ? `Next run ${formatDate(schedule.next_run_at)}` : schedule.status === "completed" ? "Schedule completed" : "No next run scheduled"}</span></div>
                <StatusPill status={schedule.status} />
                <div className="schedule-actions">{schedule.status === "enabled" ? <button className="button button-quiet" type="button" disabled={busy} onClick={() => void changeSchedule(schedule, "disable")}>Disable</button> : schedule.status === "disabled" ? <button className="button button-quiet" type="button" disabled={busy} onClick={() => void changeSchedule(schedule, "enable")}>Enable</button> : null}<button className="button button-quiet danger-quiet" type="button" disabled={busy} onClick={() => void changeSchedule(schedule, "delete")}>Delete</button></div>
              </article>;
            })}
          </div> : <EmptyState title="No schedules yet" description="Schedule a published workflow and TaskFlow will dispatch it at the right time." />}
        </section>
      </div>
    </div>
  );
}

const formatDate = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

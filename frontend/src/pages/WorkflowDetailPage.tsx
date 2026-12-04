import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Clock3,
  GitBranch,
  Play,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { apiRequest, jsonBody, type Page, type Workflow, type WorkflowExecution } from "../lib/api";
import { EmptyState, ErrorState, LoadingState, PageHeader, StatusPill } from "../components/UI";

interface Version {
  id: string;
  version: number;
  source_request: string | null;
  generation_provider: string | null;
  published_at: string | null;
  created_at: string;
}

export default function WorkflowDetailPage() {
  const { workflowId = "" } = useParams();
  const navigate = useNavigate();
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [executions, setExecutions] = useState<WorkflowExecution[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [triggerData, setTriggerData] = useState("{}");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [workflowResponse, executionResponse, versionResponse] = await Promise.all([
        apiRequest<{ data: Workflow }>(`/workflows/${workflowId}`),
        apiRequest<Page<WorkflowExecution>>(`/workflows/${workflowId}/executions?limit=20`),
        apiRequest<{ data: Version[] }>(`/workflows/${workflowId}/versions?limit=20`),
      ]);
      setWorkflow(workflowResponse.data);
      setExecutions(executionResponse.data);
      setVersions(versionResponse.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load workflow details.");
    } finally {
      setLoading(false);
    }
  }, [workflowId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function runWorkflow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workflow) return;
    setError("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(triggerData);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("Trigger data must be a JSON object.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Invalid JSON trigger data.");
      return;
    }
    setBusy(true);
    try {
      const response = await apiRequest<{ data: WorkflowExecution }>(`/workflows/${workflow.id}/executions`, {
        method: "POST",
        body: jsonBody({ trigger_data: parsed }),
      });
      navigate(`/executions/${workflow.id}/${response.data.id}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not start workflow.");
    } finally {
      setBusy(false);
    }
  }

  async function mutate(action: "publish" | "archive" | "duplicate") {
    if (!workflow) return;
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ data: Workflow }>(`/workflows/${workflow.id}/${action}`, {
        method: "POST",
        ...(action === "duplicate" ? { body: jsonBody({}) } : {}),
      });
      if (action === "duplicate") navigate(`/workflows/${result.data.id}`);
      else setWorkflow(result.data);
      if (action !== "duplicate") await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : `Could not ${action} workflow.`);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="page-content"><LoadingState label="Loading workflow..." /></div>;

  return (
    <div className="page-content">
      {workflow && (
        <>
          <Link to="/workflows" className="back-link"><ArrowLeft size={15} />All workflows</Link>
          <PageHeader
            eyebrow={`WORKFLOW | VERSION ${workflow.current_version}`}
            title={workflow.name}
            description={workflow.description || "No description provided."}
            action={<div className="detail-actions">
              <StatusPill status={workflow.is_published ? "published" : "draft"} />
              <Link to={`/workflows/${workflow.id}/builder`} className="button button-secondary"><GitBranch size={16} />Edit workflow</Link>
              {!workflow.is_published && <button className="button button-primary" type="button" disabled={busy} onClick={() => void mutate("publish")}>{busy ? "Publishing..." : "Publish"}<ArrowRight size={15} /></button>}
              <button className="button button-quiet" type="button" disabled={busy} onClick={() => void mutate("duplicate")}>Duplicate</button>
              <button className="button button-quiet" type="button" disabled={busy || Boolean(workflow.archived_at)} onClick={() => void mutate("archive")}>Archive</button>
            </div>}
          />
          {error && <ErrorState message={error} retry={() => void refresh()} />}
          <div className="detail-overview">
            <section className="panel detail-main">
              <div className="panel-heading"><div><h2>Workflow steps</h2><p>{workflow.steps.length} steps | {workflow.trigger.type} trigger</p></div><span className="trigger-chip"><Play size={13} />{workflow.trigger.type}</span></div>
              <div className="step-list">
                {workflow.steps.map((step, index) => (
                  <div className="detail-step" key={step.id}>
                    <span className="detail-step-number">{String(index + 1).padStart(2, "0")}</span>
                    <span className={`detail-step-icon step-${step.type}`}><GitBranch size={16} /></span>
                    <span className="detail-step-copy"><strong>{step.name}</strong><small>{step.type}{step.tool ? ` | ${step.tool}` : ""}{step.dependencies.length ? ` | after ${step.dependencies.join(", ")}` : ""}</small></span>
                    {step.approval.required && <span className="step-approval"><ShieldCheck size={14} />Approval</span>}
                    <span className="step-index">{step.id}</span>
                  </div>
                ))}
              </div>
              <Link to={`/workflows/${workflow.id}/builder`} className="add-step-link"><Plus size={15} />Open visual builder</Link>
            </section>
            <div className="detail-side">
              <section className="panel run-panel">
                <div className="panel-heading"><div><h2>Run workflow</h2><p>Start a real execution using the published version.</p></div><span className="run-icon"><Play size={16} /></span></div>
                {workflow.is_published ? (
                  <form onSubmit={runWorkflow}>
                    <label className="field-label">Trigger data (JSON)<textarea className="code-input" value={triggerData} onChange={(event) => setTriggerData(event.target.value)} rows={5} spellCheck={false} /></label>
                    <button className="button button-primary button-wide" disabled={busy}>{busy ? "Starting..." : "Start execution"}<ArrowRight size={15} /></button>
                  </form>
                ) : <div className="config-tip"><ShieldCheck size={15} />Publish this draft before it can run.</div>}
              </section>
              <section className="panel version-panel">
                <div className="panel-heading"><div><h2>Version history</h2><p>Immutable workflow snapshots</p></div><Clock3 size={16} className="muted-icon" /></div>
                {versions.map((version) => <div key={version.id} className="version-row"><span className="version-bullet" /><span><strong>Version {version.version}</strong><small>{version.source_request ? "AI-generated draft" : "Manual update"} | {new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(version.created_at))}</small></span><StatusPill status={version.published_at ? "published" : "draft"} /></div>)}
              </section>
            </div>
          </div>
          <section className="panel detail-executions">
            <div className="panel-heading"><div><h2>Recent executions</h2><p>Latest runs for this workflow</p></div><Link to="/executions" className="inline-link">All executions<ArrowRight size={15} /></Link></div>
            {executions.length ? <div className="execution-table">
              <div className="table-head"><span>Execution</span><span>Status</span><span>Version</span><span>Started</span><span>Duration</span></div>
              {executions.map((run) => <Link className="table-row" key={run.id} to={`/executions/${workflow.id}/${run.id}`}><span className="run-id">{run.id.slice(0, 8)}...</span><StatusPill status={run.status} /><span>v{run.workflow_version}</span><span>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(run.created_at))}</span><span>{run.active_duration_seconds.toFixed(1)}s</span></Link>)}
            </div> : <EmptyState title="No executions yet" description="Published runs will appear here with their checkpoints and outcomes." />}
          </section>
        </>
      )}
      {!workflow && !error && <EmptyState title="Workflow not found" description="It may have been archived or you may not have access." href="/workflows" action="Back to workflows" />}
    </div>
  );
}

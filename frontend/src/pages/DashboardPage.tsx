import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Layers3,
  Plus,
  Sparkles,
  Workflow as WorkflowIcon,
} from "lucide-react";
import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { apiRequest, type Approval, type Page, type Workflow, type WorkflowExecution } from "../lib/api";
import { EmptyState, ErrorState, LoadingState, PageHeader, StatusPill } from "../components/UI";

interface DashboardData {
  workflows: Workflow[];
  workflowTotal: number;
  activeTotal: number;
  pendingApprovalTotal: number;
  approvals: Approval[];
  executions: WorkflowExecution[];
}

async function loadDashboard(): Promise<DashboardData> {
  const [all, archived, active, approvals] = await Promise.all([
    apiRequest<Page<Workflow>>("/workflows?limit=100"),
    apiRequest<Page<Workflow>>("/workflows?archived=true&limit=100"),
    apiRequest<Page<Workflow>>("/workflows?limit=1&published=true"),
    apiRequest<Page<Approval>>("/approvals?status=pending&limit=100"),
  ]);
  const workflows = [...all.data, ...archived.data];
  const histories = await Promise.all(
    workflows.map((workflow) =>
      apiRequest<Page<WorkflowExecution>>(
        `/workflows/${workflow.id}/executions?limit=100`,
      ),
    ),
  );
  return {
    workflows,
    workflowTotal: all.pagination.total + archived.pagination.total,
    activeTotal: active.pagination.total,
    pendingApprovalTotal: approvals.pagination.total,
    approvals: approvals.data,
    executions: histories.flatMap((history) => history.data),
  };
}

const dateLabel = (value: string) =>
  new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setData(await loadDashboard());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load dashboard data.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void refresh(); }, []);

  const latestExecutions = useMemo(
    () => [...(data?.executions ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 7),
    [data],
  );
  const counts = useMemo(() => {
    const runs = data?.executions ?? [];
    return {
      running: runs.filter((run) => run.status === "running" || run.status === "queued").length,
      completed: runs.filter((run) => run.status === "completed").length,
      failed: runs.filter((run) => run.status === "failed").length,
    };
  }, [data]);

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="MONDAY, YOUR WAY"
        title="Good to see you."
        description="Here's what's happening across your workspace."
        action={<Link to="/workflows/new" className="button button-primary"><Plus size={16} />New workflow</Link>}
      />
      {error && <ErrorState message={error} retry={() => void refresh()} />}
      {loading && !data ? <LoadingState /> : data ? (
        <>
          <section className="welcome-panel">
            <div className="welcome-glow" />
            <div className="welcome-copy">
              <span className="welcome-kicker"><Sparkles className="sparkle" size={13} /> YOUR AUTOMATION STUDIO</span>
              <h2>Make room for work<br />that matters.</h2>
              <p>Describe a process. Let AI shape the first draft - you stay in control before anything runs.</p>
              <Link to="/create-with-ai" className="button button-light">Create with AI<ArrowRight size={16} /></Link>
            </div>
            <div className="welcome-visual" aria-hidden="true">
              <div className="flow-orbit orbit-a" />
              <div className="flow-orbit orbit-b" />
              <div className="flow-core"><Bot size={25} /></div>
              <div className="flow-node node-top"><WorkflowIcon size={16} /></div>
              <div className="flow-node node-right"><CheckCircle2 size={16} /></div>
              <div className="flow-node node-bottom"><Clock3 size={16} /></div>
              <span className="flow-line line-one" /><span className="flow-line line-two" /><span className="flow-line line-three" />
            </div>
          </section>

          <section className="stats-grid" aria-label="Workspace metrics">
            <MetricCard title="Total workflows" value={data.workflowTotal} icon={<Layers3 size={17} />} trend="Including archived" tone="blue" />
            <MetricCard title="Active workflows" value={data.activeTotal} icon={<WorkflowIcon size={17} />} trend="Published & ready" tone="cyan" />
            <MetricCard title="Running now" value={counts.running} icon={<Clock3 size={17} />} trend="Queued or in progress" tone="violet" />
            <MetricCard title="Completed runs" value={counts.completed} icon={<CheckCircle2 size={17} />} trend="Latest recorded runs" tone="green" />
            <MetricCard title="Failed runs" value={counts.failed} icon={<CircleAlert size={17} />} trend="Latest recorded runs" tone="rose" />
          </section>
          <section className="dashboard-columns">
            <div className="panel recent-panel">
              <div className="panel-heading">
                <div><h2>Recent activity</h2><p>Latest execution activity from your workflows</p></div>
                <Link to="/executions" className="inline-link">View all<ArrowRight size={15} /></Link>
              </div>
              {latestExecutions.length ? (
                <div className="activity-list">
                  {latestExecutions.map((run) => {
                    const workflow = data.workflows.find((item) => item.id === run.workflow_id);
                    return (
                      <Link key={run.id} to={`/executions/${run.workflow_id}/${run.id}`} className="activity-row">
                        <span className={`activity-glyph glyph-${run.status}`}><WorkflowIcon size={16} /></span>
                        <span className="activity-main"><strong>{workflow?.name ?? "Workflow execution"}</strong><small>Run v{run.workflow_version} | {dateLabel(run.created_at)}</small></span>
                        <StatusPill status={run.status} /><ArrowUpRight size={15} className="muted-icon" />
                      </Link>
                    );
                  })}
                </div>
              ) : <EmptyState title="A clean slate" description="Your workflow runs will show up here once you launch one." href="/workflows" action="Explore workflows" />}
              <p className="data-footnote">Run metrics use the latest 100 records per workflow, as exposed by the API.</p>
            </div>
            <div className="side-column">
              <div className="panel approvals-card">
                <div className="panel-heading"><div><h2>Needs your attention</h2><p>Pending approvals</p></div><span className="approval-count">{data.pendingApprovalTotal}</span></div>
                {data.approvals.length ? (
                  <>
                    {data.approvals.slice(0, 3).map((approval) => (
                      <Link key={approval.id} to="/approvals" className="approval-row">
                        <span className="approval-icon"><CircleAlert size={16} /></span>
                        <span><strong>{approval.action_type.replaceAll("_", " ")}</strong><small>{approval.risk_classification} risk</small></span>
                        <ArrowRight size={14} />
                      </Link>
                    ))}
                    <Link to="/approvals" className="button button-secondary button-wide">Review approvals<ArrowRight size={15} /></Link>
                  </>
                ) : <div className="quiet-empty"><CheckCircle2 size={19} /><span>Nothing waiting on you.</span></div>}
              </div>
              <div className="panel quick-panel">
                <div className="panel-heading"><div><h2>Quick start</h2><p>Jump back into your work</p></div></div>
                <Link className="quick-link" to="/workflows"><span className="quick-icon"><WorkflowIcon size={17} /></span><span><strong>Browse workflows</strong><small>Manage your automations</small></span><ArrowRight size={15} /></Link>
                <Link className="quick-link" to="/schedules"><span className="quick-icon quick-icon-cyan"><Clock3 size={17} /></span><span><strong>Manage schedules</strong><small>Set a workflow in motion</small></span><ArrowRight size={15} /></Link>
              </div>
            </div>
          </section>
        </>
      ) : <EmptyState title="Your dashboard is ready" description="Create your first workflow and bring your processes into one place." href="/create-with-ai" action="Create with AI" />}
    </div>
  );
}

function MetricCard({ title, value, icon, trend, tone }: { title: string; value: number; icon: ReactNode; trend: string; tone: string }) {
  const isFailureText = title === "Failed runs";
  return (
    <div className="metric-card">
      <div className="metric-top"><span className={`metric-icon metric-${tone}`}>{icon}</span><span className="metric-period">{title.includes("runs") ? "API SNAPSHOT" : "WORKSPACE"}</span></div>
      <strong className="metric-value">{value.toLocaleString()}</strong>
      <span className="metric-title">{title}</span>
      <span className={`metric-trend${isFailureText ? " trend-muted" : ""}`}>{isFailureText ? <ArrowDownRight size={14} /> : <ArrowUpRight size={14} />}{trend}</span>
    </div>
  );
}

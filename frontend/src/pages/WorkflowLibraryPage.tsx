import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Archive,
  ArrowUpRight,
  Copy,
  GitBranch,
  Plus,
  Search,
  Workflow as WorkflowIcon,
} from "lucide-react";
import { Link } from "react-router-dom";
import { apiRequest, jsonBody, type Page, type Workflow } from "../lib/api";
import { EmptyState, ErrorState, LoadingState, PageHeader, StatusPill } from "../components/UI";

type Filter = "all" | "published" | "drafts";

export default function WorkflowLibraryPage() {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<Filter>("all");
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "100", offset: String(offset) });
      if (query.trim()) params.set("search", query.trim());
      if (filter === "published") params.set("published", "true");
      if (filter === "drafts") params.set("published", "false");
      const response = await apiRequest<Page<Workflow>>(`/workflows?${params}`);
      setWorkflows(response.data);
      setTotal(response.pagination.total);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load workflows.");
    } finally {
      setLoading(false);
    }
  }, [filter, offset, query]);

  useEffect(() => { void refresh(); }, [refresh]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOffset(0);
    setQuery(search);
  }

  async function mutate(id: string, action: "publish" | "archive" | "duplicate") {
    setBusy(`${id}:${action}`);
    setError("");
    try {
      if (action === "duplicate") {
        await apiRequest(`/workflows/${id}/duplicate`, { method: "POST", body: jsonBody({}) });
      } else {
        await apiRequest(`/workflows/${id}/${action}`, { method: "POST" });
      }
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : `Could not ${action} workflow.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="YOUR AUTOMATIONS"
        title="Workflow library"
        description="Design, refine and publish the processes that power your work."
        action={<Link to="/workflows/new" className="button button-primary"><Plus size={16} />New workflow</Link>}
      />
      <div className="toolbar">
        <div className="filter-tabs" role="tablist" aria-label="Filter workflows">
          {(["all", "published", "drafts"] as const).map((value) => (
            <button type="button" key={value} role="tab" aria-selected={filter === value} className={`filter-tab${filter === value ? " selected" : ""}`} onClick={() => { setOffset(0); setFilter(value); }}>
              {value === "all" ? "All workflows" : value === "published" ? "Published" : "Drafts"}
            </button>
          ))}
        </div>
        <form className="search-form" onSubmit={submitSearch}>
          <Search size={16} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search workflows" placeholder="Search workflows..." maxLength={100} />
          <button type="submit" className="sr-only">Search</button>
        </form>
      </div>
      {error && <ErrorState message={error} retry={() => void refresh()} />}
      <div className="library-summary">{total} workflow{total === 1 ? "" : "s"} <span>|</span> Sorted by last updated</div>
      {loading ? <LoadingState label="Loading your workflows..." /> : workflows.length ? (
        <section className="workflow-grid" aria-label="Workflow list">
          {workflows.map((workflow) => (
            <article key={workflow.id} className="workflow-card">
              <div className="workflow-card-top">
                <span className="workflow-symbol"><WorkflowIcon size={19} /></span>
              </div>
              <div className="workflow-card-title">
                <Link to={`/workflows/${workflow.id}`}><h2>{workflow.name}</h2></Link>
                <StatusPill status={workflow.archived_at ? "archived" : workflow.is_published ? "published" : "draft"} />
              </div>
              <p className="workflow-description">{workflow.description || "No description yet. Add context to help your team understand this workflow."}</p>
              <div className="workflow-meta">
                <span><GitBranch size={14} />v{workflow.current_version}</span>
                <span>{workflow.steps.length} step{workflow.steps.length === 1 ? "" : "s"}</span>
                <span>Updated {new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(workflow.updated_at))}</span>
              </div>
              <div className="workflow-card-actions">
                <Link to={`/workflows/${workflow.id}`} className="button button-secondary">Open workflow<ArrowUpRight size={14} /></Link>
                <Link to={`/workflows/${workflow.id}/builder`} className="button button-quiet" aria-label={`Edit ${workflow.name}`}><GitBranch size={15} /></Link>
                <button className="button button-quiet" type="button" disabled={busy !== null} onClick={() => void mutate(workflow.id, "duplicate")} aria-label={`Duplicate ${workflow.name}`} title="Duplicate"><Copy size={15} /></button>
                {!workflow.is_published && <button className="button button-quiet publish-quick" type="button" disabled={busy !== null} onClick={() => void mutate(workflow.id, "publish")}>{busy === `${workflow.id}:publish` ? "..." : "Publish"}</button>}
                <button className="button button-quiet" type="button" disabled={busy !== null} onClick={() => void mutate(workflow.id, "archive")} aria-label={`Archive ${workflow.name}`} title="Archive"><Archive size={15} /></button>
              </div>
            </article>
          ))}
        </section>
      ) : <EmptyState title={query || filter !== "all" ? "No matching workflows" : "Your library is waiting"} description={query || filter !== "all" ? "Try another search or change the selected filter." : "Create a workflow from scratch or start with an AI-generated draft."} href={query || filter !== "all" ? undefined : "/create-with-ai"} action="Create with AI" />}
      {total > 100 && <div className="pagination-bar"><span>Showing {offset + 1} to {offset + workflows.length} of {total}</span><div><button type="button" className="button button-secondary" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - 100))}>Previous</button><button type="button" className="button button-secondary" disabled={offset + workflows.length >= total || loading} onClick={() => setOffset(offset + 100)}>Next</button></div></div>}
    </div>
  );
}

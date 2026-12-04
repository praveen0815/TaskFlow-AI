import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  Check,
  Clock3,
  KeyRound,
  Plug,
  ShieldCheck,
  UserRound,
  Workflow,
} from "lucide-react";
import { apiRequest, jsonBody, type Tool, type User } from "../lib/api";
import { useAuth } from "../App";
import { EmptyState, ErrorState, LoadingState, PageHeader, StatusPill } from "../components/UI";

type SettingsPage = "integrations" | "profile";

export default function SettingsPages({ page }: { page: SettingsPage }) {
  return page === "integrations" ? <IntegrationsPage /> : <ProfilePage />;
}

function IntegrationsPage() {
  const [tools, setTools] = useState<Tool[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await apiRequest<{ data: Tool[] }>("/tools");
      setTools(response.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the integration catalog.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  const available = tools.filter((tool) => tool.availability_status === "available");
  const unavailable = tools.filter((tool) => tool.availability_status === "unavailable");

  return (
    <div className="page-content">
      <PageHeader eyebrow="CONNECTED CAPABILITIES" title="Integrations" description="Review the tools your workflows can use. External connectors remain unavailable until a provider is configured." />
      {error && <ErrorState message={error} retry={() => void refresh()} />}
      <section className="integration-callout"><span><ShieldCheck size={19} /></span><div><strong>Safe by default</strong><p>Only tools marked available can be selected in workflows. Unavailable connectors cannot make external requests or send messages.</p></div><StatusPill status="verified" /></section>
      {loading ? <LoadingState label="Loading available tools..." /> : <>
        <div className="integration-section-heading"><div><h2>Available tools</h2><p>{available.length} registered tool{available.length === 1 ? "" : "s"} ready for workflows</p></div><span className="integration-count">{available.length}</span></div>
        {available.length ? <div className="integration-grid">{available.map((tool) => <ToolCard key={tool.name} tool={tool} />)}</div> : <EmptyState title="No tools available" description="The registry currently has no available tools." />}
        <div className="integration-section-heading unavailable-heading"><div><h2>Not connected</h2><p>These providers are declared but unavailable in this deployment.</p></div><span className="integration-count muted-count">{unavailable.length}</span></div>
        {unavailable.length ? <div className="integration-grid">{unavailable.map((tool) => <ToolCard key={tool.name} tool={tool} />)}</div> : <div className="quiet-empty"><Check size={18} /><span>No unavailable connectors.</span></div>}
        <div className="integration-info"><Plug size={16} /><span>Connection management is not exposed by the current backend API. No connect or configure action is shown unless the server supports it.</span></div>
      </>}
    </div>
  );
}

function ToolCard({ tool }: { tool: Tool }) {
  const active = tool.availability_status === "available";
  return (
    <article className={`panel integration-card${active ? "" : " integration-disabled"}`}>
      <div className="integration-card-top"><span className={`integration-icon${active ? " integration-icon-active" : ""}`}><Plug size={17} /></span><StatusPill status={active ? "available" : "unavailable"} /></div>
      <h3>{tool.name.replaceAll(".", " ").replaceAll("_", " ")}</h3>
      <p>{tool.description}</p>
      <div className="tool-meta"><span><KeyRound size={13} />{tool.risk_classification} risk</span><span><Clock3 size={13} />{tool.timeout_seconds}s timeout</span></div>
      <div className="tool-permissions">{tool.permissions.map((permission) => <span key={permission}>{permission}</span>)}</div>
      <details className="tool-schema"><summary>View input schema<ArrowUpRight size={13} /></summary><pre>{JSON.stringify(tool.input_schema, null, 2)}</pre></details>
    </article>
  );
}

function ProfilePage() {
  const { user, updateUser } = useAuth();
  const [profile, setProfile] = useState<User | null>(null);
  const [displayName, setDisplayName] = useState(user?.display_name ?? "");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<{ data: User }>("/users/me");
      setProfile(result.data);
      setDisplayName(result.data.display_name);
      updateUser(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load your profile.");
    } finally {
      setLoading(false);
    }
  }, [updateUser]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const result = await apiRequest<{ data: User }>("/users/me", {
        method: "PATCH",
        body: jsonBody({ display_name: displayName }),
      });
      setProfile(result.data);
      updateUser(result.data);
      setSuccess("Your profile has been updated.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save your profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page-content">
      <PageHeader eyebrow="PERSONAL WORKSPACE" title="Profile & settings" description="Manage the account information used across your TaskFlow workspace." />
      {error && <ErrorState message={error} retry={() => void refresh()} />}
      {loading ? <LoadingState label="Loading profile..." /> : profile ? <div className="profile-layout">
        <section className="panel profile-form-panel">
          <div className="profile-card-top"><span className="profile-large-avatar"><UserRound size={26} /></span><div><h2>Personal details</h2><p>Update your name and review your account email.</p></div></div>
          <form className="form-stack" onSubmit={(event) => void save(event)}>
            <label className="field-label">Display name<input value={displayName} onChange={(event) => setDisplayName(event.target.value)} minLength={1} maxLength={100} required /></label>
            <label className="field-label">Email address<input value={profile.email} readOnly aria-describedby="email-help" /></label>
            <small id="email-help" className="field-help">Email changes aren't supported by the current account API.</small>
            {success && <p className="success-message" role="status"><Check size={15} />{success}</p>}
            <div className="profile-form-actions"><button type="submit" className="button button-primary" disabled={saving || displayName.trim() === profile.display_name}>{saving ? "Saving..." : "Save changes"}<Check size={15} /></button></div>
          </form>
        </section>
        <aside className="profile-side">
          <section className="panel account-panel"><div className="panel-heading"><div><h2>Account</h2><p>Your TaskFlow identity</p></div><UserRound size={16} className="muted-icon" /></div><div className="account-info"><span>Account ID</span><code>{profile.id}</code></div><div className="account-info"><span>Member since</span><strong>{new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(new Date(profile.created_at))}</strong></div><div className="account-info"><span>Workspace</span><strong>Personal workspace</strong></div></section>
          <section className="panel session-panel"><span className="session-icon"><ShieldCheck size={17} /></span><div><h3>Secure sessions</h3><p>Your session is authenticated using a short-lived access token and an HttpOnly refresh cookie.</p></div></section>
          <section className="panel session-panel"><span className="session-icon"><Workflow size={17} /></span><div><h3>Workflow preferences</h3><p>Runs and schedules use the settings defined on each individual workflow.</p></div></section>
        </aside>
      </div> : null}
    </div>
  );
}

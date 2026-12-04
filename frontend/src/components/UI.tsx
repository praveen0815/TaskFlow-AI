import { AlertCircle, ArrowRight, LoaderCircle, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export function PageHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {action && <div className="heading-action">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = "Loading workspace..." }: { label?: string }) {
  return <div className="state-card" role="status"><LoaderCircle className="spin" size={20} />{label}</div>;
}

export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="alert alert-error" role="alert">
      <AlertCircle size={18} />
      <span>{message}</span>
      {retry && <button className="text-button" type="button" onClick={retry}>Try again</button>}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  href,
  action = "Create a workflow",
}: {
  title: string;
  description: string;
  href?: string;
  action?: string;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><Sparkles size={18} /></span>
      <h3>{title}</h3>
      <p>{description}</p>
      {href && <Link className="button button-secondary" to={href}>{action}<ArrowRight size={15} /></Link>}
    </div>
  );
}

export function StatusPill({ status }: { status: string }) {
  const tone =
    status === "completed" || status === "succeeded" || status === "approved" || status === "enabled"
      ? "success"
      : status === "running" || status === "queued" || status === "retrying" || status === "pending" || status === "paused"
        ? "warning"
        : status === "failed" || status === "rejected" || status === "cancelled" || status === "disabled"
          ? "danger"
          : "neutral";
  return <span className={`status-pill status-${tone}`}><i />{status.replaceAll("_", " ")}</span>;
}

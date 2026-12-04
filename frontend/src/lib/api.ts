const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

export interface User {
  id: string;
  email: string;
  display_name: string;
  created_at: string;
  updated_at: string;
}

export interface HealthResponse {
  status: "ok";
}

export interface Page<T> {
  data: T[];
  pagination: { limit: number; offset: number; total: number };
}

export type TriggerType = "manual" | "schedule" | "webhook" | "event";
export type StepType = "action" | "condition" | "approval" | "delay" | "notification";

export interface WorkflowStep {
  id: string;
  name: string;
  type: StepType;
  tool?: string | null;
  inputs: Record<string, unknown>;
  dependencies: string[];
  branches: { condition: string; target_step_id: string }[];
  on_failure_step_id?: string | null;
  timeout_seconds: number;
  retry: { max_attempts: number; backoff_seconds: number };
  approval: { required: boolean; reason?: string | null };
}

export interface WorkflowDefinition {
  name: string;
  description?: string | null;
  trigger: { type: TriggerType; config: Record<string, unknown> };
  steps: WorkflowStep[];
  metadata: Record<string, unknown>;
}

export interface Workflow extends WorkflowDefinition {
  id: string;
  current_version: number;
  published_version: number | null;
  is_published: boolean;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkflowExecution {
  id: string;
  workflow_id: string;
  workflow_version_id: string;
  workflow_version: number;
  status: "queued" | "running" | "paused" | "completed" | "failed" | "cancelled";
  trigger_data: Record<string, unknown>;
  checkpoint_data: Record<string, unknown>;
  error_code: string | null;
  error_message: string | null;
  active_duration_seconds: number;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  steps: {
    step_key: string;
    step_order: number;
    status:
      | "pending"
      | "ready"
      | "running"
      | "waiting_approval"
      | "completed"
      | "failed"
      | "skipped"
      | "cancelled";
    attempt_count: number;
    input_data: Record<string, unknown> | null;
    output_data: unknown;
    error_code: string | null;
    error_message: string | null;
    started_at: string | null;
    completed_at: string | null;
  }[];
}

export interface Approval {
  id: string;
  workflow_id: string;
  workflow_execution_id: string;
  step_key: string;
  action_type: string;
  risk_classification: "read-only" | "low" | "moderate" | "high" | "restricted";
  status: "pending" | "approved" | "rejected" | "expired" | "cancelled";
  reason: string | null;
  details: Record<string, unknown>;
  expires_at: string;
  resolved_at: string | null;
  created_at: string;
}

export interface Schedule {
  id: string;
  workflow_id: string;
  name: string;
  schedule_type: "one_time" | "cron" | "interval";
  timezone: string;
  cron_expression: string | null;
  interval_seconds: number | null;
  run_at: string | null;
  trigger_data: Record<string, unknown>;
  enabled: boolean;
  status: "enabled" | "disabled" | "completed";
  next_run_at: string | null;
  last_run_at: string | null;
  last_execution_id: string | null;
  end_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Tool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  output_schema: Record<string, unknown>;
  version: string;
  permissions: string[];
  risk_classification: Approval["risk_classification"];
  timeout_seconds: number;
  availability_status: "available" | "unavailable";
}

export interface PlanningResult {
  workflow: Workflow;
  intent_summary: string;
  rationale: string;
  assumptions: string[];
  dependency_order: string[];
  provider: string;
}

let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
  if (response.status === 204) return undefined as T;
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const body = payload as
      | { error?: { message?: string }; detail?: string }
      | null;
    throw new ApiError(
      body?.error?.message ?? body?.detail ?? `Request failed (${response.status}).`,
      response.status,
    );
  }
  return payload as T;
}

export const jsonBody = (value: unknown) => JSON.stringify(value);

export async function getApiHealth(): Promise<HealthResponse> {
  const response = await apiRequest<{ status: string }>("/health/live");
  if (response.status !== "ok") {
    throw new ApiError("API health response has an unexpected shape.", 502);
  }
  return { status: "ok" };
}

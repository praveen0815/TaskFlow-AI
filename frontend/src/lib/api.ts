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

export type WorkflowEventType =
  | "workflow.created"
  | "workflow.published"
  | "execution.queued"
  | "execution.started"
  | "step.started"
  | "step.completed"
  | "step.failed"
  | "agent.handoff"
  | "approval.requested"
  | "workflow.paused"
  | "workflow.resumed"
  | "workflow.completed"
  | "workflow.failed"
  | "workflow.cancelled";

export interface WorkflowEvent {
  id: number;
  event_type: WorkflowEventType;
  workflow_id: string;
  execution_id: string | null;
  correlation_id: string | null;
  status: string | null;
  step_id: string | null;
  agent_execution_id: string | null;
  agent_role: string | null;
  from_agent: string | null;
  to_agent: string | null;
  approval_id: string | null;
  error_code: string | null;
  created_at: string;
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

export async function readWorkflowEvents(
  executionId: string,
  lastEventId: string,
  onEvent: (event: WorkflowEvent) => void,
  signal: AbortSignal,
): Promise<string> {
  const headers = new Headers({ Accept: "text/event-stream" });
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  if (lastEventId) headers.set("Last-Event-ID", lastEventId);

  const response = await fetch(
    `${apiBaseUrl}/events/stream?execution_id=${encodeURIComponent(executionId)}`,
    { headers, credentials: "include", signal },
  );
  if (!response.ok) {
    throw new ApiError("Live execution updates could not be opened.", response.status);
  }
  if (!response.body) {
    throw new ApiError("Live execution updates returned no stream.", response.status);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let cursor = lastEventId;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let frameEnd = buffer.indexOf("\n\n");
      while (frameEnd !== -1) {
        const frame = buffer.slice(0, frameEnd);
        buffer = buffer.slice(frameEnd + 2);
        let frameId = "";
        const data: string[] = [];
        for (const line of frame.split(/\r?\n/)) {
          if (line.startsWith("id:")) frameId = line.slice(3).trim();
          else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
        }
        if (data.length) {
          const event = JSON.parse(data.join("\n")) as WorkflowEvent;
          if (frameId) cursor = frameId;
          onEvent(event);
        }
        frameEnd = buffer.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
  return cursor;
}

export const jsonBody = (value: unknown) => JSON.stringify(value);

export async function getApiHealth(): Promise<HealthResponse> {
  const response = await apiRequest<{ status: string }>("/health/live");
  if (response.status !== "ok") {
    throw new ApiError("API health response has an unexpected shape.", 502);
  }
  return { status: "ok" };
}

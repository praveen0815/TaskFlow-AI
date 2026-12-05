import type { Page, Route } from "@playwright/test";

export const testUser = {
  id: "user-1",
  email: "tester@example.com",
  display_name: "Test User",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

export const testWorkflow = {
  id: "workflow-1",
  name: "Support workflow",
  description: "Classify and review support tickets.",
  trigger: { type: "manual", config: {} },
  steps: [
    {
      id: "calculate",
      name: "Calculate total",
      type: "action",
      tool: "calculator.evaluate",
      inputs: { expression: "2 + 3" },
      dependencies: [],
      branches: [],
      timeout_seconds: 60,
      retry: { max_attempts: 1, backoff_seconds: 0 },
      approval: { required: false },
    },
  ],
  metadata: {},
  current_version: 1,
  published_version: 1,
  is_published: true,
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

export const testExecution = {
  id: "execution-1",
  workflow_id: testWorkflow.id,
  workflow_version_id: "version-1",
  workflow_version: 1,
  status: "running",
  trigger_data: { source: "browser-test" },
  checkpoint_data: {},
  error_code: null,
  error_message: null,
  active_duration_seconds: 4,
  started_at: "2026-01-01T00:00:00Z",
  completed_at: null,
  created_at: "2026-01-01T00:00:00Z",
  steps: [
    {
      step_key: "calculate",
      step_order: 0,
      status: "running",
      attempt_count: 1,
      input_data: null,
      output_data: null,
      error_code: null,
      error_message: null,
      started_at: "2026-01-01T00:00:00Z",
      completed_at: null,
    },
  ],
};

export const testTool = {
  name: "calculator.evaluate",
  description: "Evaluate bounded arithmetic.",
  input_schema: {
    type: "object",
    required: ["expression"],
    properties: { expression: { type: "string" } },
    additionalProperties: false,
  },
  output_schema: { type: "object" },
  version: "1.0.0",
  permissions: ["tool:calculator.evaluate"],
  risk_classification: "low",
  timeout_seconds: 5,
  availability_status: "available",
};

export async function fulfillJson(
  route: Route,
  payload: unknown,
  status = 200,
) {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(payload),
  });
}

export async function installAuthenticatedApi(
  page: Page,
  handler: (route: Route, pathname: string, search: URLSearchParams) => Promise<void>,
) {
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname.replace("/api/v1", "");
    if (pathname === "/auth/refresh") {
      await fulfillJson(route, { data: { access_token: "mock-access-token", user: testUser } });
      return;
    }
    if (pathname === "/health/live") {
      await fulfillJson(route, { status: "ok" });
      return;
    }
    await handler(route, pathname, url.searchParams);
  });
}

export const emptyPage = (data: unknown[] = []) => ({
  data,
  pagination: { limit: 100, offset: 0, total: data.length },
});

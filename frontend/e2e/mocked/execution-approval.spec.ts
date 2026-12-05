import { expect, test } from "@playwright/test";
import {
  emptyPage,
  fulfillJson,
  installAuthenticatedApi,
  testExecution,
  testUser,
  testWorkflow,
} from "./fixtures";

test("shows live execution updates in the timeline", async ({ page }) => {
  let snapshots = 0;
  await installAuthenticatedApi(page, async (route, path) => {
    if (path === `/workflows/${testWorkflow.id}/executions/${testExecution.id}`) {
      snapshots += 1;
      await fulfillJson(route, {
        data: snapshots <= 2
          ? testExecution
          : {
              ...testExecution,
              status: "completed",
              active_duration_seconds: 5,
              steps: [
                {
                  ...testExecution.steps[0],
                  status: "completed",
                  output_data: { expression: "2 + 3", value: 5 },
                },
              ],
            },
      });
    } else if (path === `/workflows/${testWorkflow.id}`) {
      await fulfillJson(route, { data: testWorkflow });
    } else if (path === `/events/stream`) {
      const event = {
        id: 21,
        event_type: "step.completed",
        workflow_id: testWorkflow.id,
        execution_id: testExecution.id,
        correlation_id: null,
        status: "completed",
        step_id: "calculate",
        agent_execution_id: null,
        agent_role: null,
        from_agent: null,
        to_agent: null,
        approval_id: null,
        error_code: null,
        created_at: "2026-01-01T00:00:05Z",
      };
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: `id: 21\nevent: step.completed\ndata: ${JSON.stringify(event)}\n\n`,
      });
    } else {
      await fulfillJson(route, emptyPage());
    }
  });

  await page.goto(`/executions/${testWorkflow.id}/${testExecution.id}`);

  await expect(page.getByRole("heading", { name: "Live execution details" })).toBeVisible();
  await expect(page.locator(".timeline-content").getByText("Calculate total")).toBeVisible();
  await expect(page.getByText("step completed", { exact: true })).toBeVisible();
  await expect(page.getByText("completed", { exact: true }).first()).toBeVisible();
});

test("approve a pending action and refresh approval status", async ({ page }) => {
  let approved = false;
  const approval = {
    id: "approval-1",
    workflow_id: testWorkflow.id,
    workflow_execution_id: testExecution.id,
    step_key: "send_response",
    action_type: "notification_draft",
    risk_classification: "moderate",
    status: "pending",
    reason: "Review the drafted response.",
    details: {},
    expires_at: "2026-01-02T00:00:00Z",
    resolved_at: null,
    created_at: "2026-01-01T00:00:00Z",
  };
  await installAuthenticatedApi(page, async (route, path) => {
    if (path === "/approvals") {
      await fulfillJson(route, emptyPage(approved ? [] : [approval]));
    } else if (path === `/approvals/${approval.id}/approve`) {
      approved = true;
      expect(route.request().postDataJSON()).toMatchObject({
        approved: true,
        reason: null,
      });
      await fulfillJson(route, { data: { ...approval, status: "approved" } });
    } else {
      await fulfillJson(route, {});
    }
  });

  await page.goto("/approvals");
  await expect(page.getByText("Review the drafted response.")).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();

  await expect(page.getByText("You're all caught up")).toBeVisible();
  expect(approved).toBe(true);
});

test("surfaces API errors when approval actions fail", async ({ page }) => {
  const approval = {
    id: "approval-2",
    workflow_id: testWorkflow.id,
    workflow_execution_id: testExecution.id,
    step_key: "send_response",
    action_type: "notification_draft",
    risk_classification: "moderate",
    status: "pending",
    reason: "Review the drafted response.",
    details: {},
    expires_at: "2026-01-02T00:00:00Z",
    resolved_at: null,
    created_at: "2026-01-01T00:00:00Z",
  };
  await installAuthenticatedApi(page, async (route, path) => {
    if (path === "/approvals") {
      await fulfillJson(route, emptyPage([approval]));
    } else if (path === `/approvals/${approval.id}/reject`) {
      await fulfillJson(route, { error: { message: "Approval service unavailable." } }, 503);
    } else {
      await fulfillJson(route, emptyPage());
    }
  });

  await page.goto("/approvals");
  await page.getByRole("button", { name: "Reject" }).click();

  await expect(page.getByRole("alert")).toContainText("Approval service unavailable.");
});

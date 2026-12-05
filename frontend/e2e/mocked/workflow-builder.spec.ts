import { expect, test } from "@playwright/test";
import {
  fulfillJson,
  installAuthenticatedApi,
  testTool,
  testWorkflow,
} from "./fixtures";

test("create and publish a workflow with the visual builder", async ({ page }) => {
  let savedDefinition: Record<string, unknown> | null = null;
  await installAuthenticatedApi(page, async (route, path) => {
    if (path === "/tools") {
      await fulfillJson(route, { data: [testTool] });
    } else if (path === "/workflows" && route.request().method() === "POST") {
      savedDefinition = route.request().postDataJSON() as Record<string, unknown>;
      await fulfillJson(route, {
        data: {
          ...testWorkflow,
          ...savedDefinition,
          id: testWorkflow.id,
          current_version: 1,
          published_version: null,
          is_published: false,
        },
      });
    } else if (path === `/workflows/${testWorkflow.id}/publish`) {
      await fulfillJson(route, {
        data: { ...testWorkflow, published_version: 1, is_published: true },
      });
    } else {
      await fulfillJson(route, {});
    }
  });

  await page.goto("/workflows/new");
  await page.getByLabel("Workflow name").fill("Browser-created workflow");
  await page.getByRole("button", { name: /^Action/ }).click();
  await page.getByLabel("Step name").fill("Calculate score");
  await page.getByRole("combobox", { name: "Tool" }).selectOption("calculator.evaluate");
  await page.getByLabel("Inputs (JSON)").fill('{"expression":"2 + 3"}');
  await page.getByRole("button", { name: "Save draft" }).click();

  await expect(page).toHaveURL(/\/workflows\/workflow-1\/builder$/);
  await expect(page.getByText("Saved")).toBeVisible();
  expect(savedDefinition).toMatchObject({
    name: "Browser-created workflow",
    steps: [
      expect.objectContaining({
        name: "Calculate score",
        tool: "calculator.evaluate",
        inputs: { expression: "2 + 3" },
      }),
    ],
  });

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText(/Published version 1 stays immutable/)).toBeVisible();
});

test("generate a natural-language draft and present it for review", async ({ page }) => {
  await installAuthenticatedApi(page, async (route, path) => {
    if (path === "/tools") {
      await fulfillJson(route, { data: [testTool] });
    } else if (path === "/workflows/plan") {
      await fulfillJson(route, {
        data: {
          workflow: { ...testWorkflow, is_published: false, published_version: null },
          intent_summary: "Classify and review incoming support tickets.",
          rationale: "The draft uses a safe calculator tool and pauses for review.",
          assumptions: ["The trigger supplies the support ticket."],
          dependency_order: ["calculate"],
          provider: "test-mock",
        },
      });
    } else {
      await fulfillJson(route, {});
    }
  });

  await page.goto("/create-with-ai");
  await page.getByLabel("Describe your workflow").fill(
    "When a support ticket arrives, classify it and ask for approval before closing.",
  );
  await page.getByRole("button", { name: "Generate draft" }).click();

  await expect(page.getByText("GENERATED DRAFT")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Support workflow" })).toBeVisible();
  await expect(page.getByText("The trigger supplies the support ticket.")).toBeVisible();
  await expect(page.getByRole("link", { name: /Review in visual builder/ })).toHaveAttribute(
    "href",
    "/workflows/workflow-1/builder",
  );
});

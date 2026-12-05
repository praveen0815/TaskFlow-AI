import { expect, test } from "@playwright/test";
import {
  emptyPage,
  fulfillJson,
  testExecution,
  testUser,
  testWorkflow,
} from "./fixtures";

test("register, log in, and view the dashboard with owner data", async ({ page }) => {
  let registered = false;
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api/v1", "");
    if (path === "/auth/refresh") {
      await fulfillJson(route, { error: { message: "Authentication is required." } }, 401);
    } else if (path === "/auth/register" || path === "/auth/login") {
      registered = true;
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (path === "/auth/register") {
        expect(body).toMatchObject({
          email: "tester@example.com",
          display_name: "Test User",
        });
      }
      await fulfillJson(route, {
        data: { access_token: "mock-access-token", user: testUser },
      });
    } else if (path === "/auth/logout") {
      await fulfillJson(route, { data: { message: "Logged out." } });
    } else if (path === "/health/live") {
      await fulfillJson(route, { status: "ok" });
    } else if (path === "/workflows") {
      const workflows = url.searchParams.get("archived") === "true"
        ? []
        : url.searchParams.get("published") === "true" ? [testWorkflow] : [testWorkflow];
      await fulfillJson(route, {
        data: workflows,
        pagination: { limit: 100, offset: 0, total: workflows.length },
      });
    } else if (path === `/workflows/${testWorkflow.id}/executions`) {
      await fulfillJson(route, emptyPage([testExecution]));
    } else if (path === "/approvals") {
      await fulfillJson(route, emptyPage());
    } else {
      await fulfillJson(route, { error: { message: `Unhandled mock: ${path}` } }, 500);
    }
  });

  await page.goto("/register");
  await page.getByLabel("Full name").fill("Test User");
  await page.getByLabel("Work email").fill("tester@example.com");
  await page.getByLabel("Password").fill("test-password-123");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByRole("heading", { name: "Good to see you." })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toContainText("Workflows");
  await expect(page.getByText("Support workflow")).toBeVisible();
  expect(registered).toBe(true);

  await page.getByRole("button", { name: /Test User/ }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Work email").fill("tester@example.com");
  await page.getByLabel("Password").fill("test-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Good to see you." })).toBeVisible();
});

test("shows authentication errors instead of failing silently", async ({ page }) => {
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
    if (path === "/auth/refresh") {
      await fulfillJson(route, { error: { message: "Authentication is required." } }, 401);
    } else if (path === "/auth/login") {
      await fulfillJson(route, { error: { message: "Invalid email or password." } }, 401);
    } else {
      await fulfillJson(route, {}, 200);
    }
  });

  await page.goto("/login");
  await page.getByLabel("Work email").fill("tester@example.com");
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByRole("alert")).toHaveText("Invalid email or password.");
  await expect(page).toHaveURL(/\/login$/);
});

test("restores a logged-in session and displays dashboard metrics", async ({ page }) => {
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api/v1", "");
    if (path === "/auth/refresh") {
      await fulfillJson(route, { data: { access_token: "active-token", user: testUser } });
    } else if (path === "/health/live") {
      await fulfillJson(route, { status: "ok" });
    } else if (path === "/workflows") {
      const archived = url.searchParams.get("archived") === "true";
      const published = url.searchParams.get("published") === "true";
      const data = archived ? [] : [testWorkflow];
      await fulfillJson(route, {
        data,
        pagination: { limit: 100, offset: 0, total: published ? 1 : data.length },
      });
    } else if (path === `/workflows/${testWorkflow.id}/executions`) {
      await fulfillJson(route, emptyPage([testExecution]));
    } else if (path === "/approvals") {
      await fulfillJson(route, emptyPage());
    } else {
      await fulfillJson(route, {});
    }
  });

  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Good to see you." })).toBeVisible();
  await expect(page.getByText("Running now")).toBeVisible();
  await expect(page.getByText("Completed runs")).toBeVisible();
});

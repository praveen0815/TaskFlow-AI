import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest, getApiHealth, setAccessToken } from "./api";

describe("API client", () => {
  afterEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends the access token and includes cookies on authenticated requests", async () => {
    setAccessToken("session-token");
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ data: { id: "workflow-1" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest<{ data: { id: string } }>("/workflows")).resolves.toEqual({
      data: { id: "workflow-1" },
    });

    const options = fetchMock.mock.calls[0]?.[1];
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/workflows");
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer session-token");
    expect(options?.credentials).toBe("include");
  });

  it("surfaces API errors and rejects an unexpected health response", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "Not allowed." } }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "not_ready" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest("/workflows")).rejects.toMatchObject({
      name: "ApiError",
      status: 403,
      message: "Not allowed.",
    });
    await expect(getApiHealth()).rejects.toBeInstanceOf(ApiError);
  });
});

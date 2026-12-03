import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./client";

describe("API client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not attach X-ESGW-Request on GET requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ required: false, expiresAt: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await api.getAuthBootstrap();
    expect(res.required).toBe(false);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["X-ESGW-Request"]).toBeUndefined();
  });

  it("attaches X-ESGW-Request: 1 on POST/PUT/DELETE mutations", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ draftResourceVersion: "abc123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await api.putConfigObjectYaml("Route", "api", "apiVersion: esgw/v1alpha1\nkind: Route\n", "oldv1");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/config/objects/Route/api?expectedResourceVersion=oldv1");
    expect(init.method).toBe("PUT");
    expect((init.headers as Record<string, string>)["X-ESGW-Request"]).toBe("1");
    expect((init.headers as Record<string, string>)["Content-Type"]).toContain("application/yaml");
  });

  it("parses structured ApiError with diagnostics", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "VALIDATION_FAILED",
            message: "草稿编译失败",
            details: [
              {
                stage: "link",
                severity: "error",
                message: "upstream missing",
                source: { kind: "Route", name: "api", path: "spec.rules[0]" },
              },
            ],
          },
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.publishConfig({ message: "test" })).rejects.toMatchObject({
      name: "ApiError",
      status: 422,
      code: "VALIDATION_FAILED",
      details: [{ stage: "link", message: "upstream missing" }],
    });
    try {
      await api.publishConfig({ message: "test" });
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
    }
  });
});

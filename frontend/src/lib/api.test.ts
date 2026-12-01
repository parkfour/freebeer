// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { api, request } from "./api";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function respond(status: number, body?: unknown, statusText = "") {
  const text = body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body);
  fetchMock.mockResolvedValueOnce(new Response(text, { status, statusText }));
}

describe("request", () => {
  it("calls the API under /api with a JSON content type and returns the parsed body", async () => {
    respond(200, { ok: 1 });
    await expect(request("/version")).resolves.toEqual({ ok: 1 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/version");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
  });

  it("resolves to undefined on 204 No Content instead of failing to parse an empty body", async () => {
    respond(204);
    await expect(request("/tabs/x", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("surfaces the server's own error message", async () => {
    respond(409, { error: "Tap number 3 is already in use." });
    await expect(request("/taps", { method: "POST" })).rejects.toThrow("Tap number 3 is already in use.");
  });

  it("falls back to the status text when the error body isn't JSON (e.g. an nginx 403 page)", async () => {
    respond(403, "<html>Forbidden</html>", "Forbidden");
    await expect(request("/tabs")).rejects.toThrow("Forbidden");
  });

  it("falls back to a generic message when the JSON error body has no error field", async () => {
    respond(500, {});
    await expect(request("/tabs")).rejects.toThrow("Request to /tabs failed with 500");
  });
});

describe("payment writes", () => {
  it("send a JSON content type and a fresh Idempotency-Key on every attempt", async () => {
    respond(200, {});
    respond(200, {});
    await api.checkoutTab("tab-1", 2);
    await api.checkoutTab("tab-1", 2);

    const [first, second] = fetchMock.mock.calls.map(([, init]) => init.headers as Record<string, string>);
    // request() replaces its default headers wholesale when a caller passes
    // its own, so each payment call must restate Content-Type itself.
    expect(first["Content-Type"]).toBe("application/json");
    expect(first["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(first["Idempotency-Key"]).not.toBe(second["Idempotency-Key"]);
  });
});

// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { withSerializableRetry } from "../../src/lib/serializableRetry.js";

function prismaError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`simulated ${code}`, { code, clientVersion: "test" });
}

describe("withSerializableRetry", () => {
  it("returns the result on the first try when nothing fails", async () => {
    const fn = vi.fn().mockResolvedValue("ok");
    await expect(withSerializableRetry(fn)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries on a P2034 serialization conflict and eventually succeeds", async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(prismaError("P2034"))
      .mockRejectedValueOnce(prismaError("P2034"))
      .mockResolvedValueOnce("ok");

    await expect(withSerializableRetry(fn)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("retries on a P2002 unique-constraint race (the idempotency-key create race)", async () => {
    const fn = vi.fn().mockRejectedValueOnce(prismaError("P2002")).mockResolvedValueOnce("recovered");
    await expect(withSerializableRetry(fn)).resolves.toBe("recovered");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("does not retry a non-retryable Prisma error code", async () => {
    const fn = vi.fn().mockRejectedValue(prismaError("P2025")); // e.g. "record not found"
    await expect(withSerializableRetry(fn)).rejects.toThrow("simulated P2025");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does not retry a plain application error (not a Prisma error at all)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("business rule violation"));
    await expect(withSerializableRetry(fn)).rejects.toThrow("business rule violation");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("gives up after maxAttempts and throws the last error", async () => {
    const fn = vi.fn().mockRejectedValue(prismaError("P2034"));
    await expect(withSerializableRetry(fn, 4)).rejects.toThrow("simulated P2034");
    expect(fn).toHaveBeenCalledTimes(4);
  });
});

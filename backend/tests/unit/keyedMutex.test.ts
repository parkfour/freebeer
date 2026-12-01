// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { withKeyedMutex } from "../../src/lib/keyedMutex.js";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("withKeyedMutex", () => {
  it("serializes concurrent calls sharing the same key — no overlap", async () => {
    const events: string[] = [];
    const gate = deferred<void>();

    const first = withKeyedMutex("k", async () => {
      events.push("first:start");
      await gate.promise;
      events.push("first:end");
      return "first";
    });

    // Give the first call a chance to actually start before queuing the second.
    await new Promise((r) => setTimeout(r, 5));

    const second = withKeyedMutex("k", async () => {
      events.push("second:start");
      return "second";
    });

    // second must not have started yet — it's queued behind first.
    await new Promise((r) => setTimeout(r, 5));
    expect(events).toEqual(["first:start"]);

    gate.resolve();
    expect(await first).toBe("first");
    expect(await second).toBe("second");
    expect(events).toEqual(["first:start", "first:end", "second:start"]);
  });

  it("runs calls for different keys concurrently, not serialized", async () => {
    const events: string[] = [];
    const gateA = deferred<void>();

    const a = withKeyedMutex("a", async () => {
      events.push("a:start");
      await gateA.promise;
      events.push("a:end");
    });

    await new Promise((r) => setTimeout(r, 5));

    const b = withKeyedMutex("b", async () => {
      events.push("b:start");
      events.push("b:end");
    });

    await b;
    expect(events).toEqual(["a:start", "b:start", "b:end"]); // b completed while a was still waiting on its gate

    gateA.resolve();
    await a;
    expect(events).toEqual(["a:start", "b:start", "b:end", "a:end"]);
  });

  it("still runs the next queued call even if the previous one for that key threw", async () => {
    const first = withKeyedMutex("k", async () => {
      throw new Error("boom");
    });
    const second = withKeyedMutex("k", async () => "ok");

    await expect(first).rejects.toThrow("boom");
    expect(await second).toBe("ok");
  });

  it("propagates each call's own result/error independently, not the previous call's", async () => {
    const results = await Promise.allSettled([
      withKeyedMutex("k2", async () => "one"),
      withKeyedMutex("k2", async () => {
        throw new Error("two failed");
      }),
      withKeyedMutex("k2", async () => "three"),
    ]);

    expect(results[0]).toMatchObject({ status: "fulfilled", value: "one" });
    expect(results[1].status).toBe("rejected");
    expect(results[2]).toMatchObject({ status: "fulfilled", value: "three" });
  });
});

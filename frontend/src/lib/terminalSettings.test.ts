// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { getTerminalSettings, setTerminalSettings, detectTouchCapable } from "./terminalSettings";

const STORAGE_KEY = "freebeer.terminal";

beforeEach(() => {
  localStorage.clear();
});

describe("getTerminalSettings", () => {
  it("returns null when nothing has been saved yet", () => {
    expect(getTerminalSettings()).toBeNull();
  });

  it("round-trips a valid settings object through localStorage", () => {
    setTerminalSettings({ touchCapable: true, pin: "1234" });
    expect(getTerminalSettings()).toEqual({ touchCapable: true, pin: "1234" });
  });

  it("defaults pin to null when stored pin isn't a string", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ touchCapable: false, pin: 1234 }));
    expect(getTerminalSettings()).toEqual({ touchCapable: false, pin: null });
  });

  it("returns null when the stored JSON is malformed", () => {
    localStorage.setItem(STORAGE_KEY, "{not valid json");
    expect(getTerminalSettings()).toBeNull();
  });

  it("returns null when touchCapable is missing or the wrong type", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ pin: "1234" }));
    expect(getTerminalSettings()).toBeNull();

    localStorage.setItem(STORAGE_KEY, JSON.stringify({ touchCapable: "yes", pin: "1234" }));
    expect(getTerminalSettings()).toBeNull();
  });
});

describe("setTerminalSettings", () => {
  it("swallows a storage write failure (private browsing / storage disabled) rather than throwing", () => {
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError");
    });

    expect(() => setTerminalSettings({ touchCapable: true, pin: null })).not.toThrow();

    setItemSpy.mockRestore();
  });
});

describe("detectTouchCapable", () => {
  // jsdom doesn't implement matchMedia or a writable maxTouchPoints at
  // all — define both directly rather than vi.spyOn (there's nothing
  // pre-existing to spy on).
  function mockMatchMedia(matches: boolean) {
    window.matchMedia = vi.fn().mockReturnValue({ matches } as MediaQueryList);
  }
  function mockMaxTouchPoints(value: number) {
    Object.defineProperty(navigator, "maxTouchPoints", { value, configurable: true });
  }

  it("is true when the coarse-pointer media query matches", () => {
    mockMatchMedia(true);
    mockMaxTouchPoints(0);

    expect(detectTouchCapable()).toBe(true);
  });

  it("is true when maxTouchPoints is greater than zero, even without a coarse pointer", () => {
    mockMatchMedia(false);
    mockMaxTouchPoints(5);

    expect(detectTouchCapable()).toBe(true);
  });

  it("is false when neither signal indicates touch", () => {
    mockMatchMedia(false);
    mockMaxTouchPoints(0);

    expect(detectTouchCapable()).toBe(false);
  });
});

// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import { ThemeProvider, useTheme } from "./ThemeProvider";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { SystemSettings } from "../types";

vi.mock("../lib/api", () => ({
  api: { getSystemSettings: vi.fn(), updateSystemSettings: vi.fn() },
}));

// A fake socket built via vi.hoisted (not a real export of ../lib/socket)
// so the mock below can share it without adding a test-only export to
// the real module's type shape.
const { fakeSocket } = vi.hoisted(() => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  return {
    fakeSocket: {
      on: (event: string, cb: (payload: unknown) => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(cb);
      },
      off: (event: string, cb: (payload: unknown) => void) => {
        listeners.get(event)?.delete(cb);
      },
      emit: (event: string, payload: unknown) => {
        listeners.get(event)?.forEach((cb) => cb(payload));
      },
    },
  };
});

vi.mock("../lib/socket", () => ({
  SOCKET_EVENTS: { SYSTEM_CONFIG_UPDATED: "system_config_updated" },
  getSocket: () => fakeSocket,
}));

function settings(overrides: Partial<SystemSettings> = {}): SystemSettings {
  return { id: "global", themePreset: "toast-dark", layoutPreset: "toast", updatedAt: new Date().toISOString(), ...overrides };
}

function ThemeConsumer() {
  const { theme, layout } = useTheme();
  return (
    <div>
      <span data-testid="current-theme">{theme}</span>
      <span data-testid="current-layout">{layout}</span>
    </div>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  document.documentElement.removeAttribute("data-theme");
  useStore.setState({ selectedTabId: null, activeCategory: "DRAFT" });
});

describe("ThemeProvider", () => {
  it("applies the default theme to the document root immediately, before the initial fetch resolves", () => {
    vi.mocked(api.getSystemSettings).mockReturnValue(new Promise(() => {})); // never resolves
    render(
      <ThemeProvider>
        <ThemeConsumer />
      </ThemeProvider>
    );
    expect(document.documentElement.dataset.theme).toBe("toast-dark");
  });

  it("applies the venue's saved theme/layout once the initial fetch resolves", async () => {
    vi.mocked(api.getSystemSettings).mockResolvedValue(settings({ themePreset: "clover-tactile", layoutPreset: "square" }));
    render(
      <ThemeProvider>
        <ThemeConsumer />
      </ThemeProvider>
    );

    // Both assertions belong inside the same waitFor: the text content
    // (driven by the theme state update) and the [data-theme] attribute
    // (driven by a separate useEffect keyed on that same state) commit
    // via independent effect flushes, so asserting the attribute right
    // after a waitFor that only guarantees the text has updated is racy —
    // it happened to pass locally but failed under CI's different
    // scheduling. Polling both together is what's actually true in the
    // browser once ThemeProvider has settled.
    await waitFor(() => {
      expect(screen.getByTestId("current-theme")).toHaveTextContent("clover-tactile");
      expect(document.documentElement.dataset.theme).toBe("clover-tactile");
    });
    expect(screen.getByTestId("current-layout")).toHaveTextContent("square");
  });

  it("updates the root CSS theme attribute when a system_config_updated event arrives, without touching unrelated Zustand store state", async () => {
    vi.mocked(api.getSystemSettings).mockResolvedValue(settings());
    render(
      <ThemeProvider>
        <ThemeConsumer />
      </ThemeProvider>
    );
    await waitFor(() => expect(screen.getByTestId("current-theme")).toHaveTextContent("toast-dark"));

    // Simulate an in-progress bartender shift: a tab is selected and a
    // category is active. A venue-wide theme change must not disturb any
    // of this — theme lives in its own React context, not the Zustand
    // store the register screen's business state lives in.
    useStore.setState({ selectedTabId: "tab-42", activeCategory: "MERCH" });

    act(() => {
      fakeSocket.emit("system_config_updated", settings({ themePreset: "square-light", layoutPreset: "square" }));
    });

    await waitFor(() => {
      expect(screen.getByTestId("current-theme")).toHaveTextContent("square-light");
      expect(document.documentElement.dataset.theme).toBe("square-light");
    });
    expect(screen.getByTestId("current-layout")).toHaveTextContent("square");

    expect(useStore.getState().selectedTabId).toBe("tab-42");
    expect(useStore.getState().activeCategory).toBe("MERCH");
  });

  it("does not change local theme state just from calling setTheme — it waits for the broadcast", async () => {
    vi.mocked(api.getSystemSettings).mockResolvedValue(settings());
    vi.mocked(api.updateSystemSettings).mockResolvedValue(settings({ themePreset: "square-light" }));

    let setThemeFn:
      | ((theme: "square-light", creds: { staffUsername: string; staffPassword: string }) => Promise<void>)
      | undefined;
    function Trigger() {
      const { setTheme } = useTheme();
      // oxlint-disable-next-line react/globals -- the test captures the hook's setter on purpose
      setThemeFn = setTheme;
      return null;
    }
    render(
      <ThemeProvider>
        <ThemeConsumer />
        <Trigger />
      </ThemeProvider>
    );
    await waitFor(() => expect(screen.getByTestId("current-theme")).toHaveTextContent("toast-dark"));

    await act(async () => {
      await setThemeFn!("square-light", { staffUsername: "manager1", staffPassword: "hunter2" });
    });

    expect(api.updateSystemSettings).toHaveBeenCalledWith(
      { themePreset: "square-light" },
      { staffUsername: "manager1", staffPassword: "hunter2" }
    );
    // No broadcast simulated yet — state must still reflect the old theme.
    expect(screen.getByTestId("current-theme")).toHaveTextContent("toast-dark");
  });
});

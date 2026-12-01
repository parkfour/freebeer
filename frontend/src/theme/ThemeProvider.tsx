// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { getSocket, SOCKET_EVENTS } from "../lib/socket";
import type { LayoutPreset, SystemSettings, ThemePreset } from "../types";
import type { StaffCredentials } from "../components/PrivilegedActionModal";

const DEFAULT_THEME: ThemePreset = "toast-dark";
const DEFAULT_LAYOUT: LayoutPreset = "toast";

interface ThemeContextValue {
  theme: ThemePreset;
  layout: LayoutPreset;
  /** True until the initial GET /api/admin/settings resolves (or fails) — the DOM already has DEFAULT_THEME applied during this window, so there's no unstyled flash. */
  loading: boolean;
  /** Requires a fresh step-up (re-)auth — see PrivilegedActionModal.tsx and ManagerSettingsModal.tsx, which is the only caller. */
  setTheme: (theme: ThemePreset, creds: StaffCredentials) => Promise<void>;
  setLayout: (layout: LayoutPreset, creds: StaffCredentials) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function applyThemeAttribute(theme: ThemePreset) {
  document.documentElement.dataset.theme = theme;
}

/**
 * Venue-wide theme/layout provider (Phase 3.7). Deliberately holds no
 * per-browser preference: on mount it reads the one global row from
 * GET /api/admin/settings, then a live `system_config_updated` Socket.io
 * subscription is the *only* thing that ever changes theme/layout state
 * after that — including for the terminal that itself just changed the
 * setting (see setTheme/setLayout below). That single code path is what
 * guarantees every fixed terminal, handheld, and guest QR view converges
 * on the exact same visual standard instead of drifting.
 *
 * Deliberately does not touch the Zustand store (useStore) at all —
 * theme/layout live in their own React context, so a theme switch only
 * re-renders components that actually consume useTheme(); tab/order
 * state in the Zustand store is completely unaffected. Components style
 * themselves via CSS variables set on the document root (see index.css's
 * `[data-theme="..."]` blocks) rather than reading theme state as a prop,
 * so most of the app needs no useTheme() call at all.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreset>(DEFAULT_THEME);
  const [layout, setLayoutState] = useState<LayoutPreset>(DEFAULT_LAYOUT);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    applyThemeAttribute(theme);
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    api
      .getSystemSettings()
      .then((settings) => {
        if (cancelled) return;
        setThemeState(settings.themePreset);
        setLayoutState(settings.layoutPreset);
      })
      .catch(() => {
        // Server unreachable at load time — defaults already applied above;
        // the socket subscription below will still pick up the real value
        // as soon as a connection lands.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const socket = getSocket();
    function onConfigUpdated(settings: SystemSettings) {
      setThemeState(settings.themePreset);
      setLayoutState(settings.layoutPreset);
    }
    socket.on(SOCKET_EVENTS.SYSTEM_CONFIG_UPDATED, onConfigUpdated);
    return () => {
      socket.off(SOCKET_EVENTS.SYSTEM_CONFIG_UPDATED, onConfigUpdated);
    };
  }, []);

  async function setTheme(nextTheme: ThemePreset, creds: StaffCredentials) {
    await api.updateSystemSettings({ themePreset: nextTheme }, creds);
    // No local setState here on purpose — see the doc comment above.
  }

  async function setLayout(nextLayout: LayoutPreset, creds: StaffCredentials) {
    await api.updateSystemSettings({ layoutPreset: nextLayout }, creds);
  }

  return <ThemeContext.Provider value={{ theme, layout, loading, setTheme, setLayout }}>{children}</ThemeContext.Provider>;
}

// oxlint-disable-next-line react/only-export-components -- the hook belongs with its provider
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider");
  return ctx;
}

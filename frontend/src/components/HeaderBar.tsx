// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BarChart3, Beer, CircleDot, List, Map, Plus, Receipt, Search, Settings, Tag, Wallet } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { isStaleAwaitingTip } from "../lib/awaitingTip";
import { OpenTabPrompt } from "./OpenTabPrompt";

export function HeaderBar() {
  const navigate = useNavigate();
  const serverOnline = useStore((s) => s.serverOnline);
  const tabs = useStore((s) => s.tabs);
  const selectTab = useStore((s) => s.selectTab);
  const openCashDrawerPanel = useStore((s) => s.openCashDrawerPanel);
  const openSettleCardTips = useStore((s) => s.openSettleCardTips);
  const openOwnerReports = useStore((s) => s.openOwnerReports);
  const openPricingRules = useStore((s) => s.openPricingRules);
  const openTapSetup = useStore((s) => s.openTapSetup);
  const openFloorMap = useStore((s) => s.openFloorMap);
  const cashDrawerSession = useStore((s) => s.currentCashDrawerSession);
  const addTab = useStore((s) => s.addTab);
  // Unknown until flags load — default to the floor map, the long-standing behavior.
  const floorPlanEnabled = useStore((s) => s.featureFlags?.floorPlanEnabled ?? true);
  const [newTabOpen, setNewTabOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [buildInfo, setBuildInfo] = useState<{ version: string; commit: string } | null>(null);

  useEffect(() => {
    api.getVersion().then(setBuildInfo).catch(() => {
      // Best-effort — an older backend without this route, or a
      // transient fetch failure, just leaves the header without it.
    });
  }, []);

  const openTabCount = tabs.filter((t) => t.status === "OPEN").length;
  // Surfaced on the "Settle Card Tips" icon so staff notices unsettled
  // dual-receipt tabs exist at all — settlement has no enforced cadence
  // (see SettleCardTipsModal.tsx), so nothing else prompts a check.
  // Stale (>= STALE_AWAITING_TIP_HOURS) turns the icon red instead of
  // amber — the underlying card preauth won't stay valid forever.
  const awaitingTipTabs = tabs.filter((t) => t.status === "AWAITING_TIP");
  const hasStaleAwaitingTip = awaitingTipTabs.some((t) => isStaleAwaitingTip(t));
  const matches = query
    ? tabs.filter((t) => t.tabName.toLowerCase().includes(query.toLowerCase()))
    : [];

  return (
    <header className="flex items-center justify-between gap-4 border-b border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-4 py-3">
      <div className="flex items-center gap-2">
        <CircleDot
          size={16}
          data-testid="server-status-dot"
          className={serverOnline ? "text-[var(--pos-success)]" : "text-[var(--pos-danger)]"}
        />
        <span className="text-sm font-semibold text-[var(--pos-text-muted)]">
          Local Server: {serverOnline ? "Online" : "Offline"}
        </span>
        {buildInfo && (
          <span className="text-xs text-[var(--pos-text-muted)]" data-testid="build-info">
            {buildInfo.version} · {buildInfo.commit}
          </span>
        )}
      </div>

      <div className="relative w-72">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--pos-text-muted)]" />
        <input
          type="text"
          placeholder="Search tabs..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)]
            py-2 pl-9 pr-3 text-sm text-[var(--pos-text)] placeholder:text-[var(--pos-text-muted)]
            focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pos-accent)]"
        />
        {matches.length > 0 && (
          <ul className="absolute z-10 mt-1 w-full rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] shadow-lg">
            {matches.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => {
                    selectTab(t.id);
                    setQuery("");
                  }}
                  className="block w-full px-3 py-2 text-left text-sm text-[var(--pos-text)] hover:bg-[var(--pos-bg)]"
                >
                  {t.tabName}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="text-sm font-semibold text-[var(--pos-text-muted)]" data-testid="open-tab-summary">
        {openTabCount} open tab{openTabCount === 1 ? "" : "s"}
      </div>

      {!floorPlanEnabled && (
        <button
          type="button"
          data-testid="new-tab"
          onClick={() => setNewTabOpen(true)}
          className="flex items-center gap-1.5 rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] px-3 py-2
            text-sm font-bold text-[var(--pos-accent-contrast)]"
        >
          <Plus size={14} /> New Tab
        </button>
      )}

      <button
        type="button"
        data-testid="open-floor-map"
        aria-label={floorPlanEnabled ? "Floor Map" : "Open Tabs"}
        onClick={openFloorMap}
        className="flex items-center gap-1.5 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2
          text-sm font-semibold text-[var(--pos-text-muted)] hover:border-[var(--pos-accent)]"
      >
        {floorPlanEnabled ? <Map size={14} /> : <List size={14} />}
      </button>

      {newTabOpen && (
        <OpenTabPrompt
          kind="walkup"
          defaultName=""
          onDone={(tab) => {
            addTab(tab);
            selectTab(tab.id);
            setNewTabOpen(false);
          }}
          onCancel={() => setNewTabOpen(false)}
        />
      )}

      <button
        type="button"
        data-testid="open-cash-drawer-panel"
        aria-label="Cash Drawer"
        onClick={openCashDrawerPanel}
        className="flex items-center gap-1.5 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2
          text-sm font-semibold text-[var(--pos-text-muted)] hover:border-[var(--pos-accent)]"
      >
        <Wallet size={14} className={cashDrawerSession ? "text-[var(--pos-success)]" : undefined} />
      </button>

      <button
        type="button"
        data-testid="open-settle-card-tips"
        aria-label="Settle Card Tips"
        onClick={openSettleCardTips}
        className="relative flex items-center gap-1.5 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2
          text-sm font-semibold text-[var(--pos-text-muted)] hover:border-[var(--pos-accent)]"
      >
        <Receipt size={14} className={awaitingTipTabs.length > 0 ? (hasStaleAwaitingTip ? "text-[var(--pos-danger)]" : "text-[var(--pos-warning)]") : undefined} />
        {awaitingTipTabs.length > 0 && (
          <span
            data-testid="settle-card-tips-badge"
            className={`absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1
              text-[10px] font-bold text-white ${hasStaleAwaitingTip ? "bg-red-500" : "bg-amber-400"}`}
          >
            {awaitingTipTabs.length}
          </span>
        )}
      </button>

      <button
        type="button"
        data-testid="open-owner-reports"
        aria-label="Reports"
        onClick={openOwnerReports}
        className="flex items-center gap-1.5 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2
          text-sm font-semibold text-[var(--pos-text-muted)] hover:border-[var(--pos-accent)]"
      >
        <BarChart3 size={14} />
      </button>

      <button
        type="button"
        data-testid="open-tap-setup"
        aria-label="Tap Setup"
        onClick={openTapSetup}
        className="flex items-center gap-1.5 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2
          text-sm font-semibold text-[var(--pos-text-muted)] hover:border-[var(--pos-accent)]"
      >
        <Beer size={14} />
      </button>

      <button
        type="button"
        data-testid="open-pricing-rules"
        aria-label="Pricing Rules"
        onClick={openPricingRules}
        className="flex items-center gap-1.5 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2
          text-sm font-semibold text-[var(--pos-text-muted)] hover:border-[var(--pos-accent)]"
      >
        <Tag size={14} />
      </button>

      <button
        type="button"
        data-testid="open-manager-settings"
        aria-label="Manager Settings"
        onClick={() => navigate("/settings")}
        className="flex items-center gap-1.5 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2
          text-sm font-semibold text-[var(--pos-text-muted)] hover:border-[var(--pos-accent)]"
      >
        <Settings size={14} />
      </button>
    </header>
  );
}

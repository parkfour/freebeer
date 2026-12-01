// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { getSocket, joinStaffRoom, SOCKET_EVENTS } from "../lib/socket";
import { AppearanceView } from "./AppearanceView";
import { OperationsView } from "./OperationsView";
import { CheckoutView } from "./CheckoutView";
import { PaymentsView } from "./PaymentsView";
import { ReceiptsView } from "./ReceiptsView";
import { StaffView } from "./StaffView";
import { CatalogView } from "./CatalogView";
import { VenueLayoutView } from "./VenueLayoutView";
import { ScalesView } from "./ScalesView";
import { ToastImporterModal } from "../components/ToastImporterModal";
import { TaxCategoriesModal } from "../components/TaxCategoriesModal";
import { FloorPlanSetupModal } from "../components/FloorPlanSetupModal";

const VIEWS = [
  { key: "appearance", label: "Appearance", Component: AppearanceView },
  { key: "operations", label: "Operations", Component: OperationsView },
  { key: "payments", label: "Card Payments", Component: PaymentsView },
  { key: "checkout", label: "Checkout", Component: CheckoutView },
  { key: "receipts", label: "Receipts & Printer", Component: ReceiptsView },
  { key: "scales", label: "Keg Scales", Component: ScalesView },
  { key: "catalog", label: "Menu & Categories", Component: CatalogView },
  { key: "venue-layout", label: "Venue Layout", Component: VenueLayoutView },
  { key: "staff", label: "Staff", Component: StaffView },
] as const;

type ViewKey = (typeof VIEWS)[number]["key"];

/**
 * Manager Settings, as its own routed page (/settings) rather than a
 * modal launched from the bartender screen — a modal grew a new section
 * with nearly every recent feature (Theme, Operating Mode, Tax
 * Categories, Floor Plan, ...) until it stopped fitting the format. Same
 * one-URL-per-staff-role pattern as TableServiceApp/KitchenApp: this
 * page does its own independent data loading and socket subscription
 * rather than relying on BartenderApp's (which isn't mounted here at
 * all), following that established precedent rather than introducing a
 * shared/global fetch mechanism that doesn't otherwise exist in this
 * codebase.
 *
 * No page-level privilege gate — matches the modal's exact prior
 * posture: viewing settings requires no login, every individual
 * mutation is step-up-gated at its own save button (usePrivilegedAction,
 * one call per view).
 */
export default function ManagerSettingsApp() {
  const navigate = useNavigate();
  const [activeView, setActiveView] = useState<ViewKey>("appearance");
  const setFeatureFlags = useStore((s) => s.setFeatureFlags);
  const setItems = useStore((s) => s.setItems);
  const setTables = useStore((s) => s.setTables);
  const setSeats = useStore((s) => s.setSeats);
  const [buildInfo, setBuildInfo] = useState<{ version: string; commit: string } | null>(null);

  useEffect(() => {
    api.getVersion().then(setBuildInfo).catch(() => {
      // Best-effort, same as HeaderBar's own build-info fetch — an older
      // backend without this route, or a transient failure, just leaves
      // this off rather than blocking the page.
    });
  }, []);

  useEffect(() => {
    async function load() {
      const [featureFlags, items, tables, seats] = await Promise.all([
        api.getFeatureFlags(),
        api.getItems(),
        api.getTables().catch(() => []), // 403 when table service is off
        api.getSeats(),
      ]);
      setFeatureFlags(featureFlags);
      setItems(items);
      setTables(tables);
      setSeats(seats);
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const socket = getSocket();
    function onConnect() {
      joinStaffRoom();
    }
    function onFeatureFlagsUpdated(payload: Parameters<typeof setFeatureFlags>[0]) {
      setFeatureFlags(payload);
    }
    socket.on("connect", onConnect);
    socket.on(SOCKET_EVENTS.FEATURE_FLAGS_UPDATED, onFeatureFlagsUpdated);
    return () => {
      socket.off("connect", onConnect);
      socket.off(SOCKET_EVENTS.FEATURE_FLAGS_UPDATED, onFeatureFlagsUpdated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ActiveView = VIEWS.find((v) => v.key === activeView)!.Component;

  return (
    <div className="flex h-screen bg-[var(--pos-bg)] text-[var(--pos-text)]">
      <nav className="flex w-56 flex-shrink-0 flex-col border-r border-[var(--pos-surface-border)] p-4">
        <button
          type="button"
          data-testid="settings-back-to-register"
          onClick={() => navigate("/")}
          className="mb-6 flex items-center gap-1.5 text-sm font-semibold text-[var(--pos-text-muted)] hover:text-[var(--pos-text)]"
        >
          <ArrowLeft size={16} />
          Back to register
        </button>
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">
          Manager Settings
        </p>
        <div className="flex flex-col gap-1">
          {VIEWS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              data-testid={`settings-nav-${key}`}
              aria-current={activeView === key}
              onClick={() => setActiveView(key)}
              className={`rounded-[var(--pos-radius-control)] px-3 py-2 text-left text-sm font-semibold ${
                activeView === key
                  ? "bg-[var(--pos-accent)] text-[var(--pos-accent-contrast)]"
                  : "text-[var(--pos-text-muted)] hover:bg-[var(--pos-surface)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {buildInfo && (
          <p className="mt-auto pt-4 text-xs text-[var(--pos-text-muted)]" data-testid="settings-build-info">
            {buildInfo.version} · {buildInfo.commit}
          </p>
        )}
      </nav>
      <main className="flex-1 overflow-y-auto p-6">
        <ActiveView />
      </main>
      <ToastImporterModal />
      <TaxCategoriesModal />
      <FloorPlanSetupModal />
    </div>
  );
}

// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { usePrivilegedAction } from "./PrivilegedActionModal";
import type { CashReconciliationRow, ItemSalesRow, SalesSummaryRow } from "../types";

type ReportTab = "sales" | "items" | "cash";

// Local calendar dates, not toISOString()'s UTC ones: in the evening in a
// US taproom, UTC is already "tomorrow".
function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function defaultFrom(): string {
  const d = new Date();
  d.setDate(d.getDate() - 7);
  return localDate(d);
}

function defaultTo(): string {
  return localDate(new Date());
}

/**
 * Owner reporting — same privileged-modal pattern as ManagerSettingsModal
 * and CashDrawerSetupModal, gated behind VIEW_REPORTS since revenue data
 * is owner-sensitive rather than routine sales work. The three report
 * calls are POSTs carrying staffUsername/staffPassword in the body (see
 * adminReports.ts's doc comment) — requestAction below re-fetches all
 * three every time the date range changes, since each is its own
 * step-up-gated call rather than a shared elevated session.
 */
export function OwnerReportsModal() {
  const isOpen = useStore((s) => s.ownerReportsOpen);
  const close = useStore((s) => s.closeOwnerReports);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const [activeTab, setActiveTab] = useState<ReportTab>("sales");
  const [from, setFrom] = useState(defaultFrom());
  const [to, setTo] = useState(defaultTo());
  const [sales, setSales] = useState<SalesSummaryRow[] | null>(null);
  const [items, setItems] = useState<ItemSalesRow[] | null>(null);
  const [cash, setCash] = useState<CashReconciliationRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  async function handleRun() {
    setError(null);
    setLoading(true);
    try {
      // Plain business dates: the server reads them as whole venue-local days.
      await requestAction("View reports", async (creds) => {
        const [salesRes, itemsRes, cashRes] = await Promise.all([
          api.getSalesReport(from, to, creds),
          api.getItemSalesReport(from, to, creds),
          api.getCashReconciliationReport(from, to, creds),
        ]);
        setSales(salesRes);
        setItems(itemsRes);
        setCash(cashRes);
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const salesTotals = (sales ?? []).reduce(
    (acc, row) => ({
      grossSales: acc.grossSales + row.grossSales,
      tax: acc.tax + row.tax,
      tips: acc.tips + row.tips,
      refunds: acc.refunds + row.refunds,
      net: acc.net + row.net,
    }),
    { grossSales: 0, tax: 0, tips: 0, refunds: 0, net: 0 }
  );

  // What to remit per tax over the whole range.
  const taxTotals = new Map<string, number>();
  for (const row of sales ?? []) for (const t of row.taxes) taxTotals.set(t.name, (taxTotals.get(t.name) ?? 0) + t.amount);

  return (
    <>
      {privilegedActionModal}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Reports"
        className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
        onClick={close}
      >
        <div
          className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[var(--pos-radius)] border
            border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold text-[var(--pos-text)]">Reports</h2>
            <button type="button" onClick={close} aria-label="Close">
              <X size={20} className="text-[var(--pos-text-muted)]" />
            </button>
          </div>

          <div className="mb-4 flex flex-wrap items-end gap-2">
            <label className="text-xs font-semibold text-[var(--pos-text-muted)]">
              From
              <input
                type="date"
                data-testid="report-from"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="mt-1 block rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                  bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
              />
            </label>
            <label className="text-xs font-semibold text-[var(--pos-text-muted)]">
              To
              <input
                type="date"
                data-testid="report-to"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="mt-1 block rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                  bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
              />
            </label>
            <button
              type="button"
              data-testid="report-run"
              disabled={loading}
              onClick={handleRun}
              className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] px-4 py-2 text-sm font-bold
                text-[var(--pos-accent-contrast)] disabled:opacity-40"
            >
              {loading ? "Loading..." : "Run"}
            </button>
          </div>

          {error && (
            <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
              {error}
            </p>
          )}

          {sales && (
            <>
              <div className="mb-3 flex gap-2">
                {(["sales", "items", "cash"] as ReportTab[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    data-testid={`report-tab-${tab}`}
                    aria-pressed={activeTab === tab}
                    onClick={() => setActiveTab(tab)}
                    className={`rounded-[var(--pos-radius-control)] border px-3 py-1.5 text-xs font-semibold capitalize ${
                      activeTab === tab
                        ? "border-[var(--pos-accent)] text-[var(--pos-text)]"
                        : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
                    }`}
                  >
                    {tab === "cash" ? "Cash Reconciliation" : tab}
                  </button>
                ))}
              </div>

              {activeTab === "sales" && (
                <div data-testid="report-sales-table" className="overflow-x-auto text-sm">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="text-xs text-[var(--pos-text-muted)]">
                        <th className="pb-1">Date</th>
                        <th className="pb-1">Tender</th>
                        <th className="pb-1">Gross</th>
                        <th className="pb-1">Tax</th>
                        <th className="pb-1">Tips</th>
                        <th className="pb-1">Refunds</th>
                        <th className="pb-1">Net</th>
                      </tr>
                    </thead>
                    <tbody className="text-[var(--pos-text)]">
                      {sales.map((row) => (
                        <tr key={`${row.date}-${row.tender}`}>
                          <td className="py-0.5">{row.date}</td>
                          <td className="py-0.5">{row.tender}</td>
                          <td className="py-0.5">${row.grossSales.toFixed(2)}</td>
                          <td className="py-0.5">${row.tax.toFixed(2)}</td>
                          <td className="py-0.5">${row.tips.toFixed(2)}</td>
                          <td className="py-0.5">${row.refunds.toFixed(2)}</td>
                          <td className="py-0.5">${row.net.toFixed(2)}</td>
                        </tr>
                      ))}
                      {sales.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-2 text-[var(--pos-text-muted)]">
                            No sales in this range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {sales.length > 0 && (
                      <tfoot>
                        <tr className="border-t border-[var(--pos-surface-border)] font-bold">
                          <td className="pt-1" colSpan={2}>
                            Total
                          </td>
                          <td className="pt-1">${salesTotals.grossSales.toFixed(2)}</td>
                          <td className="pt-1">${salesTotals.tax.toFixed(2)}</td>
                          <td className="pt-1">${salesTotals.tips.toFixed(2)}</td>
                          <td className="pt-1">${salesTotals.refunds.toFixed(2)}</td>
                          <td className="pt-1">${salesTotals.net.toFixed(2)}</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                  {taxTotals.size > 0 && (
                    <table data-testid="report-tax-breakdown" className="mt-4 w-full text-left">
                      <thead>
                        <tr className="text-xs text-[var(--pos-text-muted)]">
                          <th className="pb-1">Tax collected</th>
                          <th className="pb-1">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="text-[var(--pos-text)]">
                        {[...taxTotals].map(([name, amount]) => (
                          <tr key={name}>
                            <td className="py-0.5">{name}</td>
                            <td className="py-0.5">${amount.toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {activeTab === "items" && (
                <div data-testid="report-items-table" className="overflow-x-auto text-sm">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="text-xs text-[var(--pos-text-muted)]">
                        <th className="pb-1">Item</th>
                        <th className="pb-1">Variant</th>
                        <th className="pb-1">Qty</th>
                        <th className="pb-1">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="text-[var(--pos-text)]">
                      {(items ?? []).map((row) => (
                        <tr key={`${row.itemName}-${row.variantName}`}>
                          <td className="py-0.5">{row.itemName}</td>
                          <td className="py-0.5">{row.variantName}</td>
                          <td className="py-0.5">{row.quantity}</td>
                          <td className="py-0.5">${row.revenue.toFixed(2)}</td>
                        </tr>
                      ))}
                      {(items ?? []).length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-2 text-[var(--pos-text-muted)]">
                            No item sales in this range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {activeTab === "cash" && (
                <div data-testid="report-cash-table" className="overflow-x-auto text-sm">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="text-xs text-[var(--pos-text-muted)]">
                        <th className="pb-1">Closed</th>
                        <th className="pb-1">Opened by</th>
                        <th className="pb-1">Closed by</th>
                        <th className="pb-1">Float</th>
                        <th className="pb-1">Counted</th>
                        <th className="pb-1">Expected</th>
                        <th className="pb-1">Over/Short</th>
                      </tr>
                    </thead>
                    <tbody className="text-[var(--pos-text)]">
                      {(cash ?? []).map((row) => (
                        <tr key={row.sessionId}>
                          <td className="py-0.5">{row.closedAt ? new Date(row.closedAt).toLocaleString() : "—"}</td>
                          <td className="py-0.5">{row.staffName ?? "—"}</td>
                          <td className="py-0.5">{row.closedByName ?? "—"}</td>
                          <td className="py-0.5">${row.startingFloat.toFixed(2)}</td>
                          <td className="py-0.5">{row.countedAmount === null ? "—" : `$${row.countedAmount.toFixed(2)}`}</td>
                          <td className="py-0.5">{row.expectedAmount === null ? "—" : `$${row.expectedAmount.toFixed(2)}`}</td>
                          <td className={`py-0.5 ${row.overShort && row.overShort !== 0 ? "text-[var(--pos-warning)]" : ""}`}>
                            {row.overShort === null ? "—" : `$${row.overShort.toFixed(2)}`}
                          </td>
                        </tr>
                      ))}
                      {(cash ?? []).length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-2 text-[var(--pos-text-muted)]">
                            No closed till sessions in this range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

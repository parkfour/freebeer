// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Check, Clock, X } from "lucide-react";
import { useGuestStore } from "../store/useGuestStore";
import type { GuestOrderRequestStatus } from "../types";

const STATUS_STYLES: Record<GuestOrderRequestStatus, string> = {
  PENDING: "text-[var(--pos-warning)]",
  FULFILLED: "text-[var(--pos-success)]",
  REJECTED: "text-[var(--pos-danger)]",
};

const STATUS_ICON: Record<GuestOrderRequestStatus, typeof Clock> = {
  PENDING: Clock,
  FULFILLED: Check,
  REJECTED: X,
};

export function GuestOrderStatusList() {
  const tab = useGuestStore((s) => s.tab);
  const requests = tab?.guestOrderRequests ?? [];

  if (requests.length === 0) return null;

  const sorted = [...requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div
      data-testid="guest-order-status-list"
      className="border-t border-[var(--pos-surface-border)] bg-[var(--pos-bg)] p-4"
    >
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">Your order</p>
      <ul className="space-y-2">
        {sorted.map((request) => {
          const Icon = STATUS_ICON[request.status];
          return (
            <li
              key={request.id}
              data-testid={`guest-order-status-${request.id}`}
              className="flex items-center justify-between text-sm"
            >
              <span className="text-[var(--pos-text)]">
                {request.variant?.item?.name ?? "Item"} — {request.variant?.name ?? ""}
              </span>
              <span className={`flex items-center gap-1 text-xs font-semibold ${STATUS_STYLES[request.status]}`}>
                <Icon size={14} />
                {request.status}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

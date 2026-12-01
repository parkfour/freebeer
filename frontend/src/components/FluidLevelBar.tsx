// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { fluidLevelStatus } from "../lib/billing";

const COLOR_CLASSES: Record<ReturnType<typeof fluidLevelStatus>, string> = {
  green: "bg-emerald-500",
  yellow: "bg-amber-400",
  red: "bg-red-500",
};

export function FluidLevelBar({
  remainingOz,
  kegCapacityOz,
}: {
  remainingOz: number;
  kegCapacityOz: number;
}) {
  const pct = Math.max(0, Math.min(100, (remainingOz / kegCapacityOz) * 100));
  const status = fluidLevelStatus(remainingOz, kegCapacityOz);

  return (
    <div
      data-testid="fluid-level-bar"
      data-status={status}
      className="h-2 w-full rounded-full bg-[var(--pos-surface-border)] overflow-hidden"
    >
      <div
        className={`h-full rounded-full transition-all ${COLOR_CLASSES[status]}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

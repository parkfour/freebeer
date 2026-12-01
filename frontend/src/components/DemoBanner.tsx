// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Fixed banner shown on every route when this build was made with
 * VITE_DEMO_MODE=true (see frontend/Dockerfile, docker-compose.demo.yml)
 * — a public demo deployment, not a real taproom. Renders nothing at
 * all for a normal build (import.meta.env.VITE_DEMO_MODE is unset),
 * so this is completely inert everywhere except docs/demo-deployment.md's
 * setup. Text is deliberately plain and un-configurable — this is a
 * fixed banner for a fixed kind of deployment, not a general-purpose
 * announcement bar.
 */
export function DemoBanner() {
  if (import.meta.env.VITE_DEMO_MODE !== "true") return null;

  return (
    <div
      data-testid="demo-banner"
      className="flex items-center justify-center gap-2 bg-amber-500 px-3 py-1.5 text-center text-xs font-semibold text-black"
    >
      Demo mode — fake data only, no real charges, resets nightly. Manager Settings login: owner / demo1234
    </div>
  );
}

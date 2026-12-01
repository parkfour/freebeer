// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { CircleDot } from "lucide-react";
import { FluidLevelBar } from "../components/FluidLevelBar";
import { DiscountedPrice } from "../components/DiscountedPrice";
import { guestApi } from "../lib/guestApi";
import { getSocket, SOCKET_EVENTS } from "../lib/socket";
import type { Item, Tap } from "../types";

export default function GuestMenuPage() {
  const [taps, setTaps] = useState<Tap[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [breweryName, setBreweryName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  function loadMenu() {
    return guestApi
      .getMenu()
      .then((menu) => {
        setTaps(menu.taps);
        setItems(menu.items);
        setBreweryName(menu.breweryName ?? "");
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not load the menu.");
      });
  }

  useEffect(() => {
    loadMenu().finally(() => setLoading(false));
  }, []);

  // This page otherwise has no live behavior at all (not even tap-volume
  // updates) — a minimal, single-purpose socket listener just for
  // pricing rules, since a discount showing up here live is the whole
  // point of the feature. PRICING_RULES_UPDATED is deliberately unscoped
  // (no room join needed) and carries no payload, so this can't leak
  // anything a public, unauthenticated page shouldn't see.
  useEffect(() => {
    const socket = getSocket();
    function onPricingRulesUpdated() {
      loadMenu();
    }
    const onPourSizesUpdated = onPricingRulesUpdated;
    socket.on(SOCKET_EVENTS.PRICING_RULES_UPDATED, onPricingRulesUpdated);
    socket.on(SOCKET_EVENTS.POUR_SIZES_UPDATED, onPourSizesUpdated);
    return () => {
      socket.off(SOCKET_EVENTS.PRICING_RULES_UPDATED, onPricingRulesUpdated);
      socket.off(SOCKET_EVENTS.POUR_SIZES_UPDATED, onPourSizesUpdated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Draft beer already gets its own card below (with keg-level display);
  // this page has no ordering interaction (just "ask staff for your QR
  // code"), so merch/food/can-bottle just needs a plain read-only listing.
  const nonDraftItems = items.filter((item) => item.category !== "DRAFT");

  return (
    <div className="min-h-screen bg-[var(--pos-bg)] text-[var(--pos-text)]">
      <header className="sticky top-0 z-10 border-b border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-4 py-3">
        <div className="flex items-center gap-1.5">
          <CircleDot size={12} className="text-[var(--pos-success)]" />
          <span className="text-sm font-bold text-[var(--pos-text)]">{breweryName ? `${breweryName} — Menu` : "Menu"}</span>
        </div>
        <p className="mt-1 text-xs text-[var(--pos-text-muted)]">
          Ask staff for your table's QR code to order from your phone.
        </p>
      </header>

      {loading ? (
        <div className="p-6 text-center text-[var(--pos-text-muted)]">Loading menu...</div>
      ) : error ? (
        <div className="p-6 text-center text-[var(--pos-text-muted)]">{error}</div>
      ) : (
        <div className="space-y-3 p-4">
          {taps.map((tap) => (
            <div
              key={tap.id}
              className="rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)]
                p-4 shadow-[var(--pos-shadow)]"
            >
              <div className="flex items-center justify-between">
                <span className="text-lg font-[var(--pos-font-weight)] text-[var(--pos-text)]">{tap.beerName}</span>
                <span className="text-xs font-semibold text-[var(--pos-text-muted)]">{tap.abv.toFixed(1)}% ABV</span>
              </div>
              <span className="text-sm text-[var(--pos-text-muted)]">{tap.style}</span>
              {tap.description && (
                <p className="mt-1 text-sm text-[var(--pos-text-muted)]" data-testid={`menu-tap-${tap.tapNumber}-description`}>
                  {tap.description}
                </p>
              )}
              <div className="mt-2">
                <FluidLevelBar remainingOz={tap.remainingOz} kegCapacityOz={tap.kegCapacityOz} />
              </div>
            </div>
          ))}

          {nonDraftItems.map((item) => (
            <div
              key={item.id}
              data-testid={`menu-item-${item.id}`}
              className="rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)]
                p-4 shadow-[var(--pos-shadow)]"
            >
              <span className="text-lg font-[var(--pos-font-weight)] text-[var(--pos-text)]">{item.name}</span>
              {item.description && (
                <p className="mt-1 text-sm text-[var(--pos-text-muted)]" data-testid={`menu-item-${item.id}-description`}>
                  {item.description}
                </p>
              )}
              <div className="mt-2 space-y-1">
                {item.variants.map((variant) => (
                  <div key={variant.id} className="flex items-center justify-between text-sm">
                    <span className="text-[var(--pos-text-muted)]">{variant.name}</span>
                    <DiscountedPrice price={variant.price} originalPrice={variant.originalPrice} ruleName={variant.ruleName} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

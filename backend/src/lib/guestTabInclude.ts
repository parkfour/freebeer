// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { TAX_CATEGORY_INCLUDE } from "./pricing.js";
import type { Prisma } from "@prisma/client";

/**
 * The shared shape for "a Tab, as a guest is allowed to see it" —
 * shared between routes/guest.ts and every service that hands a Tab
 * back through a guest-facing response (guestCheckoutService.ts,
 * guestStripeCheckoutService.ts). Two things every one of those call
 * sites must get right, found live 2026-09-01 by actually clicking
 * through a real Stripe checkout in a browser (never caught by mocked
 * component tests, which always supplied a complete Tab):
 *
 * 1. `orderItems` is a required (non-optional) field on the frontend's
 *    Tab type — GuestHeader/GuestCheckoutModal compute the bill total
 *    from it unconditionally. A bare `prisma.tab.findUnique()` with no
 *    include returns `orderItems: undefined`, which crashes the whole
 *    guest page (no error boundary) the moment a checkout-completion
 *    response replaces the store's tab with one fetched this way.
 * 2. internalNotes must stay omitted at every nesting depth for a
 *    guest-facing Tab, the same as GET /api/guest/menu.
 */
const guestItemOmit = { internalNotes: true } as const;
const guestTapOmit = { internalNotes: true } as const;

export const guestTabInclude = {
  orderItems: {
    include: {
      // taxCategory: the guest page computes the tax line (and so the Pay
      // button's total) from each item's rate, treating a missing one as
      // 0%. Without it the guest saw a total without tax while the server
      // charged with tax (found 2026-09-29: shown $9.29, Stripe charged $9.92).
      variant: { include: { item: { omit: guestItemOmit, include: { taxCategory: TAX_CATEGORY_INCLUDE } }, associatedTap: { omit: guestTapOmit } } },
    },
    orderBy: { createdAt: "asc" as const },
  },
  guestOrderRequests: {
    include: {
      variant: { include: { item: { omit: guestItemOmit }, associatedTap: { omit: guestTapOmit } } },
    },
    orderBy: { createdAt: "asc" as const },
  },
};

/**
 * The real shape of a Tab fetched with `include: guestTabInclude` —
 * deliberately used instead of the bare `Tab` type anywhere a Tab is
 * returned to a guest. `Tab` alone doesn't carry `orderItems`, which is
 * exactly what let a bare `prisma.tab.findUniqueOrThrow()` (no include)
 * pass type-checking while actually crashing the guest frontend, whose
 * Tab type requires orderItems — see the class doc comment on
 * guestTabInclude above for how that was found.
 */
export type GuestTab = Prisma.TabGetPayload<{ include: typeof guestTabInclude; omit: { cardToken: true } }>;

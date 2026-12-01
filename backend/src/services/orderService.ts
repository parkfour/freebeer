// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { TAX_CATEGORY_INCLUDE } from "../lib/pricing.js";
import type { Prisma } from "@prisma/client";
import { TabStatus } from "../lib/prismaEnums.js";
import { prisma } from "../lib/prisma.js";
import { emitOrderItemAdded, emitTapVolumeChanged, emitTabStatusChanged, emitKitchenTicketReceived } from "../sockets/io.js";
import { getVenueFeatureFlags } from "./venueFeatureFlagsService.js";
import { printKitchenTicket } from "../printing/kitchenTicket.js";
import { getActiveRules, resolvePrice } from "./pricingRuleService.js";
import { isPourSizeDisabled } from "./pourSizeService.js";
import type { PourSizeType } from "@prisma/client";

export class InsufficientVolumeError extends Error {
  constructor(public tapId: string, public beerName: string) {
    super(`Not enough remaining volume on tap for "${beerName}" to pour this order.`);
    this.name = "InsufficientVolumeError";
  }
}

export class TabNotOpenError extends Error {
  constructor(public tabId: string) {
    super(`Tab ${tabId} is not open.`);
    this.name = "TabNotOpenError";
  }
}

export class VariantNotFoundError extends Error {
  constructor(public variantId: string) {
    super(`Item variant ${variantId} not found or inactive.`);
    this.name = "VariantNotFoundError";
  }
}

export class TabNotFoundError extends Error {
  constructor(public tabId: string) {
    super(`Tab ${tabId} not found.`);
    this.name = "TabNotFoundError";
  }
}

/** Defense-in-depth against a stale client — GET /api/items and GET /api/guest/menu already filter a disabled pour size out of every response, so this should only ever fire against cached/offline-queued state. */
export class PourSizeDisabledError extends Error {
  constructor(public pourSizeType: PourSizeType) {
    super(`This pour size (${pourSizeType}) is currently disabled.`);
    this.name = "PourSizeDisabledError";
  }
}

/**
 * Adds one or more item variants to an open tab as order items.
 * Each variant tied to a tap has its volume atomically deducted from
 * that tap's remaining_oz via a conditional UPDATE, so concurrent
 * requests against the same tap serialize on the row and never drive
 * remaining_oz below zero.
 */
export async function addOrderItemsToTab(tabId: string, variantIds: string[]) {
  if (variantIds.length === 0) {
    throw new Error("At least one variantId is required.");
  }

  // Read once per call, not once per variant in the loop below — flags
  // rarely change and this is the same cheap upsert-cached-row read
  // every other feature-flag call site uses.
  const featureFlags = await getVenueFeatureFlags();
  // Same "read once, not once per variant" reasoning as featureFlags —
  // and critically, this is resolved fresh here rather than trusting any
  // price the client last saw: a rule flipping on/off between page-load
  // and this exact charge can't be gamed and never needs reconciling.
  const activeRules = await getActiveRules();

  return prisma.$transaction(async (tx) => {
    const tab = await tx.tab.findUnique({ where: { id: tabId } });
    if (!tab || tab.status !== TabStatus.OPEN) {
      throw new TabNotOpenError(tabId);
    }

    const createdOrderItems = [];
    const tapVolumeUpdates: { tapId: string; remainingOz: number }[] = [];
    const kitchenTickets = [];
    const printableFoodItems: OrderItemWithVariant[] = [];

    for (const variantId of variantIds) {
      const variant = await tx.itemVariant.findUnique({
        where: { id: variantId },
        include: { associatedTap: true, item: true },
      });
      if (!variant || !variant.item.active) {
        throw new VariantNotFoundError(variantId);
      }
      if (isPourSizeDisabled(variant.pourSizeType, featureFlags)) {
        throw new PourSizeDisabledError(variant.pourSizeType!);
      }

      const volumeOz = variant.volumeOz ?? 0;

      if (variant.associatedTapId && volumeOz > 0) {
        const updateResult = await tx.tap.updateMany({
          where: { id: variant.associatedTapId, remainingOz: { gte: volumeOz } },
          data: { remainingOz: { decrement: volumeOz } },
        });

        if (updateResult.count === 0) {
          throw new InsufficientVolumeError(
            variant.associatedTapId,
            variant.associatedTap?.beerName ?? "unknown beer"
          );
        }

        const updatedTap = await tx.tap.findUniqueOrThrow({
          where: { id: variant.associatedTapId },
        });
        tapVolumeUpdates.push({ tapId: updatedTap.id, remainingOz: updatedTap.remainingOz });
      }

      const { price: chargedPrice } = resolvePrice(variant, variant.item.category, activeRules);
      const orderItem = await tx.orderItem.create({
        data: {
          tabId,
          variantId,
          price: chargedPrice,
          volumeOzDeducted: volumeOz,
        },
        include: { variant: { include: { item: { include: { taxCategory: TAX_CATEGORY_INCLUDE } }, associatedTap: true } } },
      });
      createdOrderItems.push(orderItem);

      // Kitchen routing: only FOOD items, only when the venue has
      // kitchen routing on. TABLET/BOTH creates a trackable ticket here
      // (inside the transaction, so it can never exist without its
      // OrderItem); PRINTER/BOTH prints one after commit (see .then()
      // below) — a kitchen ticket is time-sensitive, so printing happens
      // outside the transaction rather than blocking the order on a
      // network round-trip to a printer.
      if (featureFlags.kitchenEnabled && variant.item.category === "FOOD") {
        if (featureFlags.kitchenTicketMode === "TABLET" || featureFlags.kitchenTicketMode === "BOTH") {
          const kitchenTicket = await tx.kitchenTicket.create({
            data: { orderItemId: orderItem.id, tabId, tableNumber: tab.tableNumber },
          });
          kitchenTickets.push(kitchenTicket);
        }
        if (featureFlags.kitchenTicketMode === "PRINTER" || featureFlags.kitchenTicketMode === "BOTH") {
          printableFoodItems.push(orderItem);
        }
      }
    }

    return { orderItems: createdOrderItems, tapVolumeUpdates, kitchenTickets, printableFoodItems, tableNumber: tab.tableNumber, tabName: tab.tabName };
  }).then(async (result) => {
    for (const orderItem of result.orderItems) {
      emitOrderItemAdded({ tabId, tableNumber: result.tableNumber, orderItem });
    }
    for (const update of result.tapVolumeUpdates) {
      emitTapVolumeChanged(update);
    }
    for (const ticket of result.kitchenTickets) {
      emitKitchenTicketReceived(ticket);
    }
    if (result.printableFoodItems.length > 0 && featureFlags.kitchenPrinterIp) {
      const tableLabel = result.tableNumber ? `Table ${result.tableNumber}` : result.tabName;
      for (const orderItem of result.printableFoodItems) {
        await printKitchenTicket(featureFlags.kitchenPrinterIp, {
          itemName: orderItem.variant.item.name,
          variantName: orderItem.variant.name,
          tableLabel,
          createdAt: orderItem.createdAt,
        });
      }
    }
    return result.orderItems;
  });
}

export type OrderItemWithVariant = Prisma.OrderItemGetPayload<{
  include: { variant: { include: { item: { include: { taxCategory: typeof TAX_CATEGORY_INCLUDE } }; associatedTap: true } } };
}>;

/**
 * Voids a tab: closes it without payment — a correction for a mistake,
 * not a checkout variant. `restoreVolume` is a single tab-wide flag
 * (staff's explicit call at void time, not assumed either way): true
 * means the items were never actually poured, so each OrderItem's
 * deducted volumeOzDeducted is added back to its tap; false means the
 * pour did happen (served, spilled, whatever) and only the *charge* is
 * being forgiven, so tap volume is left exactly as-is.
 *
 * Restoring is a plain read-then-write per tap (not the atomic
 * conditional UPDATE addOrderItemsToTab uses for deductions) — void is a
 * rare, staff-privileged, deliberate action, not a high-concurrency hot
 * path, so that stronger guarantee isn't needed here; a clamp to
 * kegCapacityOz still guards against a restore ever reporting more beer
 * than the keg can physically hold.
 */
export async function voidTab(tabId: string, restoreVolume: boolean) {
  const result = await prisma.$transaction(async (tx) => {
    const tab = await tx.tab.findUnique({
      where: { id: tabId },
      include: { orderItems: { include: { variant: { include: { associatedTap: true } } } } },
    });
    if (!tab) throw new TabNotFoundError(tabId);

    const tapVolumeUpdates: { tapId: string; remainingOz: number }[] = [];

    if (restoreVolume) {
      for (const orderItem of tab.orderItems) {
        const tapId = orderItem.variant.associatedTapId;
        const amount = orderItem.volumeOzDeducted;
        if (!tapId || amount <= 0) continue;

        const currentTap = await tx.tap.findUniqueOrThrow({ where: { id: tapId } });
        const newRemaining = Math.min(currentTap.remainingOz + amount, currentTap.kegCapacityOz);
        const updatedTap = await tx.tap.update({ where: { id: tapId }, data: { remainingOz: newRemaining } });
        tapVolumeUpdates.push({ tapId: updatedTap.id, remainingOz: updatedTap.remainingOz });
      }
    }

    // Included so the response/broadcast carries the same full shape the
    // client already has cached — the frontend's updateTab() replaces a
    // tab wholesale (not a merge), so returning a bare row here would wipe
    // orderItems/paymentTransactions out of the store and crash any bill
    // view still reading tab.orderItems for the now-voided tab.
    const updatedTab = await tx.tab.update({
      where: { id: tabId },
      data: { status: TabStatus.CLOSED, closedAt: new Date() },
      include: {
        orderItems: {
          include: { variant: { include: { item: { include: { taxCategory: TAX_CATEGORY_INCLUDE } }, associatedTap: true } } },
          orderBy: { createdAt: "asc" },
        },
        paymentTransactions: { orderBy: { createdAt: "asc" } },
      },
    });

    return { tab: updatedTab, tapVolumeUpdates };
  });

  for (const update of result.tapVolumeUpdates) {
    emitTapVolumeChanged(update);
  }
  emitTabStatusChanged({ tabId: result.tab.id, tableNumber: result.tab.tableNumber, status: result.tab.status });
  return result.tab;
}

// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { emitTapVolumeChanged, emitPourSizesUpdated } from "../sockets/io.js";
import { getDiscountedTapIds } from "../services/pricingRuleService.js";
import { setTapPourSizes, InvalidPourSizeInputError, type PourSizeSetupInput } from "../services/pourSizeService.js";
import { staffNetworkOnly } from "../middleware/staffNetworkOnly.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const tapsRouter = Router();

// Tap creation/editing and pour-size setup are venue configuration, not
// routine sales work — same MANAGE_ADMIN_SETTINGS bucket every other
// venue-config write in this app already uses. The mount in app.ts is
// staffNetworkOnly; writes additionally need the privilege. Guests read
// taps through /api/guest/menu instead.
const gate = [staffNetworkOnly, requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "manage_taps" })];

tapsRouter.get("/", async (_req, res) => {
  const taps = await prisma.tap.findMany({ orderBy: { tapNumber: "asc" } });
  // Tap cards show no price at all (see TapButton.tsx/GuestTapCard.tsx) —
  // `discounted` is the only signal they need to show a "Happy Hour" /
  // "Kick the Keg" badge; the actual discounted price only appears once
  // the pour-size modal opens (that data comes from GET /api/items).
  const discountedTapIds = await getDiscountedTapIds();
  res.json(taps.map((tap) => ({ ...tap, discounted: discountedTapIds.has(tap.id) })));
});

tapsRouter.get("/:id", async (req, res) => {
  const tap = await prisma.tap.findUnique({ where: { id: req.params.id } });
  if (!tap) return res.status(404).json({ error: "Tap not found" });
  res.json(tap);
});

tapsRouter.post("/", ...gate, async (req, res) => {
  const {
    tapNumber,
    beerName,
    style,
    abv,
    kegCapacityOz,
    remainingOz,
    tareWeightLbs,
    finalGravity,
    temperatureC,
    active,
    description,
    internalNotes,
  } = req.body;
  if (
    tapNumber === undefined ||
    !beerName ||
    !style ||
    abv === undefined ||
    kegCapacityOz === undefined
  ) {
    return res.status(400).json({ error: "Missing required tap fields" });
  }
  try {
    const tap = await prisma.tap.create({
      data: {
        tapNumber,
        beerName,
        style,
        abv,
        kegCapacityOz,
        remainingOz: remainingOz ?? kegCapacityOz,
        tareWeightLbs: tareWeightLbs !== undefined ? tareWeightLbs : undefined,
        finalGravity: typeof finalGravity === "number" ? finalGravity : undefined,
        temperatureC: typeof temperatureC === "number" ? temperatureC : undefined,
        active: active ?? true,
        description,
        internalNotes,
      },
    });
    res.status(201).json(tap);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ error: `Tap number ${tapNumber} is already in use.` });
    }
    throw err;
  }
});

tapsRouter.patch<{ id: string }>("/:id", ...gate, async (req, res) => {
  const {
    beerName,
    style,
    abv,
    kegCapacityOz,
    remainingOz,
    tareWeightLbs,
    finalGravity,
    temperatureC,
    active,
    description,
    internalNotes,
  } = req.body;
  try {
    const tap = await prisma.tap.update({
      where: { id: req.params.id },
      data: {
        ...(beerName !== undefined ? { beerName } : {}),
        ...(style !== undefined ? { style } : {}),
        ...(abv !== undefined ? { abv } : {}),
        ...(kegCapacityOz !== undefined ? { kegCapacityOz } : {}),
        ...(remainingOz !== undefined ? { remainingOz } : {}),
        ...(tareWeightLbs !== undefined ? { tareWeightLbs } : {}),
        ...(finalGravity !== undefined ? { finalGravity } : {}),
        ...(temperatureC !== undefined ? { temperatureC } : {}),
        ...(active !== undefined ? { active } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(internalNotes !== undefined ? { internalNotes } : {}),
      },
    });
    if (remainingOz !== undefined) {
      emitTapVolumeChanged({ tapId: tap.id, remainingOz: tap.remainingOz });
    }
    res.json(tap);
  } catch {
    res.status(404).json({ error: "Tap not found" });
  }
});

// Live fluid volume update, e.g. after a manual keg change / correction.
tapsRouter.patch<{ id: string }>("/:id/volume", ...gate, async (req, res) => {
  const { remainingOz } = req.body;
  if (typeof remainingOz !== "number" || remainingOz < 0) {
    return res.status(400).json({ error: "remainingOz must be a non-negative number" });
  }
  try {
    const tap = await prisma.tap.update({
      where: { id: req.params.id },
      data: { remainingOz },
    });
    emitTapVolumeChanged({ tapId: tap.id, remainingOz: tap.remainingOz });
    res.json(tap);
  } catch {
    res.status(404).json({ error: "Tap not found" });
  }
});

tapsRouter.delete<{ id: string }>("/:id", ...gate, async (req, res) => {
  try {
    await prisma.tap.delete({ where: { id: req.params.id } });
    res.status(204).send();
  } catch {
    res.status(404).json({ error: "Tap not found" });
  }
});

/**
 * The ongoing mechanism for configuring a tap's sellable pour sizes —
 * called when an owner installs a new tap or changes a keg to a
 * different beer. Toast import (menuImport.ts) is a one-time/rare
 * catalog bootstrap, not this; it never sets associatedTapId at all.
 * beerName is required so setTapPourSizes can find-or-create the DRAFT
 * Item for this beer the same way Toast import already does.
 */
tapsRouter.put<{ id: string }>("/:id/pour-sizes", ...gate, async (req, res) => {
  const { beerName, fullPour, halfPourPrice, quarterPourPrice, crowlerPrice, growlerPrice, flightPrice } = req.body as {
    beerName?: unknown;
    fullPour?: { volumeOz?: unknown; price?: unknown };
    halfPourPrice?: unknown;
    quarterPourPrice?: unknown;
    crowlerPrice?: unknown;
    growlerPrice?: unknown;
    flightPrice?: unknown;
  };

  const tap = await prisma.tap.findUnique({ where: { id: req.params.id } });
  if (!tap) return res.status(404).json({ error: "Tap not found" });

  if (typeof beerName !== "string" || !beerName.trim()) {
    return res.status(400).json({ error: "beerName is required" });
  }
  if (typeof fullPour?.volumeOz !== "number" || typeof fullPour?.price !== "number") {
    return res.status(400).json({ error: "fullPour.volumeOz and fullPour.price are required numbers" });
  }

  const input: PourSizeSetupInput = {
    fullPour: { volumeOz: fullPour.volumeOz, price: fullPour.price },
    halfPourPrice: typeof halfPourPrice === "number" ? halfPourPrice : undefined,
    quarterPourPrice: typeof quarterPourPrice === "number" ? quarterPourPrice : undefined,
    crowlerPrice: typeof crowlerPrice === "number" ? crowlerPrice : undefined,
    growlerPrice: typeof growlerPrice === "number" ? growlerPrice : undefined,
    flightPrice: typeof flightPrice === "number" ? flightPrice : undefined,
  };

  try {
    const variants = await setTapPourSizes(req.params.id, beerName, input);
    emitPourSizesUpdated();
    res.json(variants);
  } catch (err) {
    if (err instanceof InvalidPourSizeInputError) return res.status(400).json({ error: err.message });
    throw err;
  }
});

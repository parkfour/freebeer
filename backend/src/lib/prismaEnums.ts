// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

// @prisma/client ships as a CommonJS module. Node's ESM loader detects
// named exports on CJS modules via static analysis (cjs-module-lexer),
// which reliably finds classes like PrismaClient but can fail to detect
// enum object exports (TabStatus, ItemCategory, ...) depending on the
// exact generated code shape and Node version — this broke `import {
// TabStatus } from "@prisma/client"` under Node 22 (in this project's
// Docker images) while working under Node 24 (this project's local dev
// host), so it went undetected until the containers were actually run.
//
// Importing the default (the whole CJS exports object, always reliable —
// no lexer-dependent magic involved) for the runtime values, and the
// types separately (type-only imports are erased at compile time, so
// they never touch Node's module resolution at all), sidesteps the issue
// while preserving Prisma's normal "same name is both a type and a
// value" enum shape. Every enum used at runtime should be imported from
// here, not directly from "@prisma/client".
import pkg from "@prisma/client";
import type {
  TabStatus as TabStatusType,
  ItemCategory as ItemCategoryType,
  GuestOrderRequestStatus as GuestOrderRequestStatusType,
  PrintJobStatus as PrintJobStatusType,
  PourSizeType as PourSizeTypeType,
} from "@prisma/client";

export const TabStatus = pkg.TabStatus;
export type TabStatus = TabStatusType;

export const ItemCategory = pkg.ItemCategory;
export type ItemCategory = ItemCategoryType;

export const GuestOrderRequestStatus = pkg.GuestOrderRequestStatus;
export type GuestOrderRequestStatus = GuestOrderRequestStatusType;

export const PrintJobStatus = pkg.PrintJobStatus;
export type PrintJobStatus = PrintJobStatusType;

export const PourSizeType = pkg.PourSizeType;
export type PourSizeType = PourSizeTypeType;

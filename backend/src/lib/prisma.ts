// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { PrismaClient } from "@prisma/client";

// cardToken is write-only: nothing reads it back, and every Tab payload
// (staff lists, guest views, socket broadcasts) must never carry it.
export const prisma = new PrismaClient({ omit: { tab: { cardToken: true } } });

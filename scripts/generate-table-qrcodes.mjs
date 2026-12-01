#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

// Generates printable table QR codes pointing at the local taproom
// server's mDNS hostname, e.g. http://taproom.local/table/<qrToken> — no
// internet required to run this once the backend is up.
//
// Each code encodes an opaque, per-table QR token, not the raw table
// number — a small sequential number would be trivially guessable by
// anyone who can reach the guest API at all (a real concern once that's
// reachable beyond the taproom's own LAN — see README §9 on exposing it
// publicly). The token is minted server-side (POST /api/admin/tables,
// idempotent per tableNumber — re-running this for the same table count
// reuses existing tokens rather than invalidating printed stickers), so
// this script needs a running backend and privileged staff credentials,
// unlike the old fully-offline version of this script.
//
// Usage:
//   npm run qrcodes -- [tableCount] [--host=taproom.local] [--out=qrcodes]
//     [--staff-username=owner] [--staff-password=...]
//
// Credentials can also come from STAFF_USERNAME/STAFF_PASSWORD env vars
// (e.g. your OWNER_USERNAME/OWNER_PASSWORD from .env.prod, or any staff
// account holding MANAGE_ADMIN_SETTINGS) — the flags just override them.

import QRCode from "qrcode";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const positional = args.find((a) => !a.startsWith("--"));
const flag = (name, fallback) => {
  const match = args.find((a) => a.startsWith(`--${name}=`));
  return match ? match.split("=").slice(1).join("=") : fallback;
};

const tableCount = Number(positional ?? process.env.TABLE_COUNT ?? 20);
const host = flag("host", process.env.TAPROOM_HOST ?? "taproom.local");
const outDir = path.resolve(process.cwd(), flag("out", process.env.QRCODE_OUT_DIR ?? "qrcodes"));
const staffUsername = flag("staff-username", process.env.STAFF_USERNAME);
const staffPassword = flag("staff-password", process.env.STAFF_PASSWORD);

if (!Number.isInteger(tableCount) || tableCount <= 0) {
  console.error("tableCount must be a positive integer");
  process.exit(1);
}
if (!staffUsername || !staffPassword) {
  console.error(
    "Staff credentials are required (this calls the privileged POST /api/admin/tables route).\n" +
      "Set STAFF_USERNAME/STAFF_PASSWORD, or pass --staff-username=/--staff-password=."
  );
  process.exit(1);
}

async function ensureTable(tableNumber) {
  const res = await fetch(`http://${host}/api/admin/tables`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ staffUsername, staffPassword, tableNumber }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Table ${tableNumber}: ${body.error ?? `request failed with ${res.status}`}`);
  }
  return body; // { id, tableNumber, qrToken, createdAt }
}

async function main() {
  await mkdir(outDir, { recursive: true });

  const tables = [];
  for (let table = 1; table <= tableCount; table++) {
    const { qrToken } = await ensureTable(table);
    const url = `http://${host}/table/${qrToken}`;
    const fileName = `table-${String(table).padStart(2, "0")}.png`;
    await QRCode.toFile(path.join(outDir, fileName), url, {
      width: 512,
      margin: 2,
      color: { dark: "#000000", light: "#ffffff" },
    });
    tables.push({ table, url, fileName });
    console.log(`  table ${table} -> ${url} (${fileName})`);
  }

  const printSheet = buildPrintSheet(tables);
  await writeFile(path.join(outDir, "print-sheet.html"), printSheet, "utf8");

  console.log(`\nGenerated ${tableCount} QR codes in ${outDir}`);
  console.log(`Open ${path.join(outDir, "print-sheet.html")} in a browser and print (one page per few tables, cut along the borders).`);
}

function buildPrintSheet(tables) {
  const cards = tables
    .map(
      ({ table, fileName }) => `
      <div class="card">
        <img src="${fileName}" alt="Table ${table} QR code" />
        <div class="label">Table ${table}</div>
        <div class="sub">Scan to order</div>
      </div>`
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Freebeer Taproom — Table QR Codes</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, sans-serif; margin: 0; padding: 16px; background: #fff; }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 16px;
  }
  .card {
    border: 1px dashed #999;
    border-radius: 8px;
    padding: 16px;
    text-align: center;
    page-break-inside: avoid;
  }
  .card img { width: 100%; max-width: 220px; height: auto; }
  .label { font-weight: 700; font-size: 20px; margin-top: 8px; }
  .sub { color: #555; font-size: 13px; }
  @media print {
    .card { border: 1px solid #ccc; }
  }
</style>
</head>
<body>
  <h1>Freebeer Taproom — Table QR Codes</h1>
  <p>Print, cut along the dashed borders, and place one on each table.</p>
  <div class="grid">
${cards}
  </div>
</body>
</html>
`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import QRCode from "qrcode";

export interface QrTable {
  tableNumber: number;
  qrToken: string;
}

/**
 * A printable sheet of table QR codes (cut along the dashed lines, one per
 * table). Each code opens that table's ordering page at `baseUrl`, the
 * address guests' phones use to reach this server. index.css's print rules
 * print only this sheet.
 */
export function TableQrSheet({ tables, baseUrl, breweryName, onClose }: { tables: QrTable[]; baseUrl: string; breweryName: string; onClose: () => void }) {
  const [images, setImages] = useState<Record<number, string>>({});

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      tables.map(async (t) => [t.tableNumber, await QRCode.toDataURL(`${baseUrl}/table/${t.qrToken}`, { margin: 1, width: 400 })] as const)
    ).then((pairs) => {
      if (!cancelled) setImages(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [tables, baseUrl]);

  return (
    <div role="dialog" aria-label="Table QR codes" className="print-sheet fixed inset-0 z-40 overflow-y-auto bg-white p-6 text-black">
      <div className="print-hide mb-4 flex items-center justify-between gap-2">
        <p className="text-sm">
          {tables.length} table{tables.length === 1 ? "" : "s"}. Each code opens {baseUrl}/table/…
        </p>
        <div className="flex gap-2">
          <button type="button" data-testid="qr-sheet-print" onClick={() => window.print()} className="rounded bg-black px-4 py-2 text-sm font-bold text-white">
            Print
          </button>
          <button type="button" data-testid="qr-sheet-close" onClick={onClose} className="rounded border border-black px-4 py-2 text-sm font-bold">
            Close
          </button>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-0">
        {tables.map((t) => (
          <div
            key={t.tableNumber}
            data-testid={`qr-card-${t.tableNumber}`}
            className="flex break-inside-avoid flex-col items-center border border-dashed border-gray-400 p-4 text-center"
          >
            <p className="text-sm font-semibold">{breweryName}</p>
            {images[t.tableNumber] ? (
              <img src={images[t.tableNumber]} alt={`QR code for table ${t.tableNumber}`} className="my-2 h-40 w-40" />
            ) : (
              <div className="my-2 h-40 w-40" />
            )}
            <p className="text-xl font-bold">Table {t.tableNumber}</p>
            <p className="text-xs">Scan to see what's on, order and pay</p>
          </div>
        ))}
      </div>
    </div>
  );
}

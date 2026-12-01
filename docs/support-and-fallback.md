# Support & fallback plan

What to do when something breaks mid-service. This system is built so a single component failing (network blip, printer offline, card processor down) never stops you from selling drinks — there's a manual fallback for almost everything. For day-to-day usage, see the [Staff guide](staff-guide.md).

## Quick reference

| Symptom | What to do |
|---|---|
| "Local Server: Offline" on a screen | [§1](#1-local-server-offline) — check Wi-Fi, wait ~30s, it reconnects on its own |
| Receipt won't print / printer offline | [§2](#2-receipt-printer-issues) — sale is not lost, tell the guest their total from screen |
| Kitchen ticket didn't print or show | [§3](#3-kitchen-ticket-issues) — food still sells fine, just check the kitchen manually |
| Card declined or processor unreachable | [§4](#4-card-payment-issues) — switch to cash, retry the card later |
| Cash drawer won't open | [§5](#5-cash-drawer-wont-open) — printer is likely the real problem, not the drawer |
| Power outage | [§6](#6-power-outagerestart) — just wait, everything restarts itself |
| "Variance flagged" on a tap | [§7](#7-keg-runs-dry--variance-flagged) — check for a line leak or spillage |
| Guest's phone order stuck | [§8](#8-guest-phone-ordering-issues) — it's queued, sends automatically on reconnect |
| No manager account / forgot password | [§9](#9-lost-manager-access) |
| Need to restore from backup | [§10](#10-data-loss--restoring-from-backup) — owner/admin only, plan ahead |
| The `https://` address won't load | [§11](#11-the-https-address-wont-load) — use `http://taproom.local` instead |

---

## 1. "Local Server: Offline"

This means the tablet/phone lost its connection to the taproom computer, not that the system crashed.

1. Check the device's own Wi-Fi is connected.
2. Check the taproom computer (the small box, usually near the router) has power and its lights are on.
3. Give it about 30 seconds — it reconnects automatically, no restart needed.
4. If it's been longer than a minute and other devices are working fine, it's likely just that one device's Wi-Fi — try toggling Wi-Fi off/on.
5. If **every** device shows offline at once, see [§6, power outage/restart](#6-power-outagerestart) below.

Nothing is lost while offline — an open tab, kegs, and everything already rung up stays exactly as it was. You just can't ring up *new* sales from that device until it reconnects.

## 2. Receipt printer issues

**Out of paper:** reload it. The sale itself is never lost — a receipt that failed to print while the printer was offline is automatically retried in the background and prints on its own within a couple minutes of the printer being reachable again (no need to re-ring the sale or do anything extra). In the meantime:

- Tell the guest their total from the screen — the sale went through regardless of whether the receipt has printed yet.
- If a signature or written tip line was needed and the retry hasn't caught up yet, use the checkout kiosk flow instead if your venue has one, or note the tip verbally and enter it directly rather than waiting on a paper receipt.

**Printer unreachable (unplugged, wrong IP, network issue):** same as above — sales and card charges are completely unaffected, only the physical receipt is delayed until the printer's reachable again. A manager should check the printer's power/network connection, and that its address matches Manager Settings → Receipts & Printer (print the printer's self-test page to see its current address).

**Cash drawer not popping when it should:** the drawer is wired through the receipt printer, not the system directly — see [§5](#5-cash-drawer-wont-open).

## 3. Kitchen ticket issues

Selling a food item is never blocked by the kitchen ticket/printer system — those are two separate things.

- If a ticket doesn't show up on the kitchen screen or doesn't print, the order itself still went through and is on the guest's tab. Check with the kitchen directly for that order.
- If this is happening repeatedly, a manager should check the kitchen printer's IP setting (Manager Settings → Operations) and check kitchen routing hasn't been turned off entirely.
- There's no automatic retry or reprint for a kitchen ticket — it's meant to be handled in the moment. If it's missed, just re-communicate it to the kitchen directly.

## 4. Card payment issues

**Card declined:** try again, try a different card, or switch to cash. Nothing about a decline affects the tab — it just stays open until payment succeeds.

**Card processor unreachable (network issue on the processor's end, not your Wi-Fi):** switch to cash tender for now — cash checkout doesn't depend on any external processor at all. Retry card payments once the processor is reachable again; nothing needs to be undone.

**A card was charged but the receipt/confirmation looks wrong, or you're not sure if it went through:** don't charge it again. This system is built so a retry never double-charges — if you're unsure, check the tab's status on screen first (it'll show as paid if the charge actually succeeded) before trying again.

## 5. Cash drawer won't open

The drawer has no power or network connection of its own — it's physically wired through the receipt printer and triggered by it. If the drawer won't open:

1. Check the printer is powered on and connected — this is almost always the real cause.
2. If the printer is fine and the drawer still won't kick, a manager can run a test from the **Cash Drawer** panel in the top bar → its settings icon (**Configure drawer hardware**) → **Test Kick**.
3. As an absolute last resort, every cash drawer has a physical key/lever release — check under or behind the bar for it.

## 6. Power outage/restart

Just wait — everything is designed to come back on its own with nothing to do:

- The taproom computer restarts itself and boots the whole system automatically.
- Open tabs, current keg levels, and everything already rung up survives exactly as it was — nothing is wiped by a restart.
- Give it about a minute after power returns before expecting things to be reachable again.
- If it's still not back after several minutes, someone will need to physically check the taproom computer.

## 7. Keg runs dry / "variance flagged"

- If a keg genuinely runs empty mid-order, the system stops that pour before it goes negative — you'll get a clear message, not a broken sale.
- "Variance flagged" means the keg's *scale weight* and the system's *pour-tracked* volume disagree by more than about a pint's worth — usually means a line leak, foam/spillage, or the keg was swapped without updating the tap. Worth a quick physical check of that line.
- This is informational, not a hard block — you can keep selling from that tap while it's investigated.

## 8. Guest phone ordering issues

- If a guest's phone shows their order as "sending" or stuck, it's almost always just their own Wi-Fi/cell signal — the order is safely queued on their phone and will send automatically the instant their connection comes back, in the order they sent it. Nothing to do on the staff side.
- If a guest says they can't scan the QR code at all, check the public menu link works from a staff device first — if it does, it's likely a printed QR code that's damaged/faded; a manager can reprint it from Manager Settings → Venue Layout → Table QR codes (printing again keeps the same codes, so the other tables' stickers keep working).
- Guest ordering never creates a duplicate charge or duplicate drink — even if a guest's phone retries a submission after reconnecting, the system recognizes it as the same request.

## 9. Lost manager access

Voiding, refunding, and changing settings all require a manager/owner username+password — there's no PIN or shortcut. If nobody on shift has valid credentials:

- Routine sales are completely unaffected — only the exception-case actions above are blocked.
- Anyone with the "Manage staff" privilege (the owner, by default) can set a new password for any account in Manager Settings → Staff.
- The owner account was created when freebeer was installed; its username and password were printed at the end of the install and are kept in the `.env.prod` file on the taproom server. If no one with "Manage staff" can sign in, it takes someone with access to the taproom server to recover. Contact whoever set the system up.
- Don't work around this by sharing a password insecurely — every privileged action is meant to be re-authenticated individually.

## 10. Data loss / restoring from backup

This is an owner/admin-level action, not routine — but worth knowing the shape of it before you ever need it:

- The system backs up the database automatically, on an hourly schedule, to the taproom computer itself.
- If a USB drive is set up for offsite backup, encrypted copies also sync there automatically.
- Restoring from a backup (done on the taproom server by whoever maintains it; there's no restore button in the app) replaces the *entire* database with that backup's point-in-time snapshot — it's an all-or-nothing action, not a way to recover just one order. Use it only for real data-loss situations (a corrupted database, a failed server), not to "undo" a single mistake.
- **Plan ahead, don't discover this mid-crisis**: know where the backup encryption key is stored before you need it — a backup without its key is permanently unreadable, by design (there's no recovery workflow for a lost key). Whoever set the system up should have this documented somewhere safe.
- If you're facing a real data-loss situation and aren't sure what to do, stop and get help rather than guessing — a restore is not reversible once done.

## 11. The https:// address won't load

If your venue uses an `https://` address (for guests paying from their phones) and it won't load, but the server is on:

- Use **`http://taproom.local`** on the bar tablets instead. It needs no internet at all, so it keeps working when the `https://` address can't be looked up. Everything works there except guests paying by card on their phones.
- The usual cause is the internet being down without a local DNS record on the router. Whoever set the system up can add one so this doesn't happen: [https.md, step 4](https.md#4-make-it-work-when-the-internet-is-down-15-minutes).

## Escalation

Most of the above is self-service — the system is deliberately built so no single piece failing stops you from selling drinks. Escalate to whoever set up/maintains the system (not something to troubleshoot solo) when:

- A restore from backup is genuinely needed.
- Every device is offline for more than a few minutes after a confirmed power restore.
- No one has working manager/owner credentials at all.
- Anything involving the physical taproom server hardware itself (won't boot, visibly damaged, etc.).

## Known limitations to be aware of

- **The Stripe and Square connections have been tested against each processor's test systems, not yet on a physical card reader** — when your venue is newly set up, charge and refund a real card before a real service night (see the [payments guide](payments.md)).
- **A brand-new table opened on one device** doesn't instantly appear on a *different* device's table-service handheld — it shows up on that device's next refresh. Everything else (order status, new items, guest requests) updates live.
- **Only one cash drawer session can be open venue-wide at a time** — if "open till" seems unavailable, someone else likely already has one open.

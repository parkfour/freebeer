# Staff guide

This is the day-to-day guide for anyone working a shift on freebeer — bartenders, servers, kitchen staff, and managers. No technical background needed. For "how do I set this system up," see the [step-by-step guide](step-by-step.md); for troubleshooting when something breaks, see [Support & fallback plan](support-and-fallback.md).

## Contents

1. [The basics](#1-the-basics)
2. [Bartender station](#2-bartender-station)
3. [Table service (handheld)](#3-table-service-handheld)
4. [Kitchen screen](#4-kitchen-screen)
5. [Guests ordering from their phones](#5-guests-ordering-from-their-phones)
6. [Cash drawer & till](#6-cash-drawer--till)
7. [Manager Settings](#7-manager-settings)
8. [Glossary](#8-glossary)

---

## 1. The basics

- **No login for routine work.** Opening a tab, ringing up drinks, taking payment, checking out a guest — none of that needs an account or a password. Anyone on shift can do it.
- **A password is only asked for exception cases**: voiding a tab, issuing a refund, or changing venue-wide settings in Manager Settings. When that happens, a login box pops up asking for a staff username and password — this is a manager/owner-level account, not something every staff member has. Enter it fresh each time; the system never "stays logged in."
- **Every screen updates live.** If a colleague on another tablet rings up a drink or a guest orders from their phone, you'll see it appear on your screen within a second or two — no refresh needed.
- **The three main screens**:
  - **Bartender station** — the main register, for whoever is behind the bar.
  - **Table service** — a phone/tablet-friendly version for servers walking the floor.
  - **Kitchen screen** — a single-purpose display showing food tickets, for the kitchen.

  All three talk to the same system in real time — a beer rung up on the bartender station instantly reduces keg volume everywhere, and a table opened on a server's handheld shows up on the bartender station too.

## 2. Bartender station

### Opening a tab

- **Tap New Tab** in the top bar. If your venue opens tabs at seats and tables instead (Manager Settings → Operations → How tabs are opened), there's no New Tab button: **open the floor plan** (the map icon in the top bar) and tap an empty bar seat or table. Walk-up customers get a bar seat.
- To get back to an open tab, search its name in the top bar, or tap the list icon next to New Tab to see them all.
- On the table-service handheld, tap the table in its list or on its map.
- You'll be prompted for a name or description ("Sarah," "guy in the red hat") — this is just for staff to keep tabs straight, not a login.
- Depending on how your venue is configured (see [Manager Settings → Tab opening policy](#7-manager-settings)), opening a tab may also ask for a card:
  - **Name only** — no card needed at open.
  - **Card for ID** — a $1 hold is placed just to confirm the card is real, released automatically at real checkout.
  - **Card pre-auth** — a real hold is placed for an estimated amount, adjusted to the real total at checkout.
  - If a card is declined at open time, the tab still opens — you can retry the card at checkout instead.

### Adding drinks & food

- Tap a category on the left, pick an item, choose a pour size if it's a draft beer (full pour, half, quarter, flight, crowler, growler — whichever your venue has turned on).
- **Flights**: use "Build a Flight" to pick several beers as one flight order.
- **Discounts apply automatically.** If a manager has a happy-hour or "kick the keg" pricing rule active, you'll see a struck-through original price and the discounted price — nothing for you to do, it's already applied to the total.
- **Bottle/can deposits**, if your state requires them and a manager has turned this on, are added automatically to canned/bottled items — you'll see a "Deposit" line on the bill. Draft beer, growlers, and crowlers never get a deposit charge.
- **Tax** is calculated automatically, and each tax shows as its own line on the bill (for example state, city and liquor tax). A manager sets which taxes apply to which items in Manager Settings.

### Checking out

- Tap **Charge** to start a card payment, or use the **Cash** toggle for a cash sale (the app shows change due as you type the amount tendered, and pops the drawer automatically).
- **Split billing**: choose how many ways to split, then take each share in turn, by card or cash — if one card is declined, only that share needs a retry, not the whole tab.
- **Checkout kiosk** (if your venue has this turned on and the terminal is set up for it): after tapping Charge, the screen hands off to the customer, who picks a tip and signs on-screen. You get the register back after entering this terminal's PIN.
- **Dual-receipt / written tip** (used on terminals without the touch kiosk): two receipts print — a merchant copy and a customer copy, each with a blank line for the customer to write in a tip. The customer signs, takes their copy, and the written-in tip gets entered later (see "Settling written tips" below).

### Settling written tips

- Written-in tips from dual-receipt checkouts don't need to be entered right away — there's no per-shift deadline, but don't let them pile up, since a card hold doesn't stay valid forever.
- Look for the receipt icon in the header bar — it shows a badge with how many tabs are waiting, turning red if any have been waiting especially long.
- Open it, read the tip amount off the paper receipt, enter it, and the card is charged for the real total (subtotal + tax + tip).

### Voiding or refunding

- Both require a manager/owner login (the step-up password prompt).
- **Void**: cancels a tab entirely. If the drinks were never actually poured, check "restore volume" so the keg level isn't wrongly reduced.
- **Refund**: reverses a specific payment on a tab (useful for a split-bill tab where only one share needs to be refunded).
- A tab waiting on a written tip (dual-receipt) can also be voided — useful if the customer walked off or the receipt was lost.

## 3. Table service (handheld)

- A phone/tablet-friendly version of the register for servers walking the floor — same menu, same tabs, same checkout, just laid out for a smaller screen.
- Tap a table on the floor plan to open or resume it. Ordering, checkout, void, and refund all work the same as the bartender station.
- Anything you do here shows up on the bartender station immediately, and vice versa — they're the same system, just two different screens.
- One gap to know about: if a colleague opens a brand-new table on a different device, your handheld won't show it until you refresh or navigate away and back — it's the one action that doesn't push live yet. Everything else (new orders, status changes) updates instantly.

## 4. Kitchen screen

- A single screen dedicated to food tickets — nothing else shows here.
- Each ticket is a big tappable card: tap anywhere on it to mark it done. There's no separate "reject" action for a kitchen ticket the way there is for a guest drink request.
- Depending on setup, tickets also print automatically to a kitchen printer. If your venue only uses the printer (no tablet screen), that still works the same — it's a print-only mode.
- If food ordering seems to have stopped working, a manager may have turned kitchen routing off in Manager Settings (food items themselves still sell fine either way — it's only the ticket/notification step that gets disabled).

## 5. Guests ordering from their phones

- Each table has a QR code. Guests scan it, browse the live menu on their own phone, and can send drink/food requests straight to your screen — no app to install.
- When a guest submits a request, a gold **"GUEST ORDERS"** bar appears on the bartender station (and table service, and kitchen for food). Tap the green check to pour/prepare it and add it to their tab, or the red X to decline it.
- A guest's request only reserves keg volume once you actually fulfill it — declining it doesn't cost anything.
- If a guest's phone briefly loses connection, their pending order isn't lost — it's held on their phone and sent automatically the moment it reconnects. They'll see a small banner telling them how many orders are still waiting to send.
- The public `/menu` page (no QR code needed, just a link) is read-only — browsing only, no ordering. Useful for a "what's on tap" link you can share anywhere.

## 6. Cash drawer & till

- There's one shared till for the whole venue — only one can be open at a time.
- **Opening**: enter a starting float (the cash you're starting the shift with).
- Cash sales and cash refunds automatically log themselves against the till as you ring them up — nothing extra to do.
- **Paid In** and **drops** (money added to or taken out to the safe) need no login.
- **No Sale** (opening the drawer without a sale) and **Paid Out** (cash taken out for something, e.g. petty cash) require a manager login — these are the two movements most worth double-checking.
- **Closing**: count the drawer and enter the actual amount. The system compares it against what it expected and shows any over/short.
- Card-tip settlement (see [above](#settling-written-tips)) is completely separate from the till — you don't need to clear pending card tips before closing out cash, and closing the till doesn't touch them.

## 7. Manager Settings

Reached via the gear icon — no login needed just to look, but every change asks for a manager/owner password before saving. This is where a manager configures how the venue runs, not something staff need for routine service. Organized into nine sections:

- **Appearance** — visual theme and screen layout preset (see [Themes and layouts](#themes-and-layouts)).
- **Operations** — turn table service, guest phone ordering, or kitchen routing on/off venue-wide; which pour sizes are offered (flights, crowlers, growlers, half/quarter pours); kitchen ticket mode (tablet, printer, or both).
- **Card Payments** — connecting Stripe or Square (see the [payments guide](payments.md)), or practice mode.
- **Checkout** — how a tab is opened (name only / card for ID / card pre-auth), the checkout kiosk on/off and its tip percentages, how long signed receipts are kept, and bottle/can deposit on/off + rate.
- **Receipts & Printer** — the brewery name and address printed on receipts, and the receipt printer's address.
- **Keg Scales** — the staff Wi-Fi the scales join, and each scale's tap, empty keg weight and calibration (see [step-by-step](step-by-step.md)).
- **Menu & Categories** — importing a menu from a Toast POS export, and the taxes: each tax you charge, the categories that bundle them, and which category each item is in.
- **Venue Layout** — the floor plan editor (place tables and bar seats on a grid so the tap-to-open map works), and printing the table QR codes.
- **Staff** — accounts for managers, and what each role is allowed to do.

There's also a **Pricing Rules** screen (happy hour / "kick the keg" discounts), a **Tap Setup** screen (adding taps, kegs, and their pour sizes/prices) and the **Cash Drawer** panel (including the drawer's hardware setup), all reached from the header bar rather than Manager Settings itself, plus an **Owner Reports** screen for sales/item/cash reports and tax collected per tax.

### Themes and layouts

The themes and layouts are there so the screen feels familiar to staff who have worked on another register. They borrow the general arrangement and colour scheme, not anyone's actual screens:

| Theme | Looks like |
|---|---|
| Charcoal | Dark grey with orange, close to Toast's colours |
| Daylight | White with blue and rounded pill buttons, close to Square |
| Meadow | Pale grey and white with green and soft tile shadows, close to Clover |

| Layout | Arranged like |
|---|---|
| Side Bill | Toast and Clover: categories down the left, items in the middle, the bill always open on the right |
| Top Tabs | Square: categories as tabs across the top, the bill in a drawer you can hide |

Any theme works with either layout. Whichever you pick, the pay button shows the amount it will take (Charge $12.50).

Toast, Square and Clover are trademarks of their owners. freebeer isn't affiliated with any of them.

## 8. Glossary

| Term | Meaning |
|---|---|
| Tab | An open bill — for a walk-up, a bar seat, or a table. |
| Tap | A physical keg line; each tap tracks its own remaining volume. |
| Flight | Several small pours of different beers, ordered as one item. |
| Variant | A specific pour size/price of a beer (e.g. "16oz Pint" of a given beer). |
| Kick the keg | A pricing rule that discounts a keg that's about to run out, to help move it. |
| Awaiting tip | A tab that's been charged for the base amount but is waiting on a written-in tip to be entered (dual-receipt checkout). |
| Variance flagged | The scale's measured keg weight disagrees with the system's pour-tracked volume by more than 15oz — worth a quick check for a line issue or spillage. |
| Void | Cancel a tab entirely (manager only). |
| Refund | Reverse one payment on a tab (manager only). |

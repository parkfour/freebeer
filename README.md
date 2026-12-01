# freebeer

<p align="center">
  <img src="assets/icon.svg" alt="freebeer icon" width="140" />
</p>

**A point-of-sale system built for brewery taprooms, that you own outright.** Pours, flights and crowlers, keg levels, guests ordering and paying from their table, split checks, and every tax you owe, on a small computer behind your bar. It keeps working when the internet doesn't, and there's no monthly software fee.

**Try it:** [the live demo](https://demo-internal.freebeer.dev) (staff side; Manager Settings login `owner` / `demo1234`) and [a guest's phone view](https://demo-customer.freebeer.dev). Fake data, no real charges, reset every night.

<p align="center">
  <img src="docs/screenshots/bartender-rail.png" alt="The bartender rail: taps with keg levels, and an open tab with each tax on its own line" width="900" />
</p>

## Why a taproom would switch

- **It's built for beer, not retail.** Every tap has its pour sizes (flight pour, pint, growler, crowler) at their own prices, and a flight takes a couple of taps to build. Keg scales (experimental: built and flashed, not yet proven on a real keg) show what's left in each keg, and pours are checked against what the keg actually lost.
- **Guests order and pay from their table.** A QR code on each table opens the menu on the guest's phone. Their orders land on the bartender's screen to pour, and they can check out and tip themselves.
- **It keeps pouring when the internet goes down.** Everything runs on a computer in the taproom: tabs, orders, receipts, the cash drawer. Card payments need the processor reachable, but nothing else does.
- **No subscription, no lock-in.** freebeer is free and open source. You choose your card processor (Stripe and Square are supported) instead of being tied to the POS vendor's rates, and your sales data stays on your own hardware, backed up hourly.
- **The money side is handled.** Split checks by card and cash, tips added after close, happy-hour and kick-the-keg pricing, bottle deposits, voids and refunds behind a manager password, a cash drawer that reconciles, and reports by day and by tender.
- **Every tax you owe, set up your way.** State, city, liquor, a landlord or licensing levy: a percentage or a flat amount per drink, compounding where your jurisdiction requires it. Each one shows on the bill and receipt and is totalled in reports, ready to remit.
- **Staff pick it up fast.** Pick a layout and colour scheme close to what your bartenders already know from Toast, Square or Clover ([which is which](docs/staff-guide.md#themes-and-layouts)).

<table>
  <tr>
    <td><img src="docs/screenshots/floor-map.png" alt="Floor map: tables and bar seats, with each open tab's total" /></td>
    <td><img src="docs/screenshots/owner-reports.png" alt="Owner reports: sales by day and tender, and tax collected per tax" /></td>
  </tr>
  <tr>
    <td align="center">Floor map: every table and bar seat at a glance</td>
    <td align="center">Reports: sales by day, and each tax to remit</td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/manager-taxes.png" alt="Manager Settings: taxes, the tax categories that bundle them, and which items they apply to" /></td>
  </tr>
  <tr>
    <td colspan="2" align="center">Manager Settings: your taxes, and what each menu item is charged</td>
  </tr>
</table>

### What your guests see

<table>
  <tr>
    <td><img src="docs/screenshots/guest-table.png" alt="A guest's phone after scanning the table QR code: what's on tap and their tab so far" width="260" /></td>
    <td><img src="docs/screenshots/guest-order.png" alt="Choosing a pour size to order from the phone" width="260" /></td>
    <td><img src="docs/screenshots/guest-checkout.png" alt="Checking out from the phone: each tax listed, tip, and pay" width="260" /></td>
  </tr>
  <tr>
    <td align="center">Scan the table's code: what's on, and the tab so far</td>
    <td align="center">Pick a pour; it goes to the bar</td>
    <td align="center">Tip and pay without waiting for the check</td>
  </tr>
</table>

## Quick start

You need a small always-on computer for behind the bar (a mini PC, a Raspberry Pi 5 or a Mac mini), connected to your taproom's network, and about 20 minutes. On that computer:

1. **Install it.** In a terminal, run:

   ```bash
   git clone https://github.com/parkfour/freebeer.git && cd freebeer
   ./install.sh
   ```

   It asks for your brewery's name and address, then sets everything else up itself: Docker (on a Mac, install [Docker Desktop](https://www.docker.com/products/docker-desktop/) first), passwords, your time zone, and starting automatically after a power cut. At the end it prints the **owner login**; write it down.

2. **Open it.** On any tablet or computer on the same network, go to **http://taproom.local**. That's the bartender screen.

3. **Put your beer in.** freebeer starts with an empty menu. (Want to look around first? `./install.sh sample-data` fills it with a sample brewery: 12 beers, food, merch and a few open tabs. `./install.sh sample-data remove` empties it again before you put your own in.) Add your taps and their pour sizes with the tap-setup button in the top bar. For the rest of the menu and your taxes, open Manager Settings (the gear, top right) → Menu & Categories; you can also import a menu exported from Toast there. Changes ask for the owner login. Add your managers under Manager Settings → Staff.

4. **Choose how tabs open, then practice.** Out of the box, staff start a tab with the **New Tab** button. If you seat guests at tables, choose **At bar seats & tables** in Manager Settings → Operations: you get a floor map with 4 bar seats and 4 tables to start, which you can rearrange in Venue Layout → Floor Plan Setup. Card payments start in practice mode, so open a tab, pour, split the check and cash out as often as you like. No real money moves.

5. **When you're ready for real guests:** connect your card processor and receipt printer and print the table QR codes in Manager Settings, and set up the cash drawer from the Cash Drawer panel in the top bar. **[Now what?](docs/now-what.md)** takes you from here to your first real sale, in order, with how long each step takes (usually one to two weeks of calendar time, mostly waiting for card processor approval).

## Documentation

| Guide | For |
|---|---|
| [Now what?](docs/now-what.md) | From install to your first real sale: every step, in order, with time estimates |
| [Card payments](docs/payments.md) | Connecting Stripe or Square, click by click, including getting the keys |
| [HTTPS](docs/https.md) | Needed for guests to pay from their phones |
| [Step-by-step setup](docs/step-by-step.md) | The technical detail: hardware, network, payments background, printers and keg scales |
| [Staff guide](docs/staff-guide.md) | Using freebeer on shift: every role, day to day |
| [Support & fallback](docs/support-and-fallback.md) | What to do when something breaks mid-service |
| [Demo deployment](docs/demo-deployment.md) | Running a public demo like the one above |
| [Developing freebeer](docs/development.md) | Working on the code: running it locally, tests, load tests |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How it's built |

## License

Copyright (C) 2026 ParkFour, LLC. Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE).

You're free to use, change and share freebeer, including commercially. If you run a modified version as a service for others (for example, a hosted taproom POS), you must make your modified source available to its users too. See [LICENSE](LICENSE) for the full terms.

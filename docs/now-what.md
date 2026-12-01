# Now what? From install to your first real sale

`./install.sh` has finished, freebeer opens at **http://taproom.local**, and you have the owner login. It's running in **practice mode**: you can ring up tabs, split checks and cash out, but no card is really charged. Cash taken in practice mode counts as practice too, so `./install.sh sample-data` can still clear it; once you connect a card processor, every sale counts as real.

This page is everything between here and taking real money, in order, with how long each step takes. Two kinds of time:

- **Your time:** hands on, at a screen or with a screwdriver.
- **Waiting:** account approvals and deliveries. Start these on day one so they overlap with everything else.

## The short version

| # | Step | Your time | Waiting | How |
|---|---|---|---|---|
| 1 | Apply for a card processor account | 30 min | 1–7 days for approval | [payments.md](payments.md) |
| 2 | Order a card reader | 10 min | 2–5 business days | [payments.md](payments.md) |
| 3 | Order the rest of the hardware you don't have | 30 min | 2–5 business days | [Hardware](#3-order-the-rest-of-the-hardware) |
| 4 | Put in your taps, menu and prices, and choose how tabs open | 1–3 hours (30 min from a Toast export) | | In the app |
| 5 | Set up your taxes | 30 min | | In the app |
| 6 | Make accounts for your managers | 15 min | | In the app |
| 7 | Separate the guest Wi-Fi from the staff network | 30–60 min | | Your router |
| 8 | Connect the receipt printer and cash drawer | 45 min | | In the app |
| 9 | Connect the card reader | 30 min | After 1 and 2 | In the app, [payments.md](payments.md) |
| 10 | Print the table QR codes | 30 min, plus printing | | In the app |
| 11 | HTTPS, only if guests will pay from their phones | 1 hour | Up to a day | [https.md](https.md) |
| 12 | A practice shift with your staff | 1–2 hours | | [Staff guide](staff-guide.md) |
| 13 | One real card payment and refund | 15 min | | In the app |

**In total:** roughly **one to two working days of your time**, spread over **one to two weeks** of calendar time. The calendar time is set almost entirely by step 1 (processor approval) and step 2 (the reader arriving); everything else fits in while you wait.

A schedule that works:

- **Day 1:** steps 1, 2 and 3 (applications and orders), then 4 and 5.
- **Days 2–5:** steps 6, 7 and 8 as the hardware arrives.
- **When the reader arrives:** steps 9 and 10, then 11 if you need it.
- **The day before opening:** steps 12 and 13.

## The steps

### 1. Apply for a card processor account

Stripe or Square. It's the processor, not freebeer, that moves card money into your bank account, so it has to verify the business first: legal name, EIN, owner details and bank account. Businesses that sell alcohol sometimes get extra review.

Do this first: it's the longest wait. [payments.md](payments.md) says which processor fits which needs and walks through the application.

### 2. Order a card reader

It has to be a particular kind: a **Stripe Reader S700** or **BBPOS WisePOS E** for Stripe, or a **Square Terminal** for Square. Readers that plug into a phone won't work. See [payments.md](payments.md), "Before you start".

### 3. Order the rest of the hardware

Most taprooms need:

| Thing | Roughly, at the time of writing | Notes |
|---|---|---|
| The taproom server (mini PC, Raspberry Pi 5 or Mac mini) | $150–600 | You already have this if `./install.sh` ran on it. |
| Tablet(s) for the bar | $150–600 each | Any modern tablet with a browser. A stand and a kiosk lock are worth it. |
| Receipt printer with a network (Ethernet) port | $250–400 | Epson TM-m30III or Star TSP143IV. Not USB-only. |
| Cash drawer | $80–150 | Plugs into the receipt printer, which opens it. |
| Card reader | $250–350 | Step 2. |
| Router that can run a separate guest Wi-Fi | $0–300 | You may already have one: step 7. |

More detail and alternatives: [step-by-step guide, Hardware and network](step-by-step.md#1-hardware-and-network).

### 4. Put in your taps, menu and prices

- **Taps:** the **tap setup** button in the top bar. For each tap: the beer, its style and strength, the keg size, and the pours you sell (flight pour, pint, growler, crowler) with their prices.
- **Everything else** (cans, food, merch): **Manager Settings → Menu & Categories**.
- **Coming from Toast?** Export your menu from Toast as a CSV and import it with **Manager Settings → Menu & Categories → Import Menu (Toast CSV)**. That gets you most of the way in about 30 minutes.
- **Happy hours and kick-the-keg discounts:** the **pricing rules** button in the top bar.
- **How tabs open:** **Manager Settings → Operations → How tabs are opened.** **Just tabs** (the default) gives staff a **New Tab** button and needs nothing else. **At bar seats & tables** opens tabs from a floor map instead, and is what table QR codes (step 10) are for; choosing it puts 4 bar seats and 4 tables on the map to start, which you arrange to match your room in **Venue Layout → Floor Plan Setup**.

### 5. Set up your taxes

**Manager Settings → Menu & Categories → Taxes & Tax Categories.** Add each tax you charge (state, city, liquor, any levy), group them into categories (say, "Alcohol" charges all three and "Food" only state and city), and put each menu item in its category. If you're not sure which taxes apply to what, a 20-minute call with your accountant is time well spent.

### 6. Make accounts for your managers

Bartenders and servers **don't need accounts**: ringing up sales needs no login. Accounts are for people who void tabs, refund, see reports or change settings.

**Manager Settings → Staff → Show staff accounts.** Make a role (for example "Manager", allowed to void, refund, add a tip after close and use the cash drawer), then add an account for each manager with that role. Keep the owner account for yourself.

### 7. Separate the guest Wi-Fi from the staff network

Guests' phones should be on a different Wi-Fi network from the bar tablets, printer and card reader. Most routers call this a **guest network**. The guest network needs to reach the taproom server's web page, and nothing else on the staff side.

If you have someone who looks after your network, this is an hour of their time. The details: [step-by-step guide, Network](step-by-step.md#network).

### 8. Connect the receipt printer and cash drawer

1. Plug the printer into the router with a network cable and switch it on.
2. Print its self-test page (usually: hold the feed button while switching it on) and note its **IP address**.
3. Ideally, give the printer a fixed address so it never changes: in the printer's own web page (type its IP address into a browser), or as a "DHCP reservation" in your router.
4. In freebeer: **Manager Settings → Receipts & Printer**. Check your brewery's name and address (they print at the top of every receipt) and enter the printer's IP address. Save.
5. Plug the cash drawer's cable into the back of the printer. In freebeer, open the **Cash Drawer** panel from the top bar, tap its settings icon (**Configure drawer hardware**), pick the drawer's model, and tap **Test Kick** to pop it open.

### 9. Connect the card reader

Once the processor has approved you and the reader has arrived: [payments.md](payments.md), "Register the reader" and "Connect it in freebeer". About 30 minutes; it ends with freebeer saying **Taking cards with Stripe** (or Square).

### 10. Print the table QR codes

1. **Manager Settings → Venue Layout → Table QR codes:** enter how many tables, click **Make QR codes to print**, and print. Cut along the dashed lines; laminating them, or using sticker paper, helps them survive spills.
2. Stick one on each table. Guests scan it to see what's on tap, order and (with step 11) pay.

### 11. HTTPS, only if guests will pay from their phones

Phones only show a card form on an HTTPS page. If guests will always pay at the bar, skip this. Otherwise: [https.md](https.md), about an hour, then reprint the table QR codes with the new address.

### 12. A practice shift with your staff

While freebeer is still in practice mode (or before you tell staff the reader is live), run a pretend shift: open tabs, pour, send orders from a phone at a table, split a check, void a mistake, cash out, and close the till. An hour with the [staff guide](staff-guide.md) open is enough for most people. Keep [support & fallback](support-and-fallback.md) handy for what to do when something goes wrong mid-service.

### 13. One real card payment and refund

With the reader connected, ring up something cheap, pay with your own card, check the money shows in your Stripe or Square dashboard, then refund it. That proves the whole path, refunds included, before your first real guest.

## Optional, later

- **Keg scales** that show what's left in each keg and catch over-pouring: an ESP32 board, a load cell and a bench scale per keg, about 2–4 hours of DIY per tap. [Step-by-step guide, Devices](step-by-step.md#4-devices).
- **Your tap list on your website**, live from the bar: [step-by-step guide, part 7](step-by-step.md#7-optional-put-your-tap-list-on-the-internet).
- **Backups to a USB drive:** plug one into the server, and freebeer copies an encrypted backup to it every hour.

## You're ready when

- [ ] Every tap and menu item is in, with the right prices and taxes.
- [ ] A receipt prints and the cash drawer pops.
- [ ] The card reader charged your card, and the refund went through.
- [ ] Managers can sign in for voids and refunds.
- [ ] Each table has its QR code, and a phone on the guest Wi-Fi can open it.
- [ ] Staff have done a practice shift.

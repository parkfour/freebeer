# Setting up freebeer, step by step

The whole process for a taproom, start to finish, with the technical detail behind each part. For the order to do things in and how long each takes, start with [Now what?](now-what.md); for connecting Stripe or Square click by click, [payments.md](payments.md); for HTTPS, [https.md](https.md).

1. [Hardware and network](#1-hardware-and-network)
2. [Install](#2-install)
3. [Payments](#3-payments)
4. [Devices](#4-devices): receipt printer, payment terminal, keg scales
5. [Go live](#5-go-live): table QR codes
6. [Show your staff](#6-show-your-staff)
7. [Optional: put your tap list on the internet](#7-optional-put-your-tap-list-on-the-internet)

Other guides: [staff guide](staff-guide.md) (every role, day to day), [support & fallback](support-and-fallback.md) (when something breaks mid-service), [demo deployment](demo-deployment.md) (a public demo for people to try), [developing freebeer](development.md).

---

## 1. Hardware and network

Specific product links change constantly — search current listings for these categories/specs rather than trusting a fixed URL from a document.

| Role | What to get | Why |
|---|---|---|
| **Taproom server** | Intel NUC (13th/14th-gen i3–i5, 16GB RAM, 256GB+ NVMe) *or* Raspberry Pi 5 (8GB) with an NVMe HAT *or* a Mac Mini (M-series, 16GB) | Runs the whole Docker stack. The Pi 5 is the cheapest/lowest-power option and fully supported (multi-arch images). Use SSD/NVMe, not SD-card-only, for Postgres. |
| **Bartender tablet(s)** | Any modern Android/iPad tablet, 10"+, with a kiosk-mode/guided-access browser | Just needs a browser pointed at `http://taproom.local/`. A dedicated stand + kiosk lock is worth it. |
| **Receipt printer** | Epson TM-m30III or Star TSP143IV (or any ESC/POS printer with **wired Ethernet**, not USB-only) | Well-documented ESC/POS command sets, static IP support — required for `PRINTER_IP`. |
| **Payment terminal** | See [Payments](#3-payments) | Confirm your processor/terminal supports whatever integration path you're actually building before buying. |
| **Keg scale** (experimental) | A platform/bench scale (150–250 lb capacity) + load cell + HX711 amplifier + ESP32 dev board per tap | See `hardware/esp32-scale/esp32-scale.ino`. Taps without a scale still work fine, just without variance detection. |
| **Network gear** | A router/AP supporting VLANs + guest network isolation (UniFi, TP-Link Omada, or similar) | See the topology below. |

### Network

POS devices (server, tablets, printer, payment terminal, scales) live on a trusted **Staff VLAN**; guest phones live on an isolated **Guest VLAN** that can reach the taproom server's web port but nothing else on the staff network.

```mermaid
flowchart TB
    subgraph internet["Internet (setup only)"]
        WAN[ISP / WAN]
    end

    subgraph router["Router / Access Point (VLAN-capable)"]
        RT[Router]
    end

    subgraph staffvlan["Staff VLAN — trusted, isolated"]
        SRV["Taproom Server<br/>taproom.local<br/>Postgres + MQTT + API + Nginx"]
        TAB["Bartender Tablet(s)"]
        PRN["ESC/POS Printer<br/>static IP, port 9100"]
        PAY["Payment Terminal<br/>static IP, LAN pattern"]
        SCALE["ESP32 Scales<br/>MQTT publish, port 1883"]
    end

    subgraph guestvlan["Guest VLAN — isolated from Staff VLAN"]
        PHONE1["Guest Phone"]
        PHONE2["Guest Phone"]
    end

    WAN -.->|"install-time only"| RT
    RT === SRV
    RT === TAB
    RT === PRN
    RT === PAY
    RT === SCALE
    RT -.->|"firewalled: web port only"| PHONE1
    RT -.->|"firewalled: web port only"| PHONE2
    PHONE1 -->|"http://taproom.local/table/&lt;qr-token&gt;"| SRV
    PHONE2 -->|"http://taproom.local/table/&lt;qr-token&gt;"| SRV
```

Firewall rule on the router: Guest VLAN → Staff VLAN allowed **only** to the server's web port (80); no guest device should ever reach Postgres (5432), MQTT (1883), the printer, or the payment terminal directly.

> **That firewall rule doesn't fully protect the admin API on its own.** Guest devices reach port 80, and everything under `/api/` — including `/api/admin/*` (Manager Settings, database backup/restore, table setup) — is proxied from that same port with no further distinction unless you set `STAFF_VLAN_CIDR` in `.env.prod` to your actual Staff VLAN subnet (`install.sh` sets it to the server's own network; see [Install](#2-install)). Leaving the placeholder default in place does **not** separate staff from guests if your Guest VLAN also happens to use a private address range, which most consumer routers default to. On top of that network gating, the specific sensitive actions within `/api/admin/*` — plus void and refund, which aren't under `/api/admin/*` at all — additionally require a real staff username+password, checked fresh every time (see [ARCHITECTURE.md: Staff privilege system](../ARCHITECTURE.md#staff-privilege-system-step-up-authentication)). Network position alone was the whole access control for the admin API before that existed; now it's one of two independent layers.

## 2. Install

You don't need a payment processor yet: freebeer starts in practice mode (`PAYMENT_PROVIDER=MOCK`, no real charges) and you can connect real payments later ([Payments](#3-payments)). Package and run the whole stack on the machine that'll live in the taproom (Mac Mini, Intel NUC, or Raspberry Pi 4/5).

```bash
git clone https://github.com/parkfour/freebeer.git && cd freebeer
./install.sh
```

`install.sh` (Linux + macOS):
1. Installs Docker if it's missing (Linux: official `get.docker.com` script; macOS: since Docker Desktop is a signed GUI installer, it prints instructions instead of a silent install).
2. Creates `.env.prod` from `.env.prod.example` on first run and fills it in, so there's nothing to edit to get started:
   - asks for the brewery's name and address (printed on receipts; or set `BREWERY_NAME`/`BREWERY_ADDRESS` before running it);
   - generates the database password, the owner's login (`owner` plus a random password, printed when the install finishes) and `BACKUP_ENCRYPTION_KEY`, so hourly backups can also be mirrored to a USB drive;
   - sets `VENUE_TIMEZONE` to the server's time zone and `STAFF_VLAN_CIDR` to the server's own network, which is where Manager Settings can be reached from. If guests share that network, read the warning under [Network](#network).

   Everything else in `.env.prod` (printer IP, payment processor, TLS) can be added later; restart the stack after editing it (below). On a second run, an existing `.env.prod` is left alone.
3. Builds and starts the full stack (`docker-compose.prod.yml`).
4. Sets the machine's mDNS hostname to `taproom` (Avahi on Linux, Bonjour/`scutil` on macOS — Bonjour ships built into macOS already), so every device on the taproom Wi-Fi can reach it at `http://taproom.local` with no IP to remember.
5. Registers a boot-time service (`systemd` unit on Linux, `launchd` daemon on macOS) so the stack comes back automatically after any reboot or power loss.

Internet access is required only for this one-time install (to fetch Docker and pull base images) — never again afterward.

### The stack

| Service | Image | Role |
|---|---|---|
| `postgres` | `postgres:16-alpine` | Persistent database, named volume, health-checked |
| `mqtt-broker` | built from `mosquitto/Dockerfile` (`eclipse-mosquitto:2` + baked-in config) | Scale telemetry broker, LAN-only |
| `pos-backend` | built from `backend/Dockerfile` | API + Socket.io + MQTT listener; migrates on every boot; starts with an empty menu (`./install.sh sample-data` loads a sample brewery on request; only the public demo seeds itself, and only into an empty database) |
| `pos-frontend` | built from `frontend/Dockerfile` | Nginx serving the bartender + guest UI, reverse-proxying `/api` and `/socket.io` to `pos-backend` |

Every service runs `restart: always` and is health-checked.

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build   # start/update
docker compose -f docker-compose.prod.yml ps                                    # status + health
docker compose -f docker-compose.prod.yml logs -f pos-backend                   # tail logs
```

### TLS (optional)

The base stack above serves plain HTTP — fine for a physically-isolated LAN, not fine the moment card data crosses a network anyone could join (a self-signed/private CA isn't a real fix: iOS in particular won't quietly trust one, and there's no way to get a guest's own phone to trust a CA you control). `docker-compose.tls.yml` layers real, browser-trusted HTTPS on top via Let's Encrypt, without changing anything about the base deploy if you don't use it.

It uses a **DNS-01** challenge rather than the more common HTTP-01: your domain's DNS provider proves ownership via a TXT record instead of an inbound HTTP request, so this box never needs a port forwarded or to be reachable from the internet at all — a real domain name is required (even for a purely local deploy, since it's Let's Encrypt's only way to verify anything), but it only needs an occasional *outbound* call to the DNS provider's API and Let's Encrypt's servers to renew (~every 60 days). Point the domain's DNS `A` record at wherever this box is actually reachable — a private LAN IP is completely fine for a local-only setup.

It's also **not tied to any one DNS provider**. Cert issuance runs through [`lego`](https://go-acme.github.io/lego/), which speaks DNS-01 to 100+ providers, picked purely by an env var — Cloudflare is the one with a documented, tested credential var below, but swapping in another means setting `LEGO_DNS_PROVIDER` and that provider's own credential var(s) from [lego's provider docs](https://go-acme.github.io/lego/dns/), nothing else changes.

**With Cloudflare, run `./install.sh https`** and follow [https.md](https.md): it sets everything below for you, including the DNS record.

By hand, for any other DNS provider:

1. In `.env.prod`, uncomment and set `TLS_DOMAIN`, `TLS_EMAIL`, `LEGO_DNS_PROVIDER` (defaults to `cloudflare`), and that provider's credential var (`CF_DNS_API_TOKEN` for Cloudflare: `Zone:DNS:Edit` and `Zone:Zone:Read` on just the one zone, nothing broader).
2. Point `TLS_DOMAIN`'s DNS `A` record at this box, and add the same name as a local DNS record on your router so it still resolves when the internet is down ([https.md, step 4](https.md#4-make-it-work-when-the-internet-is-down-15-minutes)).
3. `scripts/start-stack.sh --build`. It adds `docker-compose.tls.yml` whenever `TLS_DOMAIN` is set, and the boot service uses the same script, so HTTPS comes back after a reboot.

That starts two extra short-lived-by-design containers alongside the usual four: `cert-init` (one-shot — issues the certificate once, `pos-frontend` won't start until it succeeds) and `cert-renew` (long-running — checks daily, renews within 30 days of expiry, otherwise a no-op). `pos-frontend` switches to serving HTTPS on :443. On :80, requests for `TLS_DOMAIN` redirect to HTTPS, while any other name (`http://taproom.local` above all) still gets the app over plain HTTP: the fallback that needs no internet, for when the domain can't be looked up. `/health` always answers on plain HTTP, so nothing needs to be TLS-aware to check liveness. A renewed certificate is picked up on its own, with no manual restart.

## 3. Payments

Before you can take real payments, you need a real payment processor account and hardware. **[payments.md](payments.md) is the click-by-click owner's guide** (accounts, which readers work, getting each key, connecting in Manager Settings → Card Payments). This section is the background: what the integrations do and what has been verified.

> **Read this before you order hardware.** This repo ships `StripeTerminalAdapter` and `SquareTerminalAdapter` (`backend/src/payments/adapters/`). Both have been run against each vendor's sandbox, but not yet against a physical card reader. See [3.5](#35-whats-actually-wired-up-today) before assuming anything below is plug-and-play.

### 3.1 Create and verify a business account

Using Stripe as the concrete example (the most common self-serve option for card-present payments with programmatic control — Square and others follow a similar shape):

1. Sign up at Stripe and provide your legal business info: business name/type, EIN or SSN, business address.
2. Add a bank account for payouts.
3. Submit for verification. This can take a few days; a business that serves alcohol may trigger additional underwriting review — start this well before you plan to open.

### 3.2 Enable in-person payments

1. In the Stripe Dashboard: **Payments → Terminal**, enable it.
2. Create a **Location** representing your taproom's physical address. Every reader has to be registered to a Location.

### 3.3 Order and register hardware

1. Order a Stripe-compatible reader (their current lineup includes WiFi/countertop and mobile options — check Stripe's site for what's currently sold, hardware catalogs change).
2. Register the reader to your Location, either through the Dashboard or the API. This gives you a reader ID.

### 3.4 Get API credentials

1. **Developers → API keys** in the Dashboard gives you a publishable key and a **secret key**.
2. Treat the secret key like a password: it belongs server-side only (backend environment, never committed, never sent to the frontend). Don't put it in `.env.prod` if that file could ever be shared casually — see [Install](#2-install) for how this project handles secrets.
3. The real Stripe Terminal flow requires your **backend** to mint short-lived "connection tokens" (`POST https://api.stripe.com/v1/terminal/connection_tokens`, authenticated with the secret key). The reader/SDK on the client side uses that token to establish its session — this is fundamentally different from opening a raw TCP socket to the reader's IP, which is what this repo's current driver does.

### 3.5 What's actually wired up today

Both adapters' core steps (pre-authorize, capture, refund, adjust tip) were run against real Stripe and Square sandboxes on 2026-09-01, and the bugs that turned up were fixed. Still open:

- Neither has been run against a physical card reader, only each vendor's sandbox/simulator.
- **Stripe**: charging a saved card later (to add a tip after the tab closed) is built from Stripe's documentation, not yet run end to end. Whether post-capture tip adjustment works also varies by reader model and region.
- **Square**: charging a saved card later isn't implemented; it declines with a clear reason. Square's Terminal Checkout has also auto-completed on some account configurations, which would make "pre-authorize now, capture later" a single step; confirm against your account.

Before going live with either processor, budget time to:
- Get real sandbox/test credentials and run this system's payment integration tests against them (see the doc comment at the top of each adapter file for the specific fields it sends).
- Confirm the actual behavior of the two open questions above against your account.
- If neither vendor's shape matches your processor, `GenericRESTAdapter` (`backend/src/payments/adapters/GenericRESTAdapter.ts`) takes a field-mapping JSON config and can be pointed at most REST-based gateways without writing a new driver — see its unit tests (`backend/tests/unit/GenericRESTAdapter.test.ts`) for example configs.

### 3.6 Test safely before going live

- Use your processor's test mode and test card numbers — no real money moves.
- This repo's `MockAdapter` (`PAYMENT_PROVIDER=MOCK`, the default) already gives you a fully hardware-free way to run the whole tab lifecycle — open a tab, order, pre-auth, checkout — useful for staff training runs regardless of processor status.

### 3.7 A note on compliance (not legal advice)

Because only tokens ever flow into and are stored by this system (`PaymentTransaction.providerTransactionId` / `Tab.cardLastFour` — never a raw card number), it stays out of the harder tiers of PCI DSS scope. This is not a compliance guarantee; confirm your specific setup with your processor and, if you're unsure, a QSA.

## 4. Devices

**Receipt printer — set a static IP**
1. Print the printer's self-test/status page (usually hold the feed button while powering on) to find its current IP, or connect via USB once to configure it through the manufacturer's utility.
2. Log into the printer's web config page (`http://<printer-ip>`) and set a **static IP** on the Staff VLAN's subnet.
3. Enter that address in **Manager Settings → Receipts & Printer** (it takes effect at once, and receipts waiting to print go to it). `PRINTER_IP` in `.env.prod` is only the default until then.
4. Confirm port 9100 (raw ESC/POS) is enabled — on by default on Epson/Star network printers.

**Payment terminal — processor configuration** (once you've completed the account setup in [Payments](#3-payments), and confirmed the open questions in [3.5](#35-whats-actually-wired-up-today) against your account)
1. Connect the terminal to the Staff VLAN (Stripe/Square terminals talk to their processor's cloud API, not a raw local socket, so LAN connectivity is for internet access, not a direct backend-to-terminal link).
2. Connect it in **Manager Settings → Card Payments**: paste the key, choose the reader (Stripe) or pair the Terminal with a device code (Square), and switch. [payments.md](payments.md) has each click. It takes effect at once.
3. `PAYMENT_PROVIDER` / `PAYMENT_PROVIDER_CONFIG` in `.env.prod` still work and apply until anything is saved in Card Payments; `GENERIC_REST_WEBHOOK` (a field-mapped REST gateway) is only configurable in `.env.prod`.

**Keg scales (experimental)**

The scale firmware and its setup screens are new and haven't yet run against a real keg in service. Treat the readings as a guide, and expect rough edges; taps work the same without one.

Each scale is an ESP32 board with an HX711 amplifier and a load cell under the keg (wiring at the top of `hardware/esp32-scale/esp32-scale.ino`), on the **staff** Wi-Fi.

1. **Flash the firmware once**, over USB from the Arduino IDE (or PlatformIO): open `hardware/esp32-scale/esp32-scale.ino`, install the `HX711` (bogde) and `PubSubClient` libraries, pick your ESP32 board, and upload. Do this with the scale platform **empty**: its first boot saves the empty-platform zero, which every later boot reuses, so a power cut with a full keg on it doesn't make the keg read as empty.
2. **Calibrate it**, still in the Arduino IDE: open the Serial Monitor (115200 baud, "Newline"), put something of known weight on the platform, and send `CMD:CAL 20` (its weight in pounds). `CMD:TARE` re-zeroes it with the platform empty. Both are saved on the board.
3. **Save the staff Wi-Fi** in **Manager Settings → Keg Scales** (network name and password, once for all scales). The page never shows the saved password again.
4. **Add the scale**: **Add Scale**, pick its tap, plug the board into the computer and click **Set up over USB**. It writes the Wi-Fi and tap to the board and registers it; the board restarts, joins the Wi-Fi and appears in the list. This needs Chrome or Edge on the taproom's `https://` address, since browsers only allow USB access from HTTPS pages ([https.md](https.md)). Without that, send the same settings from the Serial Monitor, `CMD:CONFIG {"ssid":"…","pass":"…","tap":1,"host":"taproom.local"}`, then enter the board's MAC address under Add Scale.
5. **Enter each keg's empty weight**: in the Keg Scales list, click the tap's **Set empty keg weight** and type it in pounds (weigh an empty one; about 30 lb for a half barrel, 16 lb for a sixtel). Readings for a tap are ignored until it has one. Optionally add the beer's final gravity and serving temperature, which converts weight to ounces more precisely than treating beer as water (about 1% for a typical beer).

The board keeps its own tap and calibration and reports them every 5 minutes (`POST /api/scales/announce`, staff network only), so to move a scale to another tap, set it up over USB again. **Firmware updates over Wi-Fi** (the OTA buttons) send each scale the file in `hardware/firmware/`; [its README](../hardware/firmware/README.md) says how to build and place it.

## 5. Go live

Print the table QR codes from **Manager Settings → Venue Layout → Table QR codes**: choose how many tables and the address guests' phones open (`http://taproom.local`, or your `https://` address once [HTTPS](https.md) is set up), sign in, print, and cut along the dashed lines. Each table gets a random, unguessable token rather than its plain number (see [ARCHITECTURE.md: Guest table QR tokens](../ARCHITECTURE.md#guest-table-qr-tokens) for why). Printing again is safe: tokens are minted once and reused, so stickers already on tables keep working. If a sticker is lost or compromised, regenerate that one table's token with `POST /api/admin/tables/:id/regenerate-token` (the old one stops working immediately) and reprint it.

The command-line version still exists for scripting: `STAFF_USERNAME=owner STAFF_PASSWORD=... npm run qrcodes -- 20` (needs Node.js), writing `qrcodes/print-sheet.html`.

To load-test a running install before opening night, see [Developing freebeer](development.md#load-testing-before-an-opening-night).

## 6. Show your staff

1. **Turn on the taproom computer.** It boots the whole system automatically — nothing to click or launch.
2. **On the bartender tablet**, open a browser and go to `taproom.local` (or tap the saved bookmark). This is your POS screen for the shift.
3. **To open a tab**: tap **New Tab** in the top bar (or, if the venue opens tabs at seats and tables, open the floor plan with the map icon and tap an empty bar seat or table), and give the tab a name. Then tap a category on the left, pick a beer and a pour size to add it.
4. **Guests ordering from their phones**: each table has a QR code — guests scan it, browse the menu, and send drink requests straight to your screen. A gold **"GUEST ORDERS"** bar appears when one comes in — tap the green check to pour it and add it to their tab, or the red X to decline.
5. **"Local Server: Offline"** just means this tablet lost its connection to the taproom computer — check the tablet's Wi-Fi and that the little computer box has power. It reconnects automatically.
6. **After a power outage**: give it about a minute — everything restarts itself automatically, including open tabs and current keg levels. Nothing to do.
7. **Printer out of paper**: reload it. The sale itself is never lost — a receipt that failed to print while offline is automatically retried within a couple minutes of the printer being reachable again. You can also just tell the guest their total from the screen in the meantime.

This is the short version — see [the staff guide](staff-guide.md) for the full walkthrough of every role and feature, and [support & fallback](support-and-fallback.md) for troubleshooting anything else that comes up mid-service.

## 7. Optional: put your tap list on the internet

Everything above assumes the taproom stays on its own LAN, reachable only by devices physically there — that's the default, and the whole system is built to work completely normally with no internet connection at all. `docker-compose.tunnel.yml` is the optional, separate case where you *also* want people to check what's on tap without joining your Wi-Fi — e.g. so a "what's on tap" link stays live and accurate instead of a separately-maintained page going stale the moment someone forgets to update it.

**The approach: proxy the real API, don't mirror it** — via a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), which needs no inbound port-forward (`cloudflared` makes an *outbound* connection to Cloudflare; nothing opens on your router) and terminates TLS at Cloudflare's edge automatically, independent of and unrelated to this project's own LAN TLS setup ([Install](#tls-optional)).

1. In the Cloudflare Zero Trust dashboard: Networks → Tunnels → create a tunnel (Cloudflared) → copy the token it gives you into `CLOUDFLARE_TUNNEL_TOKEN` in `.env.prod`.
2. In that same tunnel's Public Hostnames tab, route your chosen hostname to `http://pos-frontend-public:80`.
3. `docker compose -f docker-compose.prod.yml -f docker-compose.tunnel.yml --env-file .env.prod up -d --build`

That starts `cloudflared` plus `pos-frontend-public` — a **second, separate** nginx (same image, different config, no ports published to the host — only `cloudflared` can reach it) that can only ever proxy `GET /api/taps`, `GET /api/items`, and `GET /guest/menu`, and serve the static app shell so `/menu` actually renders. Nothing else is proxied there at all — not `/api/admin/*`, not the bartender rail, not even the rest of `/api/guest/*`. That's deliberate defense in depth: even a mistake in the dashboard's hostname routing can't expose more than `pos-frontend-public` is *capable* of forwarding, regardless of what path someone requests.

**Guest ordering through the tunnel is deliberately not included yet**, even though the per-table QR token would make the ordering *routes themselves* safe to expose (see [ARCHITECTURE.md: Guest table QR tokens](../ARCHITECTURE.md#guest-table-qr-tokens)) — Socket.io broadcasts every event (tap volumes, every table's order activity) to every connected client with no per-table scoping today, so exposing `/socket.io/` here would leak every table's live activity to anyone who opened the page, not just their own. See [ARCHITECTURE.md's tunnel section](../ARCHITECTURE.md#public-tunnel-optional) for what fixing that would take.

- **Caching**: nothing in front of `pos-frontend-public` caches today — a traffic spike on a publicly-shared tap-list link hits the same Postgres instance running the actual bar, on what's likely home-server-class hardware. A short edge cache on `GET /api/taps` / `GET /guest/menu` specifically (trivial with Cloudflare's cache rules) keeps a popular link from slowing down checkout for people standing at the bar.
- **This is explicitly best-effort.** If the tunnel is down, the public menu link is unreachable — and that's fine. Nothing about running the actual taproom depends on it; only this optional, additive convenience does.

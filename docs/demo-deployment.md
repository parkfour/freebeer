# Public demo deployment

A pedantic, step-by-step runbook for standing up a public demo of freebeer
on your own VPS, exposing all three of the app's network-zone experiences
on their own hostnames (`demo-internal`, `demo-customer`, `demo-offsite`),
with a nightly cron job that wipes it back to a clean, seeded starting
state. This is **not** how you'd deploy freebeer to a real brewery — see
the [step-by-step guide](step-by-step.md) for that. Everything here exists only
because a demo needs to (a) survive strangers clicking on everything and
(b) never touch real money.

**Read this whole document before running anything.** Several steps below
deliberately turn off protections (`STAFF_VLAN_CIDR=0.0.0.0/0`, a
published owner password) that would be a real security mistake on a real
venue's deployment — every place that happens is called out explicitly,
but the callouts only help if you've seen them before you start typing.

## What you end up with

One VPS running one Docker Compose stack (Postgres, an embedded MQTT
broker, the backend, and one nginx frontend container), reachable at
three hostnames that all serve the *same, fully open* application — see
"Design decision: wide open" below for why. Each hostname just lands you
somewhere different by default:

| Hostname | Lands on | Represents |
|---|---|---|
| `demo-internal.<yourdomain>` | `/` — the bartender rail | The Staff VLAN experience |
| `demo-customer.<yourdomain>` | `/table/demo-table-N` — guest ordering at one of four demo tables, picked at random per visit | The Guest VLAN experience |
| `demo-offsite.<yourdomain>` | `/menu` — read-only tap list | The public-tunnel experience |

Because it's one shared backend, anything one visitor does (ringing up a
drink, changing the theme in Manager Settings, voiding a tab) is visible
to everyone else looking at any of the three hostnames, live. That's
intentional — it's the same live-sync behavior the real product has
across bartender rail / handheld / guest phones, just now visible to
strangers on the internet instead of one taproom's own devices. A cron
job (step 6) wipes it back to a blank slate every night specifically so
that's an acceptable thing to let happen.

This document (Steps 1–6 below) covers a plain public VPS that owns its
own IP and terminates its own TLS via DNS-01/Let's Encrypt. If your box
instead sits behind a reverse proxy you manage separately (a different
host, or another service on the same host, that already owns the public
IP/ports 80+443) — see "Alternative topology: origin behind an
externally-managed reverse proxy" near the end instead; it's a
self-contained path, skip Steps 1–6 entirely if that's your situation.

## Design decision: wide open, not access-restricted

Real freebeer enforces Staff VLAN vs. Guest VLAN separation at the
network layer — a guest's phone physically cannot reach `/api/admin/*`
because it's never on the same network segment. A single public VPS with
three hostnames can't reproduce that: nginx can restrict *routes* per
hostname, but it can't stop a visitor on `demo-customer` from typing
`demo-internal.<yourdomain>/settings` into their address bar and getting
there just fine, since it's the same backend either way. Rather than
build a fake version of network separation that doesn't actually hold up,
this setup is deliberately **wide open** — all three hostnames can reach
every route, including Manager Settings — with a demo owner login
published right on the page (see step 5) so visitors can genuinely try
the privileged step-up-auth flow rather than just being blocked by it.
If you want real per-hostname access restriction instead, see the "If you
want stricter separation instead" note at the end.

## Prerequisites

- A VPS with a public IPv4 address, Docker and Docker Compose v2 (this
  was written against Compose v2.x/v5.x's syntax; run `docker compose
  version` and confirm it's not v1's old `docker-compose` binary), and
  at least 2 GB RAM / 20 GB disk. Nothing here needs GPU or special
  hardware — this is the same stack `docker-compose.prod.yml` runs on a
  Mac Mini/NUC/Raspberry Pi for a real taproom, just without a receipt
  printer or MQTT scale attached.
- A domain you control, with DNS hosted somewhere lego supports for
  DNS-01 (this doc assumes Cloudflare, matching the one credential
  variable already documented in `.env.prod.example` — see
  <https://go-acme.github.io/lego/dns/> for every other supported
  provider if you use something else).
- `git` and `ssh` access to this repo's remote from the VPS (or a way to
  copy the repo there another way).

## Step 1 — Provision the VPS

1. SSH into the VPS.
2. Confirm Docker is installed and you can run it without `sudo` (or
   prefix every `docker`/`docker compose` command below with `sudo` —
   this doc doesn't repeat that on every line):
   ```
   docker run hello-world
   ```
   If that fails with a permissions error, either add your user to the
   `docker` group (`sudo usermod -aG docker $USER`, then log out and back
   in) or install Docker following <https://docs.docker.com/engine/install/>
   for your VPS's distro.
3. Confirm outbound HTTPS works (needed to reach Let's Encrypt and your
   DNS provider's API):
   ```
   curl -sI https://acme-v02.api.letsencrypt.org/directory | head -1
   ```
   Expect `HTTP/2 200`.
4. **Do not** open or forward any inbound port yet beyond what your VPS
   provider's firewall already allows for SSH — this deployment uses
   DNS-01 for certificates (see `docker-compose.tls.yml`'s own header
   comment), so nothing needs to be internet-reachable until you
   deliberately open ports 80/443 in step 4.

## Step 2 — DNS

1. In your DNS provider's dashboard, add three **A records**, all
   pointing at the VPS's public IPv4 address:
   - `demo-internal.<yourdomain>`
   - `demo-customer.<yourdomain>`
   - `demo-offsite.<yourdomain>`
2. If you're using Cloudflare, set each record's proxy status to **DNS
   only** (the grey cloud, not the orange one) while you get this
   working — Cloudflare's proxy would terminate its own TLS in front of
   yours, which is not what this setup does (it's not using Cloudflare
   Tunnel here, since a VPS already has a direct public IP and doesn't
   need it — see `docker-compose.tunnel.yml`'s own doc if you ever want
   that path instead for a box with no public IP). You can turn proxying
   back on later once you've confirmed direct TLS works, but this
   runbook assumes it stays off.
3. Confirm all three resolve to the right IP before continuing (DNS
   propagation can take a few minutes to a few hours depending on your
   provider and previous TTLs):
   ```
   dig +short demo-internal.<yourdomain>
   dig +short demo-customer.<yourdomain>
   dig +short demo-offsite.<yourdomain>
   ```
   Each must print your VPS's IP and nothing else. Do not proceed to
   step 4 until all three do — a premature cert request against a
   not-yet-resolving domain will fail and can eat into Let's Encrypt's
   rate limits for repeated attempts.

## Step 3 — Get the code onto the VPS and configure it

1. Clone the repo (or pull it, if it's already there):
   ```
   git clone <this repo's URL> freebeer-demo
   cd freebeer-demo
   ```
2. Copy the demo env template and open it in an editor:
   ```
   cp .env.demo.example .env.demo
   nano .env.demo   # or your editor of choice
   ```
3. Edit these fields (every other field's default from the template is
   fine to leave as-is):
   - `DEMO_DOMAIN_ROOT` → your actual domain (e.g. `freebeer.dev` if
     your three hostnames are `demo-internal.freebeer.dev` etc.)
   - `DEMO_CUSTOMER_DOMAIN` / `DEMO_OFFSITE_DOMAIN` → the full
     `demo-customer.<yourdomain>` / `demo-offsite.<yourdomain>` hostnames
   - `TLS_DOMAIN` → `demo-internal.<yourdomain>` **exactly** — this one
     has to be the *first* hostname alphabetically-or-not, it just has to
     match what `docker-compose.demo.yml` passes as the first `--domains`
     flag, which is `demo-internal`. Getting this wrong means nginx looks
     for a certificate file that doesn't exist and refuses to start.
   - `TLS_EMAIL` → a real email you control (Let's Encrypt uses this for
     expiry notices, not for anything user-facing)
   - `CF_DNS_API_TOKEN` → a Cloudflare API token scoped to
     **Zone → DNS → Edit** on just your one zone (create one at
     <https://dash.cloudflare.com/profile/api-tokens> → "Create Token" →
     "Edit zone DNS" template → restrict to the one zone). Do not use
     your Cloudflare Global API Key — that's account-wide and far more
     access than this needs.
   - `POSTGRES_PASSWORD` → any password (this database only ever holds
     demo data that gets wiped nightly — a strong password is still good
     practice since this VPS is internet-facing, but nothing catastrophic
     hinges on it)
   - `OWNER_PASSWORD` → leave as `demo1234` (or change it — but if you
     do, also update `frontend/src/components/DemoBanner.tsx`'s banner
     text before rebuilding, since it currently hardcodes `demo1234` in
     what visitors see on-screen)
   4. **Leave `PAYMENT_PROVIDER`/`GUEST_PAYMENT_PROVIDER` as `MOCK`.**
      `docker-compose.demo.yml` force-overrides both to `MOCK` regardless
      of what's in this file, specifically so a typo here can never
      accidentally point a public demo at a real payment processor — but
      don't rely on that as your only safeguard; never put real
      credentials in `.env.demo` in the first place. The compose file
      also sets `DEMO_MODE=true`, which refuses every change in Manager
      Settings → Card Payments (anyone can sign in as the owner on a
      demo, and a visitor's own live Stripe keys would otherwise charge
      other visitors' real cards) and stops visitors changing the
      published owner account.
5. Double-check `STAFF_VLAN_CIDR=0.0.0.0/0` is still there and you
   understand what it means (see "Design decision: wide open" above) —
   this is the one line in this whole setup that would be a genuine
   security mistake anywhere else in this codebase.

## Step 4 — First boot

1. From the repo root on the VPS:
   ```
   docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml -f docker-compose.demo.yml --env-file .env.demo up -d --build
   ```
   This will take a few minutes the first time (building both images,
   issuing a real Let's Encrypt certificate covering all three
   hostnames, running database migrations, and seeding baseline demo
   data). Real-time progress:
   ```
   docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml -f docker-compose.demo.yml --env-file .env.demo logs -f
   ```
2. Confirm every container is healthy:
   ```
   docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml -f docker-compose.demo.yml --env-file .env.demo ps
   ```
   `postgres`, `pos-backend`, and `pos-frontend` should all show
   `healthy` (`cert-init` should show `Exited (0)` — it's meant to run
   once and stop; `cert-renew` and `mqtt-broker` just show `Up`, they
   have no healthcheck).
3. **The very first time only**, seed the fixed demo table (every
   subsequent nightly reset does this automatically — see step 6 — but
   nothing has run the reset script yet):
   ```
   ./scripts/reset-demo.sh
   ```
   Yes, this re-runs the whole first-boot sequence (stop, wipe, restart,
   seed) — that's fine and expected, it's idempotent. This is also a
   good first real test that the reset script itself works before you
   put it on a cron schedule you won't be watching.

## Step 5 — Verify all three hostnames

Open each of these in a real browser (not `curl` — you want to see the
actual app render, including the demo banner):

1. `https://demo-internal.<yourdomain>` — should load the bartender rail
   directly. Confirm the amber demo banner is visible at the top of the
   page (if it's not, `VITE_DEMO_MODE` didn't make it into the build —
   see Troubleshooting). Click the gear icon → Manager Settings, log in
   with `owner` / `demo1234` (or whatever you set), confirm it works and
   you can see the build-info footer (version/commit) at the bottom of
   the nav.
2. `https://demo-customer.<yourdomain>` — should redirect straight to
   `/table/demo-table-1` through `-4` (a random one per visit) and show
   the guest ordering view for that table.
   Add something to an order and submit it, then check it shows up live
   on `demo-internal`'s bartender rail (open both in separate tabs to
   confirm the real-time sync).
3. `https://demo-offsite.<yourdomain>` — should redirect to `/menu`, the
   read-only tap list.
4. On any of the three, confirm `https://<hostname>/health` returns
   `ok` in plain text, and that plain `http://` (no `s`) redirects to
   `https://`.
5. Confirm the certificate is real and browser-trusted (no "not secure"
   warning, and clicking the padlock shows it was issued by Let's
   Encrypt for all three hostnames as one certificate's Subject
   Alternative Names).

If any of this doesn't work, see Troubleshooting before moving on to the
cron job — you don't want a scheduled job silently failing the same way
every night with nobody watching.

## Step 6 — Install the nightly reset cron job

1. Decide what time to reset (pick a low-traffic hour in whatever
   timezone matters to you — the example below resets at 04:00 UTC).
2. Edit the VPS's crontab:
   ```
   crontab -e
   ```
3. Add this line, replacing `/home/you/freebeer-demo` with wherever you
   actually cloned the repo in step 3:
   ```
   0 4 * * * /home/you/freebeer-demo/scripts/reset-demo.sh >> /home/you/freebeer-demo-reset.log 2>&1
   ```
   Pedantic breakdown of that cron expression: `0 4 * * *` means minute
   0, hour 4, every day of the month, every month, every day of the
   week — i.e. 04:00 every day, in whatever timezone `cron` itself runs
   in on this VPS (check with `date`; most VPS images default to UTC,
   but confirm rather than assume — run `timedatectl` if available).
4. Save and exit your editor (in `nano`, that's Ctrl+O, Enter, Ctrl+X).
5. Confirm the job is installed:
   ```
   crontab -l
   ```
6. **Don't just trust it — verify it actually fires once**, either by
   waiting for the scheduled time or by running it manually right now
   and confirming the log file gets written:
   ```
   ./scripts/reset-demo.sh >> /home/you/freebeer-demo-reset.log 2>&1
   tail -30 /home/you/freebeer-demo-reset.log
   ```
   You should see the `[reset-demo <timestamp>]` progress lines ending
   in `Done. Demo reset to base configuration.` with no `WARNING` line
   above it. Re-check all three hostnames from Step 5 afterward — they
   should all be back to a fresh, empty-tab, default-theme state.
7. Set up basic log rotation so `freebeer-demo-reset.log` doesn't grow
   forever — either `logrotate` (add a stanza pointing at that path) or,
   simplest, just periodically `truncate -s 0 /home/you/freebeer-demo-reset.log`
   from its own weekly cron entry if you don't want to bother with
   `logrotate` for one file.

## Updating the demo later

When you want to push a newer version of the app to the demo:
```
cd freebeer-demo
git pull
docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml -f docker-compose.demo.yml --env-file .env.demo up -d --build
```
This rebuilds and restarts without touching the certificate (still
valid, `cert-init` skips re-issuing) or the current demo data (only the
nightly cron wipes that, not a redeploy) — if you specifically want a
clean slate right after updating, run `./scripts/reset-demo.sh`
afterward too.

## Tearing it down

```
docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml -f docker-compose.demo.yml --env-file .env.demo down
docker volume rm taproom-demo_taproom_pg_data taproom-demo_taproom_certs taproom-demo_taproom_backups taproom-demo_taproom_mqtt_data
crontab -e   # remove the reset-demo.sh line
```
Also remove the three DNS A records if you're not reusing the domain for
anything else.

## Alternative topology: origin behind an externally-managed reverse proxy

Use this instead of Steps 1–6 above when the box running freebeer doesn't
own a public IP/ports 80+443 itself — it sits behind a reverse proxy you
already run separately (a different host, or another service on the same
host) that terminates TLS and forwards to this box over plain HTTP. This
is exactly the setup `docker-compose.demo-origin.yml` +
`frontend/nginx.demo-origin.conf.template` were built for — no DNS-01, no
Let's Encrypt, no `cert-init`/`cert-renew` containers at all; there's no
certificate for this box to own in this mode.

1. **Get the code onto the box and configure it**, same as Step 3 above,
   except:
   - Skip `TLS_DOMAIN`, `TLS_EMAIL`, and `CF_DNS_API_TOKEN` entirely —
     none of them apply here.
   - Add `DEMO_TOPOLOGY=origin` to `.env.demo` — `scripts/reset-demo.sh`
     reads this to pick the right Compose file set (it defaults to `tls`
     for backward compatibility, so this line is required here, not
     optional).
   - Set `DEMO_ORIGIN_PORT` to an internal-only port for the reverse
     proxy to target (default `8080` — change it if that collides with
     something already running on this box; nothing outside the box
     needs to reach it directly).
2. **First boot**:
   ```
   docker compose -f docker-compose.prod.yml -f docker-compose.demo-origin.yml --env-file .env.demo up -d --build
   ./scripts/reset-demo.sh
   ```
   (The same "run the reset script once by hand the first time" reasoning
   as Step 4.3 above applies — it seeds the fixed demo table.) Confirm
   `postgres` and `pos-backend` are `healthy`, `pos-frontend` is `Up`,
   with:
   ```
   docker compose -f docker-compose.prod.yml -f docker-compose.demo-origin.yml --env-file .env.demo ps
   ```
3. **Configure your reverse proxy** to terminate TLS for the three
   hostnames and forward to this box's `DEMO_ORIGIN_PORT`, preserving
   `Host` and setting `X-Forwarded-Proto` — the origin container routes
   each hostname to its own landing page off `Host`, and trusts
   `X-Forwarded-Proto` for anything scheme-sensitive. An nginx example
   (adapt for Caddy/Traefik/whatever you already run):
   ```nginx
   server {
       listen 443 ssl;
       server_name demo-internal.<yourdomain> demo-customer.<yourdomain> demo-offsite.<yourdomain>;

       ssl_certificate     /path/to/fullchain.pem;
       ssl_certificate_key /path/to/privkey.pem;

       location / {
           proxy_pass http://<this-box's-address>:<DEMO_ORIGIN_PORT>;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto https;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection "upgrade";
       }
   }
   ```
4. **DNS**: point the three A/CNAME records at wherever the reverse proxy
   itself is reachable — not at this box, unless the proxy and this box
   are the same machine.
5. **Verify**, same checks as Step 5 above — except the certificate is
   whatever your reverse proxy presents (its own Let's Encrypt cert, an
   internal CA, etc.), not one issued by this stack.
6. **Nightly reset cron job**: identical to Step 6 above — install the
   same `scripts/reset-demo.sh` crontab line on this box. The script
   already reads `DEMO_TOPOLOGY=origin` from `.env.demo` and picks the
   right Compose files on its own.
7. **Updating later**:
   ```
   cd freebeer-demo
   git pull
   docker compose -f docker-compose.prod.yml -f docker-compose.demo-origin.yml --env-file .env.demo up -d --build
   ```
   Same caveat as "Updating the demo later" above: this rebuilds and
   restarts without touching current demo data — run
   `./scripts/reset-demo.sh` afterward if you want a clean slate too.
8. **Tearing it down**:
   ```
   docker compose -f docker-compose.prod.yml -f docker-compose.demo-origin.yml --env-file .env.demo down
   docker volume rm taproom-demo_taproom_pg_data taproom-demo_taproom_backups taproom-demo_taproom_mqtt_data
   crontab -e   # remove the reset-demo.sh line
   ```
   (No `taproom-demo_taproom_certs` volume here — this topology never
   creates one.) Also remove the reverse proxy's config block for the
   three hostnames and the DNS records, if you're not reusing them.

## Troubleshooting

- **`cert-init` container exits non-zero / no certificate appears**:
  check its logs (`docker compose ... logs cert-init`). The most common
  cause is DNS not actually resolved yet (re-check step 2's `dig`
  commands) or `CF_DNS_API_TOKEN` not scoped correctly (it needs
  `Zone:DNS:Edit` on the specific zone `DEMO_DOMAIN_ROOT` belongs to).
  Let's Encrypt's DNS-01 challenge has to see the TXT record it asks
  lego to create — a token that can't write DNS records fails silently
  from freebeer's side, only lego's own log line says why.
- **Browser shows a certificate error / wrong domain**: almost always
  `TLS_DOMAIN` not exactly matching the first `--domains` flag
  (`demo-internal.<yourdomain>`) — re-check `.env.demo`, then
  `docker compose ... restart pos-frontend`.
- **No demo banner visible**: confirms `VITE_DEMO_MODE` wasn't `"true"`
  at build time. Force a clean rebuild of just the frontend:
  ```
  docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml -f docker-compose.demo.yml --env-file .env.demo build --no-cache pos-frontend
  docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml -f docker-compose.demo.yml --env-file .env.demo up -d pos-frontend
  ```
- **`demo-customer` doesn't redirect to the table, 404s, or shows an
  error**: the fixed demo table row probably doesn't exist yet — this
  only gets created by `scripts/reset-demo.sh`'s SQL step, not by the
  base seed. Run `./scripts/reset-demo.sh` once by hand.
- **Manager Settings login fails with `owner` / `demo1234`**: the owner
  account is only created if zero `StaffUser` rows exist at backend
  startup with `OWNER_USERNAME`/`OWNER_PASSWORD` set — if you've been
  poking at the database directly, or the reset script's volume-wipe
  step didn't actually run (check its log output), this account may
  never have been (re-)created. Confirm with:
  ```
  docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml -f docker-compose.demo.yml --env-file .env.demo exec postgres psql -U freebeer -d freebeer -c 'select username from staff_users;'
  ```
- **The reset script's health-check loop times out**: `pos-backend` can
  take longer than 60 seconds to become healthy right after a full
  volume wipe (migrations + seed both run before the healthcheck can
  pass) on a slow/small VPS. The script still proceeds and prints a
  warning rather than hanging forever — check
  `docker compose ... logs pos-backend` if the SQL seed step after it
  then also fails (it needs `postgres` up, which it almost certainly is
  even if `pos-backend` is still migrating).

## If you want stricter separation instead

If, after trying the wide-open version, you decide you actually want
`demo-customer`/`demo-offsite` to be unable to reach `/api/admin/*` or
the bartender rail (a more faithful, but more work, recreation of the
real Staff VLAN / Guest VLAN split): the pattern to copy is
`frontend/nginx.public.conf` (the existing narrow, read-only-menu config
built for the real Cloudflare Tunnel public-exposure case) — give
`demo-customer`/`demo-offsite` their own `server { server_name ...; }`
blocks in `nginx.demo.conf.template` with only the specific `location`
blocks each should actually reach (guest ordering routes for
`demo-customer`, the three read-only routes `nginx.public.conf` already
proxies for `demo-offsite`), instead of the one shared unrestricted
block this version uses. That's a real, separate piece of work, not a
config toggle — this document doesn't build it, since it wasn't what was
asked for here.

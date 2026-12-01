#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 ParkFour, LLC
# SPDX-License-Identifier: AGPL-3.0-or-later

# One-command installer for the freebeer taproom POS. From a clone:
#
#   ./install.sh          # install, or update an existing install
#   ./install.sh https    # later: browser-trusted HTTPS (docs/https.md)
#
# What this does, in order:
#   1. Installs Docker if it isn't already present (Linux only — see note below).
#   2. Creates .env.prod from the template on first run, filled in with
#      generated passwords, this network's subnet, the time zone, and the
#      brewery's name (asked for, or BREWERY_NAME/BREWERY_ADDRESS from the
#      environment), so the quick start in README.md needs no editing.
#   3. Builds and starts the full production stack (docker-compose.prod.yml).
#   4. Configures the machine's mDNS hostname so it's reachable at http://taproom.local
#   5. Registers a boot-time service (systemd on Linux, launchd on macOS) so the
#      stack comes back automatically after a power interruption or reboot.
#
# Internet access is required for THIS installer (to fetch Docker and pull base
# images) but never again afterwards — the running stack has zero runtime
# internet dependencies.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$REPO_DIR/docker-compose.prod.yml"
ENV_FILE="$REPO_DIR/.env.prod"
ENV_EXAMPLE="$REPO_DIR/.env.prod.example"
MDNS_HOSTNAME="${TAPROOM_HOSTNAME:-taproom}"

log()  { printf '\033[1;36m==>\033[0m %s\n' "$1"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$1"; }
die()  { printf '\033[1;31mERROR:\033[0m %s\n' "$1" >&2; exit 1; }

OS="$(uname -s)"

# ---------------------------------------------------------------------------
# 1. Docker
# ---------------------------------------------------------------------------
ensure_docker() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    log "Docker is already installed."
    return
  fi

  case "$OS" in
    Linux)
      log "Docker not found — installing via the official convenience script (get.docker.com)..."
      curl -fsSL https://get.docker.com | sh
      if ! command -v docker >/dev/null 2>&1; then
        die "Docker install script finished but 'docker' is still not on PATH. Install manually: https://docs.docker.com/engine/install/"
      fi
      sudo systemctl enable --now docker
      # Let the invoking user run docker without sudo (takes effect next login).
      if [ -n "${SUDO_USER:-}" ]; then
        sudo usermod -aG docker "$SUDO_USER" || true
      elif [ -n "${USER:-}" ]; then
        sudo usermod -aG docker "$USER" || true
      fi
      warn "Added your user to the 'docker' group — log out/in (or reboot) for that to take effect if 'docker ps' below fails."
      ;;
    Darwin)
      die "Docker Desktop isn't something this script can safely install unattended on macOS (it's a signed GUI installer). Install it from https://www.docker.com/products/docker-desktop/, start it once, then re-run ./install.sh.
Also enable: Docker Desktop > Settings > General > \"Start Docker Desktop when you log in\" and \"Restart containers when Docker Desktop starts\" — required for automatic recovery after a reboot/power loss."
      ;;
    *)
      die "Unsupported OS: $OS. This installer supports Linux and macOS."
      ;;
  esac
}

# ---------------------------------------------------------------------------
# 2. .env.prod
# ---------------------------------------------------------------------------
OWNER_PASSWORD_CREATED=""

# Sets KEY=value in .env.prod, replacing the line (commented out or not) that
# the template has for it. Plain file rewrite rather than `sed -i`, whose
# flags differ between GNU (Linux) and BSD (macOS).
set_env() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  awk -v key="$key" -v line="$key=$value" '
    !done && ($0 ~ "^#? ?" key "=") { print line; done = 1; next }
    { print }
    END { if (!done) print line }
  ' "$ENV_FILE" > "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

random_secret() { openssl rand -base64 "$1" | tr -d '/+=\n' | cut -c1-"$2"; }

# The subnet this server is on, e.g. 192.168.1.0/24: staff devices on it
# can reach Manager Settings. Empty if it can't be worked out.
detect_subnet() {
  case "$OS" in
    Linux)
      local dev
      dev="$(ip route show default 2>/dev/null | awk '{print $5; exit}')"
      [ -n "$dev" ] && ip route show dev "$dev" scope link proto kernel 2>/dev/null | awk '$1 ~ /\// {print $1; exit}'
      ;;
    Darwin)
      local dev ip mask
      dev="$(route -n get default 2>/dev/null | awk '/interface:/ {print $2}')"
      ip="$(ipconfig getifaddr "$dev" 2>/dev/null)"
      mask="$(ipconfig getoption "$dev" subnet_mask 2>/dev/null)"
      [ -n "$ip" ] && [ -n "$mask" ] || return 0
      local IFS=. bits=0 i
      local -a a=($ip) m=($mask) n
      for i in 0 1 2 3; do
        n[i]=$(( a[i] & m[i] ))
        while [ "${m[i]}" -gt 0 ]; do bits=$(( bits + (m[i] & 1) )); m[i]=$(( m[i] >> 1 )); done
      done
      echo "${n[0]}.${n[1]}.${n[2]}.${n[3]}/$bits"
      ;;
  esac
}

ask() {
  local prompt="$1" default="$2" answer=""
  if [ -t 0 ]; then
    read -r -p "$prompt [$default]: " answer || true
  fi
  echo "${answer:-$default}"
}

ensure_env_file() {
  if [ -f "$ENV_FILE" ]; then
    log ".env.prod already exists — leaving it as-is."
    if ! grep -q '^VENUE_TIMEZONE=' "$ENV_FILE"; then
      warn "VENUE_TIMEZONE isn't set in $ENV_FILE, so reports and happy hours run on UTC. Add e.g. VENUE_TIMEZONE=America/New_York (see .env.prod.example)."
    fi
    return
  fi
  log "Creating .env.prod from the template..."
  cp "$ENV_EXAMPLE" "$ENV_FILE"
  chmod 600 "$ENV_FILE"

  local name address tz subnet
  name="$(ask "Brewery name (printed on receipts)" "${BREWERY_NAME:-Your Taproom Name}")"
  address="$(ask "Brewery address (printed on receipts)" "${BREWERY_ADDRESS:-123 Mash Ave, Beertown}")"
  set_env BREWERY_NAME "\"$name\""
  set_env BREWERY_ADDRESS "\"$address\""

  set_env POSTGRES_PASSWORD "$(random_secret 32 32)"
  set_env BACKUP_ENCRYPTION_KEY "$(openssl rand -base64 32)"
  OWNER_PASSWORD_CREATED="$(random_secret 18 16)"
  set_env OWNER_USERNAME owner
  set_env OWNER_PASSWORD "$OWNER_PASSWORD_CREATED"

  tz="$(timedatectl show -p Timezone --value 2>/dev/null || readlink /etc/localtime 2>/dev/null | sed 's|.*/zoneinfo/||')"
  if [ -n "$tz" ]; then
    set_env VENUE_TIMEZONE "$tz"
    log "Time zone: $tz (this server's own)."
  fi

  subnet="$(detect_subnet)"
  if [ -n "$subnet" ]; then
    set_env STAFF_VLAN_CIDR "$subnet"
    log "Manager Settings will be reachable from devices on $subnet (this server's network)."
    warn "Keep guests' Wi-Fi on a separate network from $subnet, or they could reach Manager Settings' login screen too. See docs/step-by-step.md, \"Network\"."
  else
    warn "Couldn't work out this server's network. Set STAFF_VLAN_CIDR in $ENV_FILE to your staff network (e.g. 192.168.1.0/24), or Manager Settings won't be reachable."
  fi
  log "Card payments start in practice mode (no real charges) until you connect a processor: docs/step-by-step.md, \"Payments\"."
}

# ---------------------------------------------------------------------------
# 3. Build & start the stack
# ---------------------------------------------------------------------------
start_stack() {
  log "Building and starting the taproom stack (this can take a few minutes the first time)..."
  # Picked up by docker-compose.prod.yml's build.args, baked into the
  # running backend, and shown via GET /api/version. Falls back to the
  # Dockerfile's own "dev"/"unknown" defaults when this isn't a git
  # checkout at all (e.g. a tarball, or `curl | bash` with no clone) —
  # `|| true` on set -e keeps that a non-fatal, quiet fallback.
  export GIT_VERSION="$(cd "$REPO_DIR" && git describe --tags --always --dirty 2>/dev/null || true)"
  export GIT_COMMIT="$(cd "$REPO_DIR" && git rev-parse --short HEAD 2>/dev/null || true)"
  "$REPO_DIR/scripts/start-stack.sh" --build
  log "Waiting for services to report healthy..."
  local tries=0
  until docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" ps --format json 2>/dev/null \
      | grep -q '"Health":"healthy".*taproom-frontend\|taproom-frontend.*"Health":"healthy"'; do
    tries=$((tries + 1))
    if [ "$tries" -gt 60 ]; then
      warn "Services are taking a while to become healthy — check with: docker compose -f docker-compose.prod.yml ps"
      break
    fi
    sleep 2
  done
}

# ---------------------------------------------------------------------------
# 4. mDNS hostname (taproom.local)
# ---------------------------------------------------------------------------
setup_mdns() {
  case "$OS" in
    Linux)
      if ! command -v avahi-daemon >/dev/null 2>&1; then
        log "Installing Avahi for mDNS (.local hostname) support..."
        if command -v apt-get >/dev/null 2>&1; then
          sudo apt-get update -y
          sudo apt-get install -y avahi-daemon avahi-utils libnss-mdns
        else
          warn "No apt-get found — install avahi-daemon manually for your distro to get the taproom.local hostname."
          return
        fi
      fi
      sudo sed -i.bak "s/^#\?host-name=.*/host-name=${MDNS_HOSTNAME}/" /etc/avahi/avahi-daemon.conf 2>/dev/null || true
      if ! grep -q "^host-name=${MDNS_HOSTNAME}" /etc/avahi/avahi-daemon.conf 2>/dev/null; then
        echo "host-name=${MDNS_HOSTNAME}" | sudo tee -a /etc/avahi/avahi-daemon.conf >/dev/null
      fi
      sudo systemctl enable --now avahi-daemon
      sudo systemctl restart avahi-daemon
      log "mDNS hostname set: http://${MDNS_HOSTNAME}.local"
      ;;
    Darwin)
      sudo scutil --set LocalHostName "$MDNS_HOSTNAME"
      sudo scutil --set ComputerName "Taproom POS"
      log "mDNS hostname set via Bonjour (built into macOS): http://${MDNS_HOSTNAME}.local"
      ;;
  esac
}

# ---------------------------------------------------------------------------
# 5. Boot-on-power service
# ---------------------------------------------------------------------------
setup_boot_service() {
  case "$OS" in
    Linux)
      local unit=/etc/systemd/system/taproom-pos.service
      log "Registering systemd service (taproom-pos.service) for boot-on-power..."
      sudo tee "$unit" >/dev/null <<EOF
[Unit]
Description=Freebeer Taproom POS (docker compose stack)
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=$REPO_DIR
ExecStart=$REPO_DIR/scripts/start-stack.sh
ExecStop=$REPO_DIR/scripts/start-stack.sh down
TimeoutStartSec=0

[Install]
WantedBy=multi-user.target
EOF
      sudo systemctl daemon-reload
      sudo systemctl enable taproom-pos.service
      log "Enabled: the stack will come back automatically after any reboot or power loss."
      ;;
    Darwin)
      local plist=/Library/LaunchDaemons/com.freebeer.taproom.plist
      local wrapper="$REPO_DIR/scripts/launchd-start-stack.sh"
      cat > "$wrapper" <<EOF
#!/usr/bin/env bash
# Retried by launchd until Docker Desktop is up (see StartInterval below).
open -a Docker --background >/dev/null 2>&1 || true
for i in \$(seq 1 30); do
  docker info >/dev/null 2>&1 && break
  sleep 2
done
exec "$REPO_DIR/scripts/start-stack.sh"
EOF
      chmod +x "$wrapper"
      sudo tee "$plist" >/dev/null <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.freebeer.taproom</string>
  <key>ProgramArguments</key>
  <array>
    <string>$wrapper</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>300</integer>
  <key>StandardOutPath</key><string>/tmp/taproom-pos.log</string>
  <key>StandardErrorPath</key><string>/tmp/taproom-pos.err.log</string>
</dict>
</plist>
EOF
      sudo launchctl load "$plist" 2>/dev/null || true
      log "Registered launchd daemon: the stack will come back after reboot, once Docker Desktop is set to start at login (see the message above)."
      ;;
  esac
}

# ---------------------------------------------------------------------------
# ./install.sh https — browser-trusted HTTPS (needed for guests to pay by
# card from their phones). Cloudflare-managed domains only here; any other
# DNS provider: see docs/https.md.
# ---------------------------------------------------------------------------
CF_API=https://api.cloudflare.com/client/v4

# This server's address on the taproom network, which the domain will point at.
detect_lan_ip() {
  case "$OS" in
    Linux) ip route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit }}' ;;
    Darwin) ipconfig getifaddr "$(route -n get default 2>/dev/null | awk '/interface:/ {print $2}')" 2>/dev/null ;;
  esac
}

cf() { curl -fsS -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" "$@"; }
first_id() { grep -o '"id":"[0-9a-f]*"' | head -1 | cut -d'"' -f4; }

setup_https() {
  [ -f "$ENV_FILE" ] || die "Run ./install.sh first; HTTPS is added to an installed taproom."
  log "HTTPS setup. You need a domain on Cloudflare and an API token for it (docs/https.md walks through both)."
  local domain email
  read -r -p "The address to use, e.g. pos.yourbrewery.com: " domain
  domain="$(printf '%s' "$domain" | tr 'A-Z' 'a-z' | sed -e 's|^https://||' -e 's|^http://||' -e 's|/.*||')"
  [ -n "$domain" ] || die "No address given."
  read -r -p "Email for certificate notices: " email
  read -r -s -p "Cloudflare API token (typing is hidden): " CF_TOKEN
  echo

  cf "$CF_API/user/tokens/verify" | grep -q '"status":"active"' || die "Cloudflare didn't accept that token. Check you copied all of it (docs/https.md, step 2)."

  # The zone is the domain itself or the nearest parent Cloudflare manages.
  local zone="" candidate="$domain"
  while [ -z "$zone" ] && [ "${candidate#*.}" != "$candidate" ]; do
    zone="$(cf "$CF_API/zones?name=$candidate" | first_id || true)"
    [ -n "$zone" ] || candidate="${candidate#*.}"
  done
  [ -n "$zone" ] || die "None of $domain's parent domains is in this Cloudflare account, or the token can't see it."

  local ip record body
  ip="$(detect_lan_ip)"
  [ -n "$ip" ] || die "Couldn't work out this server's local address."
  body="{\"type\":\"A\",\"name\":\"$domain\",\"content\":\"$ip\",\"ttl\":300,\"proxied\":false}"
  record="$(cf "$CF_API/zones/$zone/dns_records?type=A&name=$domain" | first_id || true)"
  if [ -n "$record" ]; then
    cf -X PUT "$CF_API/zones/$zone/dns_records/$record" --data "$body" >/dev/null || die "Couldn't update the DNS record for $domain. Does the token have Zone -> DNS -> Edit?"
  else
    cf -X POST "$CF_API/zones/$zone/dns_records" --data "$body" >/dev/null || die "Couldn't create the DNS record for $domain. Does the token have Zone -> DNS -> Edit?"
  fi
  log "$domain now points at this server ($ip)."

  set_env TLS_DOMAIN "$domain"
  set_env TLS_EMAIL "$email"
  set_env LEGO_DNS_PROVIDER cloudflare
  set_env CF_DNS_API_TOKEN "$CF_TOKEN"

  log "Getting a certificate and restarting with HTTPS (a minute or two)..."
  if ! "$REPO_DIR/scripts/start-stack.sh" --build; then
    die "Starting with HTTPS failed; the reason is in the output above. If it was the certificate step, its log: docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml --env-file .env.prod logs cert-init"
  fi
  setup_boot_service
  echo
  log "Done. Open https://$domain on any device on this network."
  log "http://${MDNS_HOSTNAME}.local keeps working as the fallback if that address won't load (it needs no internet)."
  log "Print new table QR codes with that address (Manager Settings -> Venue Layout), so guests' phones use HTTPS."
}

# `sample-data` replaces taps, menu items and tabs with the sample brewery
# the demo uses (backend/prisma/seedData.ts), for practising before your
# own menu is in; `sample-data remove` clears them again. First boot
# starts blank; this is the only way sample data reaches a real install.
# seed.js refuses once a real (non-practice) payment exists.
load_sample_data() {
  [ -f "$ENV_FILE" ] || die "Run ./install.sh first."
  local seed_args=(--live-install) done_msg="Sample brewery loaded."
  if [ "${1:-}" = "remove" ]; then
    seed_args+=(--clear)
    done_msg="Taps, menu items and tabs cleared: the menu is empty again."
    warn "This deletes every tap, menu item and tab, with the tabs' payments. Taxes, settings and staff accounts stay."
  else
    warn "This replaces your taps, menu items and tabs (and the tabs' payments) with a sample brewery: 12 beers, food, merch and 3 open tabs."
  fi
  read -r -p "Type yes to go ahead: " answer || true
  [ "$answer" = "yes" ] || die "Nothing changed."
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T pos-backend node dist/prisma/seed.js "${seed_args[@]}" \
    || die "Nothing changed; the reason is above. If it says it can't connect, check freebeer is running: docker compose -f docker-compose.prod.yml ps"
  log "$done_msg Refresh http://${MDNS_HOSTNAME}.local to see it."
}

main() {
  if [ "${1:-}" = "https" ]; then
    setup_https
    return
  fi
  if [ "${1:-}" = "sample-data" ]; then
    load_sample_data "${2:-}"
    return
  fi
  log "Freebeer Taproom POS installer"
  ensure_docker
  ensure_env_file
  start_stack
  setup_mdns
  setup_boot_service

  echo
  log "Done! Open http://${MDNS_HOSTNAME}.local on any device on this network."
  if [ -n "$OWNER_PASSWORD_CREATED" ]; then
    log "Owner login for Manager Settings, voids and refunds:"
    log "    username: owner"
    log "    password: $OWNER_PASSWORD_CREATED"
    warn "Write that down somewhere safe. It's also in $ENV_FILE (readable only by you)."
  fi
  log "It starts with an empty menu. To practise on a sample brewery first: ./install.sh sample-data"
  log "Next: docs/now-what.md takes you from here to your first real sale, step by step."
  log "Check status any time with:    docker compose -f docker-compose.prod.yml ps"
  log "Guests paying from their phones needs HTTPS; when you're ready: ./install.sh https"
}

main "$@"

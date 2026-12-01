# Setting up HTTPS

HTTPS is what puts the padlock in the address bar. freebeer works without it on the taproom's own network, but you need it for one thing: **guests paying by card from their own phones**. Phones refuse to show a card form on a page without HTTPS.

If guests will always pay at the bar, you can skip this whole page.

**Time:** about an hour of your time. Add up to a day of waiting if you move an existing domain to Cloudflare (step 1).

**What it costs:** a domain name, about $10–20 a year. The certificate (from Let's Encrypt) and Cloudflare's DNS are free.

## What you'll end up with

An address such as **https://pos.yourbrewery.com** that opens freebeer, with a padlock, on any device on the taproom's Wi-Fi. It isn't reachable from the internet: the address points at the taproom server's local network address, which only means something inside the taproom. The certificate renews itself every couple of months.

## 1. Get a domain on Cloudflare (10 minutes, or up to a day)

freebeer's HTTPS setup talks to **Cloudflare** to prove you own the domain. Pick whichever of these fits:

- **You don't have a domain yet, or want a new one just for this:** create a free account at **dash.cloudflare.com**, then go to **Domain Registration → Register Domains**, search for a name (for example `yourbrewery-pos.com`) and buy it. It's on Cloudflare straight away.
- **You already have a domain at Cloudflare** (your website's, say): nothing to do. You'll use a sub-address of it, such as `pos.yourbrewery.com`; your website isn't affected.
- **You have a domain somewhere else (GoDaddy, Squarespace, Namecheap and so on):** you can move its DNS to Cloudflare for free. In Cloudflare, click **Add a domain**, type it, choose the **Free** plan, and Cloudflare shows two **nameservers**. Log in where you bought the domain, find **Nameservers** (sometimes under **DNS** or **Advanced**), choose **Custom nameservers**, and enter Cloudflare's two. Cloudflare emails you once it's active, usually within an hour, occasionally up to a day.
  - If your website or email uses this domain, Cloudflare copies the existing records when you add it. Compare its list of **DNS records** with your old provider's before switching nameservers, so nothing stops working.

## 2. Make a Cloudflare API token (5 minutes)

This token lets the taproom server add one DNS record and prove to Let's Encrypt that you own the domain. It can only touch the one domain you choose.

1. In Cloudflare, click the person icon (top right) → **My Profile** → **API Tokens**.
2. Click **Create Token**.
3. Next to **Edit zone DNS**, click **Use template**.
4. Under **Permissions** it shows **Zone · DNS · Edit**. Click **+ Add more** and add a second line: **Zone · Zone · Read**. (The installer needs to look the domain up.)
5. Under **Zone Resources**, choose **Include · Specific zone · yourbrewery.com** (your domain).
6. Leave the rest. Click **Continue to summary**, then **Create Token**.
7. Copy the token. **Cloudflare shows it only once.** Keep it until step 3 is done; you don't need to store it anywhere else, since the server keeps its own copy.

## 3. Run the HTTPS setup on the taproom server (10 minutes)

On the taproom server, in the freebeer folder (where you ran `./install.sh`):

```bash
./install.sh https
```

It asks three things:

1. **The address to use**, for example `pos.yourbrewery.com`. Any word in front of your domain is fine.
2. **An email address.** Let's Encrypt only uses it to warn you if a certificate is about to expire without renewing, which shouldn't happen.
3. **The Cloudflare API token** from step 2. Paste it; nothing shows as you type, which is normal.

Then it:

- checks the token works;
- points the address at the taproom server's local network address, printing "pos.yourbrewery.com now points at this server (192.168.1.20)" (it adds or updates a DNS record called an **A record**);
- gets the certificate and restarts freebeer with HTTPS, which takes a minute or two;
- prints **Done. Open https://pos.yourbrewery.com**.

Open that address on a tablet. You should see freebeer with a padlock.

**`http://taproom.local` keeps working** as the fallback: it needs no internet at all, so if the HTTPS address ever won't load, staff can always use it to keep serving. (Guests can't pay by card on it, since it isn't HTTPS; everything else works.) It's worth keeping as a bookmark on each bar tablet.

## 4. Make it work when the internet is down (15 minutes)

Devices look the address up through internet DNS. If the internet goes down, they can't find it, even though the server is right there. Staff can switch to `http://taproom.local` (above), but guests' QR codes point at the HTTPS address. Fix this once in your router, so the HTTPS address keeps working offline too:

1. Note the taproom server's local address that `./install.sh https` printed (the "now points at this server (192.168.1.20)" line).
2. In your router's settings, find **local DNS records** (also called **DNS host records**, **static DNS** or **custom DNS**). For example:
   - **UniFi:** Settings → Routing → DNS → **Create Entry**, type **Host (A)**.
   - **TP-Link Omada:** Settings → Services → **DNS Proxy** (or Static DNS) → Add.
   - **pfSense / OPNsense:** Services → **DNS Resolver** (OPNsense: Unbound DNS) → **Host Overrides** → Add, with host `pos` and domain `yourbrewery.com`.
   - **OpenWrt and other dnsmasq routers:** add the line `address=/pos.yourbrewery.com/192.168.1.20` (with your server's address).
   - **Many other routers:** under **LAN**, **DHCP** or **DNS**.
3. Add the address (`pos.yourbrewery.com`) pointing to the server's local address.
4. Check it from a laptop on the staff Wi-Fi: `nslookup pos.yourbrewery.com` should answer with the server's local address.
5. Test it: unplug the internet cable from the router for a minute and open the address on a tablet. It should still load.

If your router has no such setting, ask whoever looks after your network, or see the [step-by-step guide, Network](step-by-step.md#network).

## 5. Reprint the table QR codes (15 minutes)

The codes need to open the HTTPS address, or guests can't pay by card.

1. Manager Settings → **Venue Layout** → **Table QR codes**.
2. Set **Address guests' phones open** to `https://pos.yourbrewery.com`.
3. Click **Make QR codes to print**, print, and swap the stickers on the tables.

Then turn on guest phone payments: [payments guide, step 7](payments.md#7-optional-let-guests-pay-from-their-phones).

## When something goes wrong

| What you see | What to do |
|---|---|
| "Cloudflare didn't accept that token" | It was copied incompletely, or deleted. Make a new one (step 2). |
| "None of … parent domains is in this Cloudflare account" | The domain isn't on Cloudflare yet (step 1 still waiting), or the token's **Zone Resources** names a different domain. |
| "Couldn't create the DNS record" | The token lacks **DNS · Edit**. Make a new one with both permissions from step 2. |
| "Starting with HTTPS failed" | The reason is just above it. "No space left on device" means the server's disk is full. If it was the certificate step, run the command it prints: usually the token lacks a permission, or the domain only just moved to Cloudflare (wait an hour and run `./install.sh https` again). |
| The address doesn't load on phones, but does on the server | Some routers refuse internet DNS answers that point to a local address ("DNS rebind protection"). Add the local DNS record from step 4, or allow the domain in the router's rebind-protection setting. |
| The address stops loading when the internet is down | Step 4 isn't done yet. Meanwhile, staff can use `http://taproom.local`. |

## Using a DNS provider other than Cloudflare

`./install.sh https` only knows Cloudflare. The certificate tool freebeer uses (lego) supports over 100 other DNS providers, but setting one up means editing `.env.prod` by hand: see the [step-by-step guide, TLS (optional)](step-by-step.md#tls-optional).

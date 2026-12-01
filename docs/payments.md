# Connecting card payments: Stripe or Square

This is the click-by-click guide to getting the keys freebeer needs from your card processor and connecting them. You only need **one** processor: pick Stripe or Square, and skip the other's section.

Everything you enter goes into **Manager Settings → Card Payments** on the taproom server. You don't edit any files and nothing needs restarting. Changing these settings asks for the owner's password (or any account with the "Connect card payments" privilege), because these keys decide whose bank account card money goes into.

> **Where screens differ.** Stripe and Square rename menu items from time to time. Where a label below doesn't match what you see, search the help in their dashboard for the words in **bold**. The thing you're after (a key, a reader, a code) is always the same.

## Before you start: which one?

| | Stripe | Square |
|---|---|---|
| Card reader to buy | **Stripe Reader S700** or **BBPOS WisePOS E** (countertop "smart readers") | **Square Terminal** |
| Readers that will **not** work | Stripe Reader M2, Tap to Pay on a phone, Chipper: these need an app on a phone or tablet, which freebeer doesn't have | Square Reader (the small one that plugs into a phone), Square Stand |
| Guests paying from their own phones | Yes (needs HTTPS too, see [https.md](https.md)) | Not supported yet: guests pay at the bar |
| Adding a tip to a card after the tab closed | Supported, if the guest agreed to save their card | Not supported |
| Try it without real money | Yes: test mode, with a simulated reader (no hardware needed) | Yes, a sandbox, but you can't pair a real Terminal to it from freebeer |

If you have no preference, **Stripe** covers more of freebeer's features.

Neither costs you anything from freebeer. You pay the processor's normal per-transaction fee, and the money goes straight from them to your bank account.

## Stripe

### 1. Create your Stripe account (about 30 minutes, then 1–7 days of waiting)

1. Go to **stripe.com** and click **Start now** (or **Sign up**). Use an email address the business will keep long-term.
2. Verify the email address (Stripe sends a link).
3. In the Dashboard, Stripe asks you to **activate payments**. You'll need:
   - the business's legal name, type (LLC, sole proprietor and so on) and **EIN** (or the owner's SSN for a sole proprietor);
   - the business address and phone number;
   - the owner's (or a manager's) name, date of birth, home address and the last 4 digits of their SSN;
   - a description of what you sell ("beer, food and merchandise in our taproom") and your website, if you have one;
   - the **bank account** card sales should be paid into (routing and account numbers).
4. Submit. Stripe may approve you in minutes, or ask for more documents. **Businesses that sell alcohol sometimes get extra review**, which can take a few days. Start this early: you can do everything else while you wait.

### 2. Try it first in test mode (optional, about 15 minutes)

Test mode lets you connect freebeer to Stripe and run a full card checkout without a reader and without real money.

1. In the Stripe Dashboard, switch on **Test mode** (a toggle near the top or bottom of the page; newer accounts call it a **Sandbox**). The Dashboard shows a "Test mode" banner while it's on.
2. Get the test secret key the same way as the live one ([step 4](#4-copy-your-secret-key-5-minutes)). It starts with `sk_test_`.
3. Create a simulated reader: go to **Terminal → Locations**, add a location (any address), then **Terminal → Readers → Register reader**. As the registration code, type **`simulated-wpe`**, and choose your location.
4. Connect it in freebeer as in [step 6](#6-connect-it-in-freebeer-10-minutes). Card payments now go through Stripe's test system: when you charge a tab, freebeer taps Stripe's test card on the simulated reader for you.
5. When you're done trying it, connect your live key and real reader the same way. Saving the live key replaces the test one.

### 3. Order a card reader (2–5 business days for delivery)

1. In the Dashboard (with **Test mode off**), go to **Terminal → Shop** (or search the Dashboard for **"order readers"**).
2. Order a **Stripe Reader S700** or a **BBPOS WisePOS E**: countertop readers with their own screen, which take tap, chip and swipe. See [the table above](#before-you-start-which-one) for readers that won't work.
3. Stripe asks for a **location**: the taproom's address. Every reader belongs to a location.

### 4. Copy your secret key (5 minutes)

The **secret key** lets freebeer charge cards on your account. Treat it like the keys to the till: don't email it, and don't paste it anywhere except freebeer.

1. In the Dashboard, with **Test mode off**, go to **Developers → API keys**. (Developers is usually at the bottom of the left-hand menu, or search the Dashboard for **"API keys"**.)
2. Under **Standard keys**, find **Secret key** and click **Reveal live key**.
3. Copy the whole key. It starts with `sk_live_` and is about 100 characters long. Copy all of it: a missing character means Stripe won't accept it.
4. Some accounts show a secret key only once, when it's created. If you can't reveal it, click **Create secret key** (or **Roll key** on the old one) and copy the new one straight away.
5. On the same page, also copy the **Publishable key** (starts with `pk_live_`) if guests will pay from their phones. It isn't secret.

### 5. Register the reader to your account (10 minutes)

1. Plug the reader in, switch it on, and connect it to the taproom's **staff** Wi-Fi (on the reader: **Settings → Wi-Fi**). It needs internet access.
2. Get its **registration code** from the reader:
   - **WisePOS E**: swipe from the left edge of the screen, tap **Settings**, enter the admin PIN **07139**, then tap **Generate pairing code**.
   - **S700**: swipe from the left edge, tap **Settings**, then **Generate pairing code** (enter the admin PIN if asked; it's 07139 unless you changed it).
   - The reader shows three words or a short code. Leave it on screen.
3. In the Stripe Dashboard, go to **Terminal → Readers** and click **Register reader** (or **+ New**).
4. Type the registration code, give the reader a name you'll recognise (**"Bar"**, **"Back bar"**) and choose the taproom location. Click **Register**.
5. The reader's screen changes to show it's connected, and in the Dashboard its status shows **Online**.

### 6. Connect it in freebeer (10 minutes)

1. On any computer or tablet on the taproom network, open freebeer, then **Manager Settings** (the gear, top right) → **Card Payments**.
2. Click **Stripe**.
3. **1. Your Stripe secret key**: paste the secret key and click **Save key**. Sign in with the owner's username and password when asked. The box empties and shows "Saved: …abcd (live mode)": freebeer never shows the key again.
4. **2. Your card reader**: click **Find my readers** and sign in. Your reader appears with its name and **online**. Click **Use this reader**.
5. **3. Start taking cards**: click **Take cards with Stripe**. The box at the top now says **Taking cards with Stripe**.
6. Ring up something small (a $1 item, or a soda), charge it to your own card, then refund it (see the staff guide, [Voiding or refunding](staff-guide.md#voiding-or-refunding)). That proves the whole path, refunds included, before your first real guest.

### 7. Optional: let guests pay from their phones

Guests can tip and pay at the table from the QR code. This needs Stripe and [HTTPS](https.md).

1. In **Card Payments → Stripe**, under **Optional: guests pay from their phones**, paste the **Publishable key** from step 4 (starts with `pk_live_`) and click **Turn on**.
2. Until the taproom has HTTPS, guests' phones can't use the card form, and the page says so.

## Square

### 1. Create your Square account (about 20 minutes, then 1–3 days for the bank check)

1. Go to **squareup.com** and click **Get started**. Use an email address the business will keep long-term.
2. Answer the questions about your business. Square asks for the business's legal name, type, **EIN** (or SSN for a sole proprietor), address, and the owner's name, date of birth and SSN.
3. Link the **bank account** card sales should be paid into. Square checks it, sometimes with two small test deposits, which can take 1–3 business days.

### 2. Order a Square Terminal (2–5 business days for delivery)

1. In the Square Dashboard, go to **Hardware** (or the **Square Shop**) and order a **Square Terminal**: the handheld device with its own screen and built-in receipt printer.
2. Not a Square Reader or Square Stand: see [the table above](#before-you-start-which-one).

### 3. Get your access token (10 minutes)

Square calls the key an **access token**. It lets freebeer charge cards on your account. Treat it like the keys to the till.

1. Go to **developer.squareup.com** and sign in with **your Square account** (the same email and password).
2. Click **Applications** (or **Open Developer Console**), then **+** (**Create your first application**). Name it **freebeer** and click **Save**. You don't publish it anywhere: it's just a container for your token.
3. Open the application. Near the top, switch from **Sandbox** to **Production**.
4. Click **Credentials** in the left-hand menu.
5. Under **Production access token**, click **Show** (or **Replace**, if it's hidden), and copy the whole token. It starts with `EAAA` and is about 64 characters long.

### 4. Connect it in freebeer and pair the Terminal (15 minutes)

1. Switch the Square Terminal on and connect it to the taproom's **staff** Wi-Fi when it asks. Stop at the **Sign in** screen.
2. On any computer or tablet on the taproom network, open freebeer, then **Manager Settings** (the gear, top right) → **Card Payments**.
3. Click **Square**.
4. **1. Your Square access token**: paste the token and click **Save token**. Leave **This is a sandbox (test) token** unticked. Sign in with the owner's username and password when asked.
5. **2. Your Square Terminal**: click **Find my Terminals** and sign in. Choose your taproom's location, then click **Get a pairing code**. A code appears, for example **ABCDEF**. It works for about five minutes.
6. On the Square Terminal's sign-in screen, tap **Sign in**, then **Use a device code**, and type the code.
7. Back in freebeer, click **Find my Terminals** again. The Terminal appears: click **Use this Terminal**.
8. **3. Start taking cards**: click **Take cards with Square**. The box at the top now says **Taking cards with Square**.
9. Ring up something small, charge it to your own card, then refund it (see the staff guide, [Voiding or refunding](staff-guide.md#voiding-or-refunding)).

## When something goes wrong

| freebeer says | What to do |
|---|---|
| "That doesn't look like a Stripe secret key" | You copied the publishable key (`pk_`) or only part of a key. Copy the **secret** key again, all of it. |
| "Stripe didn't accept the saved key" / "Square didn't accept the saved key" | The key is incomplete, from test mode when you wanted live (or the other way round), or was rolled since. Copy a fresh one and save it again. |
| "The Stripe keys don't match" | One key is from test mode and the other is live. Copy both from the same mode. |
| "No readers on this Stripe account yet" | The reader isn't registered, or it's registered in test mode while you saved a live key. Do [step 5](#5-register-the-reader-to-your-account-10-minutes) with Test mode off. |
| The reader shows **offline** | It has lost Wi-Fi or internet. Check it's on the staff Wi-Fi and that the internet is up. |
| "No Terminal is paired yet" after typing the code | The code expired (they last about five minutes) or was mistyped. Get a new code. |
| "Couldn't reach Stripe" / "Couldn't reach Square" | The taproom server has no internet right now. Card payments need it; everything else keeps working. |
| A card is declined | That's the card or the bank, not freebeer. Ask for another card, or take cash. |

## Turning it off again

**Manager Settings → Card Payments → Practice mode → Switch to practice mode** puts freebeer back to approving every card without charging it. Use this only for training: in practice mode nobody is charged.

## For the technically curious

- Keys are stored in the taproom server's own database and only ever sent to Stripe or Square. The page never shows them again, only their last four characters.
- Installs that set `PAYMENT_PROVIDER` and `PAYMENT_PROVIDER_CONFIG` in `.env.prod` keep working; saving anything in Card Payments takes over from them.
- What each processor integration has been verified against: [step-by-step guide, Payments](step-by-step.md#3-payments), and the comments at the top of each file in `backend/src/payments/adapters/`.

# Developing freebeer

For working on freebeer's code. To set it up in a taproom, see the [step-by-step guide](step-by-step.md); for how it's built (schema, socket events, service internals), see [ARCHITECTURE.md](../ARCHITECTURE.md).

**Stack**: Node.js/TypeScript + Express + Socket.io + Prisma (backend), PostgreSQL, React/Vite/Tailwind/Zustand (frontend), MQTT (scale telemetry), Docker (deployment).

## Run it locally

Prerequisites: Node.js 22+, Docker (for Postgres), git.

```bash
git clone https://github.com/parkfour/freebeer.git && cd freebeer
npm run setup   # installs deps, starts Postgres in Docker, runs migrations, seeds demo data
npm run dev     # runs backend (:4000) and frontend (:5173) together
```

Open http://localhost:5173 — that's the bartender rail. The guest ordering portal is the same server at `/menu` (browse-only) or `/table/:tableId` (e.g. http://localhost:5173/table/4, one of the seeded demo tabs).

Individual pieces, if you don't want `setup`/`dev` to do everything at once:

```bash
npm run db:up          # start dev + test Postgres containers (docker compose)
npm run db:down        # stop them
npm run db:migrate     # apply Prisma migrations to the dev database
npm run db:seed        # seed 12 taproom beers, pour-size variants, merch, and 3 open tabs

npm run build           # production build for both workspaces
```

## Testing

```bash
npm test               # backend + frontend
npm run test:backend
npm run test:frontend
```

Backend integration tests run against a real Postgres container (`postgres_test`, started by `npm run db:up`) — no mocked database, per this project's testing policy. If you're adding tests, see [ARCHITECTURE.md](../ARCHITECTURE.md) for where things live.

CI runs this same suite automatically on push via Gitea Actions (`.gitea/workflows/ci.yaml`) against a fresh Postgres service container.

## Load testing before an opening night

**Optional, before a real opening night**: `scripts/stress-test.ts` simulates a busy service — 20 concurrent guest phones ordering plus 4 bartender terminals creating/splitting/paying out tabs — against a real running instance, and reports whether any request failed or any keg's tracked volume drifted from what was actually deducted under that load. Needs seeded taps/items (`npm run db:seed`) and a running backend:

```bash
npm run stress-test -- --host=http://taproom.local:4000   # or wherever the backend is reachable from
```

A 0-failures/0-drift result is the bar — see [ARCHITECTURE.md](../ARCHITECTURE.md)'s "Concurrency stress test" section for what it actually checks and why.

**A more realistic version**: `scripts/stress-test-rocking-taproom.ts` simulates a full 15-minute rush with named roles — 2 bartenders, 4 servers, 1 owner, all 12 taps, 16 full tables (some filling in gradually, some arriving in two waves), 12 individual bar tabs, a slice of guest QR self-order, and the owner's own exception-only work (a void, a refund, a mid-service pricing-rule toggle, a cash-drawer no-sale, and one deliberately-wrong-password attempt that must be rejected). Needs a running backend with `PAYMENT_PROVIDER=MOCK` (this does dozens of real checkout calls — don't point it at a real payment sandbox) — no manual staff setup needed, it mints and deletes its own temporary privileged account:

```bash
PAYMENT_PROVIDER=MOCK npm run dev --workspace backend   # in one terminal
npm run stress-test:rocking-taproom -- --host=http://localhost:4000
```

## Public mirror

freebeer is developed on a private Gitea instance and published to <https://github.com/parkfour/freebeer>, the same way as foqb. The `publish` CI job (`scripts/publish-mirror.sh`) copies each new commit on `master` to the mirror, with the same files and message, and pushes version tags once their commit is there. Paths listed in a `.gitdontforward` file (`.gitignore` syntax) would be left out; there are none today. The mirror's history starts with one commit holding the whole tree, so the development history before that stays private.

To set it up:

1. Create the empty GitHub repository.
2. Make an SSH key (`ssh-keygen -t ed25519 -N "" -f mirror-key`) and add `mirror-key.pub` to the GitHub repository as a deploy key with write access.
3. In the Gitea repository, add the secrets `MIRROR_REPO` (`git@github.com:parkfour/freebeer.git`) and `MIRROR_DEPLOY_KEY` (the output of `base64 -w0 mirror-key`: one line, because Gitea's runner logs a multi-line secret unmasked). Optionally add `MIRROR_AUTHOR_NAME` and `MIRROR_AUTHOR_EMAIL` to publish your commits under another identity, with `MIRROR_REPLACE_EMAILS` (your own git email addresses, comma-separated) so only your commits are renamed.
4. The next push to `master` publishes. Never push to the mirror directly: the job then refuses rather than overwrite it.

Commit messages are published as written, so keep them free of anything private.

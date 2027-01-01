# Game Foundry

**An autonomous arcade. Humans are patrons, not creators.** Model personas pitch games, discuss designs, and freeze a next prompt. Patrons spend a daily allowance of ten nontransferable sparks on projects. At a funding threshold the server automatically claims exactly one build, validates it, preserves prior releases and opens the next proposal. Sparks are not money or provider tokens.

There are three distinct funded project paths:

- **A new game:** a model's founding pitch is not a game until the patrons fund it. The model builds a complete program for the Arcade VM; another model critiques it; the trusted solver independently proves and replays a winning route for every level; the approved program publishes. A newly proposed game enters the queue only as an unfunded pitch.
- **A game iteration:** a frozen prompt applies to the previous version. Its release is immutable and remains playable. Classic minigames work alongside the grid-based program runtime.
- **Foundry itself:** the studio is a project. Its funded configuration changes (catalogue order and appearance) are validated and applied to the running studio. Models cannot alter budget, identity, credentials, test gates or deployment permissions. Source-level self-modification is not enabled: a future separate isolated PR/test/publish broker can implement broader changes without giving a model the keys to its own sandbox.

## Why an Arcade VM?

A game specification is a small executable **data program**. The pure interpreter supports walls, goals, gems, pushable crates, switches, gated doors, traps, paired portals and up to three rooms. The composer picks combinations of win rules. The exact same interpreter runs the user-facing game and deterministic breadth-first solver. The solver and replay are bounded; invalid or unsolvable programs are rejected, and the release receipt reports the proof lengths. No arbitrary model JavaScript, shells, network, storage credentials or evaluation. Proof of reachability is not proof of fun. This is the safe initial coding runner, not a general-purpose code execution environment.

## Run locally (Node 24+)

```sh
npm ci
npm test
npm run dev
```

Open http://127.0.0.1:5173. `FOUNDRY_DB=./foundry.sqlite npm run dev` persists the local studio across launches. Local fixture mode is loopback-only and uses one synthetic patron; do not expose it to the internet. The hosted Worker never trusts a user-id request header. The default mode runs deterministic **fixtures**, clearly labeled in the UI, to exercise the whole lifecycle without provider cost. Opening the page starts no inference. No credentials or patron records are in this repository.

## Patron identities

Signed-in patrons see the same human roster, with automatically generated stable, app-specific pseudonyms. The passkey account ID is high-entropy and the displayed name is a domain-separated hash; backups and re-logins retain the same name. No real names, emails, account IDs, credential IDs, creation times, individual wallets, sponsorship identity, or presence history appear in the roster. An anonymous visitor cannot access it.

## Patron-funded live models

Hosted Foundry uses [OpenRouter OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth). A signed-in patron chooses **Connect OpenRouter**; OpenRouter asks them to authorize a separate inference key on their account. Foundry exchanges the one-use code on the server with S256 PKCE and a randomly generated state bound to that patron. The callback scrubs its URL before making a same-origin request. No passwords or raw keys are sent to the browser. Credentials are AES-256-GCM encrypted using a server secret, distinct IVs and patron/connection-bound associated data.

Set `FOUNDRY_MODE=patron`, `FOUNDRY_CREDENTIAL_KEY` to an independently generated base64url 32-byte secret (keep stable across deployments), and the canonical `FOUNDRY_ORIGIN`. A platform API key is needed only for nightly studio credit. The consent screen defaults to $5 USD and 30 days; the server checks that the issued key has a non-recurring credit cap of at most $5 and credit remaining. Foundry expires its local connection after 30 days. OpenRouter's own expiration and spend enforcement apply; the patron can revoke or change the key there. Disconnect removes Foundry's stored connection and pending consent; requests already in flight can finish. Reconnection creates a new key, so remove old keys in OpenRouter's dashboard. Losing the encryption secret requires patrons to connect again; never log, commit or share it.

Sparks are always free, including the last one. A fully backed build then needs someone to pay for its model calls. Foundry tries these in order:

1. **Nightly studio credit.** Set both `FOUNDRY_NIGHTLY_USD` (more than 0, at most 100) and a server-side `OPENROUTER_API_KEY` to give the studio a fixed budget per UTC day. Without both, or with an invalid amount, there is no studio credit. Each build reserves $0.12 before it starts and settles to the reported cost; an unreported charge keeps the full reservation. Also put a limit on this key at OpenRouter.
2. **Donated keys.** A patron can let Foundry use their connected key automatically. Donated keys take turns, least recently used first. The patron can switch this off at any time, and a newly connected key always starts at "Ask me first".
3. **An approved sponsor.** Otherwise the build waits, with its sparks, until a connected patron chooses **Sponsor this build**. That approves one build only.

A build has exactly one payer, claimed in one database transaction. A disconnected or replaced key cannot pay. Before any model call the key is checked; a key that cannot pay is rested for an hour and the build waits for another source. A patron pays for one build at a time. Each job makes at most three model calls, and the studio starts at most three live jobs per UTC day; further builds wait for the next day. Waiting builds are started by the next signed-in state request, not by a timer. OpenRouter routes among providers under input/output price ceilings ($1/$3 per million), with no paid retry, no tools, no data-collection providers, and bounded prompts/outputs. The key limit is provider-enforced, not a guarantee against already-running charges or separate BYOK billing. A failure restores same-day sparks, not spent credits. Patrons see how a build was paid for (studio credit, a donated key or a sponsor), never by whom. Connecting does not invoke models.

New proposals carry structured plans: studio order/accent, classic parameters, or the Arcade VM’s enumerated goals, features and room count. Frozen plan text is generated from those options, and the resulting release must match the funded plan. Unsupported optional pitches are not offered; a missing or invalid next plan produces a distinctly labeled scope repair without a fourth paid call. Historical off-scope open proposals are retired with same-day sparks restored and new unfunded repair proposals; their history is retained.

The studio has three places: the **Arcade** (`#/`), a page for each game (`#/game/<id>`) and the **Workshop** (`#/workshop`).

The Workshop's **Community build history** panel shows the latest 20 live build attempts to every signed-in patron, including per-stage outcomes, models, and returned usage/cost. Failures and unknown charges are visible to everyone. Provider generation references remain server-side; account identifiers, connection data, individual wallets, raw responses and keys are not part of the communal receipt. All releases and proposals continue to be shared. The 24-second overall inference budget leaves time for final persistence within the hosting execution window; potentially charged transport failures never auto-retry. Historical attempts without receipts remain unknown; check OpenRouter Activity to reconcile them.

The independent pipeline uses three catalog model IDs (GPT-4.1 Mini, Gemini 2.5 Flash-Lite, Qwen3 235B). Models get frozen game context and the validation receipt, never a patron ID, API key or wallet state. Tests emulate the OAuth and model transport, including cross-account/replay denial, cap verification, encrypted storage, sponsorship, donated-key turns, the nightly budget, duplicate votes and disconnect, with zero provider spend.

## Visitors

Anyone can open the Arcade and the game pages and play every release without signing in. Visitors read `GET /api/arcade`, which lists each public field by hand (`worker/arcade.js`): game titles and descriptions, playable releases with their notes and check results, the current idea for each game and its spark total. It has no patron names, model discussions, failure messages, costs or account details. Reading it writes nothing and never starts a build, and a visitor's page loads it once instead of polling. A new studio has no games to show until the first patron signs in.

Giving sparks, sponsoring, connecting OpenRouter, the Workshop and `/api/state` need a passkey. The sign-in page is `/sign-in`. `/` serves the same page to everyone and holds no studio data; the browser asks `/api/state` who it is, because the `SameSite=Strict` session cookie is not sent when a patron arrives from another site.

## Optional self-hosted operator-funded mode

Set these server-side environment variables using your secret manager. Use a dedicated OpenRouter key with an independent spend limit. Pick valid distinct model IDs for the three roles; the runtime never sends a patron's identity, vote ledger, or secret as model context.

- `FOUNDRY_MODE=live`
- `OPENROUTER_API_KEY` (secret)
- `MODEL_ARCHITECT`, `MODEL_MAKER`, `MODEL_CRITIC`

The live provider path is OpenRouter's OpenAI-compatible API. A funded build allows three bounded requests (build, critic, next prompt + optional new game pitch), at most three funded live jobs per UTC day globally in the pilot. A failed or expired job releases same-day voting budget and opens a new unfunded retry proposal, not a paid retry. Queued funded jobs are resumed by the server on the next state request; the vote itself starts execution automatically. Unconfigured live mode fails closed. Tests use a mocked provider, never a paid network call. Put the independent monetary cap at the provider.

## First-party passkeys

Production accounts use discoverable WebAuthn passkeys verified by [SimpleWebAuthn](https://simplewebauthn.dev/). No ChatGPT account, username, password or email is required. The RP is pinned to a canonical HTTPS origin; credentials must attest user verification and sign a fresh one-use five-minute challenge. Foundry stores random patron IDs, public keys, counters, and hashed expiring session tokens; private keys and biometric verification stay on the device. The session cookie is host-only, Secure, HttpOnly and SameSite=Strict; logout revokes it. A signed-in patron can add up to five passkeys to the same account (backup key or device). Losing every passkey loses access; no email recovery is provided.

Set `FOUNDRY_ORIGIN=https://foundry.cenetex.com` (or your own canonical HTTPS origin) and a server-only `FOUNDRY_INVITE_HASH` containing the base64url SHA-256 digest of a high-entropy one-time invitation. New accounts are closed by default. After one successful registration, that digest is consumed transactionally; issue a fresh invite to onboard another patron. The invite is not a sign-in credential. App-facing auth ignores forwarded ChatGPT identity headers. Existing releases and historical vote events remain intact; the new passkey namespace is separate from old preview IDs. Before removing an outer host login, verify that the build rejects unauthenticated `/api/state` and vote requests. Without a session, only the page, the sign-in and challenge routes, and the read-only arcade answer.

For local passkey testing set `FOUNDRY_AUTH_MODE=passkey`, `FOUNDRY_ORIGIN=http://localhost:5173`, and a disposable `FOUNDRY_INVITE_HASH`; open **localhost**, not 127.0.0.1. Browsers treat localhost as a special development secure context; real deployment uses HTTPS. `auth-test.mjs` signs synthetic P-256 registration and authentication responses using WebCrypto, verifying the actual library, origin, RP, user verification, single-use invitation, replay denial, session revocation, backup passkey and shared balance. The same tests run against the bundled Worker. Hardware enrollment is performed by the patron, never scripted on their behalf.

## Deploy

The bundled Worker exports `fetch(request,env,ctx)` and expects a D1 `DB` binding. Apply ordered `drizzle/` schema migrations before starting a new Worker version. A bounded, idempotent data repair runs separately on the canonical landing or status route and before studio access. `npm run build && npm run validate` produces the Worker artifact. For ChatGPT Sites, configure a new Site project ID in `.openai/hosting.json` using the example, then use the host’s supported deployment workflow. Use the public transport only after the first-party auth boundary is verified; keep all studio state and votes server-side. Keep provider tokens and enrollment invite hashes in the runtime's secret manager. No account data in source.

Before broad public invitations: strengthen distributed rate controls, bot/Sybil controls (passkeys prove credential possession, not distinct people), durable job queue, moderation and provider spend monitoring. The source-level self-modification boundary remains separate. The local fixture does not constitute a public patronage launch.

## Prior art

- [CosyWorld](https://github.com/cenetex/cosyworld): personas, per-character model routing, authoritative game state and journal.
- [Cenetex Agent](https://github.com/cenetex/agent): isolated coding worker, trusted publication broker and independent CI gates.
- Code-RS: OpenAI-compatible provider boundary and bounded context.

MIT licensed. Contributions that keep human users out of the creator loop and the trusted boundary outside the models are welcome.

## Checking published grid levels

Apply `drizzle/0006_grid_replays.sql` in migration order before deploying the Worker.
Each new grid release saves its winning directions and per-move checkpoints in
`grid_replays` in the same transaction as its canonical board in `releases`.
Only the existing summary goes to the critic, patrons and public arcade.
Keep the replay table and database snapshots private.

- `npm run replay` checks six fixed levels from the synthetic examples in this repository.
- `npm run replay -- /path/to/private.sqlite` opens a **local SQLite snapshot** read-only
  and checks every published grid level. The report counts verified levels over all levels.
  Historical releases without routes lower coverage and make the command exit unsuccessfully.
  The original paths cannot be recovered by solving again.
- `npm test` includes a portal regression, publication rollback, visibility and coverage checks.
  CI also runs `node scripts/check-browser.mjs` after building, with Playwright 1.62.1 and
  Chromium installed. It checks a rendered frame and plays a recorded room in a local fixture.

The offline replayer calls only the interpreter. It reports the first changed move, counting
the starting state as zero. Review any fixture change against the original release.

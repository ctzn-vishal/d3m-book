# Chat-with-Data Platform — Development Brief

**Status:** Settled. This document converts the open forks in
`DATA-CHAT-DESIGN-BRIEF.md` into build decisions and adds the technology stack.
The design brief remains canonical for product intent, the DashSpec/event-log
model, profiling rules, the catalog folder contract, chart/design-system rules,
and export. **Where the two documents disagree, this one wins** — the
disagreements are enumerated in §1.

**Working name:** still TBD (*Sift*, *Facet*, *Contour*, *Ledger Lab*).
Deploys at `dash.vishalsingh.org` as a Tier C rewrite spoke, registered in the
gallery as `type: "app"`.

---

## 0. Rule zero: documentation is the source of truth

Managed Agents and the AI SDK are both young and moving. **Never write an SDK
call from memory.** Before writing or editing any code that touches them:

1. **Managed Agents** — read the API reference at
   `https://platform.claude.com/docs/en/managed-agents/` (overview,
   environments, self-hosted-sandboxes, cloud-sandboxes-reference, pricing).
   If the `/claude-api` skill is installed, invoke it first. Do not guess
   field names; do not trust field names written in this brief — they are
   directional, not authoritative.
2. **AI SDK** — read `https://ai-sdk.dev/docs` for the current `useChat`,
   transport, and UI-message-parts APIs. The project targets AI SDK v7+
   (`ai@^7`, `@ai-sdk/react@^4` at time of writing).
3. **Reference implementations** — clone
   `https://github.com/anthropics/claude-quickstarts` and keep three
   directories open as working references:
   - `managed-agents/chat-sdk` — the session bridge. §7.4 lists the exact
     patterns to lift. Its `skill.md` is a catalog of gotchas that apply to
     us verbatim (stream-before-send, preview reconciliation, ownership
     checks, proxy timeouts).
   - `managed-agents/self-hosted-sandboxes` — the escape-hatch pattern (§7.6).
   - `managed-agents/copilot-kit-ag-ui` — generative chart-in-chat UX
     reference only; we do not adopt CopilotKit.
4. **survey-api** — `API.md`, `CODE_REVIEW_2.md`, and
   `CHANGELOG_FOR_CONSUMERS.md` in the survey-api repo are the contract for
   Plane 2.5. Do not re-derive endpoint shapes from this brief.
5. **Next.js / Tigris / Neon** — follow the hub's existing conventions
   (`ARCHITECTURE.md`, `FRONTEND-BUILD.md` in the project). Skills are
   installed from `skills.sh`, not recalled from training data.

Minimum SDK version: `@anthropic-ai/sdk >= 0.109.0` (first release with
`event_deltas` and `accumulateManagedAgentsEvent`). Session token-preview
streaming is gated per organization during the 2026-07-01 rollout; the code
must work identically without it (§7.4).

---

## 1. What changed from the design brief

| Design-brief position | Settled decision | Why |
|---|---|---|
| §1: three planes | **Four planes** — Plane 2.5 (deterministic compute tools) added between the query agent and the sandbox | survey-api already exists, is audited, and covers the majority of "serious" weighted analyses deterministically (§6) |
| §6: "an unattended session is the exact failure mode"; heartbeat / idle-reaper / `sendBeacon` machinery | **Deleted.** Managed Agents bills runtime only while session status is `running`; idle time is free (pricing docs). An open tab holding a parked session costs $0 | Billing premise was wrong; the machinery solved a nonexistent problem |
| §5/§11: Plane 3 = dispatch-and-die job per task | **Durable Managed Agents session per (conversation × dataset)**, created lazily on first escalation, for the authenticated tier | Follow-ups must feel like Claude/ChatGPT: data loaded, packages installed, prior code in the workspace. Idle-free billing makes this affordable. Reproducibility is preserved at the artifact level (§7.5) |
| §7: chat surface framework open | **AI SDK `useChat` as live-turn transport; Beautiful UI components; our own reducer as state; app event log as truth.** No Chat SDK in the app | Chat SDK's web adapter carries message text only — our chat is mostly structured parts. Chat SDK is earmarked for a post-v1 Slack/Telegram catalog bot spoke only |
| §11 fork 7: Managed Agents vs. self-hosted Cloud Run | **Cloud environments now; self-hosted is a documented escape hatch with trigger conditions** (§7.6). Same API either way | `config.type: self_hosted` turns the environment into a work queue; switching later costs nothing at the app layer |
| §11 fork 6: catalog registry location | **Static JSON on Tigris** (consistent with gallery), with the documented Turso/Neon migration seam. Conversation store and metering ledger are in Neon regardless (§5) | Registry and conversation storage are different problems |
| Package availability in the sandbox | **Environment `packages` field**, pip-pinned, cached across sessions; `limited` networking + Tigris allowlist + `allow_package_managers`. **Python-only for v1** | First-class mechanism exists; R/CRAN is not among supported package managers — R defers to the self-hosted image (§7.6) |

Unchanged and still binding: Plane 1 must stand alone; the event log is the
source of truth with reducer projections to transcript + DashSpec; the
renderer refuses any number without `backing`; gated proposals with inline
preview; the catalog folder contract; SVG-first; no raw rows to the model;
anonymous Door A never leaves the browser.

---

## 2. The four planes

**Plane 1 — deterministic profile & render.** Browser, DuckDB-WASM, no model.
Unchanged from the design brief (§3 there). Build first, prove it stands alone.

**Plane 2 — query agent.** Messages API, stateless, prompt-cached prefix,
model-tiered. NL → SQL → executed in the user's browser WASM → chart + short
narrative. Unchanged.

**Plane 2.5 — deterministic compute tools.** The Plane 2 agent carries tool
definitions (`describe_crosstab`, `run_regression`, …) whose calls the server
proxies to **survey-api** on Cloud Run. The model chooses the endpoint and the
arguments; the statistics are a fixed, audited recipe. Design-correct weighted
crosstabs (bootstrap replicate-weight variance) and weighted GLM/OLS come back
in seconds with zero sandbox runtime and zero generated code. Details in §6.

**Plane 3 — analysis session.** A durable Managed Agents session per
(conversation × dataset), sandboxed, with skills attached and packages
pre-installed. Reserved for the long tail Plane 2.5's fixed menu cannot serve:
event studies, DiD, custom recodes, design-based regression SEs, multi-step
exploratory work. Details in §7.

The escalation ladder is monotone in cost and consent: WASM SQL is free and
silent; a Plane 2.5 tool call is cheap and shown as a tool card; a Plane 3
turn is explicit, priced against the visible meter, and consented.

---

## 3. Repository shape

New workspace in the existing pnpm + Turborepo monorepo, deployed to Vercel as
its own project behind the hub rewrite. Suggested layout (adapt to monorepo
conventions, don't fight them):

```
apps/dash/
  app/                     Next.js app router
    api/chat/route.ts      useChat endpoint: Plane 2 + 2.5 turns, Plane 3 dispatch
    api/conversations/     list / create / read (transcript replay from event log)
    api/analysis/
      [conversationId]/stream/route.ts    reconnectable SSE: Plane 3 lane (§4.2)
    api/compute/           server-side proxy to survey-api (never called from client)
  src/
    events/                event types, reducer, projections (transcript, DashSpec)
    profiler/              Plane 1 (per design brief §3)
    renderer/              DashSpec → charts (per design brief §8)
    agents/
      plane2/              Messages API turn: prompts, tool defs, model tiering
      plane25/             survey-api tool schemas (generated from /dictionary), proxy, envelope→backing
      plane3/              the Managed Agents bridge (§7.4)
    metering/              Neon ledger reads/writes, meter UI data
  setup/
    create-environment.ts  one-time: cloud environment with packages + networking (§7.2)
    create-agent.ts        one-time: analyst agent, skills, tool policy (§7.3)
    update-agent.ts        push config changes as a new agent version — never re-create
```

Provisioning scripts follow the chat-sdk quickstart's discipline exactly:
create-once, IDs into env vars, `update-agent` for changes, refuse to run
`create` when IDs are already set.

---

## 4. Conversations, storage, and transport

### 4.1 Where state lives

- **App event log — the source of truth.** One append-only log per
  conversation, stored in **Neon** for authenticated users. Every event type
  from the design brief (§2 there) plus `compute.tool_call` (Plane 2.5) and
  `analysis.dispatched / analysis.event / analysis.artifacts` (Plane 3). The
  reducer projects transcript and DashSpec; reload replays the log; nothing
  else is a store.
- **Conversation row (Neon):** `id, user_id, dataset_id, title, created_at,
  managed_session_id NULLABLE, meter fields`. `managed_session_id` is written
  lazily on the first Plane 3 escalation.
- **The Managed Agents session** holds Plane 3's own event history and
  server-side working context (files, installed state, compaction). It is an
  *execution* store, not the conversation store. Its events are mirrored into
  the app event log as they arrive, so the app log remains complete on its own.
- **Anonymous Door A:** event log lives in browser memory only, exportable,
  never uploaded. Unchanged privacy claim: the file never leaves the browser.
- **useChat is never a store.** The browser holds the live turn; every reload
  re-derives the transcript from `GET /api/conversations/:id` (event-log
  replay). This is the quickstart's stance, kept.

### 4.2 Two lanes

- **Lane 1 — the chat response.** `useChat` POSTs to `/api/chat`. Plane 2 and
  2.5 turns complete within the response: streamed text plus **typed data
  parts** for tool cards, proposals (with diff + backing), and insight cards.
  Check the current AI SDK docs for the data-parts API; do not invent part
  shapes. Every part is a projection of events already appended to the log —
  the stream is a view, not a second truth.
- **Lane 2 — the analysis stream.** A Plane 3 escalation returns quickly on
  Lane 1 with an `analysis.dispatched` data part (job card). Progress and
  results travel on `GET /api/analysis/:conversationId/stream` — a
  **reconnectable** SSE endpoint that replays app-log events the client hasn't
  seen, then tails the live Managed Agents event stream (activity items, token
  previews where the org gate allows, artifact completion). A dropped
  connection or closed laptop loses nothing: the session runs server-side and
  reconnection resumes from the log.

Do **not** hold a single multi-minute HTTP response as the only channel for
Plane 3 (quickstart `skill.md`: proxies reap quiet responses; serverless
duration caps). Set the chat route's `maxDuration` generously for Plane 2/2.5,
but Plane 3 correctness never depends on any one connection surviving.

### 4.3 Proposal gate and tool cards

Unchanged from the design brief (§7 there): preview / add-to-dashboard /
reject; every proposal shows diff and backing; every number in prose has a
tool card behind it; `user.decision` and `spec.patched` are events like any
other. Plane 2.5 tool results and Plane 3 artifacts both enter the
conversation *as proposals* — no plane mutates the dashboard directly.

---

## 5. Auth, metering, and cost controls

- **`getUser` is the single boundary.** Every route that reads or writes a
  conversation, tails a stream, or dispatches compute resolves the user first
  and 401s on failure. (Quickstart: "the only thing between the public
  internet and your API budget.") Anonymous requests reach Plane 1 and the
  seeded `QUESTIONS.json` answers only, per the design brief's tier table.
- **Metering ledger in Neon:** per-user running-seconds (derived from session
  events — verify the exact fields in the docs), tokens, and Plane 2.5 calls,
  against a monthly allowance by tier. **Show the meter** in the UI; the
  escalation consent dialog quotes it.
- **Controls that remain** (all server-authoritative): per-session budget cap
  (use the native session-budget feature), wall-clock cap on *running* time,
  account-wide concurrency ceiling with a queue, daily spend circuit breaker
  that degrades to Planes 1–2.5 with an honest banner.
- **Controls deleted:** heartbeat, idle reaper, `visibilitychange`/`sendBeacon`
  release. Idle sessions bill nothing; do not rebuild this machinery.
- **Token discipline unchanged:** schema + profile + aggregates only, ~50-row
  cap on injected results, prompt caching on the stable prefix (skills,
  `ANALYSIS.md`, profile), answer cache keyed by
  `(dataset_version, normalized_question)`, windowed log projection into
  context, model tiering in Plane 2.

---

## 6. Plane 2.5 — survey-api as tools

### 6.1 Integration

- Server-side proxy at `/api/compute/*` → `SURVEY_API_URL` (Cloud Run,
  project ctznpub). The client never calls survey-api directly.
- **Tool schemas are generated, not handwritten.** At dataset load, fetch
  `GET /dictionary?source={id}&detail=false&path=both`, cache it, and emit the
  Messages API tool definitions for that dataset: valid outcomes and
  dimensions enumerated for `describe_crosstab`; `regression_eligible[]`
  constrains `run_regression`, and `excluded[]` reasons are available to the
  agent so it can explain a refusal instead of retrying.
- `describe_crosstab` → `POST /describe`. Default `variance: "bootstrap"` and
  **do not expose `taylor` as an agent choice** (known unnested-PSU defect,
  CODE_REVIEW_2 §2.1). Respect `min_cell_n` suppression in rendering.
- `run_regression` → `POST /analyze`.
- The response envelope (`{metadata, dataPointMetadata, dataPoints,
  computation}`) is already frontend-ready and already carries its provenance:
  map `computation` into the DashSpec `backing` object and render through the
  normal chart path. A Plane 2.5 result is a proposal like any other.

### 6.2 Honest caveats drive escalation

`/analyze` standard errors are model-based, not design-based (weights applied;
strata/PSU ignored; SEs 21–34% too narrow; disclosed in
`standard_error_method`). Surface this on the tool card verbatim-adjacent, and
make it the built-in escalation offer:

> *Weighted regression (model-based SEs — narrower than design-based).
> Want design-based standard errors with the full survey design? Runs a
> sandboxed analysis against your allowance.*

Accepting dispatches a Plane 3 turn whose brief is precisely "re-estimate with
the declared design using `svy`." This is the canonical 2.5 → 3 hand-off; get
it right once and reuse the shape.

### 6.3 Dataset coverage is declarative

The catalog registry entry declares which compute paths a dataset supports,
e.g. `"compute": {"survey_api": true}`. `gss`, `yrbs`, `mtf`, `scf` ship with
it from day one; datasets without it fall through to Plane 3. The agent
hardcodes nothing.

### 6.4 Contract harmonization (build task)

survey-api's `{source}/0data_core/` contract (parquet +
`dictionary_all.json` + `vector_inputs.json` + `default_treatments.json`) and
the catalog folder contract (`data/` + `meta.json` + `design.json` +
`ANALYSIS.md` + `QUESTIONS.json` + `charts/`) carry overlapping information.
Converge in two phases; do not block v1 on phase B:

- **Phase A (v1):** one registry maps `dataset-id` → both prefixes. Publishing
  a survey-api dataset into the catalog means generating the catalog files
  next to the existing ones; a generator script derives `meta.json` columns
  from `dictionary_all.json` and `design.json` from `vector_inputs.json`.
- **Phase B (later):** survey-api reads `meta.json`/`design.json` directly and
  `0data_core` retires, with a consumer changelog in the survey-api repo per
  its established migration practice.

---

## 7. Plane 3 — the durable analysis session

### 7.1 Lifecycle

- Created **lazily**, on the first accepted escalation in a conversation, via
  `sessions.create` referencing the agent + environment IDs; the session ID is
  written to the conversation row and the user ID into session `metadata`
  (this is what ownership checks filter on).
- **One session per (conversation × dataset), living as long as the
  conversation.** Follow-ups land in the same session: data already mounted,
  packages installed, prior code in the workspace, compaction handled
  server-side. Idle time between turns is free.
- Sessions are archived when the conversation is deleted, and may be archived
  by a retention job after N days idle (cheap to keep; archive for hygiene,
  not cost).
- If a turn arrives for a session that turns out to be terminated/archived,
  surface it honestly and create a fresh session — the app event log carries
  enough context to brief the new session (windowed projection, not the full
  log).

### 7.2 Environment (one-time provisioning)

Directional shape — **verify every field against
`platform.claude.com/docs/en/managed-agents/environments` before writing
`setup/create-environment.ts`:**

```yaml
name: dash-analysis-env
config:
  type: cloud
  packages:
    pip:
      - svy==0.18.*          # pin; match the python-survey-analysis skill
      - statsmodels
      - pyfixest>=0.60
      - marginaleffects
      - polars
      - duckdb
      - pyarrow
  networking:
    type: limited
    allowed_hosts:
      - <Tigris endpoints for the catalog bucket>
    allow_package_managers: true   # PyPI reachable for the unanticipated case
```

Rationale to preserve in comments: this sandbox runs code **on data**, the
inverse of the quickstart's research analyst (no secrets + no bash + open
egress). Ours needs bash/Python — that is the point — so egress is closed
except Tigris and package registries. Packages install before the agent
starts and are cached across sessions sharing the environment, so the cold
install is paid rarely; with durable sessions, at most once per conversation.

**Python-only for v1.** The supported package managers do not include
R/CRAN. `python-survey-analysis` and `econometrics-python` cover the v1
surface. R (`r-causal`: fixest, fect) waits for the self-hosted image (§7.6).

### 7.3 Agent (one-time provisioning)

- **Skills attached to the agent definition** (stable, prompt-cacheable):
  `python-survey-analysis`, `econometrics-python`, `observable-plot-react` and
  `quarto-design` (house visual language for emitted charts), `duckdb-text`
  (conditional on text columns). Check the docs for the current
  skills-attachment mechanism; install skill content from `skills.sh`.
- **Per-dataset context injected at session creation:** the dataset's
  `ANALYSIS.md` + `meta.json` + `design.json`. This is the two-level
  attachment from the design brief (§5 there): global skills say *how to use
  the tools*; the dataset folder says *how this data must be handled*.
- **Tool policy:** `always_allow` — this UI has no synchronous tool-approval
  surface, and an `always_ask` tool parks the session forever (quickstart
  gotcha). Safety comes from the environment's egress posture, not per-call
  approval.
- **System prompt** encodes the artifact contract (§7.5), the "decline what
  the data cannot answer" rule (from `ANALYSIS.md`'s last section), and the
  no-raw-rows discipline.

### 7.4 The bridge — lift these from `managed-agents/chat-sdk`

`src/managed-agents.ts` in the quickstart is the reference implementation for
talking to a session from a web server. Port these patterns, adapted, into
`src/agents/plane3/`:

1. **`ownedSession()`** on every client-influenced session touch: shape-check
   the ID, retrieve, require our agent ID **and** our user ID in metadata,
   reject archived/terminated. Treat only 400/404/410 as "gone"; rethrow
   transient errors so a 429 fails one request, not the conversation.
2. **Stream before send.** Open `events.stream()` before `events.send()`; the
   stream only delivers events emitted after it opens.
3. **Preview reconciliation.** `event_deltas` previews are best-effort; the
   buffered event is the truth; reconcile with `final.slice(sent.length)`;
   close orphaned previews on the model-request-end span. **No previews must
   mean no change** — the org-ungated path is the same code path, not a fork.
4. **Turn serialization per session** (the promise-queue pattern), so an
   abandoned turn's events never bleed into the next request, with the anchor
   check so a new turn doesn't consume its predecessor's events.
5. **Activity as a second lane** feeding Lane 2 (§4.2): tool_use with input
   hints, tool_result, thinking-start, retries. Map to the tool-card UI.
6. **Derived, never stored.** Tool traces and result cards are projections of
   the event log, re-derived on replay — never persisted as rendered blobs.
   Validate strictly before rendering anything link- or number-bearing.

### 7.5 The artifact contract (reproducibility survives durability)

Durable sessions accumulate workspace state; the reproducibility guarantee
therefore lives in the artifacts, enforced per turn:

- Every Plane 3 turn must emit: `script.py` (**standalone** — runs from a
  clean environment against the Tigris parquet with pinned imports),
  `result.json`, `chart.svg` (house style), `interpretation.md`, and
  `backing[]` for every reported number.
- The server validates the artifact schema before appending
  `analysis.artifacts` to the app log; malformed artifacts are rejected back
  into the session with the validation error, bounded by the turn budget.
- The renderer's no-backing-no-number rule applies to Plane 3 output exactly
  as to every other plane.
- CI runs the emitted scripts from the exemplar datasets' seeded questions in
  a clean container and diffs `result.json` — the standalone-script claim is
  tested, not asserted.
- **Evaluate the outcomes API** (`user.define_outcome`) as a native
  enforcement of this contract — check current docs; adopt if it fits, but the
  server-side validation stays regardless.

### 7.6 Self-hosted escape hatch (documented, not built)

`config.type: self_hosted` turns the environment into a work queue; a poller
you run (Cloud Run — the existing survey-api deployment muscle — or a managed
provider: Cloudflare, Daytona, Modal, Vercel Sandbox) claims sessions and runs
each in a container from **your** image. The agent, session, and event APIs
are unchanged from the app's perspective. Trigger conditions for switching:
the R toolchain (`r-causal`), compute sizing beyond cloud sandbox limits, or
data-residency requirements. Keep a `Dockerfile.analysis` sketch in the repo
from day one so the option stays warm; reference
`managed-agents/self-hosted-sandboxes` for the poller pattern (prefer the
per-session-token variant so the environment key never enters a container).

---

## 8. Deployment notes (Vercel)

- Chat route: set `maxDuration` to the plan maximum; Plane 2/2.5 turns finish
  well inside it. Plane 3 never depends on a held response (§4.2).
- The SSE analysis lane must tolerate reconnection as a first-class case, not
  an error path — serverless instances recycle.
- Any proxy/CDN config in front of the SSE route needs its idle/read timeout
  raised (quickstart gotcha: defaults reap quiet streams at ~60s).
- Secrets (`ANTHROPIC_API_KEY`, agent/environment IDs, `SURVEY_API_URL`,
  `DATABASE_URL`) as Vercel env vars; the Anthropic client reads
  `process.env` at module scope — ensure availability before imports run.
- The dashboard runtime bundle and `dash-tokens.css` publish to Tigris
  version-pinned, per the design brief's export section (unchanged).

---

## 9. Build order (updated)

1. **Plane 1 end to end** — profiler + DashSpec + renderer + linked export.
   No model anywhere. *(Unchanged: the free tier must stand alone.)*
2. **The seven exemplars** as design fixtures + profiler test suite, each with
   a catalog folder so Door B is exercised from day one. *(Unchanged.)*
3. **Event log + reducer in Neon**, conversations API, transcript replay.
   Retrofit-proof the app before there is much to retrofit.
4. **Plane 2** — stateless query agent over `useChat`, tool cards, proposal
   gate, answer cache.
5. **Plane 2.5** — dictionary→tool-schema generation, the survey-api proxy,
   envelope→backing mapping, the caveat-driven escalation card. Harmonization
   phase A brings `gss`/`yrbs`/`mtf`/`scf` into the catalog.
6. **Auth + metering ledger**, meter visible in the UI, tier table enforced.
7. **Plane 3** — provisioning scripts, the bridge (§7.4), durable sessions,
   the artifact contract with CI, starting with the single canonical
   escalation: design-based re-estimation of a Plane 2.5 regression.
8. **Reproducibility emitter** (design brief fork 4), if still yes — the
   artifact contract has already done most of the work.

Deferred, deliberately: R / `r-causal` (self-hosted trigger), the Chat SDK
Slack/Telegram catalog-bot spoke, memory stores (cross-conversation analyst
memory for authenticated users — a real differentiator, not v1), multiagent
review passes, MapLibre point-geo (per design brief guarded exception).

---

## 10. Open questions to resolve during build (small, not forks)

- Exact mechanism for per-dataset context injection at `sessions.create`
  (initial events vs. resource mounts vs. skill-shaped) — resolve from docs.
- Which session event fields yield billable running-seconds for the ledger —
  resolve from docs/Console before building the meter.
- Auth provider for `getUser` (align with whatever the hub adopts).
- Title generation for the conversation sidebar (quickstart pattern: first
  message, written via `sessions.update` where a session exists; Neon column
  otherwise).
- Whether Plane 2.5 tool calls should also be offered to anonymous users on
  catalog datasets (they are cheap and deterministic) or stay behind auth with
  the rest of Plane 2's generous tier. Default: authenticated only; revisit
  with real traffic.

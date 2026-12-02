# Code walkthrough & design notes

A short tour of the parts that matter, and the decisions behind them. The whole app is
~a dozen files; this focuses on the handful that carry the design.

---

## 1. The heart: calling a Fabric data agent from a server Function

The single most important pattern in this app. A **server Function** mints a Fabric token for
the **app identity** and talks to the published data agent over **MCP** — the access token
never reaches the browser.

```ts
// packages/functions/src/function_app.ts
udf.func(
  'askProjectAgent',
  async (
    question: string,
    ctx: RayfinContext<AppSchema, AudienceType.Fabric>, // <- declares the Fabric audience
  ): Promise<{ answer: string }> => {
    const token = ctx.Tokens.Fabric;                     // <- app-identity token, server-side only
    const answer = await askDataAgent(DATA_AGENT_ENDPOINT, token, question);
    return { answer };
  },
  [],
);
```

**Why this shape matters:**

- The **audience is declared on the context type** (`AudienceType.Fabric`) — that's what
  registers the connection at deploy time. Reading an audience you didn't declare is a compile
  error. (`ctx.getToken(...)` is the deprecated predecessor.)
- `ctx.Tokens.Fabric` is the **Fabric REST API** audience — exactly what the data agent's MCP
  endpoint accepts. Managed identity isn't supported for data‑agent auth; the **app identity
  (the app owner)** is, and it already has access to the agent.
- The endpoint is the **published** agent's MCP URL:
  `https://api.fabric.microsoft.com/v1/mcp/workspaces/{ws}/dataagents/{id}/agent`.

The MCP exchange itself lives in **`packages/functions/src/mcp-transport.ts`** — a small
streamable‑HTTP helper that runs `initialize → notifications/initialized → tools/list →
tools/call`, tolerates both JSON and SSE replies, treats `Mcp-Session-Id` as optional, and
**discovers the tool name and its question argument** rather than hard‑coding them. (This is
adapted from the Rayfin `fabric-data-agent` skill shipped in `.agents/skills/` — the
template‑blessed recipe for this exact scenario.)

---

## 2. The clever bit: a chart‑ready `getPortfolio()`

A chat answer is prose; a dashboard needs **rows**. Instead of opening a direct SQL connection,
`getPortfolio()` asks the **same agent** for **strict JSON**, then parses it server‑side into
typed records:

```ts
const PORTFOLIO_QUESTION =
  'Return ONLY a JSON array (no prose, no markdown fences) of ALL past projects. ' +
  'Each object must have exactly these keys: id, name, customer, industry, ' +
  'contractValueUsd, costVariancePct, grossMarginPct, onTime, scheduleDelayDays, satisfaction. ' +
  'Include EVERY project ... Use null for any value that is unknown. Output valid JSON only.';
```

`parseProjects()` is defensive — it slices from the first `[` to the last `]`, validates the
array, and coerces each field (`num`/`str`/`bool`, `null` when missing).

**Important — a data agent is not a rows API.** We get "data" by asking the agent's LLM to
*answer in JSON*: it runs NL→SQL over the lakehouse, then formats the result as the JSON array we
requested, which the function parses into typed rows. So this is an LLM returning JSON, not a
deterministic query — expect occasional non-determinism (an incomplete row can be dropped unless
the prompt pins it down) and ~20–30s latency. It keeps the whole app on **one proven path**
(app → function → agent → lakehouse) with **no second connection type**. For fast, deterministic
chart data in production, swap the agent call for a direct read of the SQL analytics endpoint via
`ctx.Tokens.Sql` — same function shape.

**Why not the Fabric Apps data-app-template visual components?** Those bind to a **semantic
model** and its query model. This workspace had no semantic model set up, so — rather than build
one — the app reads from the already-running **data agent** as above and renders custom SVG
charts ([`Charts.tsx`](../packages/frontend/src/Charts.tsx)).

---

## 3. End‑to‑end type safety (and one gotcha)

`packages/functions/src/types.ts` exports `AppFunctionsSchema` — a **generated** contract that
mirrors every `udf.func()` signature. The frontend's Rayfin client is typed by it, so
`client.functions.getPortfolio.invoke()` is checked at compile time; a renamed function or
changed shape surfaces as a type error at the call site.

- **Don't hand‑edit `types.ts`** — `rayfin dev` / `rayfin up` regenerate it. `npm run
  validate:functions` fails the build if the authored signatures and the generated schema drift,
  or if the frontend casts around the client to hide a stale contract.
- **Gotcha worth knowing:** the generator's canonical form orders union members with `null`
  first (`null | number`) and expands `boolean | null` to `null | false | true`. If you ever
  reconcile the file by hand, match that ordering — otherwise `validate:functions` reports it as
  stale even though the types are equivalent.

---

## 4. The frontend: typed calls, zero chart dependencies

- **Invocation** (`packages/frontend/src/Dashboard.tsx`, `Chat.tsx`): one line, fully typed,
  with a generous timeout because the agent can take ~20–30s.

  ```ts
  const { projects } = await client.functions.getPortfolio.invoke(undefined, { timeoutMs: 240_000 });
  ```

- **Charts are hand‑rolled SVG/CSS** (`Charts.tsx`): gauge, donut, bubble scatter, heatmap — no
  charting library, so nothing to theme, secure, or keep up to date. The heatmap normalizes each
  column independently and colours cells on a red→amber→green scale.
- **Everything is derived client‑side from one fetch.** The **Industry** and **Include
  incomplete** filters produce a `filtered` array via `useMemo`; KPIs, charts, the heatmap and
  the table all recompute from it. The **Key insights** carousel (`Insights.tsx`) computes
  narrative insights (on‑time margin advantage, biggest overrun, longest slip, …) from the same
  array and auto‑rotates.

---

## 5. Configuration that defines the app's shape

`rayfin/rayfin.yml` is the contract for what the deploy provisions:

```yaml
services:
  auth:
    enabled: true
    fabric: { enabled: true, externalEntraExchange: true }   # Entra-based sign-in + token exchange
  staticHosting:
    path: packages/frontend
    assetAccess: protected                                    # private app; users must sign in
  functions:
    path: packages/functions
    auth: { type: application }                               # Functions run as the app identity
  data:
    enabled: false                                            # no app-owned SQL DB in this sample
```

Flip `data.enabled` on (via `npm run pack:add -- data-modeling`) and the **same app** gains a
Fabric SQL database, a generated API and typed persistence — the step from "read‑only dashboard"
to "transactional app."

---

## 6. The guardrail, in code

Every data path is read‑only by construction: the Functions only **call the agent** (which only
*queries* the lakehouse). There is no write path to any existing Fabric artifact anywhere in the
app — a property worth preserving if you extend it.

---

### TL;DR of the design

- **One data path, no second stack:** app → typed Function → data agent (MCP) → lakehouse.
- **App identity, not a user secret or a managed identity:** `ctx.Tokens.Fabric`, server‑side only.
- **The agent powers both tabs:** the dashboard asks it for JSON; the Ask tab asks it in prose.
- **Typed end‑to‑end:** generated `AppFunctionsSchema` keeps the browser and the backend honest.
- **Read‑only now, extensible later:** enable `data` to add transactions/RDBMS without changing the shape.

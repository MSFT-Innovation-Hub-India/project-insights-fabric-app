# Code walkthrough & design notes

A short tour of the parts that matter, and the decisions behind them. The whole app is
~a dozen files; this focuses on the handful that carry the design.

The app has **two data paths**, each using the Fabric source it's best suited to:

- **Overview** → a **semantic model** queried with **DAX**, rendered by Fabric Apps template
  visuals. Deterministic, fast, no model inference in the data path.
- **Ask** → the **ProjectKnowledgeMine data agent**, reached through a server Function over MCP.
  Open‑ended natural language, where no fixed query can be written ahead of time.

---

## 1. The heart: a chart‑ready dashboard from one DAX query

The Overview binds the **Fabric Apps template visual components** to a **semantic model**
(`ProjectInsightsSemanticModel`, **Direct Lake** over `projectdatalake`). One project‑grain DAX
query feeds every visual on the page:

```ts
// packages/frontend/src/queries/portfolio.ts
export const PORTFOLIO_DAX = `
EVALUATE
SUMMARIZECOLUMNS(
    dim_projects[project_id],
    dim_projects[project_name],
    dim_customers[customer_name],
    dim_customers[industry],
    dim_projects[on_time],
    "ContractValue",    SUM(fact_project_financials[contracted_value_usd]),
    "CostVariancePct",  AVERAGE(fact_project_financials[cost_variance_pct]),
    "GrossMarginPct",   AVERAGE(fact_project_financials[final_gross_margin_pct]),
    "Satisfaction",     AVERAGE(dim_projects[client_satisfaction_score]),
    "ScheduleSlipWeeks", MAX(fact_project_milestones[schedule_variance_weeks])
)
ORDER BY [ContractValue] DESC`.trim();
```

**Why this shape matters:**

- The **relationships** added to the model (dim→fact, single‑direction) let a single
  `SUMMARIZECOLUMNS` pull customer/industry (`dim_customers`) alongside financial measures
  (`fact_project_financials`) and schedule slip (`fact_project_milestones`), grouped per project.
  One round‑trip, not one query per table.
- It is **deterministic**: same query, same rows, every time — the data path contains **no LLM**.
- `parsePortfolio()` maps the raw result (keyed by exact column names like `[ContractValue]` and
  `dim_projects[project_id]`) into typed `Project` records, coercing each field and turning
  schedule‑slip **weeks** into **days**.

The query runs from the browser through the **`projectmodel` connector**:

```ts
// packages/frontend/src/Dashboard.tsx
const { data, isLoading, error, refetch } = useSemanticModelQuery({
  connection: 'projectmodel',
  query: PORTFOLIO_DAX,
});
```

---

## 2. The visuals: data‑bound template components, not hand‑rolled SVG

Every chart is a **Fabric Apps template visual** fed a `DataTable` derived from the DAX rows —
there is no charting library and no bespoke SVG:

- **`KpiCard`** × 5 — projects, portfolio value (compact units), avg gross margin, on‑time
  delivery %, avg satisfaction.
- **`VegaVisual`** — a donut (value by industry), a margin‑vs‑satisfaction **bubble** scatter
  (colour = on‑time / delayed / N/A), a **performance heatmap** (`rect` + `text`, red→amber→green
  per metric, rows ordered by contract value), and a contract‑value **bar** chart.
- **`DataGrid`** — the sortable *All projects* table.

Because the components are **data‑bound**, the hover tooltips, number formatting (Power BI format
strings like `$#,0` and `0.0"%"`), and interaction come **for free** — the chart knows the rows it
is drawing, rather than being a static picture of them.

**Everything is derived client‑side from the one query.** The **Industry** and **Include
incomplete** filters produce a `filtered` array via `useMemo`; the KPIs, each visual's `DataTable`,
and the *Key insights* carousel (`Insights.tsx`) all recompute from it.

> **Heatmap gotcha (vega‑lite 6):** the text layer colours its labels for legibility. Doing that
> with a `textColor` field + `scale: null` injects a *null transform* into vega‑lite's data
> assembler and throws `Cannot read properties of null (reading 'type')`. Drive the colour with a
> **`condition`** over the cell's `score` instead (grey on empty cells, dark ink on the bright
> mid‑range, white elsewhere) — same result, and the spec compiles.

> **Why this over the data agent for the dashboard?** The earlier version asked the agent for a
> JSON array and parsed it — an LLM returning JSON, so expect non‑determinism and ~20–30s latency.
> A fixed dashboard has a **known** set of metrics, which is exactly what a semantic model + DAX is
> for: deterministic, fast, and interactive. (`getPortfolio()` in `function_app.ts` and
> `Charts.tsx` remain as that earlier approach, now unused.)

---

## 3. The Ask tab: calling a Fabric data agent from a server Function

Free‑form questions can't be pre‑written as DAX, so the **Ask** tab keeps the agent. A **server
Function** mints a Fabric token for the **app identity** and talks to the published data agent
over **MCP** — the access token never reaches the browser:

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

- The **audience is declared on the context type** (`AudienceType.Fabric`) — that registers the
  connection at deploy time. Reading an audience you didn't declare is a compile error.
- `ctx.Tokens.Fabric` is the **Fabric REST API** audience — what the data agent's MCP endpoint
  accepts. Managed identity isn't supported for data‑agent auth; the **app identity (the app
  owner)** is, and it already has access to the agent.
- The MCP exchange lives in **`packages/functions/src/mcp-transport.ts`** — a small streamable‑HTTP
  helper (`initialize → notifications/initialized → tools/list → tools/call`) that tolerates both
  JSON and SSE replies and **discovers** the tool name and its question argument rather than
  hard‑coding them. (Adapted from the Rayfin `fabric-data-agent` skill in `.agents/skills/`.)

Note the **two auth modes**: the dashboard connector runs as the **signed‑in user** (delegated),
while the Ask function runs as the **app identity** (application) — see the README's auth section.

---

## 4. End‑to‑end type safety

- **Functions:** `packages/functions/src/types.ts` exports `AppFunctionsSchema` — a **generated**
  contract mirroring every `udf.func()` signature, so `client.functions.askProjectAgent.invoke()`
  is checked at compile time. **Don't hand‑edit it**; `rayfin dev` / `rayfin up` regenerate it and
  `npm run validate:functions` fails the build if the authored signatures and the generated schema
  drift. *(Gotcha: the generator orders union members with `null` first and expands `boolean | null`
  to `null | false | true` — match that if you ever reconcile by hand.)*
- **Connector:** `rayfin connector add` generates `rayfin/connectors/projectmodel/schema.ts` and
  wires `packages/frontend/src/lib/connectors.ts` (`AppConnectorsSchema` + the `fabricSemanticModel()`
  runtime). `useSemanticModelQuery({ connection: 'projectmodel', ... })` is typed against it.

---

## 5. Configuration that defines the app's shape

`rayfin/rayfin.yml` is the contract for what the deploy provisions:

```yaml
services:
  functions:
    enabled: true
    path: packages/functions
    auth: { type: application }                  # Ask-tab Functions run as the app identity
  auth:
    enabled: true
    fabric: { enabled: true, externalEntraExchange: true }  # Entra sign-in + token exchange
  staticHosting:
    path: packages/frontend
    folder: dist
    assetAccess: protected                       # private app; users must sign in
  data:
    enabled: false                               # no app-owned SQL DB in this sample

connectors:
  - name: projectmodel
    type: fabric-semanticmodel
    config: { workspaceId: <ws>, itemId: <semantic-model-item-id> }
    auth: { type: delegated }                    # Overview queries the model as the signed-in user
    operations: [ { name: executeQuery } ]       # read-only DAX
```

Flip `data.enabled` on (via `npm run pack:add -- data-modeling`) and the **same app** gains a
Fabric SQL database, a generated API and typed persistence — the step from "read‑only dashboard"
to "transactional app."

---

## 6. The guardrail, in code

Every data path is read‑only by construction: the connector exposes only `executeQuery`
(read DAX), and the Functions only **call the agent** (which only *queries* the lakehouse). There
is no write path to any existing Fabric artifact anywhere in the app — a property worth preserving
if you extend it. (Standing up the semantic model added **relationships and measures** to it, a
modeling layer that keeps no copy of the lakehouse rows.)

---

### TL;DR of the design

- **Right tool per job, not one path for both:** Overview → semantic model (DAX, deterministic);
  Ask → data agent (MCP, free‑form NL).
- **Data‑bound template visuals:** `KpiCard` / `VegaVisual` / `DataGrid` give tooltips, formatting
  and interaction for free — no charting library, no hand‑rolled SVG.
- **Two auth modes, both Entra:** the connector queries the model as the **signed‑in user**
  (delegated); the Ask function calls the agent as the **app identity** (server‑side only).
- **Typed end‑to‑end:** generated `AppFunctionsSchema` and the connector schema keep the browser
  and the backend honest.
- **Read‑only now, extensible later:** enable `data` to add transactions/RDBMS without changing the
  shape.

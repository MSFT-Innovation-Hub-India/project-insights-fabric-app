# Project Insights — a Microsoft Fabric App (sample)

A small, data‑native web app built with **Microsoft Fabric Apps** (the *Rayfin* framework).
It turns data that **already lives in Fabric** — a OneLake **lakehouse**, a **semantic model**
over it, and a **data agent** — into an interactive UI that real users can open and use. No
separate app platform, no separate database, no separate identity system.

It is deliberately **multi‑purpose**: part analytics dashboard (deterministic queries against a
**semantic model**), part natural‑language Q&A (a **data agent**), and a starting point that can
grow into a full transactional application — all inside Fabric.

> See [`docs/CODE_WALKTHROUGH.md`](docs/CODE_WALKTHROUGH.md) for a short tour of the key code
> and the design decisions behind it.

---

## Watch the demo

A ~3‑minute walkthrough — from the Fabric workspace into the lake, the **data agent**
(natural language → SQL, with the generated SQL shown), the **Direct Lake** semantic model,
and the running app (**Overview** dashboard + **Ask**):

[![Project Insights — a Microsoft Fabric App · watch the 3‑minute demo](docs/demo-thumbnail.jpg)](https://youtu.be/Go_53rVxga8)

- ▶️ **Video:** <https://youtu.be/Go_53rVxga8>
- 📝 **Companion write‑up:** [Read it on LinkedIn](https://www.linkedin.com/posts/ssrikantan_microsoftfabric-onelake-powerbi-ugcPost-7534530906469076992-qlut)

---

## The scenario

An engineering firm keeps its **past‑project portfolio** in a Fabric lakehouse
(`projectdatalake`): customers, industries, contract values, cost variance, margins,
schedule performance and client satisfaction. Two Fabric artifacts sit on top of that data:
a **semantic model** (`ProjectInsightsSemanticModel`, **Direct Lake**) carrying the star‑schema
**relationships** and **KPI measures** the dashboard needs, and a **data agent**
(`ProjectKnowledgeMine`) that answers natural‑language questions (NL→SQL) — the same agent
available in Fabric's chat experience.

**This app gives that data a purpose‑built front end, using each source for what it's best at:**

- **Overview** — KPI cards, a donut, a margin‑vs‑satisfaction bubble chart, a performance
  heatmap, contract‑value bars, a rotating *Key insights* strip, and a filterable project table.
  It loads from the **semantic model** with **one deterministic DAX query** and renders with the
  **Fabric Apps template visual components** (`KpiCard`, `VegaVisual`, `DataGrid`) — so the charts
  are **data‑bound** (hover tooltips, number formatting, interaction), not static pictures.
  Everything recomputes client‑side from the **Industry** and **completeness** filters.
- **Ask** — a chat tab backed by the `ProjectKnowledgeMine` **data agent** for free‑form
  questions, where a fixed query can't be written ahead of time.

The Overview's numbers come **straight from the semantic model** (no LLM in the data path); the
Ask tab's answers come from the **agent**. Both read **live** from Fabric on each request. The
app is strictly **read‑only** against existing Fabric artifacts — it never modifies the lakehouse,
the warehouse, the semantic model's data, or the agent.

---

## Why Fabric Apps (and why this isn't "just Power BI")

You *could* build a dashboard like this in **Power BI**, or simply use the data agent's chat.
But those are reports and conversations — not an **application**. Fabric Apps lets you ship a
**custom, interactive, multi‑screen app that is governed by, and co‑located with, your Fabric
data**, using the **same Fabric investment** you already have (capacity, OneLake, data agents,
Entra identity). You don't stand up a separate hosting stack, a separate auth provider, or a
separate data tier.

Crucially, **it's more than a dashboard or an agent.** The same app can grow to:

- **Capture transactions** and store **app‑owned records** in a **Fabric SQL database (RDBMS)**
  — add it with one command (`npm run pack:add -- data-modeling`); the framework provisions the
  database, a generated API and typed data access.
- Perform **secure server‑side actions** (call external services, run privileged logic) from
  **Functions**, with secrets kept off the browser.
- Expose or consume a **GraphQL API** over lakehouse/warehouse data.

So a read‑only analytics view and a transactional line‑of‑business app are the **same kind of
app** here — you just enable more capabilities.

---

## Architecture

```mermaid
flowchart TB
  user([User in a browser])
  entra["Microsoft Entra ID<br/>(single identity system)"]

  subgraph app["Fabric App &mdash; project-insights-fabricapp (hosted on Fabric capacity)"]
    direction TB
    ui["<b>Frontend UI</b><br/>React 19 · Vite · Tailwind<br/>Fabric Apps template visuals (KpiCard · VegaVisual · DataGrid)<br/>Overview dashboard · Key insights · Ask"]
    authsvc["<b>App auth</b> (Rayfin)<br/>Fabric sign-in via Entra token exchange"]
    conn["<b>Semantic-model connector</b> (Rayfin)<br/>fabric-semanticmodel · <b>delegated</b> (signed-in user)<br/>client-side runtime · DAX"]
    fns["<b>Server Functions</b><br/>TypeScript · Fabric User Data Functions runtime<br/>askProjectAgent()"]
  end

  subgraph fabric["Microsoft Fabric &mdash; existing investment (OneLake)"]
    direction TB
    model["<b>ProjectInsightsSemanticModel</b><br/>Direct Lake · relationships + KPI measures"]
    agent["<b>ProjectKnowledgeMine</b><br/>Data Agent · NL&rarr;SQL (same agent as the chat experience)"]
    sqlep["SQL analytics endpoint (T-SQL)"]
    lake[("projectdatalake<br/>Lakehouse / OneLake")]
    wh[("Warehouse / SQL DB<br/>(optional, for app-owned data)")]
  end

  user -->|"sign in"| authsvc
  authsvc -. "validates & exchanges token" .-> entra
  user --> ui
  ui -->|"<b>Overview</b>: useSemanticModelQuery<br/>DAX (executeQueries)"| conn
  conn -->|"delegated user token"| model
  model -->|"Direct Lake"| lake
  ui -->|"<b>Ask</b>: functions.askProjectAgent.invoke()"| fns
  fns -->|"MCP (streamable HTTP)<br/>ctx.Tokens.Fabric &mdash; app identity"| agent
  agent -->|"generated T-SQL"| sqlep
  sqlep --> lake
  fns -. "(extend: transactions)" .-> wh
```

**The two data paths:** the **Overview** queries the **semantic model** directly from the browser
with one **DAX** round‑trip (deterministic, no model inference) via a **delegated** connector; the
**Ask** tab routes through a **server Function** to the **data agent** (app identity, over MCP).

**What each component is, under the hood:**

| Component | Tech stack | Role |
|---|---|---|
| **Frontend UI** | React 19, Vite, Tailwind, **Fabric Apps template visuals** (`@microsoft/fabric-visuals`, `@microsoft/fabric-datagrid`) | The screens users see; served as **Static Content** by Fabric (access = *protected*). Charts are **data‑bound components**, not hand‑rolled SVG. |
| **Semantic‑model connector** | `projectmodel` — `fabric-semanticmodel` (Rayfin connector), **delegated** auth, client‑side runtime; `useSemanticModelQuery` hook | The **Overview's** data path: the browser runs one **DAX** query (`executeQueries`) against the model as the **signed‑in user**. Deterministic, no LLM. |
| **Semantic model** | `ProjectInsightsSemanticModel` — **Direct Lake** over `projectdatalake`, with star‑schema **relationships** + **KPI measures** | The analytical model the dashboard queries. Reads the lakehouse live; stores no copy of the data. |
| **Rayfin client** | `@microsoft/rayfin-client` (`connectorsService` + `functionsService<AppFunctionsSchema>`) | Type‑safe access from the browser to **both** the connector (`useSemanticModelQuery`) and server Functions (`client.functions.*.invoke()`). |
| **Server Functions** | TypeScript on the **Fabric User Data Functions** runtime (`@microsoft/fabric-user-data-functions`) | The **Ask** tab's path. `askProjectAgent()` runs as the **app identity** (`auth.type: application`), using `ctx.Tokens.Fabric` server‑side so the agent token never reaches the browser. |
| **Data agent** | `ProjectKnowledgeMine` — Fabric Data Agent, called over **MCP** (streamable HTTP) at `…/v1/mcp/workspaces/{ws}/dataagents/{id}/agent` | Translates free‑form questions to **T‑SQL** over the lakehouse (NL→SQL) for the Ask tab. |
| **Data** | OneLake **lakehouse** (`projectdatalake`) + its **SQL analytics endpoint**; optionally a **Warehouse / Fabric SQL DB** | The source of truth; stays read‑only in this sample. |

The deploy creates, **under the app item**, a `Static Content` artifact and the `Functions`
artifact, and registers the `projectmodel` **connector**. This sample sets `data = false`, so
**no SQL database is provisioned** — add it later if you need app‑owned storage.

---

## Authentication — and the Entra question

**It is not a second identity system.** Fabric Apps authenticates with **Microsoft Entra ID**
— the same identity your users and your Fabric workspace already use. There is **no new login
or separate IdP**.

- **Users** sign in with their Entra account (the app is *private*; `assetAccess: protected`).
- The Rayfin auth layer performs an **Entra token exchange** (`externalEntraExchange: true`) to
  get **Fabric‑scoped** tokens the app understands.
- The **Overview** queries the semantic model with the **signed‑in user's** token — the
  `projectmodel` connector uses `auth.type: delegated`. The dashboard therefore sees exactly the
  data that user is permitted to see.
- The **Ask** tab's **Server Functions** call the data agent as the **app identity** (the app
  item's owner), using `ctx.Tokens.Fabric` — the agent token stays server‑side. That identity
  already has access to the agent/data because the owner works in the workspace.

So "Fabric authentication is required" means **Entra, plus Fabric's token exchange on top** —
not another credential for your users to manage.

---

## Build & run

**Prerequisites**

- **Node.js 20+** and npm (Node 24 LTS recommended; newer majors may warn on engines).
- A **Fabric workspace** with **capacity** (an F SKU or an active Fabric trial) where you are
  *Contributor / Member / Admin*.
- The **Fabric Apps** tenant setting enabled (a Fabric administrator does this once).
- A **published Fabric data agent** (here, `ProjectKnowledgeMine`) you can access.

**Steps**

```bash
# 1. Scaffold a Universal App
npx -y @microsoft/create-rayfin@latest --project-name project-insights-fabricapp --template blankapp
cd project-insights-fabricapp

# 2. Add the capabilities this app uses
npm run pack:add -- functions      # server Functions  (Ask tab -> data agent)
npm run pack:add -- connectors     # bind an existing Power BI / Fabric semantic model
npm run pack:add -- visuals        # the Fabric Apps template visual components

# 3. Bind the semantic model as a connector (delegated auth)
npx rayfin connector add --type fabric-semanticmodel --name projectModel \
  --workspace-id <ws> --item-id <semantic-model-item-id>

# 4. Author:
#    - packages/frontend/src/queries/portfolio.ts  -> the DAX query + typed row parser
#    - packages/frontend/src/Dashboard.tsx          -> KpiCard / VegaVisual / DataGrid bound to it
#    - packages/functions/src/function_app.ts       -> askProjectAgent() (MCP to the data agent)
#    - packages/frontend/src/Chat.tsx               -> the Ask tab that invokes it

# 5. Validate the generated function contract and build everything
npm run validate:functions
npm run build:fabric

# 6. Run locally (frontend dev server + local Functions host)
npm run dev          # open http://localhost:5173

# 7. Deploy to Fabric
npx rayfin login                                     # one-time browser sign-in (Entra)
npx rayfin up --workspace-id <your-workspace-id>     # creates the app, static content, functions & connector
```

After a successful deploy the CLI prints the **hosting URL** (`https://<name>.webapp.fabricapps.net`)
and the Fabric portal link for the app item. Re‑running `npx rayfin up` publishes updates.

> **Type generation:** `packages/functions/src/types.ts` (`AppFunctionsSchema`) is generated
> from your `udf.func()` signatures and kept in sync by `rayfin dev` / `rayfin up`. Don't hand‑edit it.

---

## When to consider Fabric Apps / Rayfin

Reach for a Fabric App when **the app's center of gravity is your Fabric data** and you want to
ship a real, interactive application without adopting a separate tech stack:

**A good fit when…**

- You need an **interactive, multi‑screen app** (not just a Power BI report or a chat agent)
  for users to **work with data that already lives in Fabric**.
- You want to **reuse your Fabric investment** — OneLake, data agents, capacity, and **Entra**
  identity — rather than provisioning separate hosting, a separate database, or a separate IdP.
- The app is **self‑contained around Fabric data** and doesn't need to be woven into a large
  landscape of external systems.
- You value a **fast path from data to app**: the scaffolder + capability packs help you
  **discover what's available** (data, functions, storage, auth) and stand the app up quickly,
  with typed, end‑to‑end safety.

**Prefer something else when…**

- You only need **reporting / BI** → use **Power BI**.
- You only need **Q&A over data** → use the **data agent's chat** directly.
- The application's heart is **outside Fabric** or it must deeply integrate with many external
  systems → a general‑purpose app platform may suit better.

In short: Fabric Apps lets a developer build an app **close to the data**, on the **same Fabric
foundation**, without bringing yet another stack.

---

## Project layout

```
packages/
  frontend/        React UI — Overview dashboard (template visuals), Insights carousel, Ask chat
    src/queries/   portfolio.ts — the DAX query + typed row parser for the dashboard
    src/hooks/     useSemanticModelQuery + query-factory helpers (connector -> DataTable)
    src/lib/       connectors.ts (generated), to-data-table, rayfin-client
  functions/       Server Functions: askProjectAgent() + MCP transport
                   (getPortfolio() remains as the earlier agent-based dashboard path, now unused)
  data/ shared/    (data model + shared contracts — data model unused in this read-only sample)
rayfin/            rayfin.yml (services + the projectmodel connector) + connectors/ + CLI state
docs/              CODE_WALKTHROUGH.md — key code & design notes
.agents/skills/    Rayfin build guidance (connectors, visuals, dax-authoring, fabric-data-agent…)
```

## Guardrail

This sample is **read‑only** against existing Fabric artifacts. The Overview runs only **read**
DAX (`executeQuery`) against the semantic model, and the functions only *query* the
`ProjectKnowledgeMine` agent; nothing modifies the lakehouse, the warehouse, the semantic model's
data, or the agent. (Standing the model up did add **relationships and measures** to it — a
modeling layer over the lake, which keeps no copy of the source rows.)

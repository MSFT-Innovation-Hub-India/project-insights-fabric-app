# Project Insights — a Microsoft Fabric App (sample)

A small, data‑native web app built with **Microsoft Fabric Apps** (the *Rayfin* framework).
It turns data that **already lives in Fabric** — a OneLake **lakehouse / warehouse** and a
**data agent** — into an interactive UI that real users can open and use. No separate app
platform, no separate database, no separate identity system.

It is deliberately **multi‑purpose**: part analytics dashboard, part natural‑language Q&A,
and a starting point that can grow into a full transactional application — all inside Fabric.

> See [`docs/CODE_WALKTHROUGH.md`](docs/CODE_WALKTHROUGH.md) for a short tour of the key code
> and the design decisions behind it.

---

## The scenario

An engineering firm keeps its **past‑project portfolio** in a Fabric lakehouse
(`projectdatalake`): customers, industries, contract values, cost variance, margins,
schedule performance and client satisfaction. A Fabric **data agent**
(`ProjectKnowledgeMine`) already sits on top of that data and answers natural‑language
questions (NL→SQL) — it's the same agent available in Fabric's chat experience.

**This app gives that data a purpose‑built front end:**

- **Overview** — KPIs, a radial gauge, a donut, a margin‑vs‑satisfaction bubble chart, a
  performance heatmap, value/variance bars, a rotating *Key insights* strip, and a filterable
  project table. Everything recomputes from **Industry** and **completeness** filters.
- **Ask** — a chat tab backed by the **same** `ProjectKnowledgeMine` data agent for free‑form
  questions.

Every number is fetched **live** from the lakehouse through the data agent on each load.
The app is strictly **read‑only** against existing Fabric artifacts — it never modifies the
lakehouse, the warehouse, or the agent.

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
    ui["<b>Frontend UI</b><br/>React 19 · Vite · Tailwind · hand-rolled SVG charts<br/>Overview dashboard · Key insights · Ask"]
    authsvc["<b>App auth</b> (Rayfin)<br/>Fabric sign-in via Entra token exchange"]
    fns["<b>Server Functions</b><br/>TypeScript · Fabric User Data Functions runtime<br/>getPortfolio() · askProjectAgent()"]
  end

  subgraph fabric["Microsoft Fabric &mdash; existing investment (OneLake)"]
    direction TB
    agent["<b>ProjectKnowledgeMine</b><br/>Data Agent · NL&rarr;SQL (same agent as the chat experience)"]
    sqlep["SQL analytics endpoint (T-SQL)"]
    lake[("projectdatalake<br/>Lakehouse / OneLake")]
    wh[("Warehouse / SQL DB<br/>(optional, for app-owned data)")]
  end

  user -->|"sign in"| authsvc
  authsvc -. "validates & exchanges token" .-> entra
  user --> ui
  ui -->|"typed Rayfin client<br/>functions.*.invoke()"| fns
  fns -->|"MCP (streamable HTTP)<br/>ctx.Tokens.Fabric &mdash; app identity"| agent
  agent -->|"generated T-SQL"| sqlep
  sqlep --> lake
  agent -. "(could also query)" .-> wh
  fns -. "(extend: transactions)" .-> wh
```

**What each component is, under the hood:**

| Component | Tech stack | Role |
|---|---|---|
| **Frontend UI** | React 19, Vite, Tailwind, dependency‑free SVG charts | The screens users see; served as **Static Content** by Fabric (access = *protected*). |
| **Rayfin client** | `@microsoft/rayfin-client` + `functionsService<AppFunctionsSchema>` | Type‑safe calls from the browser to server Functions (`client.functions.getPortfolio.invoke()`). |
| **Server Functions** | TypeScript on the **Fabric User Data Functions** runtime (`@microsoft/fabric-user-data-functions`) | Trusted server logic. Keeps tokens off the browser. Runs as the **app identity** (`auth.type: application`). |
| **Data access token** | `ctx.Tokens.Fabric` (Fabric REST API audience) | Minted server‑side for the app identity; used to call the agent. |
| **Data agent** | `ProjectKnowledgeMine` — Fabric Data Agent, called over **MCP** (streamable HTTP) at `…/v1/mcp/workspaces/{ws}/dataagents/{id}/agent` | Translates questions to **T‑SQL** over the lakehouse (NL→SQL). |
| **Data** | OneLake **lakehouse** (`projectdatalake`) + its **SQL analytics endpoint**; optionally a **Warehouse / Fabric SQL DB** | The source of truth; stays read‑only in this sample. |

The deploy creates, **under the app item**, a `Static Content` artifact and the `Functions`
artifact. This sample sets `data = false`, so **no SQL database is provisioned** — add it later
if you need app‑owned storage.

---

## Authentication — and the Entra question

**It is not a second identity system.** Fabric Apps authenticates with **Microsoft Entra ID**
— the same identity your users and your Fabric workspace already use. There is **no new login
or separate IdP**.

- **Users** sign in with their Entra account (the app is *private*; `assetAccess: protected`).
- The Rayfin auth layer performs an **Entra token exchange** (`externalEntraExchange: true`) to
  get a **Fabric‑scoped** token the app backend understands.
- **Server Functions** call the data agent as the **app identity** (the app item's owner),
  using `ctx.Tokens.Fabric`. That identity must have access to the agent/data — which it does,
  because the owner already works in the workspace.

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

# 2. Add the server-functions capability (wires the typed client + build order)
npm run pack:add -- functions

# 3. Author:
#    - packages/functions/src/function_app.ts  -> getPortfolio(), askProjectAgent()
#      (call the data agent via ctx.Tokens.Fabric + the MCP transport helper)
#    - packages/frontend/src/*                 -> the React UI that invokes those functions

# 4. Validate the generated function contract and build everything
npm run validate:functions
npm run build:fabric

# 5. Run locally (frontend dev server + local Functions host)
npm run dev          # open http://localhost:5173

# 6. Deploy to Fabric
npx rayfin login                                     # one-time browser sign-in (Entra)
npx rayfin up --workspace-id <your-workspace-id>     # creates the app, static content & functions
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
  frontend/        React UI (Overview dashboard, Insights carousel, Ask chat, charts)
  functions/       Server Functions: getPortfolio(), askProjectAgent() + MCP transport
  data/ shared/    (data model + shared contracts — data model unused in this read-only sample)
rayfin/            rayfin.yml (services: auth, staticHosting, functions) + CLI state
docs/              CODE_WALKTHROUGH.md — key code & design notes
.agents/skills/    Rayfin build guidance, incl. the fabric-data-agent MCP recipe
```

## Guardrail

This sample is **read‑only** against existing Fabric artifacts. The functions only *query* the
`ProjectKnowledgeMine` agent; nothing modifies the lakehouse, the warehouse, or the agent.

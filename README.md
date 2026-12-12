# ReliefSwarm

[![CI](https://github.com/srivathsav-05/ReliefSwarm/actions/workflows/ci.yml/badge.svg)](https://github.com/srivathsav-05/ReliefSwarm/actions/workflows/ci.yml)

**Live Demo:** [https://reliefswarm-nine.vercel.app](https://reliefswarm-nine.vercel.app)

Autonomous emergency response and supply chain coordination for floods. A network of specialised agents monitors weather and vehicle locations, tracks stock at Regional Suppliers, plans safe routes around flooded areas, and dispatches relief orders on its own. Every decision is explained, and risky ones go to a human.

**Core idea:** when there is not enough for everyone, the system decides where supplies go first, finds a road that avoids the flood, and shows why.

Scenarios & Modes (Event Picker):

- **Scripted demo (Vijayawada)**: 12 relief sites, 6 trucks, 3 Regional Suppliers, replaying Open-Meteo rainfall from the 31 Aug to 2 Sep 2024 Budameru flood.
- **Replay: Nellore Cyclone Michaung (Dec 3-6, 2023)**: real Census 2011 mandal populations (`Indukurpet 58,543`, `Kovur 76,598`, `Buchireddipalem 78,470`, `Kodavalur 48,820`, `Muthukur 58,003`), Open-Meteo 2023 hourly rainfall, Open-Meteo GloFAS river discharge (`5,357 m3/s` at Kovur), and OpenStreetMap Overpass hospital locations (fleet, supplier stock, and hospital staging populations are tagged `Simulated`; exposed population is tagged `estimate`). Zero live calls in Replay mode.
- **Live: Current Hazards**: fetches live Open-Meteo current rainfall, GloFAS river discharge, and GDACS active flood/cyclone alerts with automatic cached fallback.

## Agent Architecture

Agents are deterministic by design: Gemini only parses intake and explains decisions; it never computes routes, scores or assignments, so every dispatch is reproducible and auditable.

```mermaid
flowchart LR
  Feeds["Data Feeds (Open-Meteo, GloFAS, GDACS, GPS, Intake)"] --> Bus["In-Tick Message Bus (src/agents/bus.ts)"]
  Bus --> Weather["Weather & Hazard Agent (src/agents/weatherHazardAgent.ts)"]
  Bus --> Triage["Supply & Triage Agent (src/agents/supplyTriageAgent.ts)"]
  Bus --> Safety["Route Safety Agent (src/agents/routeSafetyAgent.ts)"]
  Weather --> Bus
  Triage --> Bus
  Safety -->|"approve / veto"| Bus
  Bus --> Dispatcher["Dispatcher Agent (src/agents/dispatcherAgent.ts)"]
  Dispatcher -->|"confidence >= 0.75 & clear"| Trucks["Truck Fleet Dispatch"]
  Dispatcher -->|"counter_propose / escalate / drop"| Commander["Human Commander Gate (20 s timeout)"]
  Commander -->|"Approve / Reroute / Reject"| Trucks
```

## How it maps to the problem statement

| Requirement                                          | Implementation                                                                                                                                                                                                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Continuously monitor weather                         | Weather & Hazard Agent (`src/agents/weatherHazardAgent.ts`) posts `HazardUpdate` every 10 sim min from Open-Meteo rainfall/GloFAS snapshots, or auto-refreshes every 5 min in Live mode (`src/hooks/useLiveHazards.ts`).                               |
| Monitor vehicle locations                            | 6 trucks report simulated GPS every 30 sim seconds via `src/engine/sim/telemetry.ts` and move along real road geometry (`src/engine/sim/movement.ts`). GPS Dropout lowers data freshness and confidence.                                               |
| Identify available supplies from regional suppliers  | Supply & Triage Agent (`src/agents/supplyTriageAgent.ts`) tracks Regional Supplier stock and reservations with hospital-first scarcity caps (`src/engine/sim/scarcity.ts`).                                                                            |
| Determine safe delivery routes around affected areas | Route Safety Agent (`src/agents/routeSafetyAgent.ts`) issues `approve` or `veto` messages using cached ORS routes and flood-avoiding variants (`src/engine/floodReroute.ts`); Dispatcher answers a veto with `counter_propose`, `escalate`, or `drop`. |
| Autonomously coordinate relief orders and deliveries | Dispatcher Agent (`src/agents/dispatcherAgent.ts`) reconciles vetoes via the in-tick bus (`src/agents/bus.ts`) over Hungarian + multi-stop assignments (`src/engine/hungarian.ts`, `src/engine/sim/planning.ts`).                                      |
| Collaborative network of specialised AI agents       | Four-role agent bus (`src/agents/`) generates the Agent Negotiation Feed and per-card negotiation threads. Gemini parses typed, voice (`voice_intake`), and photo (`photo_hazard`) inputs (`src/engine/intake/`).                                      |
| Human oversight                                      | Dispatches with confidence below 0.75, GPS dropout, or routes near a hazard escalate to the Human Commander queue (`src/engine/sim/commander.ts`) with a 20 s auto-safest timeout.                                                                     |

## Design principles

1. **Deterministic core.** Routing, scoring, reservation and assignment are plain TypeScript. Gemini handles multimodal intake (text, voice, photo) and explanations; deterministic agents make every life-safety routing and dispatch decision, so no route can be hallucinated.
2. **The AI is checked.** Gemini only extracts `{site, item, people, urgent}`. The engine computes quantities, and every number in an AI explanation must match an engine number, or a template is used instead.
3. **Offline first.** The app runs with zero live API calls from committed snapshots of routes, rainfall and AI responses. Online mode is opt-in.
4. **Data honesty.** Every number is computed by the engine, or is real data shown with its source and date, or is labelled "Simulated" or "planning assumption".

## Decision engine

- `siteValue = tierWeight x urgency x vulnerableMultiplier x itemCriticality`, with urgency rising from 0.5 to 1.0 over 120 minutes of waiting so low-tier sites are not starved.
- `cost = ETA + riskPenalty - 60 x siteValue` (a fully valuable site is worth an hour of travel).
- `confidence = margin + hazardClearance + dataFreshness + stockCertainty` (weighted; weights in `src/config/weights.ts`). Below 0.75 escalates to the Human Commander.

## Measured benchmark

30 seeded variations on the same cached routes, each with a flood that hits a moving truck. Mean (min to max). Reproduce with **Run Benchmark** in the app or `npm test`.

| Metric                           | Normal Dispatch      | Greedy Priority      | ReliefSwarm              |
| -------------------------------- | -------------------- | -------------------- | ------------------------ |
| Priority-weighted need delivered | 65.4% (49.0 to 73.0) | 62.5% (53.2 to 69.1) | **73.9%** (65.2 to 82.1) |
| Requests fulfilled               | **61.5%** (45 to 70) | 51.3% (40 to 60)     | 54.3% (45 to 65)         |
| Average delivery time            | 41.4 min             | 38.4 min             | **35.5 min**             |
| Minutes lost to floods           | 31.8                 | 151.2                | **5.6**                  |
| Trucks caught in a flood         | 1.8                  | 8.4                  | **0**                    |
| Wasted trips                     | 1.8                  | 8.4                  | **0**                    |
| Autonomous dispatches            | n/a                  | n/a                  | 90.4% (64 to 100)        |

ReliefSwarm fulfils fewer separate requests than Normal Dispatch on purpose: under scarcity it fills the most critical needs (hospitals, vulnerable shelters) instead of spreading stock thinly across every request.

## Run it

Requirements: Node.js 18 or newer.

```bash
npm install
npm run dev          # http://localhost:5173, works offline from committed snapshots
npm test             # 106 tests across 17 files: engine, golden snapshots, Nellore replay, multimodal, API security, accessibility
npm run test:coverage
npm run typecheck
npm run lint
npm run format:check
npm run build
```

## Code quality

- **ESLint** (`eslint.config.js`): enforces `max-lines` (400), `max-lines-per-function` (80), `complexity` (15), `@typescript-eslint/no-explicit-any`, `no-console` (warn/error only), `eqeqeq`, and `prefer-const`, plus `react-hooks` and `jsx-a11y`.
- **Prettier**: checked in CI with `npm run format:check`.
- **Tests**: 106 tests across 17 files (`npm test`), including golden regression snapshots, multi-agent bus negotiation, Nellore replay, multimodal validation, proxy security, and axe-core accessibility checks. Coverage via `npm run test:coverage`.
- **CI**: `.github/workflows/ci.yml` runs `npm ci`, `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`, and `npm run build` on every push and pull request.

Optional keys for Online mode and re-fetching snapshots (copy `.env.example` to `.env`):

```
ORS_API_KEY=      # openrouteservice, used by npm run prefetch and the /api/ors proxy
GEMINI_API_KEY=   # Google Gemini, used by the /api/gemini proxy
```

`npm run prefetch` rebuilds `public/cache/routes.json` (with flood variants), the rainfall snapshot and the cached AI responses. `npm run build-scenario -- --district nellore --event nellore-2023-michaung` rebuilds the offline Nellore Cyclone Michaung replay pack in `public/cache/scenarios/`. Base map tiles come from OpenStreetMap when online; when offline (`navigator.onLine` is false) or if tiles fail to load, the map falls back to a light basemap with the district outline GeoJSON in `public/cache/district-outlines.geojson` so routes, floods, and trucks remain visible.

## Deployment

Vercel: the static build plus four serverless functions in `api/` (`gemini`, `ors`, `live-hazards`, `health`). Set `ORS_API_KEY` and `GEMINI_API_KEY` as Vercel environment variables. Keys never reach the browser.

## Security

- API keys stay server-side; the Gemini key is sent in a request header, never in a URL.
- The `/api` proxy validates every request: JSON body under 64 KB for text tasks (bounded 1.5 MB media payload only for `photo_hazard` and `voice_intake`), coordinates only inside the active scenario's operating area (Vijayawada or Nellore), at most 5 waypoints, small avoid polygons, an allow-list of AI tasks (`parse_order`, `decision_why`, `advisory`, `photo_hazard`, `voice_intake`), prompts under 500 characters.
- Rate limits: ORS 20/min and 300/day, Gemini 10/min and 200/day, 5/min per IP. Over the limit the app falls back to cached data.
- Field text is passed to the model as untrusted data, and model output is schema-validated before the engine uses it.
- Upstream error text is never echoed to clients. Responses are `no-store`.
- Security headers: Content-Security-Policy, HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy (`vercel.json`).
- `npm audit --omit=dev`: 0 known vulnerabilities.

## Accessibility

- Skip link, landmark regions, and a single `h1`.
- Visible focus outline on every control; respects `prefers-reduced-motion`.
- Operations panel follows the WAI-ARIA tabs pattern (arrow keys, Home, End).
- Toggle buttons expose `aria-pressed`; icon-only buttons have accessible names.
- Screen-reader announcements for Human Commander requests, floods and finished benchmarks, without reading every feed line.
- Everything on the map is also listed as text in the Operations panel.
- Automated axe-core checks run in the test suite (`src/components/__tests__/accessibility.test.tsx`).

## Project structure

```
api/                 Vercel functions (ORS and Gemini proxies)
lib/proxy/           Request validation, rate limiting, shared handler
scripts/prefetch.ts       Builds offline snapshots of Vijayawada routes, rainfall and AI responses
scripts/buildScenario.ts  Builds offline Nellore replay scenario (Census 2011 + Open-Meteo + GloFAS + OSM)
src/engine/               Simulator (`sim/` modules + `simulator.ts` barrel), agents, cost model, Hungarian matcher, routing, weather, liveHazards, benchmark
src/components/           Top bar, map, operations panel (`panel/` subcomponents + `RightPanel.tsx`), Event Picker, Commander dock
src/hooks/                Custom React hooks (`useAutoPlay`, `useBenchmarkWorker`, `useLiveHazards`)
src/workers/              Benchmark Web Worker (keeps the UI responsive)
src/config/               Weights and demand/exposure planning assumptions
src/data/                 Vijayawada scenario, Census 2011 Nellore mandals, flood shapes, demo flood
public/cache/             Committed offline snapshots (`routes.json`, `scenarios/nellore-2023-michaung.json`)
```

## Data sources

- Road routes: openrouteservice (snapshots in `public/cache/routes.json` and `public/cache/scenarios/nellore-2023-michaung.json`).
- Rainfall & River Discharge: Open-Meteo Historical Weather Archive (31 Aug - 2 Sep 2024 Vijayawada; 3-6 Dec 2023 Nellore Cyclone Michaung), Open-Meteo Flood API (GloFAS), and GDACS alerts in Live mode.
- Population (Nellore Replay): Official Census of India 2011 District Census Handbook mandal totals (`Census 2011`).
- Hospital locations (Nellore Replay): OpenStreetMap Overpass API.
- Map tiles: OpenStreetMap contributors (need a network connection).
- Trucks, truck locations, supplier stock, hospital staging populations (`1,200`), and Vijayawada scripted sites/requests: tagged `Simulated`.
- Exposed population (`estimate`) and per-person needs (water 3 L per person per day and others): planning assumptions, documented in `src/config/demand.ts`.

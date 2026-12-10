# ReliefSwarm

Autonomous emergency response and supply chain coordination for floods. A network of specialised agents monitors weather and vehicle locations, tracks stock at Regional Suppliers, plans safe routes around flooded areas, and dispatches relief orders on its own. Every decision is explained, and risky ones go to a human.

**Core idea:** when there is not enough for everyone, the system decides where supplies go first, finds a road that avoids the flood, and shows why.

Scenario: Vijayawada, Andhra Pradesh, replaying real rainfall from the 31 Aug to 2 Sep 2024 Budameru flood.

## How it maps to the problem statement

| Requirement | Implementation |
| --- | --- |
| Continuously monitor weather | Weather & Hazard Agent replays real Open-Meteo hourly rainfall (archive, 31 Aug to 2 Sep 2024) at 6 sample points and maps mm/h to route risk. Live Open-Meteo rainfall in Online mode. `src/engine/weather.ts` |
| Monitor vehicle locations | 6 trucks report simulated GPS every 30 sim seconds and move along real road geometry. GPS Dropout lowers data freshness and confidence. `src/engine/simulator.ts` |
| Identify available supplies from regional suppliers | 3 Regional Suppliers with live stock and reservations, so two trucks never claim the same units. Hospital-first scarcity rule when stock is short. `src/engine/simulator.ts` |
| Determine safe delivery routes around affected areas | Routes cached from openrouteservice, with flood-avoiding variants for 5 saved flood zones. Any route crossing an active flood is infeasible; routes within 300 m carry a risk penalty. Trucks already on the road are rerouted mid-trip. `src/engine/floodReroute.ts` |
| Autonomously coordinate relief orders and deliveries | Hungarian matching assigns trucks to orders, then multi-stop rounds add stops while capacity and stock remain. Order lifecycle: created, reserved, picked up, partially delivered, delivered, blocked. `src/engine/hungarian.ts`, `src/engine/cost.ts` |
| Collaborative network of specialised AI agents | Weather & Hazard, Supply & Triage, Route Safety (can veto) and Dispatcher agents negotiate in a visible feed. Gemini turns free-text field reports into orders and phrases explanations. |
| Human oversight | Dispatches with confidence below 0.75, or routes near a hazard, go to the Human Commander queue (Approve, Reroute, Reject). Unanswered requests apply the safest option after 20 seconds. |

## Design principles

1. **Deterministic core.** Routing, scoring, reservation and assignment are plain TypeScript. The language model never picks routes or assignments.
2. **The AI is checked.** Gemini only extracts `{site, item, people, urgent}`. The engine computes quantities, and every number in an AI explanation must match an engine number, or a template is used instead.
3. **Offline first.** The app runs with zero live API calls from committed snapshots of routes, rainfall and AI responses. Online mode is opt-in.
4. **Data honesty.** Every number is computed by the engine, or is real data shown with its source and date, or is labelled "Simulated" or "planning assumption".

## Decision engine

- `siteValue = tierWeight x urgency x vulnerableMultiplier x itemCriticality`, with urgency rising from 0.5 to 1.0 over 120 minutes of waiting so low-tier sites are not starved.
- `cost = ETA + riskPenalty - 60 x siteValue` (a fully valuable site is worth an hour of travel).
- `confidence = margin + hazardClearance + dataFreshness + stockCertainty` (weighted; weights in `src/config/weights.ts`). Below 0.75 escalates to the Human Commander.

## Measured benchmark

30 seeded variations on the same cached routes, each with a flood that hits a moving truck. Mean (min to max). Reproduce with **Run Benchmark** in the app or `npm test`.

| Metric | Normal Dispatch | Greedy Priority | ReliefSwarm |
| --- | --- | --- | --- |
| Priority-weighted need delivered | 65.4% (49.0 to 73.0) | 62.5% (53.2 to 69.1) | **73.9%** (65.1 to 82.1) |
| Requests fulfilled | **61.5%** (45 to 70) | 51.3% (40 to 60) | 54.0% (45 to 65) |
| Average delivery time | 41.4 min | 38.4 min | **35.2 min** |
| Minutes lost to floods | 31.8 | 151.2 | **5.6** |
| Trucks caught in a flood | 1.8 | 8.4 | **0** |
| Wasted trips | 1.8 | 8.4 | **0** |
| Autonomous dispatches | n/a | n/a | 90.2% (64 to 100) |

ReliefSwarm fulfils fewer separate requests than Normal Dispatch on purpose: under scarcity it fills the most critical needs (hospitals, vulnerable shelters) instead of spreading stock thinly across every request.

## Run it

Requirements: Node.js 18 or newer.

```bash
npm install
npm run dev          # http://localhost:5173, works offline from committed snapshots
npm test             # 70 tests: engine, benchmark, API security, accessibility
npm run test:coverage
npm run typecheck
npm run build
```

Optional keys for Online mode and re-fetching snapshots (copy `.env.example` to `.env`):

```
ORS_API_KEY=      # openrouteservice, used by npm run prefetch and the /api/ors proxy
GEMINI_API_KEY=   # Google Gemini, used by the /api/gemini proxy
```

`npm run prefetch` rebuilds `public/cache/routes.json` (with flood variants), the rainfall snapshot and the cached AI responses.

## Deployment

Vercel: the static build plus two serverless functions in `api/`. Set `ORS_API_KEY` and `GEMINI_API_KEY` as Vercel environment variables. Keys never reach the browser.

## Security

- API keys stay server-side; the Gemini key is sent in a request header, never in a URL.
- The `/api` proxy validates every request: JSON body under 64 KB, coordinates only inside the Vijayawada operating area, at most 5 waypoints, small avoid polygons, an allow-list of AI tasks, prompts under 500 characters.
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
scripts/prefetch.ts  Builds offline snapshots of routes, rainfall and AI responses
src/engine/          Simulator, agents, cost model, Hungarian matcher, routing, weather, benchmark
src/components/      Top bar, map, operations panel, Commander dock
src/workers/         Benchmark Web Worker (keeps the UI responsive)
src/config/          Weights and demand planning assumptions
src/data/            Vijayawada scenario, flood shapes, demo flood
public/cache/        Committed offline snapshots
```

## Data sources

- Road routes: openrouteservice (snapshot in `public/cache/routes.json`).
- Rainfall: Open-Meteo Historical Weather API, 31 Aug to 2 Sep 2024.
- Map tiles: OpenStreetMap contributors (need a network connection).
- Trucks, truck locations, supplier stock, sites and requests: simulated scenario data.
- Per-person needs (water 3 L per person per day and others): planning assumptions, documented in `src/config/demand.ts`.

# ReliefSwarm Engineering Notes

## Phase 1: Core Loop & Offline-First Architecture

### Architecture Decisions
1. **Deterministic Core**: All route selection, priority scoring (`siteValue`), cost calculation (`cost = ETA + riskPenalty - LAMBDA * siteValue`), stock reservation, Hungarian Round 1 matching, and multi-stop Round 2+ assignment are pure TypeScript functions in `src/engine/`.
2. **Offline-First Routing**: Zero live routing calls happen during simulation ticks or scenario startup. `npm run prefetch` precomputes `truck -> supplier`, `supplier -> site`, `site -> supplier`, and `site -> site` (4 nearest neighbors) pairs into `public/cache/routes.json`, using openrouteservice (`api.heigit.org/openrouteservice`, `ORS_API_KEY`) when set and falling back to public OSRM when unset.
3. **Partial Orders & Scarcity**: Total supplier inventory across the 3 Regional Suppliers (Water, Medkits, Food, Blankets) is intentionally lower than total scenario demand. Orders remain open while `fulfilledQuantity + reservedQuantity < quantity`, transition through `created -> reserved -> picked_up -> partially_delivered -> blocked -> delivered`, and never mark `delivered` prematurely.
4. **Unit Definitions (`src/config/demand.ts`, planning assumptions)**:
   - `Water`: 20 L can (`0.15` can/person/day = 3 L, planning assumption)
   - `Food`: family ration kit (`0.2` kit/person/day for 5 people, 1 day, planning assumption)
   - `Medkits`: 1 kit (`0.05` kit/person, planning assumption)
   - `Blankets`: 1 blanket (`0.5` blanket/person, planning assumption)
   - `"Singh Nagar shelter, 300 people, urgent water"` computes `300 * 0.15 * 1.5 = 68` cans.

## Phase 2: Chaos, Weather & Hazard, Rerouting, and Swarm Brain
1. **5 Flood Shapes & Prefetch Variants**: `src/data/floodShapes.ts` defines 5 saved Vijayawada polygons (2 covering Budameru crossings). `npm run prefetch` computes `floodVariants[shapeId][pairId]` using ORS `options.avoid_polygons` verified via `@turf/turf`, fetches `public/cache/weather_2024-08-31.json` (Open-Meteo archive, 31 Aug - 2 Sep 2024), and caches Gemini outputs in `public/cache/gemini.json` (with strict validation).
2. **Infeasible Floods & Blocked Orders**: Any route intersecting an active flood polygon is infeasible (`cost = Infinity`). Sites inside an active flood polygon or cut off from all suppliers mark open orders as `blocked` (`"cut off by <flood name>"`) and rejected `(truck, order)` pairs enter cooldown until floods change.
3. **Queued Human Commander Dock**: Displays one escalation at a time (`+N queued` badge), pauses only that truck, and auto-applies the safest option after 20 s real time.
4. **Serverless Proxy Protection**: `/api/ors` and `/api/gemini` enforce ORS (`20/min`, `300/day`), Gemini (`10/min`, `200/day`), and per-IP (`5/min`) caps returning HTTP 429 with automatic cached fallback.

## Phase 3: Proof, Calibration, Auto-Play Demo & Benchmark

### Headless Benchmark (30 Seeded Variations, Same Cached ORS Routes)
- **Baseline A (Normal Dispatch)**: Nearest free truck to oldest open order, single stop, no triage, avoids floods known at dispatch time, discovers new floods en route with +18 min penalty.
  - Priority-weighted delivered: `63.8%` (`48.6 - 69.2%`)
  - Requests fulfilled: `58.2%` (`40.0 - 70.0%`)
  - Hospital time-to-first-aid: `12.0 min` (`12.0 - 12.0`)
  - Avg delivery time: `40.5 min` (`31.9 - 48.3`)
  - Total replans: `0` (`0 - 0`) | Wasted trips: `0.5` (`0 - 2`)
- **Baseline B (Greedy Priority)**: Highest `siteValue` open order first, single stop, no proactive flood planning or live replanning.
  - Priority-weighted delivered: `67.3%` (`56.0 - 76.0%`)
  - Requests fulfilled: `54.7%` (`45.0 - 65.0%`)
  - Hospital time-to-first-aid: `11.3 min` (`11.3 - 11.3`)
  - Avg delivery time: `37.8 min` (`32.2 - 46.7`)
  - Total replans: `0` (`0 - 0`) | Wasted trips: `5.1` (`0 - 11`)
- **ReliefSwarm (Multi-Agent)**: Priority triage, hospital-first scarcity rule, Hungarian Round 1 + multi-stop Round 2+, proactive weather/flood avoidance, live replanning.
  - Priority-weighted delivered: `77.6%` (`72.9 - 84.3%`)
  - Requests fulfilled: `54.2%` (`45.0 - 60.0%`)
  - Hospital time-to-first-aid: `11.3 min` (`11.3 - 11.3`)
  - Avg delivery time: `34.9 min` (`29.9 - 40.5`)
  - Total replans: `0.4` (`0 - 1`) | Wasted trips: `0` (`0 - 0`)

### Autonomy Calibration (`src/config/weights.ts`, 0.75 threshold kept fixed)
- **BEFORE Tuning** (`margin: 0.40, hazardClearance: 0.25, dataFreshness: 0.20, stockCertainty: 0.15`, `MARGIN_NORMALIZATION_MIN = 10`):
  - Mean autonomy: **`42.5%`** (min `29.2%`, max `58.3%`); headline `62.5%`.
  - Per-run % (seeds 1..30): `39.1, 31.8, 39.1, 45.8, 58.3, 47.6, 30.8, 39.1, 56.5, 48.0, 47.6, 36.0, 34.8, 44.0, 54.2, 54.5, 32.0, 37.5, 47.8, 38.5, 52.6, 29.2, 34.6, 37.5, 40.0, 47.6, 40.0, 43.5, 44.0, 44.4`.
- **AFTER Tuning** (`margin: 0.15, hazardClearance: 0.36, dataFreshness: 0.35, stockCertainty: 0.14`, `MARGIN_NORMALIZATION_MIN = 2.0`, `AUTONOMY_CONFIDENCE_THRESHOLD = 0.75` unchanged):
  - Mean autonomy: **`89.6%`** (min `68.0%`, max `100.0%`); headline `100.0%`.
  - Per-run % (seeds 1..30): `95.7, 77.3, 87.0, 91.7, 91.7, 100.0, 76.9, 87.0, 100.0, 88.0, 95.2, 68.0, 91.3, 100.0, 95.8, 100.0, 72.0, 91.7, 100.0, 92.3, 100.0, 70.8, 88.5, 83.3, 88.0, 95.2, 76.0, 87.0, 100.0, 96.3`.
  - Flood-crossing and near-hazard routes continue to escalate to Human Commander as required.

### Conditional Auto-Play Demo
- `src/data/demoFlood.ts` triggers `flood_jakkapudi_link` on the first tick at or after `330 s` where `Truck 2` is actively en route on an intersecting leg (verified at both `1x` and `10x` speeds), reroutes live, and launches the 30-run Benchmark Scoreboard.

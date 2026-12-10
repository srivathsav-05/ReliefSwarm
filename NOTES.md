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

### Headless Benchmark (30 Seeded Variations, Conditional Flood Hits & Real `dataFreshness`)
- Each seeded run jitters all 20 request timings (so hospital time-to-first-aid varies naturally; Seed `0` stays unjittered for headline) and injects the flood on the first tick after `floodTimeSec` where it intersects at least one moving truck's active leg (rotating to the next saved flood shape if none intersects within 10 sim min). Runs in a module Web Worker (`src/workers/benchmark.worker.ts`) with live `"Run X/30"` progress bar.
- **Baseline A (Normal Dispatch)**: Nearest free truck to oldest open order, single stop, no triage, avoids floods known at dispatch time, discovers new floods en route with +18 min penalty.
  - Priority-weighted delivered: `65.4%` (`49.0 - 73.0%`) | Headline: `68.8%`
  - Requests fulfilled: `61.5%` (`45.0 - 70.0%`) | Headline: `65.0%`
  - Hospital time-to-first-aid: `20.0 min` (`11.3 - 56.2`) | Headline: `12.0 min`
  - Avg delivery time: `41.4 min` (`32.6 - 49.4`) | Headline: `40.1 min`
  - Total replans: `0` (`0 - 0`) | Wasted trips: `1.8` (`1 - 3`)
  - Flood delay minutes: `31.8 min` (`18.0 - 54.0`) | Caught in flood: `1.8` (`1 - 3`)
- **Baseline B (Greedy Priority)**: Highest `siteValue` open order first, single stop, no proactive flood planning or live replanning.
  - Priority-weighted delivered: `62.5%` (`53.2 - 69.1%`) | Headline: `67.7%`
  - Requests fulfilled: `51.3%` (`40.0 - 60.0%`) | Headline: `55.0%`
  - Hospital time-to-first-aid: `20.2 min` (`11.3 - 42.5`) | Headline: `11.3 min`
  - Avg delivery time: `38.4 min` (`26.9 - 48.0`) | Headline: `33.3 min`
  - Total replans: `0` (`0 - 0`) | Wasted trips: `8.4` (`2 - 13`)
  - Flood delay minutes: `151.2 min` (`36.0 - 234.0`) | Caught in flood: `8.4` (`2 - 13`)
- **ReliefSwarm (Multi-Agent)**: Priority triage, hospital-first scarcity rule, Hungarian Round 1 + multi-stop Round 2+, proactive weather/flood avoidance, live replanning, simulated GPS (`30 s`) & weather polling (`10 min`).
  - Priority-weighted delivered: `73.9%` (`65.1 - 82.1%`) | Headline: `77.4%`
  - Requests fulfilled: `54.0%` (`45.0 - 65.0%`) | Headline: `65.0%`
  - Hospital time-to-first-aid: `19.5 min` (`11.3 - 43.8`) | Headline: `11.3 min`
  - Avg delivery time: `35.2 min` (`25.4 - 44.9`) | Headline: `35.9 min`
  - Total replans: `1.1` (`0 - 3`) | Wasted trips: `0` (`0 - 0`)
  - Flood delay minutes: `5.6 min` (`0.0 - 41.8`) | Caught in flood: `0` (`0 - 0`)

### Telemetry Freshness, GPS Dropout & Autonomy Calibration (`src/config/weights.ts`, 0.75 threshold kept fixed)
- **Real `dataFreshness`**: Trucks report GPS every `30 sim s` (`GPS_REPORT_INTERVAL_SIM_SEC`) and weather replay is polled every `10 sim min` (`WEATHER_POLL_INTERVAL_SIM_SEC = 600`). `dataFreshness = min(max(0, 1 - weatherAgeMin / 60), max(0, 1 - gpsAgeMin / 60))`.
- **Chaos: GPS Dropout**: Offline-safe `"GPS Dropout"` pauses a truck's telemetry for `10 sim min` (`600 s`), dropping `dataFreshness` and holding that truck's dispatches for Human Commander confirmation.
- **BEFORE Tuning** (`margin: 0.40, hazardClearance: 0.25, dataFreshness: 0.20, stockCertainty: 0.15`, `MARGIN_NORMALIZATION_MIN = 10`):
  - Mean autonomy: **`42.5%`** (min `29.2%`, max `58.3%`); headline `62.5%`.
- **AFTER Tuning (hardcoded freshness = 1)** (`margin: 0.15, hazardClearance: 0.36, dataFreshness: 0.35, stockCertainty: 0.14`, `MARGIN_NORMALIZATION_MIN = 2.0`, `AUTONOMY_CONFIDENCE_THRESHOLD = 0.75` unchanged):
  - Mean autonomy: **`89.6%`** (min `68.0%`, max `100.0%`); headline `100.0%`.
- **AFTER Tuning + Real `dataFreshness` (30 s GPS + 10 min weather polling, conditional flood hits)**:
  - Mean autonomy: **`90.2%`** (min `64.0%`, max `100.0%`); headline **`100.0%`**.
  - Per-run % (seeds 1..30): `100.0, 79.2, 86.4, 90.5, 100.0, 100.0, 80.8, 91.3, 95.8, 90.9, 100.0, 64.0, 84.0, 100.0, 100.0, 100.0, 95.7, 87.0, 95.7, 100.0, 100.0, 75.0, 72.7, 92.6, 95.0, 85.7, 82.1, 91.7, 81.8, 89.5`.
  - Flood-crossing, near-hazard (<300 m), and GPS-dropout routes continue to escalate to Human Commander as required.

### Conditional Auto-Play Demo
- `src/data/demoFlood.ts` triggers `flood_jakkapudi_link` on the first tick at or after `330 s` where `Truck 2` is actively en route on an intersecting leg (verified at both `1x` and `10x` speeds), reroutes live, and launches the 30-run Benchmark Scoreboard in the Web Worker.

## Phase 4: Real Data Layer & Nellore Replay (`nellore-2023-michaung`)
- **`npm run build-scenario -- --district nellore --event nellore-2023-michaung`** (`scripts/buildScenario.ts`) builds `public/cache/scenarios/nellore-2023-michaung.json` (`81` ORS road pairs, `7` sites, `17` wave requests) so Replay mode makes zero live calls.
- **Real Inputs**: Official Census India 2011 mandal populations (`Indukurpet 58,543`, `Kovur 76,598`, `Buchireddipalem 78,470`, `Kodavalur 48,820`, `Muthukur 58,003`), Open-Meteo Archive hourly rainfall (`2023-12-03` to `2023-12-06`, Cyclone Michaung, peak 24h `195.7 mm`), Open-Meteo Flood API GloFAS discharge (`5,356.97 m3/s` at Kovur), and OpenStreetMap Overpass hospitals (`GGH Nellore (OSM)`, `Narayana Medical Relief Hospital (OSM)`).
- **Demand Model (`src/config/demand.ts`)**: `computeExposedPopulationEstimate` derives `exposedPopulation` (labeled `estimate`) and `severity` from rainfall + GloFAS thresholds; `computeSiteValue` incorporates `severity` so cut-off/high-severity areas are not starved by raw population alone.
- **Event Picker & Data Panel**: Clean start-screen mode selector (`EventPickerModal.tsx`) + `Data` tab in `RightPanel.tsx` displaying source/year on every real dataset, `estimate` tags on exposure/needs, and `Simulated` tags on fleet & supplier stock.

## Phase 5 & 6 (Bonus): Live Hazards, Photo-to-Reroute & Voice Intake
- **Live Mode (`src/engine/liveHazards.ts`)**: Fetches live Open-Meteo current rainfall, GloFAS river discharge, and GDACS active alerts (`FL,TC`), with automatic cached fallback.
- **Photo-to-Reroute**: `/api/gemini` (`task: "photo_hazard"`) analyzes uploaded road photos via Gemini Vision (or offline fallback) and triggers flood polygon rerouting.
- **Record Voice (`MediaRecorder` -> `/api/gemini` `task: "voice_intake"`)**: Captures voice requests in Telugu, Hindi, or English, transcribes/extracts `{ site, item, people, urgent }`, and computes exact unit quantities deterministically.

## Phase 7: Submission Polish & Code Quality Pass
- Added `DEMO_SCRIPT.md` (3-minute judge walkthrough), `TEST_RESULTS.md`, and `README.md`.
- **Golden Regression Snapshots (`src/engine/__tests__/golden.test.ts`)**: Locked 2-hour scripted Vijayawada orders/dispatches/replans and all 30-run headless benchmark summaries before refactoring; zero snapshot changes across all refactor steps.
- **Modular Refactor**:
  - `src/engine/simulator.ts`: `1,838` lines -> `6` lines barrel + 11 modules in `src/engine/sim/` (largest file `364` lines, `stepSimulation` `117` lines).
  - `src/components/RightPanel.tsx`: `1,089` lines -> `158` lines composition + 14 components in `src/components/panel/`.
  - `src/App.tsx`: `706` lines -> `569` lines + 3 hooks in `src/hooks/`.
- **Lint & Format**: ESLint (`typescript-eslint`, `react-hooks`, `jsx-a11y`) + Prettier pass with 0 errors and 0 warnings (`npm run lint`, `npm run format:check`).

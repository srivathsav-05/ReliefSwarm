# ReliefSwarm Engineering Notes

## Phase 1: Core Loop & Offline-First Architecture

### Architecture Decisions
1. **Deterministic Core**: All route selection, priority scoring (`siteValue`), cost calculation (`cost = ETA + riskPenalty - LAMBDA * siteValue`), stock reservation, Hungarian Round 1 matching, and multi-stop Round 2+ assignment are pure TypeScript functions in `src/engine/`.
2. **Offline-First Routing**: Zero live routing calls happen during simulation ticks or scenario startup. `npm run prefetch` precomputes `truck -> supplier`, `supplier -> site`, `site -> supplier`, and `site -> site` (4 nearest neighbors) pairs into `public/cache/routes.json`, using openrouteservice (`api.heigit.org/openrouteservice`, `ORS_API_KEY`) when set and falling back to public OSRM when unset.
3. **Partial Orders & Scarcity**: Total supplier inventory across the 3 Regional Suppliers (Water, Medkits, Food, Blankets) is intentionally lower than total scenario demand. Orders remain open while `fulfilledQuantity + reservedQuantity < quantity`, transition through `created -> reserved -> picked_up -> partially_delivered -> delivered`, and never mark `delivered` prematurely.
4. **UI & Design Compliance**: Follows the dark command-center palette (`#0B0F17` surface, `#111827` panels, `#22D3EE` cyan primary, blue/green/amber/coral agent colors, Inter + JetBrains Mono), 65/35 map/panel split, starts IDLE at `00:00:00` with empty feed/orders/benchmark state, spells out Water/Medkits/Food/Blankets, disables Start until `routes.json` loads, and excludes purple, emojis, and em dashes.

### Scoring Weights (`src/config/weights.ts`)
- `LAMBDA = 60`
- `TIER_WEIGHTS`: Hospital `1.0`, Shelter `0.7`, Village `0.5`, Depot `0.2`
- `VULNERABLE_MULTIPLIER = 1.2`
- `CONFIDENCE_WEIGHTS`: margin `0.40`, hazardClearance `0.25`, dataFreshness `0.20`, stockCertainty `0.15` (baseline spec weights; threshold calibration happens in Phase 3)

## Phase 2: Chaos, Weather & Hazard, Rerouting, and Swarm Brain

### Architecture Decisions
1. **5 Flood Shapes & Prefetch Variants**: `src/data/floodShapes.ts` defines 5 saved Vijayawada polygons (2 covering Budameru crossings). `npm run prefetch` computes `floodVariants[shapeId][pairId]` using ORS `options.avoid_polygons` verified via `@turf/turf` (storing `'blocked'` when verification fails), fetches the Open-Meteo `2024-08-31` to `2024-09-02` IST historical hourly rainfall archive into `public/cache/weather_2024-08-31.json`, and caches Gemini Flash outputs into `public/cache/gemini.json`.
2. **Weather & Hazard Agent (`src/engine/weather.ts`)**: Replays the Open-Meteo 2024 hourly rainfall across 6 sample points (`<2` low, `2-10` rising, `>10` high mm/h). Route weather risk equals the max risk of sample points within 2 km; hazard clearance checks 300 m flood proximity via `turf.buffer`.
3. **Supply & Triage Scarcity Rule**: When stock is less than open demand for an item, Hospitals receive full critical allocations before remaining stock is split across non-Hospital sites in proportion to priority weight (`siteValue`).
4. **Live Intersect-and-Reroute (`src/engine/floodReroute.ts`)**:
   - Offline mode (`Inject Flood` offers only the 5 saved shapes with map preview): applies `floodVariants` first, then cached alternatives; splices if the truck shares the road (`<= 250 m`) or applies a backtrack penalty if past the junction; marks `blocked` and escalates if no safe route exists.
   - Online mode (opt-in toggle): requests a fresh route from the truck position via `/api/ors` with `avoid_polygons`, verifies with `turf`, retries with a detour waypoint if ORS ignores the polygon, and falls back to offline cache on HTTP 429.
5. **Queued Human Commander Dock (`src/components/CommanderDock.tsx`)**: Displays one escalation at a time (with `+N queued` badge), never blocks the map, pauses ONLY that truck (`status = 'holding'`), and auto-applies the safest option after 20 s real time (logged in Feed and counted as NOT autonomous).
6. **Serverless Proxy Protection (`lib/proxy/`, `api/ors.ts`, `api/gemini.ts`)**: Enforces ORS (20/min, 300/day), Gemini (10/min, 200/day), and per-IP (5/min) caps returning HTTP 429; client falls back to cached routes/templates and displays `"Online limit reached, using cached data"`.

### Screenshots to Take
1. Initial IDLE state at `00:00:00` with `Start` enabled once ORS snapshot loads.
2. Active flood injection in Offline mode showing the 5 saved shapes preview and live detour around Budameru.
3. Queued Human Commander dock counting down `20s` while other trucks continue moving along Vijayawada roads.
4. `"Singh Nagar shelter, 300 people, urgent water"` typed intake creating a map order and 4-agent debate in the Feed.

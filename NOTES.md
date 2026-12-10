# ReliefSwarm Engineering Notes

## Phase 1: Core Loop & Offline-First Architecture

### Architecture Decisions
1. **Deterministic Core**: All route selection, priority scoring (`siteValue`), cost calculation (`cost = ETA + riskPenalty - LAMBDA * siteValue`), stock reservation, Hungarian Round 1 matching, and multi-stop Round 2+ assignment are pure TypeScript functions in `src/engine/`.
2. **Offline-First Routing**: Zero live routing calls happen during simulation ticks or scenario startup. `npm run prefetch` precomputes `truck -> supplier`, `supplier -> site`, `site -> supplier`, and `site -> site` (4 nearest neighbors) pairs into `public/cache/routes.json`, using openrouteservice (`ORS_API_KEY`) when set and falling back to public OSRM when unset.
3. **Stock Reservation & Scarcity**: Total supplier inventory across the 3 Regional Suppliers (Water, Medkits, Food, Blankets) is intentionally lower than total scenario demand. Supplier stock is reserved immediately upon dispatch (`created -> reserved -> picked_up -> delivered`) so two trucks never claim the same inventory.
4. **UI & Design Compliance**: Follows the dark command-center palette (`#0B0F17` surface, `#111827` panels, `#22D3EE` cyan primary, blue/green/amber/coral agent colors, Inter + JetBrains Mono), 65/35 map/panel split, starts IDLE at `00:00:00` with empty feed/orders/benchmark state, spells out Water/Medkits/Food/Blankets, and excludes purple, emojis, and em dashes.

### Scoring Weights (`src/config/weights.ts`)
- `LAMBDA = 60`
- `TIER_WEIGHTS`: Hospital `1.0`, Shelter `0.7`, Village `0.5`, Depot `0.2`
- `VULNERABLE_MULTIPLIER = 1.2`
- `CONFIDENCE_WEIGHTS`: margin `0.40`, hazardClearance `0.25`, dataFreshness `0.20`, stockCertainty `0.15` (baseline spec weights; threshold calibration happens in Phase 3)

### Screenshots to Take (Phase 1)
1. Initial IDLE state at `00:00:00` showing 3 Regional Suppliers, 12 Relief Sites, 6 parked Trucks, empty Agent Feed/Orders, and `Run the benchmark to see results`.
2. Headline moment Decision Card: GGH Vijayawada (Hospital) winning Medkits over closer Benz Circle Staging Depot, with rejected alternative breakdown.
3. Multi-truck active routes moving along Vijayawada roads with reserved/picked_up/delivered order states.

### Next Phases
- Phase 2: 5 flood-shape variants in `routes.json`, 2024 Open-Meteo historical rainfall snapshot, Weather & Hazard Agent, Inject Flood + reroute, Human Commander 20s popup, Gemini Flash `/api` integration.
- Phase 3: ~30-variation headless benchmark (Normal Dispatch vs ReliefSwarm), Auto-Play Demo, calibration for >= 80% autonomy.

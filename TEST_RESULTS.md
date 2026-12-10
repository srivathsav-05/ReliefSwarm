# ReliefSwarm Verification & Test Results

> **Current status (submission build):** `npm test` runs **83 tests in 10 files, all passing**, including API security tests (`lib/proxy/__tests__/handlers.test.ts`, 20/20; `lib/proxy/__tests__/liveHazardsHandler.test.ts`, 4/4), unit calculations (`src/engine/__tests__/units.test.ts`, 17/17), automated axe-core accessibility tests (`src/components/__tests__/accessibility.test.tsx`, 13/13), Phase 1-3 engine & benchmark tests (`cost.test.ts` 7/7, `phase2.test.ts` 11/11, `phase3.test.ts` 3/3), golden snapshots (`src/engine/__tests__/golden.test.ts`, 2/2), Phase 4 Nellore replay (`phase4.test.ts` 4/4), and Phase 5-6 multimodal fallback (`phase5_6.test.ts` 2/2). The detailed tables below are from the Phase 3 fix pass benchmark & 2-hour verification.

Verified cleanly on commit `main` after the Phase 3 fix pass (real telemetry freshness, GPS dropout chaos injection, conditional flood-hit benchmark metrics, Web Worker scoreboard).

## 1. Automated Test Suite (`npm test`)

- **Command**: `npm test` (`vitest run`)
- **Result**: `Test Files  3 passed (3)` | `Tests  21 passed (21)` | `Duration  75.85s`
- **Breakdown**:
  - `src/engine/__tests__/cost.test.ts`: **7/7 passed** (`783ms`)
    - Priority scoring (`siteValue`), cost formula, confidence scoring, Hungarian matching, partial-order fulfillment, and 2-hour scripted scenario with cached ORS routes.
  - `src/engine/__tests__/phase2.test.ts`: **11/11 passed** (`13987ms`)
    - 2024 rainfall replay evaluation, flood hazard detection, queued Human Commander escalation & 20 s auto-resolve timeout, `src/data/demoFlood.ts` intersection + `floodVariant` reroute, strict Gemini unit extraction (`300 people, urgent water -> 68 cans`), and 2-hour loop-free safety across all 5 saved flood polygons.
  - `src/engine/__tests__/phase3.test.ts`: **3/3 passed** (`34622ms`)
    - 30-run seeded headless benchmark comparison, `>= 80%` calibrated autonomy with `0.75` threshold kept fixed, conditional `Auto-Play` trigger parity at `1x` and `10x` speeds, and offline `"GPS Dropout"` telemetry stall escalation.

## 2. TypeScript & Production Build (`npm run build`)

- **Command**: `npm run build` (`tsc -b && vite build`)
- **Result**: Passed (`vite v6.4.6`, `1963 modules transformed`, built in `44.83s`)
- **Output Bundles**:
  - `dist/index.html` (`0.93 kB`)
  - `dist/assets/benchmark.worker-C3-Vb0Kd.js` (`365.66 kB`)
  - `dist/assets/index-Cak6Ncnp.css` (`19.75 kB`)
  - `dist/assets/index-Yyezoswg.js` (`743.35 kB`)

## 3. Two-Hour Scripted Partial-Order Run (`cost.test.ts`)

- **Dispatches**: `24` | **Autonomy (Phase 1 spec weights)**: `50.0%`
- GGH Vijayawada (`Hospital`) receives `85 / 85` Medkits (`delivered`) while Benz Circle Staging Depot (`Depot`) receives `0 / 35` (`created`), leaving zero stranded supplier stock:

| Order ID | Site | Tier | Item | Qty | Fulfilled | In-Flight | Status |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `ord_01` | Ajit Singh Nagar Relief Camp | Shelter | Water | 110 | 110 | 0 | `delivered` |
| `ord_02` | Bhavanipuram Flood Shelter | Shelter | Water | 100 | 100 | 0 | `delivered` |
| `ord_03` | Payakapuram School Shelter | Shelter | Food | 110 | 110 | 0 | `delivered` |
| `ord_04` | Siddhartha Medical Relief Ward | Hospital | Medkits | 45 | 45 | 0 | `delivered` |
| `ord_05` | Krishnalanka Embankment Camp | Shelter | Blankets | 100 | 100 | 0 | `delivered` |
| `ord_06` | Benz Circle Staging Depot | Depot | Medkits | 35 | 0 | 0 | `created` |
| `ord_07` | GGH Vijayawada | Hospital | Medkits | 85 | 85 | 0 | `delivered` |
| `ord_08` | Jakkapudi Colony | Village | Water | 60 | 60 | 0 | `delivered` |
| `ord_09` | Nunna Village Center | Village | Food | 60 | 60 | 0 | `delivered` |
| `ord_10` | Ramavarappadu East Ward | Village | Water | 110 | 110 | 0 | `delivered` |
| `ord_11` | GGH Vijayawada | Hospital | Water | 110 | 110 | 0 | `delivered` |
| `ord_12` | Kanuru Canal Settlement | Village | Food | 110 | 110 | 0 | `delivered` |
| `ord_13` | Ajit Singh Nagar Relief Camp | Shelter | Blankets | 110 | 110 | 0 | `delivered` |
| `ord_14` | Bhavanipuram Flood Shelter | Shelter | Food | 120 | 120 | 0 | `delivered` |
| `ord_15` | Jakkapudi Colony | Village | Medkits | 50 | 30 | 0 | `partially_delivered` |
| `ord_16` | Patamata Sub-Depot | Depot | Blankets | 100 | 0 | 20 | `picked_up` |
| `ord_17` | Krishnalanka Embankment Camp | Shelter | Water | 120 | 120 | 0 | `delivered` |
| `ord_18` | Payakapuram School Shelter | Shelter | Blankets | 110 | 110 | 0 | `delivered` |
| `ord_19` | Nunna Village Center | Village | Water | 140 | 30 | 0 | `partially_delivered` |
| `ord_20` | Ramavarappadu East Ward | Village | Food | 240 | 120 | 0 | `partially_delivered` |

## 4. Five-Shape Two-Hour Flood Safety Check (`phase2.test.ts`)

Injecting each saved flood shape at `30 s` and running `2 sim hours` with 20 s Commander timeout (`totalDispatches <= 60`, zero truck intersections with active flood polygons):

| Flood Shape | Dispatches | Replans | Blocked Orders | Autonomy % | Delivered |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `flood_budameru_singhnagar` | 25 | 0 | 0 | 100 | `15/20` |
| `flood_budameru_gunadala_nunna` | 24 | 0 | 0 | 87.5 | `12/20` |
| `flood_krishna_bhavanipuram` | 31 | 0 | 0 | 61.3 | `13/20` |
| `flood_benz_underpass` | 20 | 0 | 1 | 95 | `13/20` |
| `flood_jakkapudi_link` | 26 | 0 | 0 | 100 | `15/20` |

## 5. Headless 30-Run Benchmark Comparison (`runHeadlessBenchmark`)

Evaluated across 30 seeded request-timing and demand variations with conditional flood injection and real `30 s` GPS + `10 min` weather polling (`dataFreshness`):

| Metric | Baseline A: Normal Dispatch | Baseline B: Greedy Priority | ReliefSwarm (Multi-Agent) | Headline (Seed 0) ReliefSwarm |
| :--- | :---: | :---: | :---: | :---: |
| Priority-weighted delivered % | `65.4%` (`49.0 - 73.0`) | `62.5%` (`53.2 - 69.1`) | **`73.9%`** (`65.1 - 82.1`) | **`77.4%`** (vs `68.8%` / `67.7%`) |
| Requests fulfilled % | `61.5%` (`45.0 - 70.0`) | `51.3%` (`40.0 - 60.0`) | `54.0%` (`45.0 - 65.0`) | `65.0%` |
| Hospital time-to-first-aid | `20.0 min` (`11.3 - 56.2`) | `20.2 min` (`11.3 - 42.5`) | **`19.5 min`** (`11.3 - 43.8`) | **`11.3 min`** (vs `12.0` / `11.3`) |
| Avg delivery time | `41.4 min` (`32.6 - 49.4`) | `38.4 min` (`26.9 - 48.0`) | **`35.2 min`** (`25.4 - 44.9`) | `35.9 min` |
| Total replans | `0` (`0 - 0`) | `0` (`0 - 0`) | **`1.1`** (`0 - 3`) | `1` |
| Wasted trips | `1.8` (`1 - 3`) | `8.4` (`2 - 13`) | **`0`** (`0 - 0`) | **`0`** (vs `1` / `6`) |
| Flood delay minutes | `31.8 min` (`18.0 - 54.0`) | `151.2 min` (`36.0 - 234.0`) | **`5.6 min`** (`0.0 - 41.8`) | **`2.5 min`** (vs `18.0` / `108.0`) |
| Trucks caught in flood | `1.8` (`1 - 3`) | `8.4` (`2 - 13`) | **`0`** (`0 - 0`) | **`0`** (vs `1` / `6`) |
| Calibrated autonomy % | n/a | n/a | **`90.2%`** (`64.0 - 100.0`) | **`100.0%`** |

# ReliefSwarm 3-Minute Judge Demo Script

1. **0:00 - 0:25 | Event Picker & Offline Integrity**
   - Open `https://reliefswarm-nine.vercel.app` (starts in **Offline Mode** with `00:00:00 IDLE`, empty feed/orders, and cached ORS routes).
   - Pick **Scripted demo (Vijayawada)** to start on the 12-site, 6-truck, 3-supplier command center.
   - Point out the footer (`Simulated scenario data`) and unit legend (`20 L can`, `family ration kit`, `1 kit`, `1 blanket`).

2. **0:25 - 1:10 | Headline Scarcity Moment & Explainability (`Auto-Play Demo`)**
   - Click **Auto-Play Demo** (runs at `5x` sim speed).
   - At `t = 40 s`, **GGH Vijayawada** (`Hospital`) and **Benz Circle Staging Depot** (`Depot`, closer) both request Medkits while supplier stock is scarce.
   - Open the **Decision Card** and **Agent Negotiation Feed**: show **GGH Vijayawada** winning on priority (`0.60` vs `0.04`), ETA (`16.5 min` vs `4.5 min`), and `whyText` written strictly from engine numbers.

3. **1:10 - 1:50 | Conditional Flood Reroute & Human Commander Queue**
   - Watch **Auto-Play Demo** trigger `Jakkapudi Link Road` flood right when **Truck 2** is en route across it.
   - Show the 4-agent sequence in the Feed (`Weather & Hazard -> Route Safety -> Dispatcher`), live road detour (`+2.9 min`), and **0** trucks entering floodwater.
   - Optionally click **GPS Dropout** (10 sim min telemetry stall) to show confidence dropping below `0.75` and queuing a single **Human Commander** card with a `20 s` auto-resolve timer while other trucks keep moving.

4. **1:50 - 2:25 | 30-Run Web Worker Benchmark Scoreboard**
   - Auto-Play launches the **30-run Benchmark** in a background Web Worker (`Run X/30` progress bar; map trucks keep moving smoothly).
   - Show the comparison table across **Baseline A (Normal Dispatch)**, **Baseline B (Greedy Priority)**, and **ReliefSwarm**:
     - Higher priority-weighted delivered (`73.9%` vs `65.4%` / `62.5%`)
     - `0` wasted trips, `0` trucks caught in flood, `5.6 min` flood delay (vs `31.8 min` / `151.2 min`), and **90.2%** calibrated autonomy.

5. **2:25 - 3:00 | Phase 4 Real Data Replay + Multimodal Bonus**
   - Click the scenario pill (`Vijayawada (Simulated)`) -> select **Replay: Nellore Cyclone Michaung (Dec 3-6, 2023)** -> open the **Data** tab.
   - Show real **Census 2011** mandal populations (`Indukurpet 58,543`, `Kovur 76,598`), **Open-Meteo 2023** rainfall, **GloFAS** river discharge (`5,357 m3/s` at Kovur), **OSM Overpass** hospitals, `"estimate"` exposed populations, and `"Simulated"` tags on fleet/stock.
   - Point out **Record Voice** (Telugu/Hindi/English), **Photo** (Photo-to-Reroute), and **Live: Current Hazards** mode in the Event Picker.

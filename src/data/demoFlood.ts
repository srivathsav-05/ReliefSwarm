// Verified demo flood trigger for Phase 3 Auto-Play Demo.
// Headlessly verified against public/cache/routes.json and weather_2024-08-31.json:
// At simTimeSec = 330 (00:05:30), Truck 2 is actively en route along
// sup_gollapudi->site_singhnagar, which intersects flood_jakkapudi_link and has
// a valid ORS floodVariant detour that immediately triggers a live replan.
export const DEMO_FLOOD_SHAPE_ID = 'flood_jakkapudi_link';
export const DEMO_FLOOD_TRIGGER_SIM_SEC = 330;
export const DEMO_FLOOD_TARGET_TRUCK_ID = 'trk_2';

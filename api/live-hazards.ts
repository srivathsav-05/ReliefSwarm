import { handleLiveHazardsProxy } from '../lib/proxy/liveHazardsHandler.ts';
import { createGetOrPostHandler } from '../lib/proxy/vercelHandler.ts';

export default createGetOrPostHandler(({ ip, body }) => handleLiveHazardsProxy({ ip, body }));

import { handleLiveHazardsProxy } from '../lib/proxy/liveHazardsHandler.js';
import { createGetOrPostHandler } from '../lib/proxy/vercelHandler.js';

export default createGetOrPostHandler(({ ip, body }) => handleLiveHazardsProxy({ ip, body }));

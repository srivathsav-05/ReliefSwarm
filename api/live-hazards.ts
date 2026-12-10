import { handleLiveHazardsProxy } from '../lib/proxy/liveHazardsHandler';
import { createGetOrPostHandler } from '../lib/proxy/vercelHandler';

export default createGetOrPostHandler(({ ip, body }) => handleLiveHazardsProxy({ ip, body }));

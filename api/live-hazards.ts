import dns from 'node:dns';
import { handleLiveHazardsProxy } from '../lib/proxy/liveHazardsHandler.js';
import { createGetOrPostHandler } from '../lib/proxy/vercelHandler.js';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore in non-Node runtimes
}

export default createGetOrPostHandler(({ ip, body }) => handleLiveHazardsProxy({ ip, body }));

import { handleOrsProxy } from '../lib/proxy/handlers.js';
import { createPostHandler } from '../lib/proxy/vercelHandler.js';

export default createPostHandler(({ ip, body }) => handleOrsProxy({ ip, body }));

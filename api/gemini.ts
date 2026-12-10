import { handleGeminiProxy } from '../lib/proxy/handlers.js';
import { createPostHandler } from '../lib/proxy/vercelHandler.js';

export default createPostHandler(({ ip, body }) => handleGeminiProxy({ ip, body }));

import { handleGeminiProxy } from '../lib/proxy/handlers.ts';
import { createPostHandler } from '../lib/proxy/vercelHandler.ts';

export default createPostHandler(({ ip, body }) => handleGeminiProxy({ ip, body }));

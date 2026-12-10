import { handleGeminiProxy } from '../lib/proxy/handlers';
import { createPostHandler } from '../lib/proxy/vercelHandler';

export default createPostHandler(({ ip, body }) => handleGeminiProxy({ ip, body }));

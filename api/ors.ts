import { handleOrsProxy } from '../lib/proxy/handlers';
import { createPostHandler } from '../lib/proxy/vercelHandler';

export default createPostHandler(({ ip, body }) => handleOrsProxy({ ip, body }));

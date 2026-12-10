import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
/// <reference types="vitest" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import {
  extractClientIp,
  handleGeminiProxy,
  handleOrsProxy,
} from './lib/proxy/handlers.ts';

function loadDevEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, 'utf8');
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function apiDevProxyPlugin(): Plugin {
  return {
    name: 'reliefswarm-api-proxy',
    configureServer(server) {
      loadDevEnv();
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        if (!req.url?.startsWith('/api/')) {
          next();
          return;
        }
        const urlPath = req.url.split('?')[0];
        if (urlPath === '/api/health') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true, service: 'reliefswarm-api', phase: 2 }));
          return;
        }
        if ((urlPath === '/api/ors' || urlPath === '/api/gemini') && req.method === 'POST') {
          const body = await readJsonBody(req);
          const ip = extractClientIp(req.headers);
          const result =
            urlPath === '/api/ors'
              ? await handleOrsProxy({ ip, body })
              : await handleGeminiProxy({ ip, body });
          res.statusCode = result.status;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result.body));
          return;
        }
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Unknown API route' }));
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), apiDevProxyPlugin()],
  server: {
    port: 5173,
  },
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        // Split large, rarely-changing libraries into their own cacheable chunks.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react';
          if (/[\\/](leaflet|react-leaflet|@react-leaflet)[\\/]/.test(id)) return 'map';
          if (/[\\/]@turf[\\/]/.test(id)) return 'geo';
          return 'vendor';
        },
      },
    },
  },
  test: {
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'lib/**/*.ts'],
      exclude: ['src/**/__tests__/**', 'src/main.tsx', 'src/workers/**'],
      reporter: ['text-summary', 'html'],
    },
  },
});

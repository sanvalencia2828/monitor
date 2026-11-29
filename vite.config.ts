import { defineConfig, type Plugin } from 'vite';
import { guard, VITE_PORT, BACKEND_PORT } from './server/guard.ts';

// Rejects foreign Host/Origin (and non-JSON POSTs) BEFORE the proxy adds the session key.
const apiGuard: Plugin = {
  name: 'api-guard',
  configureServer(server) {
    server.middlewares.use('/api', (req, res, next) => {
      const why = guard(req.method, req.headers, `127.0.0.1:${VITE_PORT}`);
      if (why) { res.statusCode = 403; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: why })); return; }
      delete req.headers['x-session-key'];
      next();
    });
  },
};

const key = process.env.HEADSUP_SESSION_KEY; // read here, in Node: never exposed to the browser (no VITE_ prefix)

export default defineConfig({
  plugins: [apiGuard],
  envPrefix: 'HEADSUP_PUBLIC_', // nothing uses this prefix; keeps every other env var out of the bundle
  server: {
    host: '127.0.0.1', port: VITE_PORT, strictPort: true, cors: false,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${BACKEND_PORT}`, changeOrigin: true,
        headers: key ? { 'x-session-key': key } : {},
      },
    },
  },
  preview: { host: '127.0.0.1', port: VITE_PORT, strictPort: true },
});

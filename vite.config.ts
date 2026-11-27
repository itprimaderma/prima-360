import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Dev-only stand-in for `netlify dev`: serves netlify/functions/<name>.mts at /.netlify/functions/<name>
 * using the same (Request) => Response signature, with server-side env from .env (never bundled).
 */
function netlifyFunctions(env: Record<string, string>): Plugin {
  return {
    name: 'netlify-functions-dev',
    apply: 'serve',
    configureServer(server) {
      for (const [k, v] of Object.entries(env)) if (!k.startsWith('VITE_')) process.env[k] ??= v;
      server.middlewares.use('/.netlify/functions/', async (req, res) => {
        const name = (req.url ?? '').replace(/^\//, '').split('?')[0];
        try {
          const mod = await server.ssrLoadModule(`/netlify/functions/${name}.mts`);
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const request = new Request(`http://localhost${req.originalUrl}`, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            body: ['GET', 'HEAD'].includes(req.method ?? '') ? undefined : Buffer.concat(chunks),
          });
          const response: Response = await mod.default(request, {});
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: String(e) }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), tailwindcss(), netlifyFunctions(env)],
    server: {
      port: 5173,
      // dev only: proxy Supabase APIs so the browser stays same-origin (see src/lib/supabase.ts)
      proxy: Object.fromEntries(
        ['/auth/v1', '/rest/v1', '/storage/v1', '/realtime/v1'].map((p) => [
          p, { target: env.VITE_SUPABASE_URL, changeOrigin: true, ws: p === '/realtime/v1' },
        ]),
      ),
    },
  };
});

import { readFileSync } from 'node:fs';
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
          const request = new Request(`http://${req.headers.host}${req.originalUrl}`, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            body: ['GET', 'HEAD'].includes(req.method ?? '') ? undefined : Buffer.concat(chunks),
          });
          const context = { site: { url: `http://${req.headers.host}` } };
          if (name.endsWith('-background')) {
            // like Netlify: answer 202 at once and keep working
            mod.default(request, context).catch((e: unknown) => server.config.logger.error(`[${name}] ${String(e)}`));
            res.statusCode = 202;
            return res.end();
          }
          const response: Response = await mod.default(request, context);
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

/** The [[headers]] values from netlify.toml, so `vite preview` (E2E) runs under the production CSP. */
function netlifyHeaders(): Record<string, string> {
  const toml = readFileSync('netlify.toml', 'utf8');
  const block = toml.slice(toml.indexOf('[headers.values]'));
  return Object.fromEntries([...block.matchAll(/^\s*([\w-]+)\s*=\s*"(.*)"\s*$/gm)].map((m) => [m[1], m[2]]));
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // dev: proxy Supabase APIs so the browser stays same-origin (see src/lib/supabase.ts);
  // E2E preview: SUPABASE_PROXY_TARGET points at the local stack while the app talks to its own origin.
  const proxy = Object.fromEntries(
    ['/auth/v1', '/rest/v1', '/storage/v1', '/realtime/v1'].map((p) => [
      p, { target: process.env.SUPABASE_PROXY_TARGET ?? env.VITE_SUPABASE_URL, changeOrigin: true, ws: p === '/realtime/v1' },
    ]),
  );
  return {
    plugins: [react(), tailwindcss(), netlifyFunctions(env)],
    server: { port: 5173, proxy },
    preview: { port: 4173, proxy, headers: netlifyHeaders() },
  };
});

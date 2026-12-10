import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { STAGING_FILE, checkStaging, parseEnv } from './scripts/ops/staging-env.ts';

/**
 * Stand-in for `netlify dev`: serves netlify/functions/<name>.mts at /.netlify/functions/<name> using the same
 * (Request) => Response signature, with server-side env from .env (never bundled). Dev loads functions through
 * Vite; `vite preview` (E2E) imports them with Node's built-in TypeScript type stripping.
 */
function netlifyFunctions(env: Record<string, string>): Plugin {
  const handler = (load: (name: string) => Promise<any>, log: (m: string) => void): Connect.NextHandleFunction =>
    async (req, res) => {
      const name = (req.url ?? '').replace(/^\//, '').split('?')[0];
      if (!/^[a-z0-9-]+$/.test(name)) { res.statusCode = 404; return res.end(); }
      try {
        const mod = await load(name);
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
          mod.default(request, context).catch((e: unknown) => log(`[${name}] ${String(e)}`));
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
    };
  const loadEnvIntoProcess = () => { for (const [k, v] of Object.entries(env)) if (!k.startsWith('VITE_')) process.env[k] ??= v; };
  return {
    name: 'netlify-functions-local',
    configureServer(server) {
      loadEnvIntoProcess();
      server.middlewares.use('/.netlify/functions/', handler(
        (name) => server.ssrLoadModule(`/netlify/functions/${name}.mts`), (m) => server.config.logger.error(m)));
    },
    configurePreviewServer(server) {
      loadEnvIntoProcess();
      server.middlewares.use('/.netlify/functions/', handler(
        (name) => import(pathToFileURL(resolve('netlify/functions', `${name}.mts`)).href), (m) => server.config.logger.error(m)));
    },
  };
}

/** The [[headers]] values from netlify.toml, so `vite preview` (E2E) runs under the production CSP. */
function netlifyHeaders(): Record<string, string> {
  const toml = readFileSync('netlify.toml', 'utf8');
  const start = toml.indexOf('[headers.values]');
  const end = toml.indexOf('[[', start);
  const block = toml.slice(start, end < 0 ? undefined : end); // only the first block (for = "/*")
  return Object.fromEntries([...block.matchAll(/^\s*([\w-]+)\s*=\s*"(.*)"\s*$/gm)].map((m) => [m[1], m[2]]));
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  if (mode === 'staging') {
    // F23: a key missing from .env.staging would silently fall back to production (.env)
    let problems: string[];
    try { problems = checkStaging(parseEnv(readFileSync(STAGING_FILE, 'utf8')), parseEnv(readFileSync('.env', 'utf8')).SUPABASE_URL); }
    catch { problems = [`${STAGING_FILE} belum ada (docs/staging.md)`]; }
    if (problems.length) throw new Error(`Staging belum siap: ${problems.join('; ')}`);
  }
  // dev: proxy Supabase APIs so the browser stays same-origin (see src/lib/supabase.ts);
  // E2E preview: SUPABASE_PROXY_TARGET points at the local stack while the app talks to its own origin.
  const proxy = Object.fromEntries(
    ['/auth/v1', '/rest/v1', '/storage/v1', '/realtime/v1'].map((p) => [
      p, { target: process.env.SUPABASE_PROXY_TARGET ?? env.VITE_SUPABASE_URL, changeOrigin: true, ws: p === '/realtime/v1' },
    ]),
  );
  return {
    plugins: [react(), tailwindcss(), netlifyFunctions(env)],
    // F20: build time (WIB) as the app version shown next to reported errors
    define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')) },
    build: {
      rolldownOptions: {
        output: {
          // libraries that rarely change get their own long-cached files, so a release only re-downloads app code
          codeSplitting: {
            groups: [
              { name: 'vendor-react', test: /node_modules[\/](react|react-dom|scheduler|react-router)[\/]/ },
              { name: 'vendor-supabase', test: /node_modules[\/]@supabase[\/]/ },
              { name: 'vendor-query', test: /node_modules[\/]@tanstack[\/]/ },
            ],
          },
        },
      },
    },
    server: { port: 5173, proxy },
    preview: { port: 4173, proxy, headers: netlifyHeaders() },
  };
});

import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function sanitizeEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function normalizeSupabaseUrl(raw: string | undefined): {
  url: string;
  origin: string;
  error?: string;
} {
  let val = sanitizeEnvValue(raw);
  if (!val || val.includes('your-project-ref')) {
    return { url: '', origin: '', error: 'VITE_SUPABASE_URL is not configured.' };
  }

  // Handle common copy-paste of Supabase Dashboard URL:
  // https://supabase.com/dashboard/project/<ref>/... -> https://<ref>.supabase.co
  const dashboardMatch = val.match(
    /^https?:\/\/(?:app\.)?supabase\.com\/dashboard\/project\/([a-z0-9]+)/i,
  );
  if (dashboardMatch) {
    val = `https://${dashboardMatch[1]}.supabase.co`;
  }

  if (!/^https?:\/\//i.test(val)) {
    val = `https://${val}`;
  }

  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:') {
      return {
        url: '',
        origin: '',
        error: 'Use the HTTPS Project URL (https://<ref>.supabase.co), not the Postgres connection string.',
      };
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { url: '', origin: '', error: 'VITE_SUPABASE_URL must use https://.' };
    }
    return {
      url: parsed.origin,
      origin: parsed.origin,
    };
  } catch {
    return { url: '', origin: '', error: 'VITE_SUPABASE_URL is not a valid URL.' };
  }
}

function getSupabaseRuntimeConfig() {
  const rawUrl =
    process.env.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    'https://ubdbelkeezmjiiiugoma.supabase.co';
  const rawAnonKey =
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InViZGJlbGtlZXptamlpaXVnb21hIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5NzY3MjUsImV4cCI6MjExMTU1MjcyNX0.VCo6MbXjl-6WPdHTrndHDS2ftIdOMxhObcrIauact-w';

  const urlResult = normalizeSupabaseUrl(rawUrl);
  const anonKey = sanitizeEnvValue(rawAnonKey);

  if (urlResult.error) {
    return {
      configured: false,
      supabaseOrigin: '',
      anonKey: '',
      error: urlResult.error,
    };
  }

  if (!anonKey || anonKey.includes('your-supabase-anon-key')) {
    return {
      configured: false,
      supabaseOrigin: '',
      anonKey: '',
      error: 'VITE_SUPABASE_ANON_KEY is not configured.',
    };
  }

  return {
    configured: true,
    supabaseOrigin: urlResult.origin,
    anonKey,
  };
}

const HOP_BY_HOP_REQ_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'accept-encoding',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'origin',
  'referer',
]);

const HOP_BY_HOP_RES_HEADERS = new Set([
  'connection',
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'keep-alive',
]);

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Public runtime configuration (never exposes service_role key)
  app.get('/api/public-config', (_req: Request, res: Response) => {
    const cfg = getSupabaseRuntimeConfig();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: cfg.configured,
      anonKey: cfg.configured ? cfg.anonKey : null,
      proxyPath: '/sb',
      error: cfg.error ?? null,
    });
  });

  // Same-origin Supabase reverse proxy for Auth, REST, RPC, and Storage
  app.use(
    '/sb',
    express.raw({ type: '*/*', limit: '15mb' }),
    async (req: Request, res: Response) => {
      const cfg = getSupabaseRuntimeConfig();
      if (!cfg.configured) {
        res.status(503).json({
          message: cfg.error || 'Supabase is not configured.',
        });
        return;
      }

      const rawSubpath = req.url.startsWith('/') ? req.url : `/${req.url}`;
      if (rawSubpath.startsWith('//') || rawSubpath.includes('@')) {
        res.status(400).json({ message: 'Invalid Supabase proxy path.' });
        return;
      }

      let targetUrl: URL;
      try {
        targetUrl = new URL(rawSubpath, cfg.supabaseOrigin);
      } catch {
        res.status(400).json({ message: 'Malformed proxy URL.' });
        return;
      }

      if (targetUrl.origin !== cfg.supabaseOrigin) {
        res.status(403).json({ message: 'Forbidden proxy destination.' });
        return;
      }

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        const lower = key.toLowerCase();
        if (HOP_BY_HOP_REQ_HEADERS.has(lower) || value === undefined) continue;
        if (Array.isArray(value)) {
          for (const v of value) headers.append(key, v);
        } else {
          headers.set(key, value);
        }
      }
      headers.set('accept-encoding', 'identity');

      const hasBody =
        req.method !== 'GET' &&
        req.method !== 'HEAD' &&
        Buffer.isBuffer(req.body) &&
        req.body.length > 0;

      try {
        const upstream = await fetch(targetUrl.toString(), {
          method: req.method,
          headers,
          body: hasBody ? new Uint8Array(req.body) : undefined,
        });

        res.status(upstream.status);
        upstream.headers.forEach((value, key) => {
          if (!HOP_BY_HOP_RES_HEADERS.has(key.toLowerCase())) {
            res.setHeader(key, value);
          }
        });

        const arrayBuf = await upstream.arrayBuffer();
        res.send(Buffer.from(arrayBuf));
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'Network error';
        res.status(502).json({
          message: `Cannot reach Supabase server (${detail}). Verify VITE_SUPABASE_URL is active.`,
        });
      }
    },
  );

  // Vite dev middleware or static production serving
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`NightBite server listening on http://0.0.0.0:${port}`);
  });

  // WebSocket proxy for Supabase Realtime (/sb/realtime/...)
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = req.url || '';
    if (!url.startsWith('/sb/')) {
      return;
    }

    const cfg = getSupabaseRuntimeConfig();
    if (!cfg.configured) {
      socket.destroy();
      return;
    }

    const subPath = url.slice(3); // remove '/sb'
    if (subPath.startsWith('//') || subPath.includes('@')) {
      socket.destroy();
      return;
    }

    let targetWsUrl: URL;
    try {
      const wsOrigin = cfg.supabaseOrigin.replace(/^http/i, 'ws');
      targetWsUrl = new URL(subPath, wsOrigin);
    } catch {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (clientWs) => {
      const protocols = req.headers['sec-websocket-protocol'];
      const upstreamWs = new WebSocket(
        targetWsUrl.toString(),
        typeof protocols === 'string'
          ? protocols.split(',').map((p) => p.trim())
          : undefined,
      );

      const pendingMessages: { data: Buffer | string; isBinary: boolean }[] = [];

      upstreamWs.on('open', () => {
        for (const msg of pendingMessages) {
          upstreamWs.send(msg.data, { binary: msg.isBinary });
        }
        pendingMessages.length = 0;
      });

      clientWs.on('message', (data, isBinary) => {
        if (upstreamWs.readyState === WebSocket.OPEN) {
          upstreamWs.send(data as Buffer, { binary: isBinary });
        } else if (upstreamWs.readyState === WebSocket.CONNECTING) {
          pendingMessages.push({ data: data as Buffer, isBinary });
        }
      });

      upstreamWs.on('message', (data, isBinary) => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(data as Buffer, { binary: isBinary });
        }
      });

      clientWs.on('close', () => {
        if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) {
          upstreamWs.close();
        }
      });

      upstreamWs.on('close', () => {
        if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
          clientWs.close();
        }
      });

      clientWs.on('error', () => upstreamWs.terminate());
      upstreamWs.on('error', () => clientWs.terminate());
    });
  });
}

void startServer();

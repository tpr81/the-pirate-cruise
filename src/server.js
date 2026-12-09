import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { searchAll, topAll, sourceNames } from './sources/index.js';
import { TTLCache } from './cache.js';
import { scoreTorrent, flagDuplicates } from './scoring.js';
import * as dl from './downloader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
// Por padrão só aceita conexões do próprio computador.
const HOST = process.env.HOST || '127.0.0.1';
const IS_LOOPBACK = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
// Download só liga em modo local, a menos que você libere de propósito.
const DOWNLOADS_WANTED =
  process.env.ENABLE_DOWNLOADS !== 'false' && (IS_LOOPBACK || process.env.ALLOW_REMOTE_DOWNLOADS === 'true');
const DOWNLOADS_ON = DOWNLOADS_WANTED && (await dl.isAvailable());
const cache = new TTLCache(Number(process.env.CACHE_TTL) || 300);

// Um peer ou torrent defeituoso não deve derrubar o servidor inteiro.
process.on('uncaughtException', (err) => console.error('[erro não tratado]', err.message));

function enrich(list, category) {
  const filtered = category ? list.filter((t) => t.categoryGroup === category / 100) : list;
  for (const t of filtered) t.trust = scoreTorrent(t);
  flagDuplicates(filtered);
  return filtered;
}

// Só guarda no cache quando todas as fontes responderam, para não "congelar" uma falha.
async function cached(key, loader) {
  const hit = cache.get(key);
  if (hit) return { ...hit, cached: true };
  const data = await loader();
  if (!data.failed.length) cache.set(key, data);
  return { ...data, cached: false };
}

const FAIL_MSG = 'Nenhuma fonte respondeu. Tente de novo em instantes.';

// Proteção contra outros sites mandando pedidos para o seu localhost:
// exige um cabeçalho próprio (que força verificação do navegador) e confere a origem.
function guard(req, res, next) {
  if (!DOWNLOADS_ON) return res.status(403).json({ error: 'Downloads desativados neste servidor.' });
  if (req.method !== 'GET') {
    const origin = req.get('origin');
    const host = req.get('host');
    if (req.get('x-requested-with') !== 'the-pirate-cruise' || (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
      return res.status(403).json({ error: 'Pedido recusado.' });
    }
  }
  next();
}

const run = (fn) => async (req, res) => {
  try {
    await fn(req);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"]
        }
      }
    })
  );
  app.use(express.json({ limit: '2kb' }));
  app.use('/api', rateLimit({ windowMs: 60_000, limit: Number(process.env.RATE_LIMIT) || 60 }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // GET /api/search?q=ubuntu&cat=0
  app.get('/api/search', async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const cat = Number(req.query.cat) || 0;
    if (q.length < 2) return res.status(400).json({ error: 'Digite ao menos 2 caracteres.' });
    if (![0, 100, 200, 300, 400, 600].includes(cat)) {
      return res.status(400).json({ error: 'Categoria inválida.' });
    }
    try {
      const data = await cached(`s:${q.toLowerCase()}:${cat}`, async () => {
        const r = await searchAll(q, { category: cat });
        return { results: enrich(r.results, cat), failed: r.failed };
      });
      res.json({ query: q, count: data.results.length, cached: data.cached, failed: data.failed, results: data.results });
    } catch (err) {
      console.error('[search]', err.message);
      res.status(502).json({ error: FAIL_MSG });
    }
  });

  // GET /api/top?cat=0
  app.get('/api/top', async (req, res) => {
    const cat = Number(req.query.cat) || 0;
    try {
      const data = await cached(`t:${cat}`, async () => {
        const r = await topAll(cat);
        return { results: enrich(r.results, cat), failed: r.failed };
      });
      res.json({ count: data.results.length, failed: data.failed, results: data.results });
    } catch (err) {
      console.error('[top]', err.message);
      res.status(502).json({ error: FAIL_MSG });
    }
  });

  app.get('/api/config', (_req, res) => res.json({ downloads: DOWNLOADS_ON, downloadDir: DOWNLOADS_ON ? dl.DOWNLOAD_DIR : null }));

  app.use('/api/downloads', guard);
  app.get('/api/downloads', (_req, res) => res.json({ downloads: dl.listDownloads() }));
  app.post('/api/downloads', run((req) => dl.startDownload(req.body?.infoHash, req.body?.name)));
  app.post('/api/downloads/:hash/pause', run((req) => dl.pauseDownload(req.params.hash)));
  app.post('/api/downloads/:hash/resume', run((req) => dl.resumeDownload(req.params.hash)));
  app.delete('/api/downloads/:hash', run((req) => dl.removeDownload(req.params.hash, req.query.files === 'true')));

  app.get('/api/health', (_req, res) => res.json({ ok: true, sources: sourceNames }));

  return app;
}

// Sobe o servidor e devolve a instância (útil pro Electron, que usa porta aleatória no loopback).
export function startServer({ port = PORT, host = HOST } = {}) {
  const app = createApp();
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => resolve(server));
    server.on('error', reject);
  });
}

// Rodando direto (node src/server.js): sobe o servidor web na porta padrão.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer({ port: PORT, host: HOST }).then(() => {
    console.log(`The Pirate Cruise em http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT} — fontes: ${sourceNames.join(', ')}`);
    console.log(
      DOWNLOADS_ON
        ? `Downloads ligados, pasta: ${dl.DOWNLOAD_DIR}`
        : 'Downloads desligados' + (DOWNLOADS_WANTED ? ' (webtorrent não instalado)' : IS_LOOPBACK ? '' : ' (servidor exposto na rede)')
    );
  });
}

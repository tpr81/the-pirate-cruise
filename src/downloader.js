// Download de torrents dentro do próprio servidor, usando WebTorrent.
// Importado sob demanda: se a biblioteca não instalar, o resto do app continua funcionando.
import path from 'node:path';
import fs from 'node:fs';
import { buildMagnet } from './magnet.js';

export const DOWNLOAD_DIR = path.resolve(process.env.DOWNLOAD_DIR || './downloads');
const MAX_ACTIVE = Number(process.env.MAX_ACTIVE_DOWNLOADS) || 3;
const SEED_AFTER_DONE = process.env.SEED_AFTER_DONE === 'true';
const HASH = /^[0-9a-f]{40}$/i;

let client = null;
const active = new Map();   // key -> torrent em andamento
const paused = new Map();   // key -> { name, progress, size, downloaded }
const finished = new Map(); // key -> { name, size, finishedAt }
const failed = new Map();   // key -> { name, error }
const names = new Map();    // key -> nome informado pela busca

export async function isAvailable() {
  try {
    await import('webtorrent');
    return true;
  } catch {
    return false;
  }
}

async function getClient() {
  if (!client) {
    const { default: WebTorrent } = await import('webtorrent');
    client = new WebTorrent();
    client.on('error', (e) => console.error('[webtorrent]', e.message));
  }
  return client;
}

const keyOf = (hash) => hash.toLowerCase();

// Só aceita o hash; o magnet é montado aqui, nunca vem pronto do navegador
// (isso evita magnets com parâmetros estranhos, como webseeds de terceiros).
export async function startDownload(infoHash, name) {
  if (!HASH.test(String(infoHash))) throw new Error('Hash inválido.');
  const key = keyOf(infoHash);
  if (active.has(key)) return;
  if (finished.has(key)) throw new Error('Este download já foi concluído.');
  if (active.size >= MAX_ACTIVE) throw new Error(`Limite de ${MAX_ACTIVE} downloads ao mesmo tempo.`);

  const safeName = String(name || '').replace(/[\r\n]/g, ' ').slice(0, 200) || key;
  names.set(key, safeName);
  paused.delete(key);
  failed.delete(key);
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

  const c = await getClient();
  const torrent = c.add(buildMagnet(infoHash, safeName), { path: DOWNLOAD_DIR });
  active.set(key, torrent);

  torrent.on('error', (err) => {
    console.error('[download]', err.message);
    active.delete(key);
    failed.set(key, { name: torrent.name || safeName, error: err.message });
  });
  torrent.on('done', () => {
    finished.set(key, { name: torrent.name || safeName, size: torrent.length, finishedAt: Date.now() });
    active.delete(key);
    if (!SEED_AFTER_DONE) torrent.destroy(); // para de enviar dados; os arquivos ficam no disco
  });
}

// Pausar = parar o torrent mantendo os arquivos. Retomar re-adiciona e continua de onde parou.
export async function pauseDownload(hash) {
  const key = keyOf(hash);
  const t = active.get(key);
  if (!t) return;
  paused.set(key, {
    name: t.name || names.get(key),
    progress: t.progress || 0,
    size: t.length || 0,
    downloaded: t.downloaded || 0
  });
  active.delete(key);
  t.destroy();
}

export const resumeDownload = (hash) => startDownload(hash, names.get(keyOf(hash)));

function removeFiles(name) {
  // Só apaga se o nome for um item direto da pasta de downloads (sem barras nem ".."),
  // para nunca sair da pasta configurada.
  if (!name || path.basename(name) !== name || name === '.' || name === '..') return;
  fs.rmSync(path.join(DOWNLOAD_DIR, name), { recursive: true, force: true });
}

export function removeDownload(hash, deleteFiles = false) {
  const key = keyOf(hash);
  const t = active.get(key);
  const name = t?.name || paused.get(key)?.name || finished.get(key)?.name || failed.get(key)?.name;
  if (t) t.destroy({ destroyStore: deleteFiles });
  active.delete(key); paused.delete(key); finished.delete(key); failed.delete(key); names.delete(key);
  if (deleteFiles && !t) removeFiles(name);
}

export function listDownloads() {
  const out = [];
  for (const [key, t] of active) {
    out.push({
      infoHash: key.toUpperCase(),
      name: t.name || names.get(key),
      state: t.ready ? 'downloading' : 'metadata',
      progress: t.progress || 0,
      downloaded: t.downloaded || 0,
      size: t.length || 0,
      speed: t.downloadSpeed || 0,
      peers: t.numPeers || 0,
      eta: Number.isFinite(t.timeRemaining) ? t.timeRemaining : null
    });
  }
  for (const [key, p] of paused) out.push({ infoHash: key.toUpperCase(), state: 'paused', speed: 0, peers: 0, eta: null, ...p });
  for (const [key, f] of finished) out.push({ infoHash: key.toUpperCase(), state: 'done', progress: 1, downloaded: f.size, speed: 0, peers: 0, eta: null, ...f });
  for (const [key, f] of failed) out.push({ infoHash: key.toUpperCase(), state: 'error', progress: 0, size: 0, downloaded: 0, speed: 0, peers: 0, eta: null, ...f });
  return out;
}

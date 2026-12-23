// Archivo de TODO: mensajes leídos, lo que el bot dijo, reacciones, archivos y páginas vistos, acciones.
// Se guarda por canal y por hora en Firebase (en lotes cada 5 min para cuidar la cuota gratis).
const cfg = require('./config');
const mem = require('./memory');

const pending = new Map();   // chunkId -> { meta, entries[] }
const parts = new Map();     // base -> { n, c }
let timer = null;
let queued = 0;

const pad = n => String(n).padStart(2, '0');
const hourKey = ts => { const d = new Date(ts); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}`; };
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// ch = { id, label }.  e = { u (id usuario), n (nombre), k (tipo), x (texto), id?, th? }
// tipos: m=mensaje leído, b=lo que dijo el bot, r=reacción, i=imagen/video/audio visto, p=página vista, a=acción del bot
function log(ch, e) {
  if (!cfg.archive.enabled || !e || !String(e.x || '').trim()) return;
  const t = e.t || Date.now();
  const base = `${ch.id}_${hourKey(t)}`;
  const p = parts.get(base) || { n: 0, c: 0 };
  if (p.c >= 350) { p.n++; p.c = 0; }
  p.c++; parts.set(base, p);
  const id = `${base}_${p.n}`;
  const cur = pending.get(id) || { meta: { ch: String(ch.id), name: ch.label || '', h: +hourKey(t) }, entries: [] };
  cur.entries.push({ ...e, t, x: String(e.x).slice(0, 400) });
  pending.set(id, cur);
  if (++queued >= 200) flush().catch(() => {});
  if (!timer) timer = setTimeout(() => flush().catch(() => {}), 300000);
}

async function flush() {
  clearTimeout(timer); timer = null; queued = 0;
  const batch = [...pending]; pending.clear();
  await Promise.all(batch.map(([id, v]) => mem.appendLog(id, v.meta, v.entries)));
}

const fmtDate = t => new Date(t).toLocaleString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const KIND = { m: '', b: '(tú) ', r: '[reacción] ', i: '[archivo visto] ', p: '[página vista] ', a: '[acción tuya] ' };

// Busca en el archivo de un canal. Devuelve { lines, ths } (ths = ids de miniaturas de imágenes encontradas)
async function search(chId, { q = '', uid = null, hours = 72, limit = 20 } = {}) {
  let all = await mem.readLogs(`${chId}_`, 30);
  for (const [id, v] of pending) if (id.startsWith(`${chId}_`)) all.push(...v.entries);
  const since = Date.now() - Math.min(+hours || 72, 24 * 365) * 3600e3;
  const seen = new Set();
  all = all.filter(e => e.t >= since && !seen.has(`${e.t}|${e.k}|${e.x}`) && seen.add(`${e.t}|${e.k}|${e.x}`));
  if (uid) all = all.filter(e => e.u === uid);
  const words = norm(q).split(/[^a-z0-9ñ]+/).filter(w => w.length > 2);
  let picked;
  if (words.length) {
    picked = all.map(e => ({ e, s: words.filter(w => norm(e.x + ' ' + e.n).includes(w)).length })).filter(o => o.s > 0)
      .sort((a, b) => b.s - a.s || b.e.t - a.e.t).slice(0, limit).map(o => o.e);
  } else picked = all.sort((a, b) => b.t - a.t).slice(0, limit);
  picked.sort((a, b) => a.t - b.t);
  return {
    lines: picked.map(e => `[${fmtDate(e.t)}] ${KIND[e.k] || ''}${e.n || '?'}: ${e.x}`),
    ths: picked.filter(e => e.th).map(e => e.th).slice(-2),
  };
}

module.exports = { log, flush, search };

// Memoria persistente en Firebase (Firestore, plan Spark gratis) con caché en RAM
// y escritura diferida para no gastar la cuota diaria. Sin Firebase funciona solo en RAM.
const cfg = require('./config');

let db = null;
let FS = null;   // firebase-admin firestore (FieldValue, FieldPath)
const cache = new Map();   // "coleccion/id" -> { col, id, data, dirty }
let timer = null;

function init() {
  let raw = cfg.firebaseJson;
  if (!raw) return console.warn('[memoria] Sin FIREBASE_SERVICE_ACCOUNT: la memoria vive solo en RAM (se pierde al reiniciar)');
  try {
    if (!raw.trim().startsWith('{')) raw = Buffer.from(raw, 'base64').toString('utf8');
    const admin = require('firebase-admin');
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
    db = admin.firestore();
    FS = admin.firestore;
    db.settings({ ignoreUndefinedProperties: true });
    console.log('[memoria] Firebase conectado');
  } catch (e) { console.error('[memoria] Error iniciando Firebase:', e.message); }
}

async function load(col, id, def) {
  const k = `${col}/${id}`;
  let e = cache.get(k);
  if (e) return e;
  let data = null;
  if (db) {
    try { const s = await db.collection(col).doc(String(id)).get(); if (s.exists) data = s.data(); }
    catch (err) { console.error('[memoria] leer', k, err.message); }
  }
  e = { col, id: String(id), data: data || def(), dirty: false };
  cache.set(k, e);
  return e;
}

function touch(e) {
  e.dirty = true;
  if (!timer) timer = setTimeout(flush, 20000);
}

async function flush() {
  timer = null;
  if (!db) return;
  const dirty = [...cache.values()].filter(e => e.dirty);
  await Promise.all(dirty.map(async e => {
    try { await db.collection(e.col).doc(e.id).set(e.data); e.dirty = false; }
    catch (err) { console.error('[memoria] guardar', e.col, e.id, err.message); }
  }));
  if (cache.size > 500) for (const [k, e] of cache) { if (!e.dirty) cache.delete(k); if (cache.size <= 300) break; }
}

const newUser = id => () => ({ id: String(id), username: '', name: '', firstSeen: Date.now(), lastSeen: 0, msgs: 0, facts: [] });
const newGuild = id => () => ({ id: String(id), facts: [] });
const def = (col, id) => (col === 'users' ? newUser(id) : newGuild(id));

// Datos básicos de cada persona (se guardan como mucho cada 10 min por usuario)
async function seen(id, username, name) {
  const e = await load('users', id, newUser(id));
  const d = e.data;
  d.msgs = (d.msgs || 0) + 1;
  if (d.username !== username || d.name !== name || Date.now() - (d.lastSeen || 0) > 600000) {
    d.username = username; d.name = name; d.lastSeen = Date.now();
    touch(e);
  }
}

const MAX_FACTS = 150;
const norm = s => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();

// col: 'users' | 'guilds'.  f = { text, kind: basic|long|short, importance 1-5 }
async function addFact(col, id, f) {
  const text = String(f.text || '').trim().slice(0, 300);
  if (text.length < 4) return false;
  const kind = ['basic', 'long', 'short'].includes(f.kind) ? f.kind : 'long';
  const imp = Math.max(1, Math.min(5, Math.round(+f.importance || 3)));
  const e = await load(col, id, def(col, id));
  const facts = (e.data.facts ||= []);
  const n = norm(text);
  const dup = facts.find(x => norm(x.t) === n);
  if (dup) { dup.ts = Date.now(); dup.i = Math.max(dup.i, imp); touch(e); return true; }
  facts.push({ t: text, k: kind, i: imp, ts: Date.now(), ...(kind === 'short' ? { exp: Date.now() + 3 * 864e5 } : {}) });
  if (facts.length > MAX_FACTS) { facts.sort((a, b) => (b.i - a.i) || (b.ts - a.ts)); facts.length = MAX_FACTS; }
  touch(e);
  return true;
}

async function facts(col, id, limit = 40) {
  const e = await load(col, id, def(col, id));
  const now = Date.now();
  const all = e.data.facts || [];
  const alive = all.filter(x => !x.exp || x.exp > now);
  if (alive.length !== all.length) { e.data.facts = alive; touch(e); }
  return [...alive].sort((a, b) => (b.i - a.i) || (b.ts - a.ts)).slice(0, limit);
}

async function forget(col, id) {
  const e = await load(col, id, def(col, id));
  e.data.facts = [];
  touch(e);
  await flush();
}

// Resumen corto de lo que se ha hablado con cada persona (lo actualiza la IA en segundo plano)
async function summary(id) { return (await load('users', id, newUser(id))).data.summary || ''; }
async function setSummary(id, text) {
  const e = await load('users', id, newUser(id));
  e.data.summary = String(text).slice(0, 600);
  touch(e);
}

// Historial de MDs por persona (se usa también cuando habla en un servidor)
async function dmPush(uid, who, text) {
  const e = await load('dms', uid, () => ({ id: String(uid), turns: [] }));
  e.data.turns.push({ w: who, t: String(text).slice(0, 500), ts: Date.now() });
  if (e.data.turns.length > 50) e.data.turns.splice(0, e.data.turns.length - 50);
  touch(e);
}
async function dmGet(uid, n = 15) {
  const e = await load('dms', uid, () => ({ id: String(uid), turns: [] }));
  return e.data.turns.slice(-n);
}


// ---------- Archivo: registro de TODO lo que el bot lee, escribe, ve y envía ----------
const ramLogs = new Map();    // sin Firebase: solo en RAM
const ramMedia = new Map();

async function appendLog(chunkId, meta, entries) {
  if (!db) {
    const cur = ramLogs.get(chunkId) || { entries: [] };
    cur.entries.push(...entries);
    ramLogs.set(chunkId, cur);
    if (ramLogs.size > 300) ramLogs.delete(ramLogs.keys().next().value);
    return;
  }
  try { await db.collection('logs').doc(chunkId).set({ ...meta, entries: FS.FieldValue.arrayUnion(...entries) }, { merge: true }); }
  catch (e) { console.error('[archivo] guardar', chunkId, e.message); }
}

// Lee los últimos n bloques (por hora) de un canal; prefix = "<canal>_"
async function readLogs(prefix, n = 24) {
  const out = [];
  if (db) {
    try {
      const FP = FS.FieldPath;
      const s = await db.collection('logs').where(FP.documentId(), '>=', prefix).where(FP.documentId(), '<=', prefix + '\uf8ff')
        .orderBy(FP.documentId(), 'desc').limit(n).get();
      s.forEach(d => out.push(...(d.data().entries || [])));
    } catch (e) { console.error('[archivo] leer', e.message); }
  } else for (const [id, v] of ramLogs) if (id.startsWith(prefix)) out.push(...v.entries);
  return out;
}

async function saveMedia(id, obj) {
  if (!db) { ramMedia.set(id, obj); if (ramMedia.size > 100) ramMedia.delete(ramMedia.keys().next().value); return; }
  try { await db.collection('media').doc(String(id)).set({ ...obj, ts: Date.now() }); } catch (e) { console.error('[archivo] media', e.message); }
}
async function getMedia(id) {
  if (!db) return ramMedia.get(String(id)) || null;
  try { const s = await db.collection('media').doc(String(id)).get(); return s.exists ? s.data() : null; } catch { return null; }
}

// Borra lo más viejo que N días (privacidad y cuota)
async function purge(days) {
  if (!db) return;
  const cutoffMs = Date.now() - days * 864e5;
  const d = new Date(cutoffMs), p = n => String(n).padStart(2, '0');
  const cutoffH = +`${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}`;
  for (const [col, field, val] of [['logs', 'h', cutoffH], ['media', 'ts', cutoffMs]]) {
    try {
      for (let i = 0; i < 5; i++) {
        const s = await db.collection(col).where(field, '<', val).limit(300).get();
        if (s.empty) break;
        const b = db.batch(); s.forEach(x => b.delete(x.ref)); await b.commit();
      }
    } catch (e) { console.error('[archivo] purga', col, e.message); }
  }
}

// ---------- Tareas programadas (MDs, recordatorios, mensajes en canales): sobreviven reinicios ----------
const remDef = () => ({ items: [] });
async function jobs() { return (await load('state', 'reminders', remDef)).data.items; }
async function addJob(r) {
  const e = await load('state', 'reminders', remDef);
  e.data.items.push(r);
  if (e.data.items.length > 300) e.data.items.shift();
  touch(e);
  await flush();
}
async function removeJob(id) {
  const e = await load('state', 'reminders', remDef);
  e.data.items = e.data.items.filter(x => x.id !== id);
  touch(e);
}

// Borra TODO lo de una persona (solo el dueño lo usa)
async function forgetAll(id) {
  const u = await load('users', id, newUser(id));
  u.data.facts = []; u.data.summary = '';
  touch(u);
  const d = await load('dms', id, () => ({ id: String(id), turns: [] }));
  d.data.turns = [];
  touch(d);
  await flush();
}

// Estado global del bot (presencia guardada)
async function state() { return (await load('state', 'bot', () => ({ presence: { status: 'online', custom: null } }))).data; }
function saveState() { const e = cache.get('state/bot'); if (e) touch(e); }

module.exports = { init, flush, seen, addFact, facts, forget, forgetAll, summary, setSummary, jobs, addJob, removeJob, appendLog, readLogs, saveMedia, getMedia, purge, dmPush, dmGet, state, saveState };

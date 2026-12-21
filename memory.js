// Memoria persistente en Firebase (Firestore, plan Spark gratis) con caché en RAM
// y escritura diferida para no gastar la cuota diaria. Sin Firebase funciona solo en RAM.
const cfg = require('./config');

let db = null;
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

const MAX_FACTS = 100;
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

// Recordatorios / MDs programados (sobreviven a reinicios porque están en Firebase)
const remDef = () => ({ items: [] });
async function reminders() { return (await load('state', 'reminders', remDef)).data.items; }
async function addReminder(r) {
  const e = await load('state', 'reminders', remDef);
  e.data.items.push(r);
  if (e.data.items.length > 200) e.data.items.shift();
  touch(e);
  await flush();
}
async function removeReminder(id) {
  const e = await load('state', 'reminders', remDef);
  e.data.items = e.data.items.filter(x => x.id !== id);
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

// Estado global del bot (presencia guardada)
async function state() { return (await load('state', 'bot', () => ({ presence: { status: 'online', custom: null } }))).data; }
function saveState() { const e = cache.get('state/bot'); if (e) touch(e); }

module.exports = { init, flush, seen, addFact, facts, forget, summary, setSummary, reminders, addReminder, removeReminder, dmPush, dmGet, state, saveState };

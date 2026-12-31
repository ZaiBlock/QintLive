// Capa de IA: Gemini (varios modelos/keys) -> Groq -> OpenRouter, con cooldowns y límite de concurrencia.
const cfg = require('./config');

const MAX_CONCURRENT = 3;      // llamadas a IA simultáneas (evita saturar)
let active = 0;
const waiters = [];
let rr = 0;
const cooldown = new Map();    // id de proveedor -> timestamp hasta el que se salta

async function acquire() {
  while (active >= MAX_CONCURRENT) await new Promise(r => waiters.push(r));
  active++;
}
function release() {
  active--;
  const w = waiters.shift();
  if (w) w();
}

async function post(url, headers, body, ms = 20000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: c.signal });
    if (!r.ok) {
      const err = new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
      err.status = r.status;
      throw err;
    }
    return await r.json();
  } finally { clearTimeout(t); }
}

function buildChain(hasMedia = false) {
  const chain = [];
  const { keys, models } = cfg.gemini;
  for (const m of models) {
    for (let i = 0; i < keys.length; i++) {
      const idx = (i + rr) % keys.length;   // rota las keys para repartir carga
      chain.push({ id: `gemini:${m}:${idx}`, type: 'gemini', model: m, key: keys[idx] });
    }
  }
  rr++;
  if (cfg.groq.key) chain.push({ id: 'groq', type: 'oai', url: 'https://api.groq.com/openai/v1/chat/completions', key: cfg.groq.key, model: cfg.groq.model, json: true });
  if (cfg.openrouter.key) chain.push({ id: 'openrouter', type: 'oai', url: 'https://openrouter.ai/api/v1/chat/completions', key: cfg.openrouter.key, model: cfg.openrouter.model, json: false });
  // Si Gemini está saturado (503) no se pierde tiempo probando todos sus modelos: tras los primeros intentos
  // se pasa a Groq / OpenRouter, y los demás modelos de Gemini quedan de último recurso.
  const gem = chain.filter(e => e.type === 'gemini'), oai = chain.filter(e => e.type !== 'gemini');
  const keep = hasMedia ? 4 : 2;
  return [...gem.slice(0, keep), ...oai, ...gem.slice(keep)].filter(e => !(cooldown.get(e.id) > Date.now()));
}

// level 0 = completo | 1 = sin ajustes de thinking/resolución | 2 = sin adjuntos
async function callGemini(e, o, level = 0) {
  const parts = [{ text: o.text }];
  const media = level >= 2 ? [] : (o.media || []);
  for (const m of media) parts.push(m.yt ? { fileData: { fileUri: m.yt } } : { inlineData: { mimeType: m.mime, data: m.b64 } });
  const heavy = media.some(m => m.yt || /^video\//.test(m.mime || ''));
  const generationConfig = { maxOutputTokens: o.maxTokens ?? 2048 };
  if (o.temperature !== undefined) generationConfig.temperature = o.temperature;
  if (o.json !== false) generationConfig.responseMimeType = 'application/json';
  if (level === 0) {
    if (/^gemini-3/.test(e.model)) generationConfig.thinkingConfig = { thinkingLevel: 'minimal' };   // respuestas rápidas
    else if (/2\.5-flash/.test(e.model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    if (heavy) generationConfig.mediaResolution = 'MEDIA_RESOLUTION_LOW';                           // videos más baratos y rápidos
  }
  const j = await post(
    `https://generativelanguage.googleapis.com/v1beta/models/${e.model}:generateContent`,
    { 'x-goog-api-key': e.key },
    {
      systemInstruction: { parts: [{ text: o.system }] },
      contents: [{ role: 'user', parts }],
      generationConfig,
      safetySettings: ['HARASSMENT', 'HATE_SPEECH', 'DANGEROUS_CONTENT'].map(c => ({ category: `HARM_CATEGORY_${c}`, threshold: 'BLOCK_ONLY_HIGH' })),
    },
    heavy ? 90000 : media.length ? 45000 : 15000,
  );
  const txt = (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  if (!txt.trim()) { const err = new Error('respuesta vacía/bloqueada'); err.status = 0; throw err; }
  return txt;
}

async function tryGemini(e, o) {
  try { return await callGemini(e, o, 0); }
  catch (err) {
    if (err.status !== 400) throw err;
    try { return await callGemini(e, o, 1); }
    catch (err2) {
      if (err2.status === 400 && o.media?.length) return await callGemini(e, o, 2);
      throw err2;
    }
  }
}

async function callOAI(e, o) {
  const note = o.media?.length ? '\n[Hay archivos o videos adjuntos que no puedes ver ahora mismo; no inventes su contenido]' : '';
  const body = {
    model: e.model,
    messages: [{ role: 'system', content: o.system }, { role: 'user', content: o.text + note }],
    temperature: o.temperature ?? 1,
    max_tokens: o.maxTokens ?? 1500,
  };
  if (o.json !== false && e.json) body.response_format = { type: 'json_object' };
  const j = await post(e.url, { authorization: `Bearer ${e.key}` }, body);
  return j.choices?.[0]?.message?.content || '';
}

// o = { system, text, media?:[{mime,b64}], json?:true, maxTokens?, temperature? }
async function generate(o) {
  await acquire();
  try {
    const chain = buildChain(!!o.media?.length);
    if (!chain.length) throw new Error('No hay proveedores de IA disponibles (revisa las API keys)');
    let last;
    for (const e of chain.slice(0, 14)) {
      try {
        const out = e.type === 'gemini' ? await tryGemini(e, o) : await callOAI(e, o);
        if (out && out.trim()) return out;
      } catch (err) {
        last = err;
        const s = err.status;
        const ms = s === 429 ? 60e3 : [400, 401, 403, 404].includes(s) ? 30 * 60e3 : 45e3;   // 503/timeouts: 45 s de descanso
        cooldown.set(e.id, Date.now() + ms);
        console.warn(`[ia] ${e.id} falló (${s ?? err.name}): ${err.message.slice(0, 120)}`);
      }
    }
    throw last || new Error('La IA no respondió');
  } finally { release(); }
}

module.exports = { generate };

// Herramientas gratis: voz, imágenes, memes, lectura de páginas y búsqueda básica.
const cfg = require('./config');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function fetchT(url, opts = {}, ms = 10000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { ...opts, signal: c.signal }); } finally { clearTimeout(t); }
}

// Evita que alguien haga que el bot lea direcciones internas
function safeUrl(u) {
  try {
    const x = new URL(u);
    if (!/^https?:$/.test(x.protocol)) return null;
    const h = x.hostname;
    if (h === 'localhost' || h.includes(':') || h.endsWith('.local') || h.endsWith('.internal') ||
        /^(127\.|10\.|0\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return null;
    return x;
  } catch { return null; }
}

// ---------- Multimedia que mandan los usuarios ----------
const OK_IMG = ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'];
const OK_VID = ['video/mp4', 'video/webm', 'video/quicktime', 'video/mpeg'];
const OK_AUD = ['audio/ogg', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/flac', 'audio/aac'];

const isDiscordHost = u => /discordapp\.(com|net)/.test(u);
const addQ = (u, q) => u + (u.includes('?') ? '&' : '?') + q;
const viaMedia = u => u.replace('cdn.discordapp.com', 'media.discordapp.net');

async function grab(u, hintMime) {
  const r = await fetchT(u, { headers: { 'user-agent': UA } }, 12000);
  if (!r.ok) return null;
  const mime = (r.headers.get('content-type') || hintMime || '').split(';')[0].trim();
  const kind = OK_IMG.includes(mime) ? 'img' : OK_VID.includes(mime) ? 'vid' : OK_AUD.includes(mime) ? 'aud' : null;
  if (!kind) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > (kind === 'img' ? 6e6 : kind === 'vid' ? 10e6 : 5e6)) return null;
  return { mime, b64: buf.toString('base64') };
}

// size = tamaño original en bytes (si se conoce). Las imágenes grandes de Discord se piden ya reducidas (más rápido).
async function download(url, hintMime = '', size = 0) {
  if (!safeUrl(url)) return null;
  const tries = [];
  const isGif = /\.gif(\?|$)/i.test(url) || hintMime === 'image/gif';
  if (isGif && isDiscordHost(url)) tries.push(addQ(viaMedia(url), 'format=png'));      // GIF -> primer fotograma
  else if (isDiscordHost(url) && size > 700000 && /^image\/(png|jpeg|webp)/.test(hintMime)) {
    tries.push(addQ(viaMedia(url), 'format=webp&width=1280&height=1280'), url);
  } else if (!isGif) tries.push(url);
  for (const u of tries) {
    try { const out = await grab(u, hintMime); if (out) return out; } catch { /* siguiente intento */ }
  }
  return null;
}

// ---------- Leer una página / enlace (memes de tenor, giphy, noticias, YouTube...) ----------
const strip = s => String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const meta = (html, n) => {
  const a = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*content=["']([^"']*)["']`, 'i'));
  const b = html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${n}["']`, 'i'));
  return (a || b || [])[1];
};

function youtubeId(x) {
  const h = x.hostname.replace(/^(www|m|music)\./, '');
  if (h === 'youtu.be') return x.pathname.slice(1).split('/')[0] || null;
  if (h === 'youtube.com') {
    if (x.pathname === '/watch') return x.searchParams.get('v');
    const m = x.pathname.match(/^\/(shorts|live|embed)\/([\w-]{6,})/);
    if (m) return m[2];
  }
  return null;
}

async function ytInfo(href) {
  try {
    const r = await fetchT('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(href), {}, 6000);
    if (r.ok) { const j = await r.json(); return { title: j.title, author: j.author_name }; }
  } catch { /* sin datos */ }
  return { title: '(sin título)', author: '(desconocido)' };
}

async function direct(x) {
  const r = await fetchT(x.href, { headers: { 'user-agent': UA, 'accept-language': 'es,en;q=0.8' } }, 10000);
  if (!r.ok) throw new Error(`la página respondió ${r.status}`);
  const ct = (r.headers.get('content-type') || '').split(';')[0];
  if (ct.startsWith('image/') || ct.startsWith('video/') || ct.startsWith('audio/')) {
    const media = await download(x.href, ct).catch(() => null);
    return { text: `(archivo directo: ${ct})`, media, bodyLen: 9999 };
  }
  const html = (await r.text()).slice(0, 500000);
  const title = meta(html, 'og:title') || strip((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  const desc = meta(html, 'og:description') || meta(html, 'description');
  const img = meta(html, 'og:image');
  const body = strip(html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')).slice(0, 4500);
  let media = null;
  if (img && safeUrl(img)) media = await download(img.replace(/&amp;/g, '&')).catch(() => null);
  return { text: `TÍTULO: ${strip(title)}\nDESCRIPCIÓN: ${strip(desc)}\nTEXTO: ${body}`, media, bodyLen: body.length };
}

// Lector gratuito (r.jina.ai): saca el texto limpio de páginas que cargan con JavaScript o bloquean bots
async function reader(href) {
  const r = await fetchT('https://r.jina.ai/' + href, { headers: { 'user-agent': UA, accept: 'text/plain' } }, 20000);
  if (!r.ok) return null;
  const txt = (await r.text()).trim();
  return txt.length > 80 ? txt.slice(0, 6000) : null;
}

// Devuelve { text, media?, yt?, failed? }. Nunca lanza: si falla, lo dice para que la IA no invente.
async function peekUrl(u) {
  const x = safeUrl(u);
  if (!x) return { text: '(enlace no permitido)', failed: true };
  const yid = youtubeId(x);
  if (yid) {
    const info = await ytInfo(`https://www.youtube.com/watch?v=${yid}`);
    return { text: `VIDEO DE YOUTUBE: "${info.title}" del canal ${info.author}. El video va adjunto para que lo veas y lo resumas.`, yt: `https://www.youtube.com/watch?v=${yid}` };
  }
  let res = null, err = '';
  try { res = await direct(x); } catch (e) { err = e.message; }
  if (!res || (res.bodyLen < 300 && !res.media)) {
    try {
      const t = await reader(x.href);
      if (t) res = { text: `${res?.text ? res.text + '\n' : ''}TEXTO (lector): ${t}`, media: res?.media };
    } catch { /* sin lector */ }
  }
  if (!res) return { text: `(NO se pudo abrir la página${err ? ': ' + err : ''}. No inventes su contenido)`, failed: true };
  return res;
}

// Miniatura pequeña (para recordar imágenes que se vieron): solo de adjuntos de Discord
async function thumb(url, mime) {
  if (!/discordapp\.(com|net)/.test(url) || !/^image\/(png|jpeg|webp)/.test(mime || '')) return null;
  try {
    const r = await fetchT(addQ(viaMedia(url), 'format=webp&width=320&height=320'), { headers: { 'user-agent': UA } }, 10000);
    if (!r.ok) return null;
    const ct = (r.headers.get('content-type') || '').split(';')[0];
    if (!OK_IMG.includes(ct)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length > 110000 ? null : { mime: ct, b64: buf.toString('base64') };
  } catch { return null; }
}

// ---------- Búsqueda básica (DuckDuckGo HTML, sin API key) ----------
async function webSearch(q) {
  try {
    const r = await fetchT('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q), { headers: { 'user-agent': UA } }, 10000);
    if (!r.ok) return '(no se pudo buscar ahora)';
    const html = await r.text();
    const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    const out = [];
    let m;
    while ((m = re.exec(html)) && out.length < 5) {
      let href = m[1].replace(/&amp;/g, '&');
      const d = href.match(/uddg=([^&]+)/);
      if (d) href = decodeURIComponent(d[1]);
      out.push(`- ${strip(m[2])}\n  ${strip(m[3])}\n  ${href}`);
    }
    return out.join('\n') || '(sin resultados)';
  } catch { return '(no se pudo buscar ahora)'; }
}

// ---------- Voz: traductor de Google (sin key) y, si falla, voz de Gemini ----------
function wavFromPcm(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

async function googleTts(text) {
  const gtts = require('google-tts-api');
  const parts = await gtts.getAllAudioBase64(text, { lang: 'es', slow: false, host: 'https://translate.google.com', timeout: 15000, splitPunct: ',.?!;:' });
  return { buf: Buffer.concat(parts.map(p => Buffer.from(p.base64, 'base64'))), ext: 'mp3' };
}

async function geminiTts(text) {
  const voices = [{ prebuiltVoiceConfig: { voiceName: cfg.gemini.ttsVoice } }, { voice: cfg.gemini.ttsVoice }];
  for (const model of cfg.gemini.ttsModels) {
    for (const key of cfg.gemini.keys) {
      for (const vc of voices) {
        try {
          const r = await fetchT(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: vc } } }),
          }, 40000);
          if (!r.ok) { if (r.status === 400) continue; break; }          // 400: probar otro formato de voz; otro error: otro modelo/key
          const part = ((await r.json()).candidates?.[0]?.content?.parts || []).find(p => p.inlineData?.data);
          if (!part) continue;
          const raw = Buffer.from(part.inlineData.data, 'base64');
          return { buf: raw.subarray(0, 4).toString() === 'RIFF' ? raw : wavFromPcm(raw), ext: 'wav' };
        } catch (e) { console.warn('[tts] gemini:', e.message); }
      }
    }
  }
  return null;
}

// Devuelve { buf, ext } o lanza error si ninguna voz funcionó
async function tts(text) {
  const t = String(text).replace(/\s+/g, ' ').trim().slice(0, 500);
  const order = cfg.ttsPrefer === 'gemini' ? [geminiTts, googleTts] : [googleTts, geminiTts];
  for (const fn of order) {
    try { const out = await fn(t); if (out) return out; } catch (e) { console.warn('[tts]', fn.name, e.message); }
  }
  throw new Error('ninguna voz disponible');
}

// ---------- Imágenes con IA: Gemini y, si falla, Pollinations (gratis, sin key) ----------
async function genImage(prompt) {
  for (const model of cfg.gemini.imageModels) {
    for (const key of cfg.gemini.keys) {
      try {
        const r = await fetchT(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } }),
        }, 60000);
        if (!r.ok) { if (r.status === 404 || r.status === 403 || r.status === 400) break; continue; }   // modelo no disponible: siguiente modelo
        const j = await r.json();
        const part = (j.candidates?.[0]?.content?.parts || []).find(p => p.inlineData?.data);
        if (part) return { buf: Buffer.from(part.inlineData.data, 'base64'), ext: (part.inlineData.mimeType || 'image/png').includes('jpeg') ? 'jpg' : 'png' };
      } catch (e) { console.warn('[img] gemini:', e.message); }
    }
  }
  try {
    const r = await fetchT(`https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1024&height=1024&nologo=true`, {}, 60000);
    if (r.ok) return { buf: Buffer.from(await r.arrayBuffer()), ext: 'jpg' };
  } catch (e) { console.warn('[img] pollinations:', e.message); }
  return null;
}

// ---------- Fotos reales de internet (Wikimedia Commons, gratis y sin key) ----------
async function webImage(q) {
  try {
    const api = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=10'
      + '&prop=imageinfo&iiprop=url|mime&iiurlwidth=1024&gsrsearch=' + encodeURIComponent('filetype:bitmap ' + q);
    const r = await fetchT(api, { headers: { 'user-agent': 'QintBot/1.0 (Discord bot; contacto: dueno del bot)' } }, 10000);
    if (!r.ok) return null;
    const pages = Object.values((await r.json()).query?.pages || {}).sort(() => Math.random() - 0.5);
    for (const p of pages.slice(0, 4)) {
      const ii = p.imageinfo?.[0];
      const u = ii?.thumburl || ii?.url;
      if (!u || !/^image\/(jpeg|png|webp)$/.test(ii.mime || '')) continue;
      try {
        const ir = await fetchT(u, { headers: { 'user-agent': UA } }, 10000);
        if (!ir.ok) continue;
        const buf = Buffer.from(await ir.arrayBuffer());
        if (buf.length < 7e6) return { buf, ext: ii.mime.includes('png') ? 'png' : 'jpg' };
      } catch { /* siguiente */ }
    }
  } catch { /* nada */ }
  return null;
}

// ---------- GIFs (Giphy, clave gratis; beta = 100 consultas/hora) ----------
let gifCalls = [];
async function gif(q) {
  if (!cfg.giphyKey) return null;
  const now = Date.now();
  gifCalls = gifCalls.filter(t => now - t < 3600e3);
  if (gifCalls.length >= 80) return null;                      // deja margen bajo el límite de 100/h
  gifCalls.push(now);
  try {
    const r = await fetchT(`https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(cfg.giphyKey)}&q=${encodeURIComponent(String(q).slice(0, 80))}&limit=12&rating=pg&lang=es&bundle=messaging_non_clips`, {}, 8000);
    if (!r.ok) { console.warn('[gif] giphy respondió', r.status); return null; }
    const list = ((await r.json()).data || []).filter(g => g.url);
    if (!list.length) return null;
    const pick = list[Math.floor(Math.random() * Math.min(list.length, 8))];
    return { url: pick.url, title: pick.title || '' };         // enlace de giphy.com: Discord lo muestra animado
  } catch (e) { console.warn('[gif]', e.message); return null; }
}

// ---------- Memes (Reddit vía meme-api.com, gratis) ----------
async function meme() {
  for (let i = 0; i < 3; i++) {
    const s = cfg.memeSubs[Math.floor(Math.random() * cfg.memeSubs.length)];
    try {
      const r = await fetchT(`https://meme-api.com/gimme/${encodeURIComponent(s)}`, {}, 8000);
      if (!r.ok) continue;
      const j = await r.json();
      if (j.nsfw || j.spoiler || !j.url) continue;
      return { url: j.url, title: j.title };
    } catch { /* intenta otro */ }
  }
  return null;
}

module.exports = { download, peekUrl, thumb, webSearch, tts, genImage, meme, webImage, gif };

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

// ---------- Leer una página / enlace (memes de tenor, giphy, noticias...) ----------
const strip = s => String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const meta = (html, n) => {
  const a = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*content=["']([^"']*)["']`, 'i'));
  const b = html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${n}["']`, 'i'));
  return (a || b || [])[1];
};

async function peekUrl(u) {
  const x = safeUrl(u);
  if (!x) return null;
  const r = await fetchT(x.href, { headers: { 'user-agent': UA, 'accept-language': 'es,en;q=0.8' } }, 10000);
  if (!r.ok) return { text: `(la página respondió error ${r.status})` };
  const ct = (r.headers.get('content-type') || '').split(';')[0];
  if (ct.startsWith('image/') || ct.startsWith('video/')) {
    const media = await download(x.href, ct).catch(() => null);
    return { text: `(archivo directo: ${ct})`, media };
  }
  const html = (await r.text()).slice(0, 500000);
  const title = meta(html, 'og:title') || strip((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  const desc = meta(html, 'og:description') || meta(html, 'description');
  const img = meta(html, 'og:image');
  const body = strip(html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')).slice(0, 4500);
  let media = null;
  if (img && safeUrl(img)) media = await download(img.replace(/&amp;/g, '&')).catch(() => null);
  return { text: `TÍTULO: ${strip(title)}\nDESCRIPCIÓN: ${strip(desc)}\nTEXTO: ${body}`, media };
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

// ---------- Voz (Google Translate TTS, gratis y sin key) ----------
async function tts(text) {
  const gtts = require('google-tts-api');
  const parts = await gtts.getAllAudioBase64(String(text).slice(0, 500), {
    lang: 'es', slow: false, host: 'https://translate.google.com', timeout: 15000, splitPunct: ',.?!;:',
  });
  return Buffer.concat(parts.map(p => Buffer.from(p.base64, 'base64')));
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

module.exports = { download, peekUrl, webSearch, tts, genImage, meme, webImage };

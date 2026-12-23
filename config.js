// Toda la configuración sale de variables de entorno (Render -> Environment).
const list = (v, d = '') => String(v ?? d).split(',').map(s => s.trim()).filter(Boolean);
const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(+v) ? +v : d);

module.exports = {
  token: process.env.DISCORD_TOKEN,
  ownerIds: list(process.env.OWNER_IDS),                 // tu ID de Discord (para /estado)
  names: list(process.env.BOT_NAMES, 'qint,quint,quala,qinty,quin'),
  port: num(process.env.PORT, 3000),
  publicUrl: process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || '',

  // Memoria de conversación (máx. mensajes que ve la IA por canal; Discord permite 100 por consulta)
  maxContext: Math.min(100, num(process.env.MAX_CONTEXT_MESSAGES, 100)),   // mensajes que guarda por canal
  promptContext: Math.min(100, num(process.env.PROMPT_MESSAGES, 70)),       // mensajes que ve la IA en cada respuesta
  // Probabilidad de intervenir sin que lo llamen, solo si el bot habló hace menos de 90 s en ese canal
  chimeChance: num(process.env.CHIME_CHANCE, 0.3),

  // IA principal + fallbacks (se prueban en este orden)
  gemini: {
    keys: list(process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY),
    // Se prueban en este orden; si uno da error pasa al siguiente (y luego a Groq / OpenRouter)
    models: list(process.env.GEMINI_MODELS,
      'gemini-3.5-flash-lite,gemini-3.5-flash,gemini-3.1-flash-lite,gemini-3.6-flash,gemini-3.7-flash,gemini-3.8-flash,gemini-3-flash-preview,gemini-2.5-flash-lite,gemini-2.5-flash'),
    ttsModels: list(process.env.GEMINI_TTS_MODELS, 'gemini-3.8-flash-lite-tts,gemini-3.1-flash-tts-preview,gemini-2.5-flash-preview-tts'),
    ttsVoice: process.env.GEMINI_TTS_VOICE || 'Puck',
    imageModels: list(process.env.GEMINI_IMAGE_MODELS, 'gemini-3.1-flash-image,gemini-3.1-flash-lite-image,gemini-2.5-flash-image'),
  },
  groq: {
    key: process.env.GROQ_API_KEY,
    model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
  },
  openrouter: {
    key: process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free',
  },

  // Cada cuánto cambia solo su estado (minutos, al azar entre mínimo y máximo)
  moodMin: num(process.env.MOOD_MIN_MINUTES, 3),
  moodMax: Math.max(num(process.env.MOOD_MIN_MINUTES, 3), num(process.env.MOOD_MAX_MINUTES, 10)),

  ttsPrefer: (process.env.TTS_PREFER || 'google').toLowerCase(),   // 'google' (traductor) o 'gemini' (voz más natural)

  // Archivo de TODO lo que lee, escribe y envía (en Firebase). Se borra solo pasados N días.
  archive: { enabled: process.env.ARCHIVE_ENABLED !== 'false', retentionDays: num(process.env.LOG_RETENTION_DAYS, 90) },

  giphyKey: process.env.GIPHY_API_KEY || '',                   // GIFs (gratis en developers.giphy.com)
  moodChance: Math.min(1, Math.max(0, num(process.env.MOOD_CHANCE, 0.5))),   // "dado": probabilidad de cambiar el estado en cada ronda

  firebaseJson: process.env.FIREBASE_SERVICE_ACCOUNT,    // JSON completo (o en base64)
  memeSubs: list(process.env.MEME_SUBREDDITS, 'memesenespanol,SpanishMeme,memes,dankmemes'),
};

const http = require('http');
const { Client, GatewayIntentBits, Partials, Events, MessageFlags, AttachmentBuilder } = require('discord.js');
const cfg = require('./config');
const mem = require('./memory');
const brain = require('./brain');
const tools = require('./tools');

const rand = (a, b) => a + Math.random() * (b - a);

// ---- Servidor web mínimo (Render lo exige y sirve para mantenerlo despierto) ----
http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); }).listen(cfg.port, () => console.log('[web] puerto', cfg.port));

// Auto-ping suave (cada 8-11 min) además del ping externo de GitHub Actions
(function selfPing() {
  setTimeout(async () => {
    if (cfg.publicUrl) { try { await fetch(cfg.publicUrl + '/health'); } catch { /* da igual */ } }
    selfPing();
  }, rand(8, 11) * 60000);
})();

if (!cfg.token) { console.error('Falta DISCORD_TOKEN'); process.exit(1); }
mem.init();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,        // privilegiado
    GatewayIntentBits.GuildPresences,      // privilegiado (estados y actividades)
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,      // privilegiado
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Channel, Partials.Message],
});
brain.init(client);

const commands = [
  { name: 'ping', description: 'Latencia del bot' },
  { name: 'memoria', description: 'Mira qué recuerda el bot sobre ti' },
  { name: 'olvidame', description: 'Borra lo que el bot recuerda sobre ti' },
  { name: 'imagen', description: 'Genera una imagen con IA', options: [{ type: 3, name: 'prompt', description: 'Qué quieres ver', required: true }] },
  { name: 'voz', description: 'Convierte un texto en audio', options: [{ type: 3, name: 'texto', description: 'Texto a decir', required: true }] },
  {
    name: 'estado', description: 'Cambia el estado del bot (solo dueño)',
    options: [
      { type: 3, name: 'conexion', description: 'online / idle / dnd / invisible', choices: ['online', 'idle', 'dnd', 'invisible'].map(v => ({ name: v, value: v })) },
      { type: 3, name: 'texto', description: 'Estado personalizado (vacío = quitar)' },
    ],
  },
];

client.once(Events.ClientReady, async c => {
  console.log(`[discord] conectado como ${c.user.tag}`);
  await brain.restorePresence().catch(e => console.warn('[presencia]', e.message));
  setInterval(() => brain.checkReminders().catch(e => console.warn('[recordatorios]', e.message)), 30000);
  await c.application.commands.set(commands).catch(e => console.warn('[comandos]', e.message));
  (function mood(first) {
    setTimeout(async () => { try { await brain.moodTick(); } catch (e) { console.warn('[ánimo]', e.message); } mood(false); }, (first ? rand(1, 3) : rand(cfg.moodMin, cfg.moodMax)) * 60000);
  })(true);
});

client.on(Events.MessageCreate, m => brain.onMessage(m).catch(e => console.error('[msg]', e.message)));
client.on(Events.MessageUpdate, (o, n) => brain.onUpdate(o, n).catch(() => {}));

client.on(Events.InteractionCreate, async i => {
  if (!i.isChatInputCommand()) return;
  const eph = { flags: MessageFlags.Ephemeral };
  try {
    switch (i.commandName) {
      case 'ping':
        return i.reply({ content: `pong ${Math.round(client.ws.ping)}ms`, ...eph });
      case 'memoria': {
        const f = await mem.facts('users', i.user.id, 40);
        const txt = f.length ? f.map(x => `• ${x.t}`).join('\n') : 'No tengo nada guardado sobre ti todavía.';
        return i.reply({ content: txt.slice(0, 1900), ...eph });
      }
      case 'olvidame':
        await mem.forget('users', i.user.id);
        return i.reply({ content: 'Listo, borré lo que recordaba de ti.', ...eph });
      case 'imagen': {
        await i.deferReply();
        const img = await tools.genImage(i.options.getString('prompt'));
        if (!img) return i.editReply('No pude generar la imagen ahora.');
        return i.editReply({ files: [new AttachmentBuilder(img.buf, { name: `imagen.${img.ext}` })] });
      }
      case 'voz': {
        await i.deferReply();
        const audio = await tools.tts(i.options.getString('texto'));
        return i.editReply({ files: [new AttachmentBuilder(audio, { name: 'qint.mp3' })] });
      }
      case 'estado': {
        if (!cfg.ownerIds.includes(i.user.id)) return i.reply({ content: 'Solo el dueño puede usar esto.', ...eph });
        const p = {};
        const cx = i.options.getString('conexion'); if (cx) p.status = cx;
        const tx = i.options.getString('texto'); if (tx !== null) p.custom = tx;
        await brain.applyPresence(p, true);
        return i.reply({ content: 'Estado actualizado.', ...eph });
      }
    }
  } catch (e) {
    console.error('[comando]', e.message);
    const msg = 'Algo falló, intenta de nuevo.';
    if (i.deferred || i.replied) i.editReply(msg).catch(() => {}); else i.reply({ content: msg, ...eph }).catch(() => {});
  }
});

client.on(Events.Error, e => console.error('[client]', e.message));
process.on('unhandledRejection', e => console.error('[unhandled]', e?.message || e));
process.on('SIGTERM', async () => { await mem.flush().catch(() => {}); process.exit(0); });   // Render avisa antes de reiniciar

client.login(cfg.token).catch(e => { console.error('[login]', e.message); process.exit(1); });

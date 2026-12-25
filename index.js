const http = require('http');
const { Client, GatewayIntentBits, Partials, Events, MessageFlags, AttachmentBuilder } = require('discord.js');
const cfg = require('./config');
const mem = require('./memory');
const brain = require('./brain');
const tools = require('./tools');
const archive = require('./archive');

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
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.DirectMessageReactions,
  ],
  partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User],
});
brain.init(client);

const commands = [
  { name: 'ping', description: 'Latencia del bot' },
  { name: 'memoria', description: 'Mira qué recuerda el bot sobre ti' },
  { name: 'actividad', description: 'Mira qué actividad y estado tuyo puede ver el bot' },
  { name: 'imagen', description: 'Genera una imagen con IA', options: [{ type: 3, name: 'prompt', description: 'Qué quieres ver', required: true }] },
  { name: 'voz', description: 'Convierte un texto en audio', options: [{ type: 3, name: 'texto', description: 'Texto a decir', required: true }] },
  { name: 'recordatorios', description: 'Mira o cancela tus recordatorios y mensajes programados', options: [{ type: 4, name: 'cancelar', description: 'Número del recordatorio a cancelar', min_value: 1 }] },
  {
    name: 'estado', description: 'Cambia el estado del bot (solo dueño)',
    options: [
      { type: 3, name: 'conexion', description: 'online / idle / dnd / invisible', choices: ['online', 'idle', 'dnd', 'invisible'].map(v => ({ name: v, value: v })) },
      { type: 3, name: 'texto', description: 'Estado personalizado (vacío = quitar)' },
    ],
  },
  { name: 'olvidar', description: 'Borra lo que el bot recuerda de una persona (solo dueño)', options: [{ type: 6, name: 'usuario', description: 'Persona', required: true }] },
];

client.once(Events.ClientReady, async c => {
  console.log(`[discord] conectado como ${c.user.tag}`);
  setTimeout(() => c.guilds.cache.forEach(g => console.log(`[presencias] ${g.name}: ${g.presences.cache.size} presencias en caché de ${g.memberCount} miembros`)), 10000);
  await brain.restorePresence().catch(e => console.warn('[presencia]', e.message));
  setInterval(() => brain.checkJobs().catch(e => console.warn('[tareas]', e.message)), 5000);
  const purge = () => mem.purge(cfg.archive.retentionDays).catch(() => {});
  setTimeout(purge, 60000); setInterval(purge, 12 * 3600e3);
  await c.application.commands.set(commands).catch(e => console.warn('[comandos]', e.message));
  (function mood(first) {
    setTimeout(async () => {
      const dado = Math.random();
      if (first || dado < cfg.moodChance) { try { await brain.moodTick(); } catch (e) { console.warn('[ánimo]', e.message); } }
      else console.log(`[ánimo] dado ${dado.toFixed(2)} >= ${cfg.moodChance}: no cambia esta vez`);
      mood(false);
    }, (first ? rand(1, 3) : rand(cfg.moodMin, cfg.moodMax)) * 60000);
  })(true);
});

client.on(Events.MessageCreate, m => brain.onMessage(m).catch(e => console.error('[msg]', e.message)));
client.on(Events.MessageReactionAdd, (r, u) => brain.onReaction(r, u).catch(() => {}));
client.on(Events.PresenceUpdate, (o, n) => brain.onPresence(o, n));
client.on(Events.MessageUpdate, (o, n) => brain.onUpdate(o, n).catch(() => {}));

client.on(Events.InteractionCreate, async i => {
  if (!i.isChatInputCommand()) return;
  const eph = { flags: MessageFlags.Ephemeral };
  try {
    switch (i.commandName) {
      case 'ping':
        return i.reply({ content: `pong ${Math.round(client.ws.ping)}ms`, ...eph });
      case 'actividad': {
        if (!i.guild) return i.reply({ content: 'Úsalo dentro de un servidor.', ...eph });
        const p = await brain.seeUser(i.guild, i.user.id);
        const lines = [
          `Conexión: ${p.status ? `${p.status}${p.device ? ` (en ${p.device})` : ''}` : 'no la veo'}`,
          `Actividades: ${p.acts.length ? p.acts.join(' | ') : 'ninguna'}`,
          `Estado personalizado: ${p.custom || 'ninguno'}`,
          `(Presencias que tengo: ${p.cached} de ${p.members} miembros; ${p.online} online, ${p.withAct} con alguna actividad visible)`,
        ];
        if (!p.status) lines.push('', 'No veo tu presencia. Revisa: 1) que no estés en invisible; 2) en Ajustes de usuario → Privacidad de actividad, que esté activado compartir tu actividad detectada y mostrarla como estado; 3) para Spotify: Ajustes → Conexiones → Spotify → mostrar Spotify como tu estado.');
        return i.reply({ content: lines.join('\n'), ...eph });
      }
      case 'memoria': {
        const f = await mem.facts('users', i.user.id, 40);
        const s = await mem.summary(i.user.id);
        const txt = [s ? `Resumen: ${s}` : '', f.length ? f.map(y => `• ${y.t}`).join('\n') : ''].filter(Boolean).join('\n\n') || 'No tengo nada guardado sobre ti todavía.';
        return i.reply({ content: txt.slice(0, 1900), ...eph });
      }
      case 'recordatorios': {
        const n = i.options.getInteger('cancelar');
        if (n) return i.reply({ content: (await brain.cancelJob(i.user.id, n)) ? `Cancelé el recordatorio ${n}.` : 'No encontré ese número.', ...eph });
        const js = await brain.userJobs(i.user.id);
        const fmtT = t => new Date(t).toLocaleString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
        return i.reply({ content: js.length ? js.map((j, k) => `${k + 1}. ${fmtT(j.due)} (Lima): ${j.text.slice(0, 80)}`).join('\n') : 'No tienes recordatorios pendientes.', ...eph });
      }
      case 'olvidar': {
        if (!cfg.ownerIds.includes(i.user.id)) return i.reply({ content: 'Solo el dueño puede usar esto.', ...eph });
        await mem.forgetAll(i.options.getUser('usuario').id);
        return i.reply({ content: 'Listo, borré lo que recordaba de esa persona.', ...eph });
      }
      case 'imagen': {
        await i.deferReply();
        const img = await tools.genImage(i.options.getString('prompt'));
        if (!img) return i.editReply('No pude generar la imagen ahora.');
        return i.editReply({ files: [new AttachmentBuilder(img.buf, { name: `imagen.${img.ext}` })] });
      }
      case 'voz': {
        await i.deferReply();
        const a = await tools.tts(i.options.getString('texto'));
        return i.editReply({ files: [new AttachmentBuilder(a.buf, { name: `qint.${a.ext}` })] });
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
process.on('SIGTERM', async () => { await archive.flush().catch(() => {}); await mem.flush().catch(() => {}); process.exit(0); });   // Render avisa antes de reiniciar

client.login(cfg.token).catch(e => { console.error('[login]', e.message); process.exit(1); });

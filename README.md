# Qint — bot de Discord con IA (100% gratis, todo desde el navegador)

Stack: **Discord** + **GitHub** (código y keepalive) + **Render** (hosting free) + **Gemini** (IA, con fallbacks a Groq y OpenRouter) + **Firebase Firestore** (memoria).

```
index.js          arranque, comandos slash, servidor web, ánimo aleatorio
brain.js          cuándo responde, contexto, acciones (mensajes, reacciones, voz, imagen, MD...)
ai.js             Gemini -> Groq -> OpenRouter con cooldowns y límite de concurrencia
memory.js         Firebase (memoria por persona, por servidor y MDs)
tools.js          voz, imágenes, memes, leer enlaces, búsqueda
personalidad.txt  TODA la personalidad (edítalo cuando quieras)
.github/workflows/keepalive.yml   ping cada 10 min a Render
```

---

## Paso 1 — GitHub (repositorio **público**)
1. github.com → **New repository** → nombre `qint-bot` → **Public** → Create.
2. **Add file → Upload files** y arrastra todos los archivos de esta carpeta (menos `node_modules`).
3. El workflow va en una carpeta oculta. Si no se subió, créalo con **Add file → Create new file**, escribe como nombre `.github/workflows/keepalive.yml` y pega su contenido.

> Debe ser público: en repos privados, un ping cada 10 min gasta más de las 2000 min/mes gratis de Actions. Tus claves **no** se suben, van en Render.

## Paso 2 — Discord
1. discord.com/developers/applications → **New Application** → ponle Qint.
2. **Bot** → **Reset Token** → copia el token (`DISCORD_TOKEN`).
3. En esa misma página activa los 3 **Privileged Gateway Intents**: *Presence*, *Server Members* y *Message Content*.
4. Invitar al server (cambia `TU_ID` por el *Application ID* de "General Information"):
   `https://discord.com/oauth2/authorize?client_id=TU_ID&scope=bot+applications.commands&permissions=379968`
5. Tu ID de usuario (`OWNER_IDS`): Discord → Ajustes → Avanzado → Modo desarrollador, luego clic derecho a tu perfil → *Copiar ID*.

## Paso 3 — IA
- **Gemini** (principal): aistudio.google.com/apikey → *Create API key* (sin tarjeta) → `GEMINI_API_KEYS`.
- **Groq** (fallback, opcional pero recomendado): console.groq.com → API Keys → `GROQ_API_KEY`.
- **OpenRouter** (fallback 2, opcional): openrouter.ai/keys → `OPENROUTER_API_KEY`.

Si Gemini da error o se llena su cuota, el bot pasa solo al siguiente. Los nombres de modelos cambian con el tiempo: si alguno deja de funcionar, cámbialo en `GEMINI_MODELS` / `GROQ_MODEL` / `OPENROUTER_MODEL` desde Render, sin tocar código.

## Paso 4 — Firebase (memoria)
1. console.firebase.google.com → **Add project** (puedes desactivar Analytics).
2. **Build → Firestore Database → Create database** (modo producción, cualquier región).
3. ⚙️ **Project settings → Service accounts → Generate new private key** → se baja un `.json`.
4. Abre ese `.json`, copia **todo** su contenido y pégalo en `FIREBASE_SERVICE_ACCOUNT` (Render).

Plan Spark gratis: 20.000 escrituras/día y 50.000 lecturas/día. El bot guarda en lotes cada 20 s para no gastarlas.

## Paso 5 — Render
1. render.com → **New → Web Service** → conecta tu repo `qint-bot`.
2. Runtime **Node**, Build Command `npm install`, Start Command `node index.js`, Instance Type **Free**.
3. **Environment**: agrega `DISCORD_TOKEN`, `OWNER_IDS`, `GEMINI_API_KEYS`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `FIREBASE_SERVICE_ACCOUNT` (el resto de variables están en `.env.example`).
4. **Create Web Service**. Cuando diga *Live*, copia su URL (`https://qint-xxxx.onrender.com`).

## Paso 6 — Que no se duerma ni se pase del límite
1. En GitHub: **Settings → Secrets and variables → Actions → New repository secret** → nombre `RENDER_URL`, valor la URL de Render (sin `/` al final).
2. **Actions → keepalive → Run workflow** para probarlo.

Doble protección: GitHub hace ping cada 10 min y el propio bot se hace ping cada 8-11 min (con `RENDER_EXTERNAL_URL`, que Render pone solo). Un servicio 24/7 usa ~744 h/mes y Render free da 750 h: alcanza para **un** servicio. Si tienes otros servicios free en la misma cuenta, las horas se suman.

---

## Cómo se usa
- En servidores responde si escribes **qint / quint / quala / qinty / quin** (mayúsculas o minúsculas), lo mencionas o respondes a un mensaje suyo. Además, si acaba de hablar, a veces sigue la charla sin que lo llamen (`CHIME_CHANCE`).
- En MD responde siempre.
- Comandos: `/ping` `/memoria` `/olvidame` `/imagen` `/voz` `/estado` (solo dueño).
- Cambiar personalidad: edita `personalidad.txt` en GitHub → Render redepliega solo.

## Límites reales (para que no te sorprendan)
- **Grupos de MD**: Discord **no permite bots en grupos de mensajes directos**. Para chatear con varios amigos en privado usa un servidor pequeño.
- **Biografía / "Acerca de mí"**: la API de Discord no se la da a los bots. Sí ve usuario, apodo, estado de conexión, estado personalizado y actividades (juegos, Spotify, etc.).
- **MD por iniciativa**: solo a quien se lo pide, y solo si esa persona comparte servidor con el bot y tiene los MDs abiertos (Ajustes del servidor → Privacidad → "Permitir mensajes directos"). Los recordatorios ("escríbeme en 30 min", hasta 24 h) se guardan en Firebase y sobreviven reinicios.
- **GIFs**: ve el primer fotograma. Imágenes, videos cortos (hasta ~10 MB) y notas de voz sí los analiza (solo con Gemini).
- **Voz**: usa el TTS gratuito de Google Translate (sin key). Es no oficial; si algún día falla, lo cambiamos. El TTS oficial de Google Cloud pide tarjeta, por eso no se usó. Sale como archivo .mp3, no como nota de voz nativa.
- **Imágenes con IA**: intenta Gemini (depende de que tu cuota gratis lo incluya) y si no, usa Pollinations.
- **Búsqueda web**: DuckDuckGo sin key; a veces bloquea servidores y devuelve vacío.
- **Render free** se duerme tras 15 min sin tráfico y tarda ~1 min en despertar si pasa; por eso el keepalive. GitHub desactiva workflows programados si el repo está 60 días sin actividad (haz un commit pequeño de vez en cuando).
- **Privacidad**: en el plan gratis de Gemini, Google puede usar lo enviado para mejorar sus productos. Avisa a tu comunidad.
- Discord limita los intents privilegiados a bots en menos de 100 servidores sin verificación.

## Archivo, privacidad y permisos (v2)
- **Archivo:** el bot guarda en Firebase, por canal y por hora, los mensajes que lee, lo que escribe, las reacciones, y una descripción de las imágenes, videos, audios, páginas y videos de YouTube que vio (más una miniatura de las imágenes). Se borra solo pasados `LOG_RETENTION_DAYS` días. Si no quieres guardarlo, pon `ARCHIVE_ENABLED=false`.
  Avisa a tu comunidad de que se guardan los mensajes y ten un canal para que pidan borrar sus datos (`/olvidar` lo ejecuta el dueño).
- **Dueño (`OWNER_IDS`):** puede usar `/estado` y `/olvidar`, y el bot no le aplica los límites ni permisos de etiquetar o escribir en otros canales.
- **Etiquetar y escribir en otros canales:** solo se etiqueta a gente si quien lo pide tiene el permiso *Gestionar mensajes* (moderadores) o es el dueño. Solo escribe en canales que quien lo pide también puede ver. Nunca usa @everyone/@here. Los MDs a otra persona están limitados a 3 por hora y siempre dicen quién los pidió.
- **Recordatorios:** hasta 1 año, máx. 20 pendientes por persona, guardados en Firebase. `/recordatorios` los muestra y cancela.
- **YouTube:** lo ve Gemini directamente (videos públicos; la cuota gratis de video es limitada).

## GIFs (Giphy, gratis)
1. developers.giphy.com → crea cuenta → **Create an API Key** → elige **API** (no SDK) → ponle nombre.
2. Copia la clave y agrégala en Render → Environment como `GIPHY_API_KEY`.
Límite de la clave gratis: 100 consultas por hora (el bot se frena solo en 80). Tenor cerró su API en junio de 2026, por eso se usa Giphy.
Sin la clave, el bot simplemente no usa GIFs.

## Actividades y estado de la gente
Ve conexión, actividades (juegos, Spotify, etc.) y estado personalizado de quien comparte servidor con él. Usa `/actividad` para comprobar qué ve de ti. Depende de que la persona tenga activada su privacidad de actividad en Discord.

/* ==========================================================================
   background.js — menú contextual, atajos, insignia del icono, cola y tiempo automático.
   Insignia: número de pendientes del Inbox (azul), «↑N» envíos en cola
   (naranja), «!» sin configurar o token no válido, «×» sin conexión,
   «?» una web pregunta si ese rato cuenta (tiempo automático).
   ========================================================================== */
'use strict';

const COLORS = { ok: '#89b4fa', queue: '#fab387', error: '#f38ba8', idle: '#6c7086' };

/* ---------- Insignia ---------- */
async function refreshBadge() {
  const queue = await Panel.getQueue();
  let text = '', color = COLORS.ok, title = 'Panel: enviar al Inbox o al Baúl';
  try {
    if (queue.length) await Panel.flush();
    const left = (await Panel.getQueue()).length;
    const st = await Panel.status();
    if (left) { text = `↑${left}`; color = COLORS.queue; title = `${left} envío(s) en cola`; }
    else { text = st.pending ? String(st.pending > 99 ? '99+' : st.pending) : ''; title = `Panel conectado · ${st.pending} pendiente(s) en el Inbox`; }
    if (pregunta) { text = '?'; color = COLORS.queue; title = `¿Cuento este rato en ${pregunta.host}? Abre la extensión para responder`; }
  } catch (err) {
    const left = (await Panel.getQueue()).length;
    if (err.kind === 'config' || err.kind === 'auth') { text = '!'; color = COLORS.idle; title = err.message; }
    else { text = left ? `↑${left}` : '×'; color = left ? COLORS.queue : COLORS.error; title = 'Sin conexión con el Panel' + (left ? ` · ${left} envío(s) en cola` : ''); }
  }
  await browser.browserAction.setBadgeText({ text });
  await browser.browserAction.setBadgeBackgroundColor({ color });
  await browser.browserAction.setTitle({ title });
}

/* ---------- Abrir el popup en una pestaña concreta y con datos ---------- */
async function openWith(pending) {
  await browser.storage.local.set({ pending: { ...pending, at: Date.now() } });
  try { await browser.browserAction.openPopup(); } catch { /* sin gesto del usuario: se verá al abrirlo */ }
}

/* ---------- Menú contextual: solo «Guardar en el Baúl» (2.13) ----------
   Un único elemento, así Firefox lo pone directamente en el menú (sin submenú de la extensión). Sobre un enlace
   guarda el enlace; en cualquier otro sitio (página, selección, imagen, vídeo), la página. */
function createMenus() {
  browser.contextMenus.removeAll().then(() => {
    browser.contextMenus.create({ id: 'vault', title: 'Guardar en el Baúl', contexts: ['page', 'link', 'selection', 'image', 'video', 'audio', 'frame'] });
  });
}

/* ---------- Avisos del sistema ---------- */
function notify(title, message) {
  browser.notifications.create({ type: 'basic', iconUrl: browser.runtime.getURL('icons/icon.svg'), title, message }).catch(() => {});
}

browser.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'vault') return;
  const page = { url: tab?.url || '', title: tab?.title || '' };
  openWith({ tab: 'vault', url: info.linkUrl || page.url, page });
});

browser.commands.onCommand.addListener(async (cmd) => {
  if (cmd === 'open-agenda') return openWith({ tab: 'cal' });
  if (cmd !== 'open-vault') return;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  openWith({ tab: 'vault', url: tab?.url || '', page: { url: tab?.url || '', title: tab?.title || '' } });
});

/* ---------- Mensajes del popup y las opciones ---------- */
browser.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'refresh') { latido(); return refreshBadge(); }  // se acaba de guardar la configuración
  // youtube.js: vídeo visto de un canal del Baúl (sin conexión va a la cola) y vistos de un canal
  if (msg?.type === 'yt-visto') {
    const { video_id, channel, title } = msg;
    return Panel.send('ytvisto', { video_id, channel, title })
      .then((r) => (r.sent ? r.data : { tracked: false, queued: true }))
      .catch(() => null);
  }
  if (msg?.type === 'yt-canal') {
    return Panel.request('/api/ext/youtube/canal?channel=' + encodeURIComponent(msg.channel)).catch(() => null);
  }
  // Tiempo automático (2.13): el vídeo que se reproduce, la respuesta a «¿cuento este rato?» y el estado del popup
  if (msg?.type === 'yt-reproduciendo') { videoEnMarcha(msg); return; }
  if (msg?.type === 'tiempo-respuesta') return responder(msg.si, !!msg.siempre, sender?.tab?.id);
  if (msg?.type === 'tiempo-estado') return Promise.resolve(estadoTiempo());
});

/* ---------- Content scripts solo donde hay permiso (S-4, 2.9) ----------
   Sin permisos de host fijos: el acceso al Panel (pantalla de acceso) y a YouTube se registra aquí, para el origen
   que se autorizó en las opciones. El fondo es persistente: los registros duran lo que dura Firefox abierto. */
let registered = [];
let syncing = Promise.resolve();
function syncContentScripts() {
  syncing = syncing.then(async () => {
    for (const r of registered) { try { await r.unregister(); } catch {} }
    registered = [];
    if (!browser.contentScripts?.register) return;
    const { baseUrl, token } = await Panel.getConfig();
    const { autoLogin = true } = await browser.storage.local.get('autoLogin');
    const panel = Panel.hostPattern(baseUrl);
    if (panel && token && autoLogin && await Panel.hasHost(panel)) {
      registered.push(await browser.contentScripts.register({
        matches: [panel.replace(/\/\*$/, '/login*')], js: [{ file: 'lib/panel.js' }, { file: 'autologin.js' }], runAt: 'document_idle',
      }));
    }
    if (await Panel.hasHost(Panel.YOUTUBE)) {
      registered.push(await browser.contentScripts.register({
        matches: [Panel.YOUTUBE], js: [{ file: 'youtube.js' }], css: [{ file: 'youtube.css' }], runAt: 'document_idle',
      }));
    }
  }).catch(() => {});
  return syncing;
}
browser.permissions?.onAdded?.addListener(() => { syncContentScripts(); refreshBadge(); });
browser.permissions?.onRemoved?.addListener(() => { syncContentScripts(); refreshBadge(); });
browser.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && ['baseUrl', 'token', 'autoLogin'].some((k) => k in changes)) syncContentScripts();
});

/* ---------- Latido (2.11): el Panel sabe que la extensión sigue viva y por dónde entra ---------- */
function latido() { return Panel.heartbeat().catch(() => null); }  // sin configurar o sin conexión: ya lo dice la insignia

/* ---------- Reintentos y estado periódicos ---------- */
browser.alarms.create('refresh', { periodInMinutes: 1 });
browser.alarms.create('latido', { periodInMinutes: 30 });
browser.alarms.onAlarm.addListener((a) => { if (a.name === 'refresh') refreshBadge(); else if (a.name === 'latido') latido(); });
browser.runtime.onStartup?.addListener(refreshBadge);
browser.runtime.onInstalled.addListener(async (details) => {
  createMenus();
  // 2.9: la contraseña del Panel ya no se guarda (se entra con el token); la de versiones anteriores se borra
  await browser.storage.local.remove('loginPassword');
  refreshBadge();
  if (details.reason === 'install' || details.reason === 'update') {
    const { baseUrl, token } = await Panel.getConfig();
    // Sin token, o sin el permiso para la dirección del Panel (al pasar a la 2.9 hay que darlo una vez): opciones
    if (!token || !(await Panel.hasHost(Panel.hostPattern(baseUrl)))) browser.runtime.openOptionsPage();
    // 2.13: el tiempo automático necesita ver la pestaña activa; se ofrece una vez en las opciones
    else if (!(await tienePestanas()) && !(await browser.storage.local.get('tiempoOfrecido')).tiempoOfrecido) {
      await browser.storage.local.set({ tiempoOfrecido: true });
      browser.tabs.create({ url: browser.runtime.getURL('options.html#tiempo') }).catch(() => browser.runtime.openOptionsPage());
    }
  }
});
self.addEventListener?.('online', refreshBadge);

/* ==========================================================================
   Tiempo automático (2.13). Cada minuto: si se está reproduciendo un vídeo (youtube.js) o la pestaña activa de la
   ventana con el foco es de algo que cuenta (lib/tiempo.js) y hay alguien delante (idle), se manda un pulso al
   Panel (/api/tiempo-auto/pulso), que decide el paso de rutina, suma el rato y lo marca al llegar a su duración.
   Una web «preguntar» (la de la universidad, o una que nombra una asignatura) no cuenta hasta que se dice que sí:
   la pregunta sale dentro de la página (si hay permiso para esa web), en el popup y con «?» en la insignia.
   Lo que no cuenta no sale de aquí. Sin conexión, los pulsos esperan en una cola corta con su hora.
   ========================================================================== */
const TICK_MS = 60000;
const PREGUNTA_VALE_MS = 30 * 60000;  // una respuesta vale mientras se siga en esa web sin parar más de esto
const COLA_TIEMPO_MAX = 240;
let reglas = null, reglasAt = 0;
let yt = null;                 // { at, title, channel, channelName, video }
const canales = new Map();     // canal → { tracked, at }
const respuestas = new Map();  // «pestaña|web» → { si, visto }
let pregunta = null;           // { tabId, host, clase, etiqueta, title, asignatura_id, at }
let ahora = null;              // último pulso contado: lo enseña el popup
let racha = null;              // { clase, etiqueta, desde, visto, activa }: lo que se cuenta sin cortes (el aviso sale al empezar)
let contadorAt = 0;            // el último pulso dijo que el contador del Panel ya mide este rato
const RACHA_CORTE_MS = 150000; // más de esto sin contar = otra racha (y otro aviso)

async function tienePestanas() {
  try { return await browser.permissions.contains({ permissions: ['tabs'] }); } catch { return false; }
}

async function cargarReglas() {
  if (reglas && Date.now() - reglasAt < 10 * 60000) return reglas;
  try {
    reglas = await Panel.request('/api/tiempo-auto/reglas');
    reglasAt = Date.now();
    await browser.storage.local.set({ tiempoReglas: reglas });
  } catch {
    reglas = reglas || (await browser.storage.local.get('tiempoReglas')).tiempoReglas || null;
  }
  return reglas;
}

async function canalEnBaul(channel) {
  if (!channel) return false;
  const c = canales.get(channel);
  if (c && Date.now() - c.at < 3600000) return c.tracked;
  let tracked = false;
  try { tracked = !!(await Panel.request('/api/ext/youtube/canal?channel=' + encodeURIComponent(channel)))?.tracked; } catch { tracked = c?.tracked || false; }
  canales.set(channel, { tracked, at: Date.now() });
  return tracked;
}

function videoEnMarcha(msg) {
  yt = { at: Date.now(), title: String(msg.title || ''), channel: String(msg.channel || ''), channelName: String(msg.channelName || ''), video: msg.video_id };
  vistazo().catch(() => {});  // un vídeo que cuenta avisa al empezar a reproducirse
}

function esDelPanel(url) {
  const h = Tiempo.host(url);
  return !!h && panelHosts.has(h);
}
let panelHosts = new Set();
async function cargarPanelHosts() {
  const { baseUrl = '', panelUrls = [] } = await browser.storage.local.get(['baseUrl', 'panelUrls']);
  panelHosts = new Set([baseUrl, ...panelUrls].map((u) => Tiempo.host(Panel.normalizeUrl(u))).filter(Boolean));
}

async function activo(segundos) {
  if (!browser.idle?.queryState) return true;
  try { return (await browser.idle.queryState(segundos)) === 'active'; } catch { return true; }
}

async function pulso(body) {
  const cola = (await browser.storage.local.get('tiempoCola')).tiempoCola || [];
  const item = { ...body, at: Date.now() / 1000 };
  let r = null;
  try {
    r = await Panel.request('/api/tiempo-auto/pulso', { method: 'POST', body: item });
  } catch (err) {
    if (err.retryable) await browser.storage.local.set({ tiempoCola: [...cola, item].slice(-COLA_TIEMPO_MAX) });
    return null;
  }
  if (cola.length) {  // ha vuelto la conexión: lo de la cola, con su hora
    await browser.storage.local.set({ tiempoCola: [] });
    for (const it of cola) await Panel.request('/api/tiempo-auto/pulso', { method: 'POST', body: it }).catch(() => null);
  }
  if (r?.clase) ahora = { ...r, at: Date.now() };
  if (r?.motivo === 'contador') contadorAt = Date.now();
  if (r?.clase && r.motivo !== 'contador') empieza(r.clase, r.etiqueta, '', r.paso);  // aceptado (lo solapado no suma, pero cuenta)
  if (r?.completado) notify(`Hecho solo: ${r.completado.titulo}`, `${r.completado.minutos} min. Lo que sigas sumando cuenta como extra.`);
  return r;
}

function estadoTiempo() {
  const now = Date.now();
  const r = racha?.activa && now - racha.visto < RACHA_CORTE_MS ? racha : null;
  let a = racha?.activa !== false && ahora && now - ahora.at < RACHA_CORTE_MS ? ahora : null;  // se ha ido: ya no
  // Recién entrado (aún sin el pulso del minuto): ya se cuenta, el reloj sale desde el principio de la racha
  if (!a && r) a = { clase: r.clase, etiqueta: r.etiqueta, at: r.visto };
  if (a) a = { ...a, desde: r && r.clase === a.clase ? r.desde : a.at };
  return { pregunta: pregunta ? { host: pregunta.host, etiqueta: pregunta.etiqueta } : null, ahora: a };
}

/* ---------- Aviso al empezar a contar ----------
   Una notificación del sistema la primera vez que algo cuenta (al entrar en la página, sin esperar al pulso del
   minuto) y otra solo si cambia lo que se cuenta o se para más de RACHA_CORTE_MS. Se apaga en las opciones. */
const etiquetaDe = (clase) => String(reglas?.clases?.[clase]?.etiqueta || clase || '');
async function empieza(clase, etiqueta, donde = '', paso = null) {
  if (!clase) return;
  const now = Date.now();
  if (racha && racha.clase === clase && now - racha.visto < RACHA_CORTE_MS) { racha.visto = now; racha.activa = true; return; }
  racha = { clase, etiqueta: etiqueta || etiquetaDe(clase), desde: now, visto: now, activa: true };
  const { tiempoAviso = true } = await browser.storage.local.get('tiempoAviso');
  if (!tiempoAviso) return;
  const que = racha.etiqueta.toLowerCase();
  const msg = paso ? `Este rato suma a «${paso.titulo}» (${paso.minutos} de ${paso.objetivo} min).`
    : `Este rato${donde ? ` en ${donde}` : ''} cuenta para tus rutinas. Abre la extensión para ver el reloj.`;
  browser.notifications.create('tiempo-contando', { type: 'basic', iconUrl: browser.runtime.getURL('icons/icon.svg'), title: `Contando ${que}`, message: msg }).catch(() => {});
}

// Lo de delante ya no cuenta: el popup deja de decir «Contando» (la racha sigue, así volver enseguida no avisa otra vez)
function parar() {
  if (racha) racha.activa = false;
  ahora = null;
}

// ¿Lo que hay delante cuenta? La misma decisión que tickTiempo, pero sin mandar nada: solo para avisar al entrar
async function vistazo() {
  const { tiempoAuto = true } = await browser.storage.local.get('tiempoAuto');
  if (!tiempoAuto || Date.now() - contadorAt < RACHA_CORTE_MS) return;
  const r = await cargarReglas();
  if (!r?.activo) return;
  let clase = null, donde = '';
  if (yt && Date.now() - yt.at < 75000) {
    const c = Tiempo.clasificar(r, { url: 'https://www.youtube.com/watch', title: `${yt.title} ${yt.channelName}` }, { video: true });
    if (c) clase = c.clase;
    else if (r.youtube && r.youtube_baul && await canalEnBaul(yt.channel)) clase = r.youtube_baul;
    donde = 'YouTube';
  }
  if (!clase && await tienePestanas()) {
    let win = null;
    try { win = await browser.windows.getLastFocused({ populate: true }); } catch { return; }
    const tab = win?.focused ? win.tabs?.find((t) => t.active) : null;
    if (!win?.focused) return;  // Firefox detrás: no se sabe qué se mira (el pulso tampoco cuenta)
    if (!tab?.url || !/^https?:/i.test(tab.url) || esDelPanel(tab.url)) return parar();
    if (/(^|\.)youtube\.com$/.test(Tiempo.host(tab.url)) && await Panel.hasHost(Panel.YOUTUBE)) return;  // lo avisa youtube.js
    const c = Tiempo.clasificar(r, tab);
    if (!c || (c.modo === 'preguntar' && !respuestas.get(clave(tab.id, c.host))?.si)) return parar();
    clase = c.clase;
    donde = c.host;
  }
  if (clase && await activo(180)) empieza(clase, etiquetaDe(clase), donde);
}
let vistazoTimer = null;
function vistazoPronto() {  // tras un cambio de pestaña: un respiro, así pasar de largo por una página no avisa
  clearTimeout(vistazoTimer);
  vistazoTimer = setTimeout(() => { vistazo().catch(() => {}); }, 2500);
}
browser.tabs.onActivated?.addListener(vistazoPronto);
browser.tabs.onUpdated?.addListener((id, info, tab) => { if (tab?.active && (info.url || info.status === 'complete')) vistazoPronto(); });
browser.windows.onFocusChanged?.addListener(vistazoPronto);

const clave = (tabId, host) => `${tabId}|${host}`;

async function preguntar(tab, c) {
  // «estudio de GP»: en minúscula aquí, así el popup y la página la ponen tal cual
  const etiqueta = String(reglas?.clases?.[c.clase]?.etiqueta || c.clase).toLowerCase() + (c.codigo ? ` de ${c.codigo}` : '');
  const nueva = !pregunta || pregunta.tabId !== tab.id || pregunta.host !== c.host || pregunta.etiqueta !== etiqueta;
  pregunta = { tabId: tab.id, host: c.host, clase: c.clase, etiqueta, title: tab.title || '', url: tab.url, asignatura_id: c.asignatura_id || null, at: Date.now() };
  if (!nueva) return;
  parar();  // mientras pregunta, no cuenta
  refreshBadge();
  // Dentro de la página, si hay permiso para esa web (las de la universidad se piden en las opciones)
  try {
    if (await browser.permissions.contains({ origins: [`*://${new URL(tab.url).hostname}/*`] })) {
      await browser.tabs.executeScript(tab.id, { file: 'pregunta.js' });
      await browser.tabs.sendMessage(tab.id, { type: 'tiempo-pregunta', etiqueta, host: c.host });
    }
  } catch { /* página interna, sin permiso: queda el popup y la insignia */ }
}

async function responder(si, siempre = false, tabId = null) {
  const p = pregunta;
  if (!p || (tabId != null && tabId !== p.tabId)) return estadoTiempo();
  respuestas.set(clave(p.tabId, p.host), { si, visto: Date.now() });
  pregunta = null;
  refreshBadge();
  if (si) await pulso({ fuente: 'web', clase: p.clase, texto: p.title, url: p.url, asignatura_id: p.asignatura_id, segundos: Math.min(120, Math.max(30, Math.round((Date.now() - p.at) / 1000) + 60)) });
  if (siempre) {  // «no volver a preguntar en esta web»: se guarda en el Panel (Ajustes → Tiempo automático)
    try {
      const { ajustes } = await Panel.request('/api/tiempo-auto/ajustes');
      const webs = (ajustes.webs || []).filter((w) => w.host !== p.host);
      await Panel.request('/api/tiempo-auto/ajustes', { method: 'PUT', body: { webs: [...webs, { host: p.host, clase: p.clase, modo: si ? 'siempre' : 'nunca' }] } });
      reglasAt = 0;
    } catch { /* sin conexión: se volverá a preguntar */ }
  }
  return estadoTiempo();
}

async function tickTiempo() {
  const { tiempoAuto = true } = await browser.storage.local.get('tiempoAuto');
  if (!tiempoAuto) { pregunta = null; return; }
  const r = await cargarReglas();
  if (!r?.activo) return;

  // 1. Un vídeo reproduciéndose a la vista (youtube.js avisa cada 30 s): por su título o canal, o canal del Baúl
  if (yt && Date.now() - yt.at < 75000) {
    const c = Tiempo.clasificar(r, { url: 'https://www.youtube.com/watch', title: `${yt.title} ${yt.channelName}` }, { video: true });
    if (c) return pulso({ fuente: 'web', clase: c.clase, texto: yt.title, asignatura_id: c.asignatura_id || null });
    if (r.youtube && r.youtube_baul && await canalEnBaul(yt.channel)) return pulso({ fuente: 'youtube_baul', texto: yt.title });
  }

  // 2. La pestaña activa de la ventana con el foco (necesita el permiso «tabs»: se da en las opciones)
  if (!(await tienePestanas())) return;
  let win = null;
  try { win = await browser.windows.getLastFocused({ populate: true }); } catch { return; }
  const tab = win?.focused ? win.tabs?.find((t) => t.active) : null;
  if (!tab?.url || !/^https?:/i.test(tab.url) || esDelPanel(tab.url)) { if (pregunta && (!tab || tab.id !== pregunta.tabId)) { pregunta = null; refreshBadge(); } return; }
  if (/(^|\.)youtube\.com$/.test(Tiempo.host(tab.url)) && await Panel.hasHost(Panel.YOUTUBE)) return;  // ya lo ve youtube.js
  const c = Tiempo.clasificar(r, tab);
  if (pregunta && (pregunta.tabId !== tab.id || pregunta.host !== c?.host)) { pregunta = null; refreshBadge(); }
  if (!c || !(await activo(c.modo === 'preguntar' ? 300 : 180))) return;
  if (c.modo === 'preguntar') {
    const k = clave(tab.id, c.host), resp = respuestas.get(k);
    if (resp && Date.now() - resp.visto > PREGUNTA_VALE_MS) respuestas.delete(k);
    const vale = respuestas.get(k);
    if (!vale) return preguntar(tab, c);
    vale.visto = Date.now();
    if (!vale.si) return;
  }
  return pulso({ fuente: 'web', clase: c.clase, texto: tab.title || '', url: c.clase === 'estudio' ? tab.url : undefined, asignatura_id: c.asignatura_id || null });
}
browser.tabs.onRemoved?.addListener((id) => {
  for (const k of [...respuestas.keys()]) if (k.startsWith(id + '|')) respuestas.delete(k);
  if (pregunta?.tabId === id) { pregunta = null; refreshBadge(); }
});
browser.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && ('baseUrl' in changes || 'panelUrls' in changes)) cargarPanelHosts();
});
cargarPanelHosts();
setInterval(() => { tickTiempo().catch(() => {}); }, TICK_MS);  // el fondo es persistente: un minuto exacto
createMenus();
refreshBadge();
syncContentScripts();
latido();

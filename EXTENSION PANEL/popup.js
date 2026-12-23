/* ==========================================================================
   popup.js — enviar al Inbox (texto o selección, enlace de la página, tipo,
   categoría y prioridad) o guardar en el Baúl. Si no hay conexión, lo deja
   en la cola (lib/panel.js) y el fondo lo envía en cuanto vuelve.
   ========================================================================== */
'use strict';

const $ = (id) => document.getElementById(id);
let page = { url: '', title: '' };
let itemType = 'tarea';
let items = [];          // tareas e ideas del Panel (para elegir el padre de un paso)
const TABS = ['vault', 'inbox', 'cal'];   // la primera es el Baúl
const PREFIX_RE = /^\s*[tireg]\s*:/i;

/* ---------- Mensajes ---------- */
function showResult(type, text, iconName) {
  const el = $('result');
  el.dataset.type = type;
  const ic = type === 'ok' && !iconName ? Mov.tick() : Dom.icon(iconName || { ok: 'check', warn: 'cloud-upload', error: 'circle-alert' }[type]);
  el.replaceChildren(ic, Dom.h('span', {}, text));
  // el mismo aviso otra vez: se reinicia la entrada para que se note que es nuevo
  if (!el.hidden) { el.hidden = true; void el.offsetWidth; }
  el.hidden = false;
}
function setStatus(state, text) {
  if ($('status').dataset.state !== state) Mov.pop($('status').querySelector('.dot'), 0.4);  // el punto cambia: bote corto
  $('status').dataset.state = state;
  $('statusText').textContent = text;
}

/* ---------- Pestañas (patrón ARIA: flechas para cambiar) ---------- */
let tabShown = false;
function selectTab(name, focus = false) {
  for (const t of TABS) {
    const on = t === name;
    const tab = $('tab-' + t);
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    const pane = $('panel-' + t), was = !pane.hidden;
    pane.hidden = !on;
    if (on && !was && tabShown) Mov.enter(pane);   // al abrir el popup no: solo al cambiar de pestaña
    if (on && focus) tab.focus();
  }
  tabShown = true;
  $('result').hidden = true;
  browser.storage.local.set({ lastTab: name });
  const first = name === 'inbox' ? $('content') : name === 'cal' ? $('calText') : ($('vaultUrl').value ? $('saveVault') : $('vaultUrl'));
  if (!focus) first.focus();
  if (name === 'cal') loadAgenda({ entrance: true });
}
document.querySelector('.tabs').addEventListener('click', (e) => {
  const t = e.target.closest('[role=tab]');
  if (t) selectTab(t.id.replace('tab-', ''));
});
document.querySelector('.tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  const cur = TABS.findIndex((t) => $('tab-' + t).getAttribute('aria-selected') === 'true');
  selectTab(TABS[(cur + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length], true);
});

/* ---------- Tipo (tarea / idea) ---------- */
function setType(t) {
  itemType = t;
  document.querySelectorAll('button[data-type]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.type === t)));
  fillParents();
}

/* ---------- Paso de… (elegir el elemento padre: solo de primer nivel y del mismo tipo) ---------- */
function fillParents() {
  const want = itemType === 'nota' ? 'idea' : itemType;
  const sel = $('parent'), keep = sel.value;
  const list = items.filter((i) => !i.parent_id && !i.done && i.type === want);
  sel.replaceChildren(Object.assign(document.createElement('option'), { value: '', textContent: 'Ninguno: elemento nuevo' }),
    ...list.map((i) => Object.assign(document.createElement('option'), { value: String(i.id), textContent: (i.text.split('\n')[0] || '').slice(0, 70) + (i.origin === 'nota' && i.note_title ? ` · ${i.note_title}` : '') })));
  sel.value = list.some((i) => String(i.id) === keep) ? keep : '';
  syncParent();
}
function syncParent() { syncMore(); }
// «Más opciones» cerrado enseña lo elegido: prioridad, categoría, dónde y de qué es paso
function syncMore() {
  const prio = { alta: 'Alta', media: 'Media', baja: 'Baja' }[getPriority()];
  const where = $('whereInbox');
  const parent = $('parent').value ? `Paso de ${$('parent').selectedOptions[0].textContent}` : '';
  const parts = [prio, $('inboxCategory').value.trim(), where.value && where.value !== 'puntual' ? where.selectedOptions[0]?.textContent : '', parent].filter(Boolean);
  $('moreSum').textContent = parts.length ? '· ' + parts.join(' · ') : '';
}
$('parent').addEventListener('change', syncParent);
$('inboxCategory').addEventListener('input', syncMore);
$('whereInbox').addEventListener('change', syncMore);
$('moreInbox').addEventListener('toggle', () => browser.storage.local.set({ moreOpen: $('moreInbox').open }));
document.querySelectorAll('button[data-type]').forEach((b) => b.addEventListener('click', () => {
  setType(b.dataset.type);
  browser.storage.local.set({ lastType: b.dataset.type });
}));

/* ---------- Baúl: clasificación AUTOMÁTICA (lib/classify.js); el selector queda plegado y se cambia con un clic ---------- */
let vaultState = '';
let stateTouched = false;       // si la has cambiado tú, la detección no la pisa
let detectToken = 0;
function setVaultState(v) {
  vaultState = v;
  document.querySelectorAll('#vaultState button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.state === v)));
}
$('vaultState').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  stateTouched = true;
  setVaultState(b.dataset.state);
  setBadge($('detectedBadge'), { '': 'Normal', later: 'Ver más tarde', seen: 'Visto' }[b.dataset.state]);
  $('detectedReason').textContent = 'Elegido por ti';
  $('detected').dataset.kind = b.dataset.state === 'later' ? 'later' : b.dataset.state === 'seen' ? 'seen' : 'normal';
});
$('detectedChange').addEventListener('click', () => {
  const open = $('vaultState').hidden;
  Mov.toggle($('vaultState'), open);
  $('detectedChange').setAttribute('aria-expanded', String(open));
  $('detectedChange').textContent = open ? 'Ocultar' : 'Cambiar';
});

// Progreso del vídeo que se está viendo en la pestaña (mismo criterio que youtube.js: tiempo reproducido frente al umbral)
async function videoProgress() {
  try {
    const [r] = await browser.tabs.executeScript({ code: `/*panel-progress*/(() => { const v = document.querySelector('video.html5-main-video, video'); return v && isFinite(v.duration) ? { played: v.currentTime, duration: v.duration } : null; })()` });
    return r && typeof r.played === 'number' ? r : null;
  } catch { return null; }
}
async function detectVault() {
  const token = ++detectToken;
  const url = $('vaultUrl').value.trim();
  let exists = null, prog = null;
  const id = Classify.youtubeId(url);
  if (id) {
    try { exists = (await Panel.request('/api/ext/youtube/video?id=' + id)).exists; } catch { exists = null; }
    if (url === page.url) prog = await videoProgress();
  }
  if (token !== detectToken || stateTouched) return;
  const { ytPct = 50 } = await browser.storage.local.get('ytPct');
  const d = Classify.detect({ url, exists, played: prog?.played ?? null, duration: prog?.duration ?? null, threshold: Math.min(100, Math.max(10, Number(ytPct) || 50)) });
  setVaultState(d.save);
  $('detected').dataset.kind = d.state;
  $('detected').dataset.certain = String(d.certain);
  setBadge($('detectedBadge'), d.label);
  $('detectedReason').textContent = d.certain ? d.reason : `${d.reason}. Puedes cambiarlo.`;
  $('detectedReason').title = $('detectedReason').textContent;
}

/* ---------- Baúl: categoría AUTOMÁTICA (la deduce el Panel: GET /api/ext/categoria) ----------
   El campo se escribe directamente: la detección lo rellena mientras no lo toques. El botón de al lado es un extra:
   despliega las categorías del Baúl para elegir una en un clic. */
let catTouched = false;         // si la has escrito o elegido tú, la detección no la pisa
let catToken = 0;
function setBadge(el, text) {
  if (el.textContent === text) return;
  el.textContent = text;
  Mov.swap(el);
}
// La detección escribe en el campo (con un fundido si cambia) y explica debajo de dónde sale
function showCategory(cat, reason, certain, kind = 'normal') {
  const input = $('vaultCategory');
  if (!catTouched && input.value !== cat) { input.value = cat; Mov.swap(input); }
  input.placeholder = 'Sin categoría (irá a General)';
  $('catReason').textContent = reason;
  $('catReason').title = reason;
  $('catDetected').dataset.certain = String(certain);
  $('catDetected').dataset.kind = kind;
  syncChips('vault');
}
function setCatPicker(open) {
  Mov.toggle($('catPicker'), open);
  $('catChange').setAttribute('aria-expanded', String(open));
  const label = open ? 'Ocultar las categorías' : 'Ver las categorías del Baúl';
  $('catChange').title = label;
  $('catChange').setAttribute('aria-label', label);
}
function catByHand() {
  catTouched = true;
  const v = $('vaultCategory').value.trim();
  $('catReason').textContent = v ? 'Elegida por ti' : 'Sin categoría: irá a General';
  $('catReason').title = '';
  $('catDetected').dataset.certain = 'true';
  $('catDetected').dataset.kind = v ? 'mine' : 'normal';
}
async function detectCategory() {
  const token = ++catToken;
  const url = $('vaultUrl').value.trim();
  if (catTouched) return;
  if (!Panel.isWebUrl(url)) { showCategory('', 'Pon un enlace y la busco', true); return; }
  $('vaultCategory').placeholder = 'Buscando…';
  $('catReason').textContent = '';
  const owner = url === page.url ? await ytOwner() : { handle: '', name: '' };
  const q = new URLSearchParams({ url, title: url === page.url ? page.title || '' : '', channel: owner.handle, channel_name: owner.name });
  let r;
  try { r = await Panel.request('/api/ext/categoria?' + q); } catch {
    if (token !== catToken || catTouched) return;
    const { lastVaultCat = '' } = await browser.storage.local.get('lastVaultCat');
    showCategory(lastVaultCat, 'Sin conexión: la última que usaste', false);
    return;
  }
  if (token !== catToken || catTouched) return;
  if (r.categories) { fillDatalist('vaultCats', r.categories); chipSets.vault.extra = r.categories; }
  renderChips('vault');
  if (r.category) {
    showCategory(r.category, r.reason, !!r.certain, r.certain ? 'channel' : 'normal');
  } else {
    showCategory('', 'Sin pistas: escríbela (si no, irá a General)', false);
    setCatPicker(true);  // sin propuesta, las categorías se despliegan solas
  }
}
$('catChange').addEventListener('click', () => setCatPicker($('catPicker').hidden));
$('vaultCategory').addEventListener('input', catByHand);

/* ---------- YouTube: canal del vídeo de la pestaña (enlace y nombre); lo usan el aviso del canal y la categoría ---------- */
let ownerPromise = null;
function ytOwner() {
  if (!/^https?:\/\/(www\.)?youtube\.com\/watch\?/i.test(page.url)) return Promise.resolve({ handle: '', name: '' });
  ownerPromise ||= browser.tabs.executeScript({ code: `/*panel-owner*/(() => { const a = document.querySelector('ytd-watch-metadata ytd-video-owner-renderer a[href*="/@"], ytd-watch-metadata ytd-video-owner-renderer a[href*="/channel/"], #owner a[href*="/@"], #owner a[href*="/channel/"]'); const n = document.querySelector('ytd-watch-metadata #channel-name a, #owner #channel-name a, #owner ytd-channel-name a'); return { handle: a ? decodeURIComponent(a.getAttribute('href')).split('?')[0] : '', name: n ? n.textContent.trim() : '' }; })()` })
    .then(([r]) => (r && typeof r === 'object' ? { handle: String(r.handle || ''), name: String(r.name || '') } : { handle: '', name: '' }))
    .catch(() => ({ handle: '', name: '' }));
  return ownerPromise;
}

/* ---------- YouTube: ¿el canal de este vídeo está en el Baúl? ---------- */
let ytChannel = '';
async function checkYoutube() {
  const { handle } = await ytOwner();
  if (!handle) return;
  ytChannel = handle;
  try {
    const r = await Panel.request('/api/ext/youtube/canal?channel=' + encodeURIComponent(handle));
    Mov.toggle($('ytCard'), true);
    $('ytCard').dataset.state = r.tracked ? 'on' : 'off';
    $('ytText').textContent = r.tracked ? 'Canal en el Baúl: sus vídeos se marcan solos como vistos.' : `El canal ${handle.replace(/^\//, '')} no está en el Baúl.`;
    $('ytAdd').hidden = r.tracked;
  } catch { /* sin conexión: sin aviso */ }
}
$('ytAdd').addEventListener('click', async () => {
  $('ytAdd').disabled = true;
  try {
    await Panel.send('vault', { url: 'https://www.youtube.com' + ytChannel, category: $('vaultCategory').value.trim() || 'General', watch_later: false });
    $('ytCard').dataset.state = 'on';
    Mov.pop($('ytCard').querySelector('.icon'));
    $('ytText').textContent = 'Canal añadido al Baúl: sus vídeos se marcarán solos como vistos.';
    $('ytAdd').hidden = true;
  } catch (err) {
    if (err.kind === 'duplicate') { $('ytAdd').hidden = true; $('ytText').textContent = 'Ese canal ya estaba en el Baúl.'; }
    else showResult('error', err.message);
  }
  $('ytAdd').disabled = false;
});

/* ---------- Prioridad (radio en un clic; flechas para moverse) ---------- */
const prioButtons = () => [...document.querySelectorAll('#priority [role=radio]')];
const getPriority = () => document.querySelector('#priority [aria-checked="true"]')?.dataset.prio || '';
function setPriority(p, focus = false) {
  for (const b of prioButtons()) {
    const on = b.dataset.prio === p;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  }
  syncMore();
}
$('priority').addEventListener('click', (e) => { const b = e.target.closest('[role=radio]'); if (b) setPriority(b.dataset.prio); });
$('priority').addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const keys = prioButtons().map((b) => b.dataset.prio);
  setPriority(keys[(keys.indexOf(getPriority()) + step + keys.length) % keys.length], true);
});

/* ---------- Categorías en un clic: las últimas usadas y luego las del Panel ---------- */
const CHIPS_MAX = 6;
const chipSets = { inbox: { input: 'inboxCategory', box: 'inboxChips', key: 'recentInboxCats', extra: [] },
                   vault: { input: 'vaultCategory', box: 'vaultChips', key: 'recentVaultCats', extra: [], max: 14 } };
async function renderChips(kind) {
  const set = chipSets[kind];
  const recent = (await browser.storage.local.get(set.key))[set.key] || [];
  const seen = new Set();
  const values = [...recent, ...set.extra].filter((v) => v && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase())).slice(0, set.max || CHIPS_MAX);
  const box = $(set.box);
  box.replaceChildren(...values.map((v) => Object.assign(document.createElement('button'), { type: 'button', className: 'chip', textContent: v, title: v })));
  box.hidden = !values.length;
  syncChips(kind);
}
function syncChips(kind) {
  const v = $(chipSets[kind].input).value.trim().toLowerCase();
  $(chipSets[kind].box).querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c.textContent.toLowerCase() === v)));
}
async function rememberCategory(kind, value) {
  if (!value) return;
  const key = chipSets[kind].key;
  const recent = (await browser.storage.local.get(key))[key] || [];
  await browser.storage.local.set({ [key]: [value, ...recent.filter((v) => v.toLowerCase() !== value.toLowerCase())].slice(0, CHIPS_MAX) });
}
for (const kind of Object.keys(chipSets)) {
  const { input, box } = chipSets[kind];
  $(input).addEventListener('input', () => syncChips(kind));
  $(box).addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    $(input).value = c.getAttribute('aria-pressed') === 'true' ? '' : c.textContent;
    syncChips(kind);
    if (kind === 'vault') catByHand();
  });
}

/* ---------- Tiempo automático (background.js): lo que se cuenta ahora o la pregunta de una web dudosa ----------
   Contando: solo «Contando X» y, al lado, el reloj (lib/esfera.js, la esfera del pomodoro del Panel): lo contado hoy
   de su paso frente a su objetivo o, sin paso, lo que va de esta racha. Entre pulsos (uno por minuto) el reloj
   sigue solo con la hora del fondo; si pasan 90 s sin pulso, se queda quieto (en pausa). */
let tiempoAhora = null, esfera = null;
const TIEMPO_HUECO_S = 90;
function leerReloj() {
  const a = tiempoAhora;
  if (!a) return null;
  const pasado = (Date.now() - a.at) / 1000;
  const run = pasado > TIEMPO_HUECO_S ? 'paused' : 'running';
  const extra = Math.max(0, Math.min(pasado, TIEMPO_HUECO_S));
  const p = a.paso;
  if (p) {
    const total = (p.objetivo || 0) * 60;
    const seg = (typeof p.segundos === 'number' ? p.segundos : (p.minutos || 0) * 60) + extra;
    return { seg, total, run, etiqueta: p.hecho || seg >= total ? 'hecho' : `de ${p.objetivo} min` };
  }
  return { seg: Math.max(0, (a.at - (a.desde || a.at)) / 1000) + extra, total: 0, run, etiqueta: 'esta racha' };
}
async function showTiempo() {
  let st = null;
  try { st = await browser.runtime.sendMessage({ type: 'tiempo-estado' }); } catch { st = null; }
  const el = $('tiempo');
  if (!st || typeof st !== 'object' || (!st.pregunta && !st.ahora)) { el.hidden = true; return; }
  if (st.pregunta) {
    el.dataset.state = 'pregunta';
    $('tiempoText').textContent = `¿Cuento este rato en ${st.pregunta.host} como ${st.pregunta.etiqueta}?`;
    $('tiempoText').removeAttribute('title');
    $('tiempoAcc').hidden = false;
    $('tiempoReloj').hidden = true;
    tiempoAhora = null;
  } else {
    const a = st.ahora;
    el.dataset.state = 'ok';
    tiempoAhora = a;
    const que = String(a.etiqueta || a.clase || '').toLowerCase();
    const para = a.paso ? `Para «${a.paso.titulo}»` : 'Sin paso de rutina: va a Rendimiento';
    $('tiempoText').replaceChildren(
      Dom.h('span', { className: 'tiempo-que' }, Dom.h('span', { className: 'tiempo-dot', 'aria-hidden': 'true' }), Dom.h('span', { className: 'ellipsis' }, 'Contando ', Dom.h('strong', {}, que))),
      Dom.h('span', { className: 'tiempo-para' }, para));
    $('tiempoText').title = para;
    $('tiempoAcc').hidden = true;
    $('tiempoReloj').hidden = false;
    const r = leerReloj();
    if (!esfera) esfera = Esfera.mount($('tiempoReloj'), leerReloj);
    esfera.estado(r.run);
  }
  const was = el.hidden;
  el.hidden = false;
  if (was && el.dataset.state === 'pregunta') Mov.enter(el);
}
for (const [id, si] of [['tiempoSi', true], ['tiempoNo', false]]) {
  $(id).addEventListener('click', async () => {
    await browser.runtime.sendMessage({ type: 'tiempo-respuesta', si }).catch(() => null);
    showTiempo();
  });
}

/* ---------- Datos iniciales ---------- */
async function currentPage() {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    return { url: tab?.url || '', title: tab?.title || '', favIconUrl: tab?.favIconUrl || '' };
  } catch { return { url: '', title: '' }; }
}
function showPage() {
  let host = '';
  try { host = new URL(page.url).hostname.replace(/^www\./, ''); } catch {}
  $('pageTitle').textContent = page.title || page.url;
  $('pageTitle').title = page.url;
  $('pageHost').textContent = host;
  if (/^(https?:|data:image\/)/i.test(page.favIconUrl || '')) {
    const img = Object.assign(document.createElement('img'), { className: 'favicon', alt: '', width: 16, height: 16, src: page.favIconUrl });
    img.addEventListener('error', () => { img.remove(); $('pageIconFallback').hidden = false; });
    $('pageIconFallback').hidden = true;
    $('pageIconFallback').before(img);
  }
}
async function pageSelection() {
  try {
    const [sel] = await browser.tabs.executeScript({ code: 'window.getSelection ? String(window.getSelection()) : ""' });
    return (sel || '').trim();
  } catch { return ''; } // páginas internas del navegador
}
function fillDatalist(id, values) {
  const dl = $(id);
  dl.replaceChildren(...values.map((v) => Object.assign(document.createElement('option'), { value: v })));
}

/* ---------- Dónde va: contexto, asignatura o proyecto (como en el Panel; la última elección por defecto) ---------- */
const CTX_KEY = 'lastWhere';
let lastWhere = 'puntual';
function whereOptions(d) {
  const opt = (v, l) => Dom.h('option', { value: v }, l);
  return [
    opt('puntual', 'Puntual'),
    Dom.h('optgroup', { label: 'Universidad' }, opt('universidad', 'Universidad (sin asignatura)'),
      (d?.asignaturas || []).map((a) => opt(`a:${a.id}`, `${a.codigo} · ${a.nombre}`))),
    Dom.h('optgroup', { label: 'Proyectos' }, opt('proyectos', 'Proyectos (sin proyecto)'),
      (d?.proyectos || []).filter((p) => p.estado !== 'terminado').map((p) => opt(`p:${p.id}`, p.nombre))),
  ];
}
function fillWhere(d) {
  document.querySelectorAll('[data-where]').forEach((sel) => {
    sel.replaceChildren(...whereOptions(d));
    sel.value = [...sel.options].some((o) => o.value === lastWhere) ? lastWhere : 'puntual';
  });
}
function wherePatch(sel) {
  const v = sel.value || 'puntual';
  if (v.startsWith('a:')) return { asignatura_id: Number(v.slice(2)) };
  if (v.startsWith('p:')) return { proyecto_id: Number(v.slice(2)) };
  return { contexto: v };
}
document.querySelectorAll('[data-where]').forEach((sel) => sel.addEventListener('change', () => {
  lastWhere = sel.value;
  browser.storage.local.set({ [CTX_KEY]: lastWhere });
  document.querySelectorAll('[data-where]').forEach((o) => { if (o !== sel) o.value = sel.value; });
}));

async function loadStatus() {
  const queue = (await Panel.getQueue()).length;
  try {
    const st = await Panel.status();
    fillDatalist('inboxCats', st.inbox_categories || []);
    chipSets.inbox.extra = st.inbox_categories || [];
    renderChips('inbox');
    const pend = st.pending === 1 ? '1 pendiente' : `${st.pending} pendientes`;
    setStatus(queue ? 'queue' : 'ok', `Conectado · ${pend} en el Inbox` + (queue ? ` · ${queue} en cola` : ''));
    Panel.request('/api/resources/categories').then((d) => {
      fillDatalist('vaultCats', d.categories || []);
      chipSets.vault.extra = d.categories || [];
      renderChips('vault');
    }).catch(() => {});
    if (queue) browser.runtime.sendMessage({ type: 'refresh' }).catch(() => {}); // que el fondo vacíe la cola
    Panel.request('/api/items').then((d) => { items = d.items || []; fillParents(); }).catch(() => {});
    Panel.request('/api/contextos').then((d) => { fillWhere(d); browser.storage.local.set({ ctxCache: { asignaturas: d.asignaturas, proyectos: d.proyectos } }); }).catch(() => {});
  } catch (err) {
    if (err.kind === 'config') {
      setStatus('idle', err.permission ? 'Falta el permiso' : 'Sin configurar');
      if (err.permission) $('setupText').textContent = 'Falta el permiso para la dirección del Panel (desde la 2.9 se da una vez).';
      $('setup').hidden = false;
      return;
    }
    if (err.kind === 'auth') { setStatus('error', 'Token no válido'); $('setup').hidden = false; return; }
    setStatus(queue ? 'queue' : 'error', 'Sin conexión' + (queue ? ` · ${queue} en cola` : ': se guardará en la cola'));
  }
}

async function init() {
  const store = await browser.storage.local.get(['pending', 'lastTab', 'lastType', 'includeLink', 'lastVaultCat', CTX_KEY, 'ctxCache', 'moreOpen']);
  $('moreInbox').open = !!store.moreOpen;
  lastWhere = store[CTX_KEY] || 'puntual';
  fillWhere(store.ctxCache);  // sin conexión vale la última lista conocida
  let pending = store.pending && Date.now() - store.pending.at < 60_000 ? store.pending : null;
  if (store.pending) await browser.storage.local.remove('pending');
  page = pending?.page?.url ? pending.page : await currentPage();
  if (pending?.tab === 'cal') pending.page = page;
  const selection = pending ? '' : await pageSelection();

  // Inbox
  $('content').value = pending?.text ?? selection;
  const web = Panel.isWebUrl(page.url);
  $('includeLink').closest('label').hidden = !web;
  $('includeLink').checked = store.includeLink !== false;
  showPage();
  setType(['nota', 'rutina'].includes(store.lastType) ? store.lastType : 'tarea');

  // Baúl
  const url = pending?.url || (web ? page.url : '');
  $('vaultUrl').value = url;
  updateKind();
  renderChips('inbox');
  renderChips('vault');

  // Se abre siempre en el Baúl (salvo que lo pida el menú contextual o haya texto seleccionado: eso es del Inbox)
  selectTab(pending?.tab || (selection ? 'inbox' : 'vault'));
  detectVault();
  detectCategory();
  loadStatus();
  checkYoutube();
  showTiempo();
  setInterval(showTiempo, 15000);  // con el popup abierto: el pulso de cada minuto pone el reloj al día
}

function updateKind() {
  const u = $('vaultUrl').value.trim();
  $('kind').textContent = Panel.isWebUrl(u) ? Panel.detectType(u).label : '';
  $('kind').hidden = !Panel.isWebUrl(u);
}
$('vaultUrl').addEventListener('input', () => { updateKind(); clearTimeout(detectTimer); detectTimer = setTimeout(() => { detectVault(); detectCategory(); }, 400); });
let detectTimer = null;
$('includeLink').addEventListener('change', (e) => browser.storage.local.set({ includeLink: e.target.checked }));

/* ---------- Enviar ---------- */
async function submit(kind) {
  const tab = kind;
  const btn = kind === 'inbox' ? $('saveInbox') : $('saveVault');
  let body;
  if (kind === 'inbox') {
    const content = Panel.composeInbox($('content').value, page, $('includeLink').checked && !$('includeLink').closest('label').hidden);
    if (!content) { showResult('error', 'Escribe algo o selecciona texto en la página'); $('content').focus(); Mov.shake($('content')); return; }
    const parent = Number($('parent').value) || null;
    const where = parent ? {} : wherePatch($('whereInbox'));   // un paso va con su elemento
    if (!parent && PREFIX_RE.test(content)) { kind = 'capture'; body = { text: content, ...where }; }   // t: i: r: e: como en el Panel
    else body = { text: content, type: itemType === 'nota' ? 'idea' : itemType, priority: getPriority() || null, category: $('inboxCategory').value.trim() || null, parent_id: parent, ...where };
  } else {
    const url = $('vaultUrl').value.trim();
    if (!Panel.isWebUrl(url)) { showResult('error', 'El enlace debe empezar por http:// o https://'); $('vaultUrl').focus(); Mov.shake($('vaultUrl')); return; }
    const category = $('vaultCategory').value.trim() || 'General';
    body = { url, category, watch_later: vaultState === 'later', watched: vaultState === 'seen', ...wherePatch($('whereVault')) };
    browser.storage.local.set({ lastVaultCat: $('vaultCategory').value.trim() });
  }
  btn.disabled = true;
  try {
    const r = await Panel.send(kind, body);
    if (kind !== 'capture') rememberCategory(kind, kind === 'inbox' ? body.category : $('vaultCategory').value.trim());
    if (r.sent && r.data?.status === 'error') {  // p. ej. una @mención que no existe: no se ha guardado nada
      showResult('error', r.data.message || 'No se ha guardado');
      btn.disabled = false;
      return;
    }
    if (r.sent) {
      Mov.done(btn, tab === 'inbox' ? 'Enviado' : 'Guardado');
      showResult('ok', kind === 'capture' ? (r.data?.message || 'Guardado') : tab === 'inbox' ? (body.parent_id ? 'Añadido como paso' : `Enviado al Inbox como ${itemType === 'tarea' ? 'tarea' : 'idea'}`) : `Guardado en el Baúl${vaultState === 'seen' ? ' como visto' : vaultState === 'later' ? ' para más tarde' : Classify.isChannel(body.url) ? ' como canal de YouTube' : ''}`);
      setTimeout(() => window.close(), 900);
    } else {
      showResult('warn', `Sin conexión: guardado en la cola (${r.queued}). Se enviará solo cuando vuelva la conexión.`);
      setTimeout(() => window.close(), 2200);
    }
    browser.runtime.sendMessage({ type: 'refresh' }).catch(() => {});
  } catch (err) {
    if (err.kind === 'duplicate') showResult('warn', 'Ya estaba en el Baúl', 'check');
    else showResult('error', err.message);
    if (err.kind === 'auth' || err.kind === 'config') $('setup').hidden = false;
    btn.disabled = false;
  }
}
$('panel-inbox').addEventListener('submit', (e) => { e.preventDefault(); submit('inbox'); });
$('panel-vault').addEventListener('submit', (e) => { e.preventDefault(); submit('vault'); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    if ($('tab-cal').getAttribute('aria-selected') === 'true') return $('calForm').requestSubmit();
    submit($('tab-inbox').getAttribute('aria-selected') === 'true' ? 'inbox' : 'vault');
  }
});

/* ---------- Atajos de la cabecera ---------- */
const openOptions = () => { browser.runtime.openOptionsPage(); window.close(); };
$('openOptions').addEventListener('click', openOptions);
$('setupBtn').addEventListener('click', openOptions);
$('openPanel').addEventListener('click', async () => {
  const { baseUrl } = await Panel.getConfig();
  if (!baseUrl) return openOptions();
  browser.tabs.create({ url: baseUrl + '/inbox' });
  window.close();
});

/* ---------- Agenda: ver, crear, pasar a mañana y completar (app/calendar.py) ---------- */
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
let agenda = [];
const dayLabel = (iso) => {
  const d = new Date(iso + 'T00:00'), today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((d - today) / 86400000);
  return diff === 0 ? 'Hoy' : diff === 1 ? 'Mañana' : `${DIAS[d.getDay()]} ${d.getDate()}`;
};
let agendaKeys = null;   // lo que había en la última agenda pintada: lo nuevo entra subiendo
async function loadAgenda({ entrance = false } = {}) {
  const box = $('agenda');
  let data, offline = false;
  try {
    data = await Panel.request('/api/calendar/agenda?days=7');
    browser.storage.local.set({ agendaCache: data });
  } catch (err) {
    offline = true;
    data = (await browser.storage.local.get('agendaCache')).agendaCache;
    if (!data) { box.replaceChildren(Dom.h('p', { className: 'hint' }, err.kind === 'config' ? 'Configura la extensión para ver la agenda.' : 'Sin conexión y sin agenda guardada.')); return; }
  }
  agenda = data.entries;
  const by = {};
  agenda.forEach((e) => (by[e.start.slice(0, 10)] ||= []).push(e));
  box.replaceChildren();
  if (offline) box.append(Dom.h('p', { className: 'hint' }, 'Sin conexión: la última agenda guardada (solo lectura).'));
  if (!agenda.length) { box.append(Dom.h('p', { className: 'hint' }, 'Nada en los próximos 7 días.')); return; }
  for (const day of Object.keys(by).sort()) {
    const h = Object.assign(document.createElement('h3'), { className: 'agenda-day', textContent: dayLabel(day) });
    const ul = document.createElement('ul');
    ul.className = 'agenda-list';
    for (const e of by[day].sort((a, b) => (b.all_day - a.all_day) || a.start.localeCompare(b.start))) {
      const li = document.createElement('li');
      li.className = 'agenda-row' + (e.done ? ' is-done' : '');
      li.dataset.kind = e.kind;
      li.dataset.type = e.type;
      const check = e.kind !== 'event' && !offline
        ? Dom.h('button', { type: 'button', className: 'check', dataset: { act: 'done' }, 'aria-pressed': String(Boolean(e.done)), 'aria-label': e.done ? 'Desmarcar' : 'Completar' }, Dom.icon(e.done ? 'circle-check' : 'circle'))
        : Dom.h('span', { className: 'dot', 'aria-hidden': 'true' });
      const move = (e.kind === 'event' || e.kind === 'task') && !offline
        ? Dom.h('button', { type: 'button', className: 'btn btn-ghost btn-icon', dataset: { act: 'later' }, 'aria-label': 'Pasar a mañana', title: 'Pasar a mañana' }, Dom.icon('arrow-right'))
        : null;
      li.append(check, Dom.h('span', { className: 'agenda-time' }, e.all_day ? 'Todo el día' : e.start.slice(11, 16)),
        Dom.h('span', { className: 'agenda-title' }, Dom.h('span', { className: 'agenda-strike' }, e.title)), move || '');
      li.dataset.key = e.key;
      ul.append(li);
    }
    box.append(h, ul);
  }
  // Al abrir la pestaña, en cascada (tope de 12); al repintar, solo lo que no estaba
  const rows = [...box.querySelectorAll('.agenda-row')];
  if (entrance || !agendaKeys) Mov.stagger(rows);
  else rows.filter((r) => !agendaKeys.has(r.dataset.key)).forEach((r) => Mov.enter(r));
  agendaKeys = new Set(rows.map((r) => r.dataset.key));
}

// Completar sin repintar: el ✓ entra, la casilla deja un halo y el tachado corre (como en el Panel)
function markDone(li, e) {
  e.done = !e.done;
  li.classList.toggle('is-done', e.done);
  li.classList.toggle('is-just-done', e.done && !Mov.reduce());
  const b = li.querySelector('[data-act="done"]');
  b.setAttribute('aria-pressed', String(e.done));
  b.setAttribute('aria-label', e.done ? 'Desmarcar' : 'Completar');
  b.replaceChildren(Dom.icon(e.done ? 'circle-check' : 'circle'));
  b.disabled = false;
  setTimeout(() => li.classList.remove('is-just-done'), 700);
}
$('agenda').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-act]');
  if (!b) return;
  const e = agenda.find((x) => x.key === b.closest('[data-key]').dataset.key);
  if (!e) return;
  b.disabled = true;
  const li = b.closest('.agenda-row');
  try {
    if (b.dataset.act === 'done') {
      if (e.kind === 'routine') await Panel.request(`/api/routines/${e.item_id}/check`, { method: 'POST', body: { day: e.day, done: !e.done } });
      else await Panel.request(`/api/items/${e.item_id}`, { method: 'PATCH', body: { done: !e.done } });
      markDone(li, e);
      return;
    } else {
      const next = (iso) => { const d = new Date(iso.slice(0, 10) + 'T00:00'); d.setDate(d.getDate() + 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
      if (e.kind === 'event') await Panel.request(`/api/calendar/events/${e.id}`, { method: 'PATCH', body: { start: next(e.start) + e.start.slice(10) } });
      else await Panel.request(`/api/items/${e.item_id}`, { method: 'PATCH', body: { due_date: next(e.start) } });
      showResult('ok', `«${e.title}» pasa a mañana`);
      await Mov.leave(li);   // sale hacia la derecha y cierra su hueco; al repintar reaparece en mañana
    }
  } catch (err) { showResult('error', err.message); }
  loadAgenda();
});

let previewTimer = null;
$('calText').addEventListener('input', () => {
  clearTimeout(previewTimer);
  const v = $('calText').value.trim();
  if (!v) { $('calPreview').textContent = ''; return; }
  previewTimer = setTimeout(async () => {
    try {
      const p = await Panel.request('/api/capture', { method: 'POST', body: { text: 'e: ' + v, dry_run: true } });
      $('calPreview').dataset.state = p.kind === 'evento' ? 'ok' : 'warn';
      $('calPreview').textContent = p.kind === 'evento' ? `${p.preview.title} · ${p.preview.when}` : `No entiendo la fecha (${p.reason}): irá al Inbox para revisarla`;
    } catch { $('calPreview').textContent = 'Sin conexión: se guardará en la cola sin vista previa'; $('calPreview').dataset.state = 'warn'; }
  }, 350);
});
$('calForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const v = $('calText').value.trim();
  if (!v) { $('calText').focus(); Mov.shake($('calText')); return; }
  $('calSave').disabled = true;
  try {
    const r = await Panel.send('capture', { text: 'e: ' + v });
    showResult(r.sent ? 'ok' : 'warn', r.sent ? (r.data?.message || 'Evento creado') : `Sin conexión: en la cola (${r.queued})`);
    $('calText').value = '';
    $('calPreview').textContent = '';
    loadAgenda();
  } catch (err) { showResult('error', err.message); }
  $('calSave').disabled = false;
});

document.querySelectorAll('.segmented').forEach(Mov.pill);
Mov.details($('moreParent'));
document.addEventListener('DOMContentLoaded', init);

/* =====================================================================
   Comidas: plan semanal (varios platos por comida), platos, compra,
   ingredientes y objetivos. Depende de ui.js; mover platos, en comidas-mover.js.
   ===================================================================== */
const API = '/comidas/api';
const $ = (id) => document.getElementById(id);

const DIAS = [
  { key: 'lunes', label: 'Lun', full: 'Lunes' }, { key: 'martes', label: 'Mar', full: 'Martes' },
  { key: 'miercoles', label: 'Mié', full: 'Miércoles' }, { key: 'jueves', label: 'Jue', full: 'Jueves' },
  { key: 'viernes', label: 'Vie', full: 'Viernes' }, { key: 'sabado', label: 'Sáb', full: 'Sábado' },
  { key: 'domingo', label: 'Dom', full: 'Domingo' },
];
// Franjas de los platos del catálogo (fijas) y comidas del día en el plan (las de la tabla
// `franjas`: desayuno, comida, merienda, cena, extras y las tuyas)
const PLATO_FRANJAS = [
  { key: 'desayuno', label: 'Desayuno', icon: 'coffee' }, { key: 'comida', label: 'Comida', icon: 'utensils-crossed' },
  { key: 'merienda', label: 'Merienda', icon: 'apple' }, { key: 'cena', label: 'Cena', icon: 'moon' },
];
const FRANJA_ICONS = { desayuno: 'coffee', comida: 'utensils-crossed', merienda: 'apple', cena: 'moon', extras: 'cookie' };
let FRANJAS = PLATO_FRANJAS.map(f => ({ ...f, catalogo: f.key }));
let FRANJA_LABEL = Object.fromEntries(PLATO_FRANJAS.map(f => [f.key, f.label]));
let allFranjas = [];
function setFranjas(list) {
  if (!list?.length) return;
  allFranjas = list;
  FRANJAS = list.filter(f => f.activa).map(f => ({ key: f.clave, label: f.nombre, icon: FRANJA_ICONS[f.clave] || 'clock', catalogo: f.catalogo || f.clave, fraccion: f.fraccion, hora: f.hora, dias: f.dias || null }));
  FRANJA_LABEL = { ...Object.fromEntries(PLATO_FRANJAS.map(f => [f.key, f.label])), ...Object.fromEntries(list.map(f => [f.clave, f.nombre])) };
}
const ROLES = [['primero', 'Primero', '1.º'], ['segundo', 'Segundo', '2.º'], ['guarnicion', 'Guarnición', 'Guarn.'], ['postre', 'Postre', 'Postre'], ['bebida', 'Bebida', 'Bebida'], ['unico', 'Plato único', 'Único']];
const ROL_CORTO = Object.fromEntries(ROLES.map(([k, , c]) => [k, c]));
const CAT_LABELS = { proteina: 'Proteína', verdura: 'Verdura', fruta: 'Fruta', cereal: 'Cereal', lacteo: 'Lácteo', grasa: 'Grasa', legumbre: 'Legumbre', General: 'General' };
const MACROS = [
  { key: 'kcal', label: 'Energía', unit: 'kcal' }, { key: 'proteinas', label: 'Proteína', unit: 'g' },
  { key: 'carbohidratos', label: 'Hidratos', unit: 'g' }, { key: 'grasas', label: 'Grasa', unit: 'g' },
  { key: 'azucares', label: 'Azúcares', unit: 'g', max: true }, { key: 'sal', label: 'Sal', unit: 'g', max: true },
];

let currentWeekMonday = getMonday(new Date());
let plannerMode = 4;
let selectedDia = todayKey();
let currentTab = 'plan';
let planVista = 'semana';
let planState = null;
let allMeals = [];
let allIngredients = [];
let mealFranjaFilter = '';
let ingCatFilter = '';
let ingOrden = { k: '', dir: 1 };
let ingOnlyIssues = false;
let assignTarget = null;
let profile = null;

/* ---------- Utilidades ---------- */
function getMonday(d) {
  d = new Date(d);
  const day = d.getDay();
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  d.setHours(0, 0, 0, 0);
  return d;
}
function fmtDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function todayKey() { return DIAS[(new Date().getDay() + 6) % 7].key; }
function isThisWeek() { return getMonday(new Date()).getTime() === currentWeekMonday.getTime(); }
const semana = () => fmtDate(currentWeekMonday);
// Sumando días de calendario y no milisegundos: la semana del cambio de hora no tiene 7 × 24 h
const masDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fechaDe = (dia) => masDias(currentWeekMonday, DIAS.findIndex(d => d.key === dia));
const mesCorto = (d) => d.toLocaleDateString('es-ES', { month: 'short' }).replace('.', '');
function rangoSemana(lunes) {  // «21–27 dic» o «28 dic – 3 ene»
  const fin = masDias(lunes, 6);
  return lunes.getMonth() === fin.getMonth() ? `${lunes.getDate()}–${fin.getDate()} ${mesCorto(fin)}` : `${lunes.getDate()} ${mesCorto(lunes)} – ${fin.getDate()} ${mesCorto(fin)}`;
}
// Lo que solo vale para este aparato (pestaña y vista del plan: el móvil y el ordenador no piden lo mismo)
const local = {
  get(k, d) { try { return localStorage.getItem(k) || d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento: solo esta visita */ } },
};
const num = (v, d = 0) => Number(v || 0).toLocaleString('es-ES', { maximumFractionDigits: d, minimumFractionDigits: 0 });
// ¿Está quitada esta franja ese día? (franjas.dias: null = todos los días)
const franjaOff = (franja, dia) => { const f = allFranjas.find(x => x.clave === franja); return !!(f?.dias && !f.dias.includes(dia)); };
async function setFranjaDia(franja, dia, on) {
  const f = allFranjas.find(x => x.clave === franja);
  if (!f) return;
  const now = f.dias || DIAS.map(d => d.key);
  const dias = on ? DIAS.map(d => d.key).filter(k => now.includes(k) || k === dia) : now.filter(k => k !== dia);
  await api(`${API}/franjas/${franja}`, { method: 'PATCH', body: { dias } });
  const nombre = FRANJA_LABEL[franja] || franja, diaTxt = DIAS.find(d => d.key === dia)?.full.toLowerCase();
  toast(on ? `${nombre} vuelve el ${diaTxt}` : `Sin ${nombre.toLowerCase()} el ${diaTxt}`, {
    type: 'info', action: { label: 'Deshacer', onClick: () => setFranjaDia(franja, dia, !on) } });
  await loadFranjas();
  loadPlan();
}
const franjasActivas = () => plannerMode === 4 ? FRANJAS : FRANJAS.filter(f => f.key === 'comida' || f.key === 'cena');
const conArticulo = (key) => ({ desayuno: 'al desayuno', comida: 'a la comida', merienda: 'a la merienda', cena: 'a la cena', extras: 'a los extras' }[key] || `a «${FRANJA_LABEL[key] || key}»`);

function thumbHtml(meal, cls = '') {
  const img = meal.image_url && meal.image_url.startsWith('/static/') ? meal.image_url : '';
  return img ? `<img class="thumb ${cls}" src="${escapeHtml(img)}" alt="" loading="lazy" decoding="async">`
             : `<span class="thumb thumb-icon ${cls}" data-franja="${meal.franja}">${icon(FRANJA_ICONS[meal.franja] || 'utensils-crossed')}</span>`;
}

function meterClass(pct, isMax) {
  if (isMax) return pct > 115 ? 'over' : pct > 100 ? 'warn' : 'ok';
  return pct > 115 ? 'over' : pct >= 85 ? 'ok' : pct >= 50 ? 'warn' : '';
}
function meterRow(m, value, target) {
  const pct = target ? Math.round(value / target * 100) : 0;
  return `<div class="meter-row">
    <span class="meter-label">${m.label}</span>
    <div class="meter ${meterClass(pct, m.max)}" role="progressbar" aria-label="${m.label}" aria-valuenow="${Math.round(value)}" aria-valuemin="0" aria-valuemax="${Math.round(target || 0)}"><span style="width:${Math.min(pct, 100)}%"></span></div>
    <span class="meter-value tabular"><b>${num(value, m.unit === 'g' && value < 10 ? 1 : 0)}</b> / ${num(target)} ${m.unit}</span>
  </div>`;
}

/* ---------- Pestañas, dirección y resumen de la cabecera ---------- */
const TABS = ['plan', 'platos', 'compra', 'ingredientes', 'objetivos'];
const tabBtn = (t) => document.querySelector(`[role=tab][data-tab="${t}"]`);
function switchTab(t, focus = false) {
  currentTab = t;
  document.querySelectorAll('[role=tab][data-tab]').forEach(b => {
    const on = b.dataset.tab === t;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  if (focus) tabBtn(t).focus();
  document.querySelectorAll('.tab-panel').forEach(p => { p.hidden = p.id !== 'tab-' + t; });
  document.querySelectorAll('[data-acc]').forEach(a => { a.hidden = a.dataset.acc !== t; });
  local.set('comidas_tab', t);
  syncUrl();
  paintSub();
  if (t === 'plan' && planState) renderPlan();
  if (t === 'compra') loadShoppingList();
  if (t === 'objetivos') { renderGoals(); loadBody(); loadFranjas(); }
}
document.querySelectorAll('[role=tab][data-tab]').forEach(b => {
  b.addEventListener('click', () => switchTab(b.dataset.tab));
  b.addEventListener('keydown', (e) => {
    const i = TABS.indexOf(b.dataset.tab);
    const j = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (j === undefined || e.altKey) return;
    e.preventDefault();
    switchTab(TABS[(j + TABS.length) % TABS.length], true);
  });
});
// La dirección dice dónde se está: recargar o guardarla vuelve al mismo sitio
function syncUrl() {
  const q = new URLSearchParams();
  if (currentTab !== 'plan') q.set('vista', currentTab);
  else if (planVista === 'dia') q.set('dia', fmtDate(fechaDe(selectedDia)));
  else if (!isThisWeek()) q.set('semana', semana());
  history.replaceState(null, '', q.toString() ? `?${q}` : location.pathname);
}
const plu = (n, uno, varios = uno + 's') => `${num(n)} ${n === 1 ? uno : varios}`;
let shopResumen = '';
function paintSub() {
  let txt = '';
  if (currentTab === 'plan' && planState) {
    if (planVista === 'dia') {
      const d = planState.dias[selectedDia], obj = planState.objetivo_dia.kcal;
      txt = d.total.kcal ? `${num(d.total.kcal)} de ${num(obj)} kcal el ${DIAS.find(x => x.key === selectedDia).full.toLowerCase()}` : 'Día sin planificar';
    } else {
      const n = DIAS.reduce((a, d) => a + Object.values(planState.dias[d.key].comidas).filter(c => c?.platos?.length).length, 0);
      const kcal = planState.media_diaria?.kcal, dias = planState.dias_planificados || 0;
      txt = n ? [kcal && `${num(kcal)} kcal al día`, plu(n, 'comida') + (dias < 7 ? ` en ${plu(dias, 'día')}` : '')].filter(Boolean).join(' · ') : 'Semana sin planificar';
    }
  } else if (currentTab === 'platos' && allMeals.length) {
    const fuera = allMeals.filter(m => m.fuera_generador).length, sin = allMeals.filter(m => !m.n_ingredientes).length;
    txt = [plu(allMeals.length, 'plato'), fuera && `${num(fuera)} fuera del generador`, sin && `${num(sin)} solo con el nombre`].filter(Boolean).join(' · ');
  } else if (currentTab === 'compra') txt = shopResumen;
  else if (currentTab === 'ingredientes' && allIngredients.length) {
    const mal = allIngredients.filter(i => !i.kcal_check.ok).length;
    txt = plu(allIngredients.length, 'ingrediente') + (mal ? ` · ${num(mal)} por revisar` : '');
  } else if (currentTab === 'objetivos' && profile?.targets) {
    const t = profile.targets;
    txt = `${num(t.kcal_objetivo)} kcal al día · proteína ${num(t.proteina_g)} g · hidratos ${num(t.carbohidratos_g)} g · grasa ${num(t.grasa_g)} g`;
  }
  $('cmSub').textContent = txt;
}

/* «Deshacer» del plan: solo queda el del último cambio (deshacer uno anterior pisaría lo que se movió después) */
let quitarAvisoPlan = null;
function avisoPlan(mensaje, r) {
  quitarAvisoPlan?.();
  quitarAvisoPlan = undoToast(mensaje, r, loadPlan);
}

/* ---------- Teclado: R cambia de vista, C añade aquí y «/» busca ---------- */
teclaVistas((dir) => {
  if (currentTab === 'plan') {
    setPlanVista(vistaEnRueda(['semana', 'dia'], planVista, dir));
    avisarVista(planVista === 'dia' ? 'Día' : 'Semana');
  } else {
    setMealVista(vistaEnRueda(['cuadricula', 'lista'], mealVista(), dir));
    avisarVista(mealVista() === 'lista' ? 'Lista' : 'Cuadrícula');
  }
}, { cuando: () => currentTab === 'plan' || currentTab === 'platos' });
capturaAqui(() => {
  if (currentTab === 'platos') openQuickMeal();
  else if (currentTab === 'ingredientes') openQuickIngredient();
  else if (currentTab === 'compra') $('shopText').focus();
  else return false;
  return true;
});
// En captura, para adelantarse al atajo global (que lleva a /buscar)
document.addEventListener('keydown', (e) => {
  const campo = { platos: 'mealSearch', ingredientes: 'ingSearch' }[currentTab];
  if (!campo || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
  if (e.target.isContentEditable || /^(input|textarea|select)$/i.test(e.target.tagName || '')) return;
  e.preventDefault();
  $(campo).focus();
  $(campo).select();
}, true);

/* =====================================================================
   PLAN
   ===================================================================== */
function setPlanMode(n) {
  plannerMode = n;
  Prefs.set('comidas.principales', n === 2);
  renderPlan();
  loadSuggestions();
}
// Semana (la rejilla; en estrecho, una agenda) o Día (sus comidas y cómo va frente al objetivo)
function setPlanVista(v, dia = null) {
  planVista = v;
  if (dia) selectedDia = dia;
  local.set('comidas_vista', v);
  syncUrl();
  renderPlan();
  loadSuggestions();
}
document.querySelectorAll('[data-plan-vista]').forEach(b => b.addEventListener('click', () => setPlanVista(b.dataset.planVista)));

function irASemana(lunes, dia) {
  currentWeekMonday = getMonday(lunes);
  selectedDia = dia || (isThisWeek() ? todayKey() : 'lunes');
  syncUrl();
  return loadPlan();
}
const changeWeek = (delta) => irASemana(masDias(currentWeekMonday, delta));
const goThisWeek = () => irASemana(new Date());
function irADia(sem, dia) {
  planVista = 'dia';
  switchTab('plan');
  return irASemana(new Date(sem + 'T12:00'), dia);
}

async function loadPlan() {
  const esta = isThisWeek(), rango = rangoSemana(currentWeekMonday);
  $('weekLabel').innerHTML = `<span class="hide-mobile">${esta ? 'Esta semana' : rango}</span><span class="show-mobile">${rango.replace(/ \D+ – (.*)/, '–$1')}</span>`;
  $('weekLabel').title = esta ? rango : `${rango}: volver a esta semana`;
  $('weekLabel').setAttribute('aria-label', esta ? `Esta semana, ${rango}` : `Semana ${rango}; volver a esta semana`);
  try {
    planState = await api(`${API}/weekly-plan/${semana()}/full`, { quiet: true });
    setFranjas(planState.franjas);
  } catch {
    $('tab-plan').dataset.vista = 'dia';
    showState($('dayPanel'), loadFailed('No se pudo cargar el plan', true), loadPlan);
    return;
  }
  renderPlan();
  loadSuggestions();
}

function renderPlan() {
  if (!planState) return;
  $('tab-plan').dataset.vista = planVista;
  document.querySelectorAll('[data-plan-vista]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.planVista === planVista)));
  $('weekEmpty').hidden = DIAS.some(d => Object.values(planState.dias[d.key].comidas).some(c => c?.platos?.length));
  renderDayStrip();
  renderGrid();
  renderDayPanel();
  renderWeekSummary();
  prepararArrastre($('tab-plan'));
  paintSub();
}

// En el móvil lleva delante «Semana» (allí la cabecera no tiene sitio para el cambio de vista)
function renderDayStrip() {
  const obj = planState.objetivo_dia.kcal;
  const enDia = planVista === 'dia';
  $('dayStrip').innerHTML = `<button type="button" class="day-chip day-chip-sem show-mobile" data-sem aria-pressed="${!enDia}">${icon('calendar-range')}<span class="day-chip-label">Sem.</span></button>` + DIAS.map((d) => {
    const kcal = planState.dias[d.key].total.kcal;
    const pct = obj ? Math.min(Math.round(kcal / obj * 100), 100) : 0;
    const today = isThisWeek() && d.key === todayKey();
    return `<button type="button" class="day-chip${today ? ' is-today' : ''}" data-dia="${d.key}" data-hueco="${d.key}|" aria-pressed="${enDia && d.key === selectedDia}"${today ? ' aria-current="date"' : ''} title="${d.full}">
      <span class="day-chip-label">${d.label}</span><span class="day-chip-num tabular">${fechaDe(d.key).getDate()}</span>
      <span class="day-chip-bar" aria-hidden="true"><span style="width:${pct}%"></span></span>
      <span class="sr-only">${num(kcal)} kcal</span></button>`;
  }).join('');
  $('dayStrip').querySelectorAll('[data-dia]').forEach(b => b.addEventListener('click', () => selectDay(b.dataset.dia)));
  $('dayStrip').querySelector('[data-sem]').addEventListener('click', () => setPlanVista('semana'));
}

// Con sitio de sobra (≥1600 px) el día se ve al lado de la semana; si no, se pasa a su vista
const diaAlLado = matchMedia('(min-width: 1600px)');
function selectDay(dia) {
  const foco = document.activeElement?.closest?.('#dayStrip') ? '#dayStrip' : document.activeElement?.closest?.('#plannerGrid') ? '#plannerGrid' : null;
  if (planVista === 'semana' && !diaAlLado.matches) setPlanVista('dia', dia);
  else {
    selectedDia = dia;
    syncUrl();
    renderPlan();
    loadSuggestions();
  }
  (foco && document.querySelector(`${foco} [data-dia="${dia}"]`) || document.querySelector(`#dayStrip [data-dia="${dia}"]`))?.focus({ preventScroll: true });
}

// Rejilla de siete columnas o, si no caben, una agenda: un día debajo de otro con las mismas comidas
const enAgenda = () => $('planMain').clientWidth < 760;
let agendaPintada = null;
function cabeceraDia(d, agenda) {
  const obj = planState.objetivo_dia.kcal, kcal = planState.dias[d.key].total.kcal;
  const pct = obj ? Math.round(kcal / obj * 100) : 0;
  const today = isThisWeek() && d.key === todayKey();
  const al = diaAlLado.matches ? ` aria-pressed="${d.key === selectedDia}"` : '';
  return `<button type="button" class="planner-head${today ? ' is-today' : ''}" data-dia="${d.key}" data-hueco="${d.key}|"${al}${today ? ' aria-current="date"' : ''} title="Ver el ${d.full.toLowerCase()}">
      <span class="ph-day">${agenda ? d.full : d.label} <span class="tabular">${fechaDe(d.key).getDate()}</span></span>
      <span class="ph-kcal tabular">${kcal ? num(kcal) + ' kcal' : '—'}</span>
      <span class="meter ${meterClass(pct)}" aria-hidden="true"><span style="width:${Math.min(pct, 100)}%"></span></span></button>`;
}
function huecoHtml(d, f) {
  const slot = planState.dias[d.key].comidas[f.key];
  return franjaOff(f.key, d.key) && !slot?.platos?.length
    ? `<div class="meal-cell is-off"><button type="button" class="cell-off" data-act="franja-on" data-dia="${d.key}" data-franja="${f.key}"
        aria-label="${escapeHtml(f.label)} quitada el ${d.full.toLowerCase()}: volver a ponerla"><span>Sin ${escapeHtml(f.label.toLowerCase())}</span><span class="cell-off-act">Poner</span></button></div>`
    : cellHtml(d.key, f.key, slot);
}
function renderGrid() {
  const grid = $('plannerGrid');
  if (planVista !== 'semana') { grid.innerHTML = ''; agendaPintada = null; return; }
  const franjas = franjasActivas();
  const agenda = agendaPintada = enAgenda();
  grid.classList.toggle('is-agenda', agenda);
  const rotulo = (f) => `<div class="planner-franja">${icon(f.icon, 'icon-sm')}<span>${escapeHtml(f.label)}</span></div>`;
  grid.innerHTML = agenda
    ? DIAS.map(d => `<section class="ag-dia" aria-label="${d.full}">${cabeceraDia(d, true)}${franjas.map(f => `<div class="ag-fila">${rotulo(f)}${huecoHtml(d, f)}</div>`).join('')}</section>`).join('')
    : `<div class="planner-corner"></div>${DIAS.map(d => cabeceraDia(d, false)).join('')}${franjas.map(f => rotulo(f) + DIAS.map(d => huecoHtml(d, f)).join('')).join('')}`;
  grid.querySelectorAll('.planner-head').forEach(h => h.addEventListener('click', () => selectDay(h.dataset.dia)));
}
new ResizeObserver(() => { if (planState && planVista === 'semana' && currentTab === 'plan' && enAgenda() !== agendaPintada) renderPlan(); }).observe($('planMain'));

function cellHtml(dia, franja, slot) {
  const platos = slot?.platos || [];
  const label = FRANJA_LABEL[franja] || franja, hueco = `data-hueco="${dia}|${franja}"`;
  if (!platos.length) {
    return `<div class="meal-cell is-empty" ${hueco}><button type="button" class="cell-add" data-act="add" data-dia="${dia}" data-franja="${franja}" aria-label="Añadir plato: ${escapeHtml(label)} del ${dia}">${icon('plus', 'icon-sm')}</button>
      <button type="button" class="btn btn-ghost btn-icon btn-sm cell-off-btn" data-act="franja-off" data-dia="${dia}" data-franja="${franja}" aria-label="Quitar ${escapeHtml(label)} el ${dia}" title="Quitar esta comida este día">${icon('calendar-off', 'icon-sm')}</button></div>`;
  }
  const varios = platos.length > 1;
  return `<div class="meal-cell${slot.is_fixed ? ' is-fixed' : ''}" data-plan="${slot.plan_id}" ${hueco}>
    <ul class="cell-platos${varios ? ' is-multi' : ''}" data-platos>${platos.map(p => `<li ${platoLi(p)}><a class="cell-plato" href="?plato=${p.meal_id}" data-act="recipe" ${platoCtx(p)}>
      <span class="cp-name">${p.rol ? `<span class="rol-tag">${ROL_CORTO[p.rol]}</span>` : ''}${escapeHtml(p.nombre)}</span><span class="cp-meta tabular">${p.sin_datos ? 'solo el nombre' : `${p.gramos} g · ${num(p.macros.kcal)} kcal`}${p.cocinado ? `<span class="cp-done" title="Cocinado">${icon('chef-hat', 'icon-sm')}<span class="sr-only">, cocinado</span></span>` : ''}</span></a>
      ${varios ? removeBtn(p, 'cell-plato-del') : ''}</li>`).join('')}</ul>
    <div class="cell-foot">
      ${pinBtn(slot, label, dia)}
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="add" data-dia="${dia}" data-franja="${franja}" aria-label="Añadir otro plato: ${escapeHtml(label)} del ${dia}" title="Añadir otro plato">${icon('plus', 'icon-sm')}</button>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="cell-menu" data-dia="${dia}" data-franja="${franja}" aria-label="Opciones de ${escapeHtml(label.toLowerCase())} del ${dia}" title="Opciones" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>
    </div></div>`;
}
// La fila se arrastra (sortable.js); el foco es del enlace de dentro, que se mueve con Alt + flechas (comidas-mover.js)
const platoLi = (p) => `data-plan="${p.plan_id}" data-item="${p.item_id ?? ''}" tabindex="-1" aria-roledescription="plato que se puede mover" aria-description="Alt más flechas lo lleva a otro día u otra comida"`;
// P-10 · El plato del plan abre su receta con la ración planificada (modo cocina con esas cantidades)
const platoCtx = (p) => `data-meal="${p.meal_id}" data-plan="${p.plan_id}" data-item="${p.item_id ?? ''}" data-gramos="${p.gramos}"`;
const ctxDe = (el) => (el.dataset.plan ? { plan_id: parseInt(el.dataset.plan, 10), item_id: el.dataset.item ? parseInt(el.dataset.item, 10) : null, gramos: parseFloat(el.dataset.gramos) || null } : null);
// P-8 · Chincheta a la vista: fija la comida (el generador no la toca) sin abrir el menú
function pinBtn(slot, label, dia) {
  const on = !!slot.is_fixed;
  return `<button type="button" class="btn btn-ghost btn-icon btn-sm pin-btn" data-act="pin" data-plan="${slot.plan_id}" aria-pressed="${on}"
    aria-label="Fijar ${escapeHtml(label.toLowerCase())} del ${escapeHtml(dia)}" title="${on ? 'Fijada: el generador no la toca. Pulsa para soltarla' : 'Fijar: el generador no la tocará'}">${icon('pin', 'icon-sm')}</button>`;
}
// P-7 · Quitar un plato suelto de una comida con varios
function removeBtn(p, cls = '') {
  return `<button type="button" class="btn btn-ghost btn-icon btn-sm ${cls}" data-act="remove-plato" data-kind="${p.kind}" data-plan="${p.plan_id}" data-item="${p.item_id ?? ''}" aria-label="Quitar ${escapeHtml(p.nombre)}" title="Quitar este plato">${icon('x', 'icon-sm')}</button>`;
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || !el.closest('#tab-plan')) return;
  const { act, dia, franja } = el.dataset;
  if (el.matches('a')) {  // el plato es un enlace: con Ctrl (o el botón central) abre su receta en otra pestaña
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
  }
  if (act === 'add') openAssign(dia, franja);
  if (act === 'recipe') openRecipe(parseInt(el.dataset.meal, 10), ctxDe(el));
  if (act === 'cell-menu') openCellMenu(el, dia, franja);
  if (act === 'pin') togglePin(parseInt(el.dataset.plan, 10));
  if (act === 'remove-plato') removePlato(el.dataset.kind, parseInt(el.dataset.plan, 10), el.dataset.item ? parseInt(el.dataset.item, 10) : null);
  if (act === 'suggest-add') addSuggestion(parseInt(el.dataset.meal, 10), parseFloat(el.dataset.gramos), el.dataset.franja);
  if (act === 'doble') platoDoble(dia, franja);
  if (act === 'franja-off') setFranjaDia(franja, dia, false);
  if (act === 'franja-on') setFranjaDia(franja, dia, true);
});

/* ---------- Plato doble, plantillas y favoritos ---------- */
async function platoDoble(dia, franja) {
  try {
    const r = await api(`${API}/weekly-plan/doble`, { method: 'POST', body: { semana: semana(), dia, franja } });
    toast(`Primero: ${r.primero.nombre} · Segundo: ${r.segundo.nombre}`);
  } catch { /* api() ya avisa (p. ej. si no hay primeros o segundos) */ }
  closeModal('assignModal');
  loadPlan();
}
let templates = [];
async function loadTemplates() {
  try { templates = (await api(`${API}/meal-templates`, { quiet: true })).plantillas; } catch { templates = []; }
  return templates;
}
async function applyTemplate(t, dia, franja) {
  const slot = planState.dias[dia].comidas[franja];
  let reemplazar = false;
  if (slot?.platos?.length) {
    reemplazar = await uiConfirm(`¿Sustituir lo que hay en ${FRANJA_LABEL[franja]}?`, `«${t.nombre}» tiene ${t.items.length} plato${t.items.length === 1 ? '' : 's'}. Si no, se añaden a los que ya hay.`,
      { confirmLabel: 'Sustituir', cancelLabel: 'Añadir' });
  }
  const r = await api(`${API}/meal-templates/${t.id}/apply`, { method: 'POST', body: { semana: semana(), dia, franja, reemplazar } });
  closeModal('assignModal');
  avisoPlan(`Plantilla «${t.nombre}» aplicada`, r);
  loadPlan();
}
async function openTemplatePicker(anchor, dia, franja) {
  await loadTemplates();
  if (!templates.length) { toast('Aún no hay plantillas: guarda una comida como plantilla desde su menú «…»', { type: 'info' }); return; }
  openMenu(anchor, templates.map(t => ({ label: `${t.nombre} · ${t.items.length} plato${t.items.length === 1 ? '' : 's'}`, icon: t.favorito ? 'star' : 'layout-template', onClick: () => applyTemplate(t, dia, franja) })));
}
async function saveTemplate(slot) {
  const nombre = await uiPrompt('Guardar como plantilla', { label: 'Nombre', value: `${FRANJA_LABEL[slot.franja] || 'Comida'}: ${slot.platos.map(p => p.nombre).join(' + ')}`.slice(0, 80), confirmLabel: 'Guardar' });
  if (!nombre?.trim()) return;
  await api(`${API}/meal-templates`, { method: 'POST', body: { nombre: nombre.trim(), plan_id: slot.plan_id, favorito: true } });
  toast('Plantilla guardada en favoritos');
}
async function toggleMealFavorite(mealId) {
  const m = allMeals.find(x => x.id === mealId);
  if (!m) return;
  m.favorito = m.favorito ? 0 : 1;
  await api(`${API}/meals/${mealId}/favorito`, { method: 'PATCH', body: { favorito: !!m.favorito } });
  if (assignTarget) renderAssignList();
  renderMeals();
}
async function setRol(planId, itemId, rol) {
  await api(`${API}/weekly-plan/rol`, { method: 'PATCH', body: { plan_id: planId, item_id: itemId, rol: rol || null } });
  loadPlan();
}

function openCellMenu(anchor, dia, franja) {
  const slot = planState.dias[dia].comidas[franja];
  const platos = slot?.platos || [], uno = platos.length === 1;
  const principal = platos.find(p => p.kind === 'principal');
  const corto = (s) => (s.length > 28 ? s.slice(0, 27) + '…' : s);
  const quitada = franjaOff(franja, dia);
  openMenu(anchor, [
    { label: platos.length ? 'Añadir otro plato' : 'Añadir un plato', icon: 'plus', onClick: () => openAssign(dia, franja) },
    { label: 'Añadir primero y segundo', icon: 'copy-plus', onClick: () => platoDoble(dia, franja) },
    { label: 'Aplicar una plantilla…', icon: 'layout-template', onClick: () => openTemplatePicker(anchor, dia, franja) },
    platos.length && { separator: true },
    ...platos.map(p => ({ label: uno ? 'Mover o copiar a…' : `Mover «${corto(p.nombre)}»…`, icon: 'move', onClick: () => moverConDialogo(platoDelPlan(p.plan_id, p.item_id ?? null)) })),
    principal && { label: 'Sustituir por la mejor opción', icon: 'wand-sparkles', onClick: () => regenerateCell(slot.plan_id) },
    platos.length && { label: slot.is_fixed ? 'Dejar de fijar' : 'Fijar (el generador no lo toca)', icon: slot.is_fixed ? 'pin-off' : 'pin', onClick: () => togglePin(slot.plan_id) },
    platos.length && { label: 'Guardar como plantilla…', icon: 'save', onClick: () => saveTemplate(slot) },
    platos.length && { label: 'Añadir a la compra', icon: 'shopping-cart', onClick: () => addPlatosToShopping(platos) },
    { separator: true },
    { label: quitada ? `Volver a poner ${(FRANJA_LABEL[franja] || '').toLowerCase()} este día` : `Quitar ${(FRANJA_LABEL[franja] || '').toLowerCase()} este día`, icon: 'calendar-off',
      onClick: () => setFranjaDia(franja, dia, quitada) },
    platos.length && { label: 'Vaciar esta comida', icon: 'trash-2', danger: true, onClick: () => clearCell(slot.plan_id) },
  ].filter(Boolean));
}

async function togglePin(planId) {
  const desde = document.activeElement?.closest('[data-act="pin"]') ? (document.activeElement.closest('#dayPanel') ? '#dayPanel' : '#plannerGrid') : null;
  const r = await api(`${API}/weekly-plan/${planId}/toggle-fixed`, { method: 'PATCH' });
  toast(r.is_fixed ? 'Comida fijada: el generador no la tocará' : 'Comida soltada');
  await loadPlan();
  if (desde) document.querySelector(`${desde} [data-act="pin"][data-plan="${planId}"]`)?.focus({ preventScroll: true });
}
async function regenerateCell(planId) {
  try {
    const r = await api(`${API}/weekly-plan/${planId}/regenerate`, { method: 'POST', quiet: true });
    avisoPlan(`Cambiado por «${r.nombre}»`, r);
  } catch { toast('No hay alternativas para esta comida esta semana', { type: 'info' }); }
  loadPlan();
}
async function clearCell(planId) {
  const r = await api(`${API}/weekly-plan/${planId}`, { method: 'DELETE' });
  avisoPlan('Comida vaciada', r);
  loadPlan();
}
async function removePlato(kind, planId, itemId) {
  // P-7 · Quitar el principal: el primer adicional pasa a principal con sus gramos y su papel (lo hace el servidor)
  const slot = Object.values(planState.dias).flatMap(d => Object.values(d.comidas)).find(s => s.plan_id === planId);
  const plato = slot?.platos.find(p => (kind === 'extra' ? p.item_id === itemId : p.kind === 'principal'));
  const r = await api(kind === 'extra' ? `${API}/weekly-plan/items/${itemId}` : `${API}/weekly-plan/${planId}/principal`, { method: 'DELETE' });
  avisoPlan(plato ? `Quitado: ${plato.nombre}` : 'Plato quitado', r);
  await loadPlan();
  // El foco no se pierde con el repintado: vuelve a la comida
  document.querySelector(`.meal-cell[data-plan="${planId}"] .cell-plato, #dayPanel [data-act="remove-plato"][data-plan="${planId}"]`)?.focus({ preventScroll: true });
}
async function setGramos(kind, planId, itemId, value) {
  const gramos = value === '' ? null : Math.max(1, Math.min(3000, parseFloat(value)));
  const url = kind === 'extra' ? `${API}/weekly-plan/items/${itemId}` : `${API}/weekly-plan/${planId}/gramos`;
  await api(url, { method: 'PATCH', body: { gramos } });
  loadPlan();
}

async function generateWeek() {
  const btn = $('btnGenerate');
  btn.classList.add('is-loading');
  try {
    // Solo las comidas con parte de las kcal del día (extras y las propias, a mano o con plantillas)
    const r = await api(`${API}/weekly-plan/generate`, { method: 'POST', body: { semana: semana(), franjas: franjasActivas().filter(f => f.fraccion === undefined || f.fraccion > 0).map(f => f.key) } });
    avisoPlan('Semana generada con tus objetivos', r);
  } finally { btn.classList.remove('is-loading'); }
  loadPlan();
}

function openPlanMenu(anchor) {
  openMenu(anchor, [
    { label: 'Generar la semana', icon: 'wand-sparkles', onClick: generateWeek },
    { label: 'Añadir la semana a la compra', icon: 'shopping-cart', onClick: generateWeekShoppingList },
    { label: 'Exportar lista de la semana', icon: 'download', onClick: () => { location.href = `${API}/shopping-list/export/${semana()}?formato=txt`; } },
    { separator: true },
    { label: 'Ver todas las comidas', checked: plannerMode === 4, onClick: () => setPlanMode(4) },
    { label: 'Ver solo comida y cena', checked: plannerMode === 2, onClick: () => setPlanMode(2) },
    { separator: true },
    { label: 'Vaciar la semana', icon: 'trash-2', danger: true, onClick: clearWeek },
  ]);
}
/* ---------- Escribir la semana (tanda 6): el plan del martes en texto, de martes a lunes ----------
   Una línea por día («Martes: lentejas / tortilla»), «/» separa comida y cena, «+» añade otro plato y «-» deja esa
   comida como estaba. Lo que no está en el catálogo se crea solo con el nombre (comidas/plan_texto.py) */
function martesDe(d) {
  const x = new Date(d); x.setHours(12, 0, 0, 0);
  const back = (x.getDay() + 5) % 7;  // días desde el último martes
  x.setDate(x.getDate() - back);
  return x;
}
function openPlanTexto() {
  // La semana de comidas que contiene el día que se ve (si es la de hoy, la de hoy; el lunes aún es la anterior)
  const ref = isThisWeek() ? new Date() : new Date(currentWeekMonday.getTime() + 86400000);
  const opciones = [0, 7].map((n) => { const m = martesDe(ref); m.setDate(m.getDate() + n); return m; });
  const rango = (m) => {  // «15 → 21 dic» o «29 dic → 4 ene»
    const l = new Date(m); l.setDate(l.getDate() + 6);
    const mes = (d) => d.toLocaleDateString('es-ES', { month: 'short' }).replace('.', '');
    return m.getMonth() === l.getMonth() ? `${m.getDate()} → ${l.getDate()} ${mes(l)}` : `${m.getDate()} ${mes(m)} → ${l.getDate()} ${mes(l)}`;
  };
  const dlg = document.createElement('dialog');
  dlg.className = 'modal plan-texto';
  dlg.setAttribute('aria-labelledby', 'ptTitle');
  dlg.innerHTML = `<form method="dialog" class="modal-form"><div class="modal-header"><div><h2 id="ptTitle">Escribir la semana</h2>
        <p class="modal-sub">De martes a lunes, como se decide en casa. Un día por línea: comida / cena.</p></div>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body stack">
        <div class="segmented pt-semana" role="group" aria-label="Semana">${opciones.map((m, i) => `<button type="button" data-i="${i}" aria-pressed="${i === 0}" aria-label="Del martes ${m.getDate()} al lunes siguiente">Mar ${rango(m)}</button>`).join('')}</div>
        <div class="pt-cuerpo">
          <label class="field"><span class="sr-only">El plan, un día por línea</span>
            <textarea class="textarea pt-texto" id="ptTexto" rows="9" spellcheck="true" placeholder="Martes: lentejas / tortilla de patatas&#10;Miércoles: pasta + ensalada / pescado al horno"></textarea></label>
          <div class="pt-previa" id="ptPrevia" aria-live="polite"></div>
        </div>
        <p class="small muted">«/» separa comida y cena · «+» pone otro plato · «-» deja esa comida como está. Lo que no tengas se crea solo con el nombre (sin ingredientes ni kcal).</p>
      </div>
      <div class="modal-footer"><span class="spacer"></span><button type="button" class="btn" data-close>Cancelar</button>
        <button type="submit" class="btn btn-primary" id="ptGo" disabled>${icon('check', 'icon-sm')}Guardar la semana</button></div></form>`;
  document.body.appendChild(dlg);
  const ta = dlg.querySelector('#ptTexto'), prev = dlg.querySelector('#ptPrevia'), go = dlg.querySelector('#ptGo');
  let i = 0, t = 0, n = 0, carga = 0, tocado = false;
  const desde = () => fmtDate(opciones[i]);
  const usar = {};  // clave → id elegido (0 = crearlo solo con el nombre)
  const chip = (p) => `<span class="pt-plato${p.nuevo ? ' is-nuevo' : ''}" title="${p.nuevo ? 'Nuevo: se crea solo con el nombre' : 'Del catálogo'}">${icon(p.nuevo ? 'plus' : 'check', 'icon-sm')}${escapeHtml(p.nombre)}</span>`;
  const celda = (lista) => (lista === null ? '<span class="subtle">como está</span>' : lista.length ? lista.map(chip).join('') : '<span class="subtle">nada</span>');
  const eleccion = (x) => `<li class="pt-nuevo"><label><span class="pt-nuevo-n">«${escapeHtml(x.nombre)}»</span>
      <select class="select input-sm" data-clave="${escapeHtml(x.clave)}">
        <option value="0">Nuevo, solo con el nombre</option>
        ${x.parecidos.map((m) => `<option value="${m.id}"${usar[x.clave] === m.id ? ' selected' : ''}>Es «${escapeHtml(m.nombre)}»</option>`).join('')}
      </select></label></li>`;
  async function previa() {
    const yo = ++n;
    if (!ta.value.trim()) { prev.innerHTML = ''; go.disabled = true; return; }
    let r;
    try { r = await api(`${API}/weekly-plan/texto`, { method: 'POST', body: { desde: desde(), texto: ta.value, dry_run: true, usar }, quiet: true }); } catch { return; }
    if (yo !== n) return;
    const cambian = r.dias.filter((d) => d.comida !== null || d.cena !== null);
    go.disabled = !cambian.length;
    const conParecidos = r.nuevos.filter((x) => x.parecidos.length), sinParecidos = r.nuevos.filter((x) => !x.parecidos.length);
    prev.innerHTML = (cambian.length ? `<table class="pt-tabla"><thead><tr><th scope="col">Día</th><th scope="col">Comida</th><th scope="col">Cena</th></tr></thead><tbody>${cambian.map((d) => `<tr><th scope="row">${escapeHtml(d.nombre)}</th><td>${celda(d.comida)}</td><td>${celda(d.cena)}</td></tr>`).join('')}</tbody></table>` : '')
      + (conParecidos.length ? `<div class="pt-nuevos"><p class="small">No están tal cual. ¿Es alguno de tus platos?</p><ul>${conParecidos.map(eleccion).join('')}</ul></div>` : '')
      + (sinParecidos.length ? `<p class="small muted">Se ${sinParecidos.length === 1 ? 'crea' : 'crean'} solo con el nombre: ${sinParecidos.map((x) => escapeHtml(x.nombre)).join(', ')}</p>` : '')
      + r.avisos.map((a) => `<p class="small pt-aviso">${icon('triangle-alert', 'icon-sm')}${escapeHtml(a)}</p>`).join('');
  }
  prev.addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-clave]');
    if (!sel) return;
    usar[sel.dataset.clave] = Number(sel.value);
    previa();
  });
  async function cargar() {
    const yo = ++carga;
    let texto = '';
    try { texto = (await api(`${API}/weekly-plan/texto?desde=${desde()}`, { quiet: true })).texto; } catch { /* sin plan: vacío */ }
    if (yo !== carga || tocado) return;  // ya se ha empezado a escribir: no se pisa
    ta.value = texto;
    previa();
  }
  dlg.querySelectorAll('.pt-semana [data-i]').forEach((b) => b.addEventListener('click', () => {
    i = Number(b.dataset.i);
    tocado = false;
    dlg.querySelectorAll('.pt-semana [data-i]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    cargar();
  }));
  ta.addEventListener('input', () => { tocado = true; clearTimeout(t); t = setTimeout(previa, 300); });
  dlg.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    go.disabled = true;
    try {
      const r = await api(`${API}/weekly-plan/texto`, { method: 'POST', body: { desde: desde(), texto: ta.value, usar } });
      closeModal(dlg);
      avisoPlan(`Semana guardada${r.creados.length ? ` · ${r.creados.length === 1 ? '1 plato nuevo' : `${r.creados.length} platos nuevos`}` : ''}`, r);
      loadPlan();
      if (r.creados.length) loadMeals();
    } catch { go.disabled = false; }
  });
  wireAllDialogs?.();
  openModal(dlg, { focus: '#ptTexto', onClose: () => dlg.remove() });
  cargar();
}
async function clearWeek() {
  const ok = await uiConfirm('¿Vaciar la semana?', 'Se quitarán todos los platos excepto las comidas fijadas. Podrás deshacerlo.', { confirmLabel: 'Vaciar', danger: true });
  if (!ok) return;
  const r = await api(`${API}/weekly-plan/${semana()}/clear`, { method: 'DELETE' });
  avisoPlan('Semana vaciada', r);
  loadPlan();
}

/* ---------- Día: sus comidas y cómo va frente al objetivo ---------- */
const diaVisible = () => planVista === 'dia' || diaAlLado.matches;
diaAlLado.addEventListener('change', () => { if (planState) { renderPlan(); loadSuggestions(); } });
function renderDayPanel() {
  if (!diaVisible()) { $('dayPanel').innerHTML = ''; return; }
  const d = DIAS.find(x => x.key === selectedDia), cuando = d.full.toLowerCase();
  const dia = planState.dias[selectedDia];
  const obj = planState.objetivo_dia;
  const falta = dia.restante;
  let resumen;
  const hayPlatos = Object.values(dia.comidas || {}).some((c) => c?.platos?.length);
  if (!dia.total.kcal) resumen = hayPlatos ? 'Platos solo con el nombre: no cuentan kcal hasta que tengan ingredientes.' : 'Aún no hay nada planificado.';
  else if (falta.kcal > 60) resumen = `Faltan <b>${num(falta.kcal)} kcal</b>${falta.proteinas > 5 ? ` y <b>${num(falta.proteinas)} g de proteína</b>` : ''}.`;
  else if (falta.kcal < -150) resumen = `Te pasas <b>${num(-falta.kcal)} kcal</b> del objetivo.`;
  else resumen = 'Día cuadrado con tu objetivo.';

  const quitadas = franjasActivas().filter(f => franjaOff(f.key, selectedDia) && !dia.comidas[f.key]?.platos?.length);
  const comidas = franjasActivas().filter(f => !quitadas.includes(f)).map(f => {
    const slot = dia.comidas[f.key];
    const platos = slot?.platos || [];
    const label = escapeHtml(f.label), en = `data-dia="${selectedDia}" data-franja="${f.key}"`;
    return `<section class="dp-comida" data-hueco="${selectedDia}|${f.key}">
      <header class="dp-comida-head">${icon(f.icon, 'icon-sm')}<div class="dp-title"><h3>${label}</h3>
        ${platos.length ? `<span class="tabular small muted">${num(slot.total.kcal)} kcal</span>` : ''}</div>
        <span class="grow"></span>
        <button type="button" class="btn btn-ghost btn-sm dp-doble" data-act="doble" ${en} title="Añadir primero y segundo para lo que falta" aria-label="1.º y 2.º en ${label}">${icon('copy-plus', 'icon-sm')}<span class="hide-mobile">1.º y 2.º</span></button>
        ${platos.length ? pinBtn(slot, f.label, cuando) : ''}
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="add" ${en} aria-label="Añadir plato a ${label}" title="Añadir plato">${icon('plus', 'icon-sm')}</button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="cell-menu" ${en} aria-label="Opciones de ${label}" title="Opciones" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>
      </header>
      ${platos.length ? `<ul class="dp-platos" data-platos>${platos.map(p => `<li class="dp-plato" ${platoLi(p)}>
        ${thumbHtml({ image_url: p.image_url, franja: f.key }, 'thumb-sm')}
        <div class="grow"><a class="dp-plato-name" href="?plato=${p.meal_id}" data-act="recipe" ${platoCtx(p)}>${escapeHtml(p.nombre)}</a>${p.cocinado ? `<span class="tag tag-done">${icon('chef-hat', 'icon-sm')}Cocinado</span>` : ''}
          <span class="tiny muted tabular">${p.sin_datos ? 'Solo el nombre: con ingredientes contará kcal' : `${num(p.macros.kcal)} kcal · P ${num(p.macros.proteinas)} · H ${num(p.macros.carbohidratos)} · G ${num(p.macros.grasas)}`}</span></div>
        <label class="rol-field"><span class="sr-only">Papel de ${escapeHtml(p.nombre)}</span><select class="select input-sm rol-select" data-plan="${p.plan_id}" data-item="${p.item_id ?? ''}">
          <option value="">Sin papel</option>${ROLES.map(([k, l]) => `<option value="${k}" ${p.rol === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        ${p.sin_datos ? '' : `<label class="grams-input"><span class="sr-only">Gramos de ${escapeHtml(p.nombre)}</span>
          <input type="number" class="input input-sm tabular" min="1" max="3000" step="5" value="${p.gramos}" data-kind="${p.kind}" data-plan="${p.plan_id}" data-item="${p.item_id ?? ''}" title="Ración estándar: ${p.gramos_estandar} g"><span>g</span></label>`}
        ${removeBtn(p)}
      </li>`).join('')}</ul>`
        : `<button type="button" class="dp-empty" data-act="add" ${en}>${icon('plus', 'icon-sm')}Añadir plato</button>`}
    </section>`;
  }).join('');

  const fecha = `<span class="muted tabular">${fechaDe(selectedDia).getDate()} ${mesCorto(fechaDe(selectedDia))}</span>`;
  const datos = `<div class="dp-datos">
        <p class="dp-summary">${resumen}</p>
        <div class="meters">${MACROS.map(m => meterRow(m, dia.total[m.key], obj[m.key])).join('')}</div>
        <section class="dp-suggest" id="suggestBox" aria-label="Sugerencias"></section>
      </div>`;
  const quitar = quitadas.length ? `<p class="dp-off small muted">${icon('calendar-off', 'icon-sm')}<span>Sin ${quitadas.map(f => escapeHtml(f.label.toLowerCase())).join(' ni ')} este día.</span>
          ${quitadas.map(f => `<button type="button" class="btn btn-ghost btn-sm" data-act="franja-on" data-dia="${selectedDia}" data-franja="${f.key}">Poner ${escapeHtml(f.label.toLowerCase())}</button>`).join('')}</p>` : '';
  // Al lado de la semana se parte en dos: cómo va el día a la derecha y sus comidas, en columnas, bajo la tabla
  $('dayPanel').innerHTML = planVista === 'semana'
    ? `<section class="panel dp-lado" aria-labelledby="dpLadoTitle">
        <div class="panel-header"><h2 id="dpLadoTitle">${icon('calendar', 'icon-sm')}${d.full} ${fecha}</h2></div>
        <div class="panel-body">${datos}
          ${$('weekEmpty').hidden ? `<section class="dp-semana" aria-labelledby="dpSemanaTitle"><h3 id="dpSemanaTitle">${icon('gauge', 'icon-sm')}La semana frente a tu objetivo</h3>${semanaHtml()}</section>` : ''}</div>
      </section>
      <section class="panel dp-abajo" aria-labelledby="dpAbajoTitle">
        <h2 class="sr-only" id="dpAbajoTitle">Comidas del ${cuando}</h2>
        <div class="dp-comidas">${comidas}</div>${quitar}
      </section>`
    : `<div class="panel-header"><h2>${icon('calendar', 'icon-sm')}${d.full} ${fecha}</h2></div>
    <div class="panel-body dp-cuerpo">${datos}
      <div class="dp-comidas">${comidas}${quitar}</div>
    </div>`;
  $('dayPanel').querySelectorAll('.grams-input input').forEach(inp => inp.addEventListener('change', () =>
    setGramos(inp.dataset.kind, parseInt(inp.dataset.plan, 10), inp.dataset.item ? parseInt(inp.dataset.item, 10) : null, inp.value)));
  $('dayPanel').querySelectorAll('.rol-select').forEach(sel => sel.addEventListener('change', () =>
    setRol(parseInt(sel.dataset.plan, 10), sel.dataset.item ? parseInt(sel.dataset.item, 10) : null, sel.value)));
}

async function loadSuggestions() {
  const box = $('suggestBox');
  if (!box || !planState) return;
  const dia = planState.dias[selectedDia];
  const vacia = franjasActivas().find(f => !(dia.comidas[f.key]?.platos?.length));
  if (dia.restante.kcal < 80) { box.innerHTML = ''; return; }
  const para = selectedDia;
  box.innerHTML = `<h3 class="dp-suggest-title">${icon('sparkles', 'icon-sm')}Encaja con lo que falta</h3>${skeletonRows(3)}`;
  let s;
  try {
    s = await api(`${API}/weekly-plan/${semana()}/sugerencias?dia=${selectedDia}${vacia ? '&franja=' + vacia.key : ''}&n=4`, { quiet: true });
  } catch { box.innerHTML = ''; return; }
  if (!document.body.contains(box) || para !== selectedDia) return;
  const franja = s.franja || 'comida';
  box.innerHTML = `<h3 class="dp-suggest-title">${icon('sparkles', 'icon-sm')}${vacia ? `Para ${({ desayuno: 'el desayuno', comida: 'la comida', merienda: 'la merienda', cena: 'la cena' })[franja] || `«${FRANJA_LABEL[franja] || franja}»`}` : 'Para completar el día'}
      <span class="tiny muted tabular">· hueco ${num(s.hueco.kcal)} kcal</span></h3>
    ${s.platos.length ? `<ul class="list suggest-list">${s.platos.map(p => `<li class="list-row">
      <span class="row-main"><span class="row-title">${escapeHtml(p.nombre)}</span>
        <span class="row-sub tabular">${p.gramos} g · ${num(p.aporte.kcal)} kcal · P ${num(p.aporte.proteinas)} g</span></span>
      <button type="button" class="btn btn-tinted btn-sm" data-act="suggest-add" data-meal="${p.id}" data-gramos="${p.gramos}" data-franja="${vacia ? vacia.key : (p.franja || franja)}" aria-label="Añadir ${escapeHtml(p.nombre)}">${icon('plus', 'icon-sm')}</button></li>`).join('')}</ul>` : ''}
    ${s.ingredientes.length ? `<p class="tiny muted dp-extra">O un extra rico en ${{ proteinas: 'proteína', carbohidratos: 'hidratos', grasas: 'grasa' }[s.ingredientes[0].macro]}:</p>
      <div class="chips">${s.ingredientes.map(i => `<span class="tag">${escapeHtml(i.nombre)} · ${i.gramos} g</span>`).join('')}</div>` : ''}`;
}

async function addSuggestion(mealId, gramos, franja) {
  await api(`${API}/weekly-plan/slots`, { method: 'POST', body: { semana: semana(), dia: selectedDia, franja, meal_id: mealId, gramos } });
  toast('Plato añadido');
  loadPlan();
}

function semanaHtml() {
  const s = planState;
  return `<div class="meters">${MACROS.slice(0, 4).map(m => meterRow(m, s.semana_total[m.key], s.objetivo_semana[m.key])).join('')}</div>`
    + (s.consejo ? `<p class="week-tip tiny">${icon('lightbulb', 'icon-sm')}<span>${escapeHtml(s.consejo)}</span></p>` : '');
}
// Con el día al lado de la semana, el resumen va en su columna (renderDayPanel)
function renderWeekSummary() {
  const enDia = planVista === 'semana' && diaAlLado.matches;
  $('weekSummary').innerHTML = enDia ? '' : semanaHtml();
  $('weekSummary').closest('.week-summary').hidden = enDia || !$('weekEmpty').hidden;
}

/* ---------- Elegir plato ---------- */
async function openAssign(dia, franja) {
  const fuente = FRANJAS.find(f => f.key === franja)?.catalogo || franja;
  assignTarget = { dia, franja, filtro: fuente };
  const d = DIAS.find(x => x.key === dia);
  $('assignTitle').textContent = `Añadir ${conArticulo(franja)}`;
  $('assignSub').textContent = `${d.full} · faltan ${num(planState?.dias[dia].restante.kcal || 0)} kcal en el día`;
  $('assignSearch').value = '';
  $('assignFranja').innerHTML = [{ key: '', label: 'Todas' }, { key: 'fav', label: `${icon('star', 'icon-sm')}Favoritos` }, ...PLATO_FRANJAS].map(f =>
    `<button type="button" class="chip" data-af="${f.key}" aria-pressed="${f.key === fuente}">${f.label}</button>`).join('');
  // Atajos: plato doble y plantillas (favoritas primero)
  await loadTemplates();
  $('assignQuick').innerHTML = `<button type="button" class="btn btn-tinted btn-sm" data-act="doble" data-dia="${dia}" data-franja="${franja}">${icon('copy-plus', 'icon-sm')}Primero y segundo</button>`
    + templates.slice(0, 6).map(t => `<button type="button" class="btn btn-sm" data-template="${t.id}" title="${escapeHtml(t.items.map(i => i.nombre).join(' + '))}">${icon(t.favorito ? 'star' : 'layout-template', 'icon-sm')}${escapeHtml(t.nombre)}</button>`).join('');
  $('assignQuick').querySelector('[data-act=doble]').addEventListener('click', () => platoDoble(dia, franja));
  $('assignQuick').querySelectorAll('[data-template]').forEach(b => b.addEventListener('click', () =>
    applyTemplate(templates.find(t => t.id === Number(b.dataset.template)), dia, franja)));
  $('assignFranja').querySelectorAll('[data-af]').forEach(b => b.addEventListener('click', () => {
    assignTarget.filtro = b.dataset.af;
    $('assignFranja').querySelectorAll('[data-af]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    renderAssignList();
  }));
  if (!allMeals.length) await loadMeals();
  renderAssignList();
  openModal('assignModal', { focus: '#assignSearch' });
}
$('assignSearch').addEventListener('input', renderAssignList);
function renderAssignList() {
  const q = normalize($('assignSearch').value);
  const f = assignTarget.filtro;
  const items = allMeals.filter(m => (!f || (f === 'fav' ? m.favorito : m.franja === f)) && (!q || normalize(m.nombre).includes(q)))
    .sort((a, b) => (b.favorito || 0) - (a.favorito || 0));
  $('assignList').innerHTML = items.length ? items.map(m => `<li class="assign-row"><button type="button" class="list-row" data-assign="${m.id}">
      ${thumbHtml(m, 'thumb-sm')}<span class="row-main"><span class="row-title">${escapeHtml(m.nombre)}</span>
      <span class="row-sub tabular">${Math.round(m.gramos_recomendados)} g · ${num(m.kcal_total)} kcal · P ${num(m.macros_racion?.proteinas)} g${m.fuera_generador ? ` · <span class="gen-off-text">${icon('ban', 'icon-sm')}fuera del generador</span>` : ''}</span></span>${icon('plus', 'icon-sm subtle')}</button>
      <button type="button" class="btn btn-ghost btn-icon fav-btn${m.favorito ? ' is-fav' : ''}" data-fav="${m.id}" aria-pressed="${!!m.favorito}" aria-label="${m.favorito ? 'Quitar de favoritos' : 'Marcar como favorito'}: ${escapeHtml(m.nombre)}">${icon(m.favorito ? 'star' : 'star-off', 'icon-sm')}</button></li>`).join('')
    : `<li>${emptyState({ iconName: 'search', title: 'Sin platos', text: 'Prueba con otra franja o crea un plato nuevo.', compact: true })}</li>`;
  $('assignList').querySelectorAll('[data-fav]').forEach(b => b.addEventListener('click', () => toggleMealFavorite(Number(b.dataset.fav))));
  $('assignList').querySelectorAll('[data-assign]').forEach(b => b.addEventListener('click', async () => {
    await api(`${API}/weekly-plan/slots`, { method: 'POST', body: { semana: semana(), dia: assignTarget.dia, franja: assignTarget.franja, meal_id: parseInt(b.dataset.assign, 10) } });
    closeModal('assignModal');
    toast('Plato añadido');
    loadPlan();
  }));
}
const normalize = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/* =====================================================================
   PLATOS
   ===================================================================== */
async function loadMeals() {
  try {
    allMeals = (await api(`${API}/meals`, { quiet: true })).meals;
  } catch {
    showState($('mealsGrid'), loadFailed('No se pudieron cargar los platos'), loadMeals);
    return;
  }
  renderMeals();
  paintSub();
}
document.querySelectorAll('#franjaChips [data-franja]').forEach(c => c.addEventListener('click', () => {
  mealFranjaFilter = c.dataset.franja;
  document.querySelectorAll('#franjaChips [data-franja]').forEach(x => x.setAttribute('aria-pressed', String(x === c)));
  renderMeals();
}));
$('mealSearch').addEventListener('input', renderMeals);

// Orden y vista de los platos: van con la persona (Prefs), no con el aparato
const MEAL_ORDEN = [
  ['', 'Como se añadieron', 'Ordenar', null],
  ['nombre', 'Por nombre', 'Nombre', (a, b) => a.nombre.localeCompare(b.nombre, 'es')],
  ['kcal', 'Menos kcal primero', 'Menos kcal', (a, b) => a.kcal_total - b.kcal_total],
  ['proteina', 'Más proteína primero', 'Más proteína', (a, b) => (b.macros_racion?.proteinas || 0) - (a.macros_racion?.proteinas || 0)],
  ['tiempo', 'Los más rápidos primero', 'Más rápidos', (a, b) => (a.tiempo_preparacion_min || 1e9) - (b.tiempo_preparacion_min || 1e9)],
  ['nuevos', 'Los últimos que añadiste', 'Últimos', (a, b) => (b.created_at || 0) - (a.created_at || 0) || b.id - a.id],
];
const mealOrden = () => MEAL_ORDEN.find(([k]) => k === Prefs.get('comidas.orden', '')) || MEAL_ORDEN[0];
const mealVista = () => (Prefs.get('comidas.platos-vista', 'cuadricula') === 'lista' ? 'lista' : 'cuadricula');
function setMealVista(v) { Prefs.set('comidas.platos-vista', v); renderMeals(); }
document.querySelectorAll('[data-meal-vista]').forEach(b => b.addEventListener('click', () => setMealVista(b.dataset.mealVista)));
$('mealSort').addEventListener('click', () => openMenu($('mealSort'), MEAL_ORDEN.map(([k, label]) => ({
  label, checked: k === mealOrden()[0], onClick: () => { Prefs.set('comidas.orden', k); renderMeals(); } }))));

function renderMeals() {
  const vista = mealVista(), [, , corto, cmp] = mealOrden();
  document.querySelectorAll('[data-meal-vista]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mealVista === vista)));
  $('mealSortLabel').textContent = corto;
  $('mealsGrid').classList.toggle('is-lista', vista === 'lista');
  const q = normalize($('mealSearch').value);
  const items = allMeals.filter(m => (!mealFranjaFilter || (mealFranjaFilter === 'fav' ? m.favorito : m.franja === mealFranjaFilter)) &&
    (!q || normalize(m.nombre + ' ' + (m.tags || '')).includes(q)));
  if (cmp) items.sort(cmp);
  if (!items.length) {
    $('mealsGrid').innerHTML = !allMeals.length
      ? emptyState({ iconName: 'utensils-crossed', title: 'Aún no hay platos', text: 'Crea tu primer plato con sus ingredientes y los macros se calcularán solos.', actionLabel: 'Nuevo plato', action: 'meal' })
      : mealFranjaFilter === 'fav' && !q ? emptyState({ iconName: 'star', title: 'Sin favoritos', text: 'Márcalos desde el menú «…» de cada plato: salen los primeros al añadirlos al plan.' })
        : emptyState({ iconName: 'search', title: 'Sin resultados', text: 'Prueba con otra búsqueda o franja.' });
    $('mealsGrid').querySelector('[data-empty-action]')?.addEventListener('click', openQuickMeal);
    return;
  }
  $('mealsGrid').innerHTML = items.map(m => {
    const r = m.macros_racion || {};
    const off = !!m.fuera_generador, sinDatos = !m.n_ingredientes;
    return `<div class="meal-item${off ? ' is-off' : ''}" data-meal-item="${m.id}"><button type="button" class="meal-card" data-meal="${m.id}">
      ${thumbHtml(m, 'meal-card-thumb')}
      <span class="meal-card-body">
        <span class="meal-card-franja tiny">${m.favorito ? `${icon('star', 'icon-sm meal-fav')}<span class="sr-only">Favorito · </span>` : ''}${escapeHtml(FRANJA_LABEL[m.franja] || m.franja)}${m.tiempo_preparacion_min ? ` · ${m.tiempo_preparacion_min} min` : ''}</span>
        <span class="meal-card-name">${escapeHtml(m.nombre)}</span>
        <span class="meal-card-macros tabular">${sinDatos ? 'Solo el nombre: faltan sus ingredientes' : `<b>${num(m.kcal_total)}</b> kcal · ${Math.round(m.gramos_recomendados)} g`}</span>
        ${off ? `<span class="gen-off-badge">${icon('ban', 'icon-sm')}Fuera del generador</span>`
    : sinDatos ? '' : `<span class="macro-pills tabular"><span>P ${num(r.proteinas)}</span><span>H ${num(r.carbohidratos)}</span><span>G ${num(r.grasas)}</span></span>`}
      </span></button><div class="meal-acc">${genToggleHtml(m)}
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-meal-menu="${m.id}" aria-label="Acciones de ${escapeHtml(m.nombre)}" title="Acciones" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button></div></div>`;
  }).join('');
}
const mealDe = (id) => allMeals.find(x => x.id === Number(id));
$('mealsGrid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-gen], [data-meal-menu], [data-meal]');
  if (!b) return;
  if (b.dataset.gen) toggleMealGenerator(Number(b.dataset.gen));
  else if (b.dataset.mealMenu) openMenu(b, menuDeCatalogo(mealDe(b.dataset.mealMenu)));
  else openRecipe(Number(b.dataset.meal));
});
$('mealsGrid').addEventListener('contextmenu', (e) => {
  const it = e.target.closest('[data-meal-item]');
  if (!it || e.shiftKey) return;
  e.preventDefault();
  openMenu(it.querySelector('[data-meal-menu]'), menuDeCatalogo(mealDe(it.dataset.mealItem)));
});
function menuDeCatalogo(m) {
  return [
    { label: 'Añadir al plan…', icon: 'calendar-plus', onClick: () => ponerEnPlan(m) },
    { label: 'Añadir a la compra', icon: 'shopping-cart', onClick: () => addPlatosToShopping([{ meal_id: m.id }]) },
    { label: 'Cocinar', icon: 'chef-hat', onClick: () => openCook(m.id) },
    { separator: true },
    { label: m.favorito ? 'Quitar de favoritos' : 'Marcar como favorito', icon: m.favorito ? 'star-off' : 'star', onClick: () => toggleMealFavorite(m.id) },
    { label: m.fuera_generador ? 'Volver a usar en el generador' : 'Sacar del generador', icon: m.fuera_generador ? 'wand-sparkles' : 'ban', onClick: () => toggleMealGenerator(m.id) },
    { label: m.n_ingredientes ? 'Editar' : 'Completar con sus ingredientes', icon: 'pencil', onClick: () => openMealForm(m.id) },
    { separator: true },
    { label: 'Eliminar', icon: 'trash-2', danger: true, onClick: () => deleteMeal(m.id) },
  ];
}

/* ---------- Fuera del generador: el generador semanal, «Sustituir», el plato doble y las sugerencias no lo eligen;
   ponerlo a mano sigue funcionando (comidas/planner.py: PATCH /meals/{id}/generador) ---------- */
function genToggleHtml(m) {
  const off = !!m.fuera_generador;
  const label = off ? `Volver a usar en el generador: ${m.nombre}` : `Sacar del generador: ${m.nombre}`;
  return `<button type="button" class="btn btn-ghost btn-icon btn-sm gen-btn" data-gen="${m.id}" aria-pressed="${off}" aria-label="${escapeHtml(label)}" title="${off ? 'Fuera del generador: pulsa para volver a usarlo' : 'Pulsa para que el generador no lo elija'}">${icon(off ? 'ban' : 'wand-sparkles', 'icon-sm')}</button>`;
}
async function toggleMealGenerator(mealId) {
  const m = allMeals.find(x => x.id === mealId);
  if (!m) return;
  const fuera = !m.fuera_generador;
  await api(`${API}/meals/${mealId}/generador`, { method: 'PATCH', body: { fuera } });
  m.fuera_generador = fuera ? 1 : 0;
  renderMeals();
  paintSub();
  document.querySelector(`#mealsGrid [data-gen="${mealId}"]`)?.focus();
  toast(fuera ? `«${m.nombre}» ya no lo elegirá el generador (a mano sí)` : `«${m.nombre}» vuelve al generador`, {
    action: { label: 'Deshacer', onClick: () => toggleMealGenerator(mealId) },
  });
}

async function openRecipe(mealId, ctx = null) {
  $('recipeBody').innerHTML = `<span class="skeleton skeleton-title"></span>${skeletonRows(5)}`;
  openModal('recipeModal');
  let m;
  try { m = await api(`${API}/meals/${mealId}`); } catch { closeModal('recipeModal'); return; }
  $('recipeTitle').textContent = m.nombre;
  const n = m.nutricion_total, d = m.nutricion_por_100g;
  $('recipeBody').innerHTML = `
    <p class="small muted">${FRANJA_LABEL[m.franja] || ''} · ${Math.round(m.gramos_recomendados)} g por ración${m.es_racion_unica ? ' (receta entera)' : ` de ${Math.round(m.gramos_totales_receta)} g de receta`}${m.tiempo_preparacion_min ? ` · ${m.tiempo_preparacion_min} min` : ''}</p>
    ${!m.kcal_check.ok ? `<p class="atwater warn">${icon('triangle-alert', 'icon-sm')}Las kcal de la receta (${num(m.kcal_check.kcal)}) no cuadran con sus macros (${num(m.kcal_check.esperadas)}). Revisa los ingredientes marcados.</p>` : ''}
    ${m.ingredientes.length ? '' : `<p class="notice">${icon('info')}<span class="grow">Solo tiene el nombre. Con sus ingredientes contará kcal y podrá proponerse solo.</span></p>`}
    <div class="macro-tiles tabular"${m.ingredientes.length ? '' : ' hidden'}>
      ${['kcal', 'proteinas', 'carbohidratos', 'grasas'].map(k => `<div class="macro-tile"><b>${num(n[k])}${k === 'kcal' ? '' : ' g'}</b>
        <span>${{ kcal: 'kcal', proteinas: 'Proteína', carbohidratos: 'Hidratos', grasas: 'Grasa' }[k]}</span>
        <small>${num(d[k])}${k === 'kcal' ? '' : ' g'} / 100 g</small></div>`).join('')}
    </div>
    <h3 class="recipe-h"${m.ingredientes.length ? '' : ' hidden'}>Ingredientes de la receta</h3>
    <ul class="list ing-list"${m.ingredientes.length ? '' : ' hidden'}>${m.ingredientes.map(i => `<li class="list-row">
      <span class="row-main"><span class="row-title">${escapeHtml(i.nombre)}${!i.kcal_check.ok ? ` <span class="warn-dot" title="Sus kcal no cuadran con los macros">${icon('triangle-alert', 'icon-sm')}</span>` : ''}</span>
        <span class="row-sub tabular">${num(i.aporte.kcal)} kcal · P ${num(i.aporte.proteinas, 1)} · H ${num(i.aporte.carbohidratos, 1)} · G ${num(i.aporte.grasas, 1)}</span></span>
      <span class="row-trail tabular">${i.unidades ? `${num(i.unidades, 1)} ${escapeHtml(i.unidad_nombre || 'ud.')} · ` : ''}${num(i.gramos)} g</span></li>`).join('')}</ul>
    ${m.instrucciones.length ? `<h3 class="recipe-h">Pasos</h3><ol class="steps">${m.instrucciones.map(p => `<li><label class="row"><input type="checkbox" class="checkbox"><span>${escapeHtml(p)}</span></label></li>`).join('')}</ol>` : ''}`;
  // Desde el plan, ese plato se mueve o se copia; desde el catálogo, se añade
  $('recipePlanBtn').querySelector('span').textContent = ctx?.plan_id ? 'Mover o copiar…' : 'Al plan…';
  $('recipePlanBtn').onclick = () => {
    closeModal('recipeModal');
    const p = ctx?.plan_id ? platoDelPlan(ctx.plan_id, ctx.item_id) : null;
    if (p) moverConDialogo(p); else ponerEnPlan(m);
  };
  $('recipeEditBtn').onclick = () => { closeModal('recipeModal'); openMealForm(mealId); };
  $('recipeCookBtn').querySelector('span').textContent = ctx?.gramos ? `Cocinar ${num(ctx.gramos)} g` : 'Cocinar';
  $('recipeCookBtn').onclick = () => { closeModal('recipeModal'); openCook(mealId, ctx); };
  $('recipeShopBtn').onclick = async () => {
    await api(`${API}/shopping-list/from-meal/${mealId}`, { method: 'POST' });
    toast('Ingredientes añadidos a la compra');
  };
}

/* ---------- Formulario de plato ---------- */
function ingredientByName(name) {
  const n = normalize(name.trim());
  return allIngredients.find(i => normalize(i.nombre) === n);
}
function addIngredientRow(data = {}) {
  const li = document.createElement('div');
  li.className = 'ing-row';
  const ing = data.id ? allIngredients.find(i => i.id === data.id) : null;
  const useUnits = data.unidades != null && ing?.gramos_por_unidad;
  li.innerHTML = `
    <label class="grow"><span class="sr-only">Ingrediente</span><input type="text" class="input ing-name" list="ingredientOptions" placeholder="Buscar ingrediente" value="${escapeHtml(data.nombre || '')}"></label>
    <label><span class="sr-only">Cantidad</span><input type="number" class="input ing-qty tabular" min="0" step="any" inputmode="decimal" placeholder="Cantidad" value="${useUnits ? data.unidades : (data.gramos ?? '')}"></label>
    <label><span class="sr-only">Unidad</span><select class="select ing-unit"></select></label>
    <span class="ing-kcal tiny muted tabular"></span>
    <button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="Quitar ingrediente">${icon('x', 'icon-sm')}</button>`;
  $('ingredientRows').appendChild(li);
  const nameInput = li.querySelector('.ing-name');
  const unit = li.querySelector('.ing-unit');
  const refreshUnits = () => {
    const ing2 = ingredientByName(nameInput.value);
    const prev = unit.value || (useUnits ? 'ud' : 'g');
    unit.innerHTML = '<option value="g">g</option>' + (ing2?.gramos_por_unidad ? `<option value="ud">${escapeHtml(ing2.unidad_nombre || 'unidad')} (${num(ing2.gramos_por_unidad)} g)</option>` : '');
    unit.value = ing2?.gramos_por_unidad && prev === 'ud' ? 'ud' : 'g';
  };
  refreshUnits();
  nameInput.addEventListener('change', () => { refreshUnits(); recalcMacros(); });
  li.querySelector('.ing-qty').addEventListener('input', recalcMacros);
  unit.addEventListener('change', recalcMacros);
  li.querySelector('button').addEventListener('click', () => { li.remove(); recalcMacros(); });
}
/* ---------- P-10 · Pasos: un paso por línea; pegar una receta entera la parte (por líneas o «1.», «2.»…) ---------- */
const fmtDur = (seg) => seg >= 3600 ? `${Math.floor(seg / 3600)} h${seg % 3600 ? ` ${Math.round((seg % 3600) / 60)} min` : ''}`
  : seg >= 60 ? `${Math.round(seg / 60 * 10) / 10} min`.replace('.', ',') : `${seg} s`;
async function partirPasos(texto) {
  if (!texto.trim()) return [];
  try { return (await api(`${API}/meals/pasos/partir`, { method: 'POST', body: { texto }, quiet: true })).pasos; }
  catch { return texto.split('\n').map(t => t.trim()).filter(Boolean).map(t => ({ texto: t, tiempos: [] })); }
}
let stepsTimer = 0, stepsSeq = 0;
function renderStepsPreview(pasos) {
  $('mealStepsCount').textContent = pasos.length ? `${pasos.length} paso${pasos.length === 1 ? '' : 's'}` : '';
  $('mealStepsPrev').innerHTML = pasos.map(p => `<li><span>${escapeHtml(p.texto)}</span>${p.tiempos.map(t => `<span class="step-time tabular">${icon('timer', 'icon-sm')}${fmtDur(t)}</span>`).join('')}</li>`).join('');
}
function updateStepsPreview(now = false) {
  clearTimeout(stepsTimer);
  const run = async () => { const seq = ++stepsSeq; const pasos = await partirPasos($('mealSteps').value); if (seq === stepsSeq) renderStepsPreview(pasos); };
  if (now) return run();
  stepsTimer = setTimeout(run, 250);
}
$('mealSteps').addEventListener('input', () => updateStepsPreview());
$('mealSteps').addEventListener('paste', () => {
  // Tras pegar, el texto entero queda con un paso por línea (lo de antes no cambia si ya lo estaba)
  setTimeout(async () => {
    const ta = $('mealSteps');
    const pasos = await partirPasos(ta.value);
    const limpio = pasos.map(p => p.texto).join('\n');
    if (limpio && limpio !== ta.value.trim()) {
      ta.value = limpio;
      ta.setSelectionRange(limpio.length, limpio.length);
      toast(`Receta partida en ${pasos.length} paso${pasos.length === 1 ? '' : 's'}`, { type: 'info' });
    }
    renderStepsPreview(pasos);
  }, 0);
});
function collectIngredients() {
  const out = [], unknown = [];
  $('ingredientRows').querySelectorAll('.ing-row').forEach(row => {
    const name = row.querySelector('.ing-name').value.trim();
    const qty = parseFloat(row.querySelector('.ing-qty').value);
    if (!name) return;
    const ing = ingredientByName(name);
    if (!ing) { unknown.push(name); return; }
    if (!qty || qty <= 0) return;
    const units = row.querySelector('.ing-unit').value === 'ud';
    out.push({ ing, item: units ? { ingredient_id: ing.id, unidades: qty } : { ingredient_id: ing.id, gramos: qty }, gramos: units ? qty * ing.gramos_por_unidad : qty, row });
  });
  return { out, unknown };
}
function recalcMacros() {
  const { out } = collectIngredients();
  const tot = { kcal: 0, proteinas: 0, carbohidratos: 0, grasas: 0 };
  let gramos = 0;
  $('ingredientRows').querySelectorAll('.ing-kcal').forEach(el => { el.textContent = ''; });
  out.forEach(({ ing, gramos: g, row }) => {
    const f = g / 100;
    tot.kcal += ing.kcal_100g * f; tot.proteinas += ing.proteinas_100g * f;
    tot.carbohidratos += ing.carbohidratos_100g * f; tot.grasas += ing.grasas_100g * f;
    gramos += g;
    row.querySelector('.ing-kcal').textContent = `${num(ing.kcal_100g * f)} kcal`;
  });
  const unica = $('mealUnica').checked;
  const racion = unica ? gramos : (parseFloat($('mealGramos').value) || 0);
  const factor = gramos ? racion / gramos : 0;
  $('mealGramosHint').textContent = gramos ? `Receta completa: ${num(gramos)} g` : '0 = se sugiere al guardar';
  $('macroPreview').innerHTML = gramos ? `
    <div class="macro-tiles tabular">
      ${['kcal', 'proteinas', 'carbohidratos', 'grasas'].map(k => `<div class="macro-tile"><b>${num(tot[k] * factor)}${k === 'kcal' ? '' : ' g'}</b>
        <span>${{ kcal: 'kcal / ración', proteinas: 'Proteína', carbohidratos: 'Hidratos', grasas: 'Grasa' }[k]}</span>
        <small>receta: ${num(tot[k])}${k === 'kcal' ? '' : ' g'}</small></div>`).join('')}
    </div>` : '<p class="small muted">Añade ingredientes para ver los macros.</p>';
}
$('mealGramos').addEventListener('input', recalcMacros);
$('mealUnica').addEventListener('change', () => { $('mealGramos').disabled = $('mealUnica').checked; recalcMacros(); });

async function openMealForm(mealId = null) {
  if (!allIngredients.length) await loadIngredients();
  $('mealForm').reset();
  $('ingredientRows').innerHTML = '';
  $('mealSteps').value = '';
  $('mealEditingId').value = mealId || '';
  $('mealDeleteBtn').hidden = !mealId;
  $('mealGramos').disabled = false;
  if (mealId) {
    const m = await api(`${API}/meals/${mealId}`);
    $('mealFormTitle').textContent = 'Editar plato';
    $('mealNombre').value = m.nombre;
    $('mealFranja').value = m.franja;
    $('mealTiempo').value = m.tiempo_preparacion_min || 0;
    $('mealGramos').value = Math.round(m.gramos_recomendados);
    $('mealUnica').checked = m.es_racion_unica;
    $('mealGramos').disabled = m.es_racion_unica;
    $('mealTags').value = m.tags || '';
    $('mealImage').value = m.image_url && !m.image_url.startsWith('/static/') ? m.image_url : '';
    $('mealImage').dataset.current = m.image_url || '';
    m.ingredientes.forEach(i => addIngredientRow(i));
    $('mealSteps').value = m.instrucciones.join('\n');
  } else {
    $('mealFormTitle').textContent = 'Nuevo plato';
    $('mealImage').dataset.current = '';
    addIngredientRow(); addIngredientRow();
  }
  delete $('mealImage').dataset.preview;
  paintMealPhoto();
  recalcMacros();
  updateStepsPreview(true);
  openModal('mealFormModal', { focus: '#mealNombre' });
}
/* ---------- Foto del plato: vista previa, «Buscar foto» (candidatas de la web) y «Quitar» ---------- */
function paintMealPhoto() {
  const input = $('mealImage');
  const url = input.value.trim() || input.dataset.current || '';
  const shown = input.dataset.preview || url;
  $('mealPhotoPreview').innerHTML = shown ? `<img src="${escapeHtml(shown)}" alt="" referrerpolicy="no-referrer">` : icon('image');
  $('mealPhotoClear').hidden = !url;
}
function clearMealPhoto() {
  const input = $('mealImage');
  input.value = '';
  input.dataset.current = '';
  delete input.dataset.preview;
  paintMealPhoto();
}
function openPhotoPicker() {
  $('photoQuery').value = $('mealNombre').value.trim();
  openModal('photoPicker', { focus: '#photoQuery' });
  searchPhotos();
}
let photoOptions = [];
async function searchPhotos() {
  const q = $('photoQuery').value.trim(), grid = $('photoGrid');
  if (q.length < 2) { grid.innerHTML = stateView({ kind: 'empty', title: 'Escribe el nombre del plato', compact: true }); return; }
  grid.innerHTML = '<span class="skeleton photo-skel"></span>'.repeat(6);
  let r;
  try { r = await api(`${API}/photo-search?q=${encodeURIComponent(q)}`, { quiet: true }); }
  catch { showState(grid, loadFailed('No se pudieron buscar fotos', true), searchPhotos); return; }
  photoOptions = r.options || [];
  grid.innerHTML = photoOptions.length
    ? photoOptions.map((o, i) => `<button type="button" class="photo-option" data-photo="${i}" aria-label="Elegir esta foto${o.title ? `: ${escapeHtml(o.title)}` : ''}">
        <img src="${escapeHtml(o.thumbnail || o.image)}" alt="" loading="lazy" referrerpolicy="no-referrer"></button>`).join('')
    : stateView({ kind: 'no-results', title: `Ninguna foto para «${q}»`, text: 'Prueba con otras palabras, por ejemplo el ingrediente principal.', compact: true });
}
$('photoSearchForm').addEventListener('submit', (e) => { e.preventDefault(); searchPhotos(); });
$('photoGrid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-photo]');
  if (!b) return;
  const o = photoOptions[Number(b.dataset.photo)];
  $('mealImage').value = o.image;
  $('mealImage').dataset.preview = o.thumbnail || o.image;
  paintMealPhoto();
  closeModal('photoPicker');
});
$('mealImage').addEventListener('input', () => { delete $('mealImage').dataset.preview; paintMealPhoto(); });

async function suggestGramos() {
  const { out } = collectIngredients();
  if (!out.length) { toast('Añade ingredientes con cantidad primero', { type: 'info' }); return; }
  const r = await api(`${API}/meals/suggest-gramos`, { method: 'POST', body: { franja: $('mealFranja').value, ingredientes: out.map(o => o.item) } });
  $('mealGramos').value = Math.round(r.gramos_recomendados);
  recalcMacros();
}
$('mealForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { out, unknown } = collectIngredients();
  if (unknown.length) { toast(`No existe en tus ingredientes: ${unknown.join(', ')}`, { type: 'error' }); return; }
  const id = $('mealEditingId').value;
  const imageInput = $('mealImage').value.trim();
  const payload = {
    nombre: $('mealNombre').value.trim(), franja: $('mealFranja').value, tags: $('mealTags').value.trim(),
    tiempo_preparacion_min: parseInt($('mealTiempo').value, 10) || 0,
    gramos_recomendados: parseFloat($('mealGramos').value) || 0, es_racion_unica: $('mealUnica').checked,
    instrucciones: (await partirPasos($('mealSteps').value)).map(p => p.texto),
    image_url: imageInput || $('mealImage').dataset.current || '', image_source: 'manual',
    ingredientes: out.map(o => o.item),
  };
  await api(id ? `${API}/meals/${id}` : `${API}/meals`, { method: id ? 'PATCH' : 'POST', body: payload });
  closeModal('mealFormModal');
  toast(id ? 'Plato actualizado' : 'Plato creado');
  await loadMeals();
  loadPlan();
});
$('mealDeleteBtn').addEventListener('click', () => deleteMeal($('mealEditingId').value));
async function deleteMeal(id) {
  const ok = await uiConfirm('¿Eliminar este plato?', 'Irá a la papelera durante 30 días y saldrá de los planes donde aparezca; si lo restauras, vuelve a ellos.', { confirmLabel: 'Eliminar', danger: true });
  if (!ok) return;
  const res = await api(`${API}/meals/${id}`, { method: 'DELETE' });
  if ($('mealFormModal').open) closeModal('mealFormModal');
  undoToast('Plato en la papelera', res, async () => { await loadMeals(); loadPlan(); });
  await loadMeals();
  loadPlan();
}

/* =====================================================================
   P-10 · MODO COCINA: un paso por pantalla, ingredientes de ese paso para tu ración, temporizadores, pantalla encendida
   ===================================================================== */
const cook = { data: null, ctx: null, i: 0, timers: [], tick: 0, lock: null, seq: 0 };
const mmss = (s) => { s = Math.max(0, Math.ceil(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
const cantidad = (i) => `${i.unidades ? `${num(i.unidades, 1)} ${escapeHtml(i.unidad || 'ud.')} · ` : ''}${num(i.gramos, i.gramos < 10 ? 1 : 0)} g`;

async function openCook(mealId, ctx = null) {
  let data;
  try { data = await api(`${API}/meals/${mealId}/cocina${ctx?.gramos ? `?gramos=${ctx.gramos}` : ''}`); } catch { return; }
  Object.assign(cook, { data, ctx, i: 0 });
  $('cookTitle').textContent = data.nombre;
  const dlg = $('cookModal');
  openModal(dlg, { onClose: closeCookExtras, focus: '#cookNext' });
  try { if (dlg.requestFullscreen && matchMedia('(max-width: 767px), (pointer: coarse)').matches) await dlg.requestFullscreen({ navigationUI: 'hide' }); } catch { /* sin pantalla completa: el diálogo ya la ocupa */ }
  await keepAwake();
  renderCook();
}
async function keepAwake() {
  cook.lock = null;
  if ('wakeLock' in navigator && window.isSecureContext) {
    try { cook.lock = await navigator.wakeLock.request('screen'); } catch { cook.lock = null; }
  }
  paintCookSub();
}
function paintCookSub() {
  const d = cook.data;
  if (!d) return;
  const awake = cook.lock && !cook.lock.released;
  $('cookSub').innerHTML = `${num(d.gramos)} g${d.gramos !== d.gramos_estandar ? ' (tu ración)' : ''} · ${d.pasos.length} paso${d.pasos.length === 1 ? '' : 's'}
    · <span class="${awake ? '' : 'cook-warn'}">${awake ? 'Pantalla siempre encendida' : (window.isSecureContext ? 'La pantalla puede apagarse' : 'La pantalla puede apagarse (necesita HTTPS)')}</span>`;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && $('cookModal').open) keepAwake(); });
function closeCookExtras() {
  try { cook.lock?.release(); } catch {}
  cook.lock = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  cook.timers = []; clearInterval(cook.tick); cook.tick = 0;
  $('cookTimers').innerHTML = ''; delete $('cookTimers').dataset.html;
}
// Esc con temporizadores en marcha pregunta igual que el botón de salir
$('cookModal').addEventListener('cancel', (e) => {
  if (cook.timers.some(t => !t.done)) { e.preventDefault(); $('cookClose').click(); }
});
$('cookClose').addEventListener('click', async () => {
  if (cook.timers.some(t => !t.done)) {
    const ok = await uiConfirm('¿Salir del modo cocina?', 'Hay temporizadores en marcha y se pararán.', { confirmLabel: 'Salir', danger: true });
    if (!ok) return;
  }
  closeModal('cookModal');
});

function cookScreens() { return cook.data.pasos.length + 2; } // ingredientes · pasos · listo
function renderCook() {
  const d = cook.data, n = d.pasos.length, i = cook.i, total = cookScreens();
  const stage = $('cookStage');
  let html;
  if (i === 0) {
    html = `<h3 class="cook-step">Ten a mano</h3>
      <ul class="cook-ings cook-ings-all">${d.ingredientes.map(x => `<li><label class="row"><input type="checkbox" class="checkbox"><span class="grow">${escapeHtml(x.nombre)}</span><b class="tabular">${cantidad(x)}</b></label></li>`).join('')}</ul>
      ${n ? '' : '<p class="muted">Este plato aún no tiene pasos: escríbelos en «Editar» (uno por línea).</p>'}`;
  } else if (i <= n) {
    const p = d.pasos[i - 1];
    const ings = p.ingredientes.map(k => d.ingredientes[k]).filter(Boolean);
    html = `<p class="cook-step">${escapeHtml(p.texto)}</p>
      ${ings.length ? `<ul class="cook-ings">${ings.map(x => `<li><span>${escapeHtml(x.nombre)}</span><b class="tabular">${cantidad(x)}</b></li>`).join('')}</ul>` : ''}
      ${p.tiempos.length ? `<div class="cook-timer-btns">${p.tiempos.map(t => `<button type="button" class="btn btn-tinted btn-lg" data-cook-timer="${t}">${icon('timer')}<span>Temporizador ${fmtDur(t)}</span></button>`).join('')}</div>` : ''}`;
  } else {
    html = `<div class="cook-done">${icon('chef-hat')}<h3 class="cook-step">¡Listo!</h3>
      <p class="muted">${escapeHtml(d.nombre)} · ${num(d.gramos)} g</p>
      <button type="button" class="btn btn-primary btn-lg" id="cookMark">${icon('check')}<span>Marcar como cocinado</span></button></div>`;
  }
  stage.innerHTML = html;
  stage.scrollTop = 0;
  $('cookBar').style.transform = `scaleX(${i / (total - 1)})`;
  $('cookCount').textContent = i === 0 ? 'Ingredientes' : i <= n ? `Paso ${i} de ${n}` : 'Fin';
  $('cookPrev').disabled = i === 0;
  $('cookNext').hidden = i === total - 1;
  $('cookNext').querySelector('span').textContent = i === 0 ? (n ? 'Empezar' : 'Terminar') : i === n ? 'Terminar' : 'Siguiente';
  stage.querySelectorAll('[data-cook-timer]').forEach(b => b.addEventListener('click', () => startCookTimer(parseInt(b.dataset.cookTimer, 10), `Paso ${i}`)));
  $('cookMark')?.addEventListener('click', markCooked);
}
function cookGo(delta) {
  const next = Math.max(0, Math.min(cookScreens() - 1, cook.i + delta));
  if (next === cook.i) return;
  cook.i = next;
  renderCook();
  ($('cookNext').hidden ? $('cookMark') : $('cookNext'))?.focus({ preventScroll: true });
}
$('cookPrev').addEventListener('click', () => cookGo(-1));
$('cookNext').addEventListener('click', () => cookGo(1));
$('cookModal').addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select')) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); cookGo(1); }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); cookGo(-1); }
});
// Deslizar: horizontal y decidido (no estorba al desplazamiento vertical ni a los botones)
(() => {
  let x0 = null, y0 = 0;
  const stage = $('cookStage');
  stage.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') { x0 = e.clientX; y0 = e.clientY; } });
  stage.addEventListener('pointerup', (e) => {
    if (x0 === null) return;
    const dx = e.clientX - x0, dy = e.clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) cookGo(dx < 0 ? 1 : -1);
  });
  stage.addEventListener('pointercancel', () => { x0 = null; });
})();

/* Temporizadores: siguen al cambiar de paso; el tiempo sale de Date.now (no se atrasan si el móvil frena la pestaña) */
function startCookTimer(seg, label) {
  const id = ++cook.seq;
  cook.timers.push({ id, label, total: seg, end: Date.now() + seg * 1000, done: false });
  primeBeep();
  paintTimers();
  if (!cook.tick) cook.tick = setInterval(paintTimers, 500);
}
function paintTimers() {
  const now = Date.now();
  cook.timers.forEach(t => {
    if (!t.done && now >= t.end) { t.done = true; timerDone(t); }
  });
  if (!cook.timers.some(t => !t.done) && cook.tick) { clearInterval(cook.tick); cook.tick = 0; }
  const box = $('cookTimers');
  const html = cook.timers.map(t => `<span class="cook-pill${t.done ? ' is-done' : ''}" data-t="${t.id}">
      ${icon(t.done ? 'bell-ring' : 'timer', 'icon-sm')}<span class="tabular">${t.done ? '¡Ya!' : mmss((t.end - now) / 1000)}</span><span class="cook-pill-label">${escapeHtml(t.label)}</span>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-t-stop="${t.id}" aria-label="${t.done ? 'Quitar' : 'Parar'} temporizador de ${escapeHtml(t.label)}">${icon('x', 'icon-sm')}</button></span>`).join('');
  // Solo se repinta si cambia algo (el foco no salta en cada medio segundo)
  if (box.dataset.html !== html) {
    const focusId = document.activeElement?.dataset?.tStop;
    box.innerHTML = html; box.dataset.html = html;
    if (focusId) box.querySelector(`[data-t-stop="${focusId}"]`)?.focus({ preventScroll: true });
  }
}
$('cookTimers').addEventListener('click', (e) => {
  const b = e.target.closest('[data-t-stop]');
  if (!b) return;
  cook.timers = cook.timers.filter(t => t.id !== parseInt(b.dataset.tStop, 10));
  paintTimers();
  $('cookStage').focus({ preventScroll: true });
});
let beepCtx = null;
function primeBeep() {
  // El audio solo arranca tras un gesto: se prepara al pulsar «Temporizador»
  try { beepCtx ??= new (window.AudioContext || window.webkitAudioContext)(); if (beepCtx.state === 'suspended') beepCtx.resume(); } catch { beepCtx = null; }
}
function timerDone(t) {
  $('cookAlert').textContent = `${t.label}: tiempo cumplido (${fmtDur(t.total)})`;
  toast(`${t.label}: ¡tiempo! (${fmtDur(t.total)})`, { type: 'info' });
  try { navigator.vibrate?.([300, 150, 300, 150, 300]); } catch {}
  if (!beepCtx) return;
  try {
    const t0 = beepCtx.currentTime;
    [0, 0.35, 0.7].forEach(off => {
      const o = beepCtx.createOscillator(), g = beepCtx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(beepCtx.destination);
      g.gain.setValueAtTime(0.0001, t0 + off); g.gain.exponentialRampToValueAtTime(0.3, t0 + off + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.25);
      o.start(t0 + off); o.stop(t0 + off + 0.26);
    });
  } catch {}
}
async function markCooked() {
  const d = cook.data, ctx = cook.ctx;
  const r = await api(`${API}/cocinados`, { method: 'POST', body: { meal_id: d.meal_id, plan_id: ctx?.plan_id || null, item_id: ctx?.item_id || null, gramos: d.gramos } });
  closeModal('cookModal');
  loadPlan();
  toast(`${d.nombre}: cocinado`, { action: { label: 'Deshacer', onClick: async () => { await api(`${API}/cocinados/${r.id}`, { method: 'DELETE' }); loadPlan(); } } });
}

/* =====================================================================
   INGREDIENTES
   ===================================================================== */
async function loadIngredients() {
  try {
    allIngredients = (await api(`${API}/ingredients`, { quiet: true })).ingredients;
  } catch { return; }
  $('ingredientOptions').innerHTML = allIngredients.map(i => `<option value="${escapeHtml(i.nombre)}">`).join('');
  $('ingCategoria').innerHTML = Object.entries(CAT_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  renderIngredients();
  paintSub();
}
$('ingSearch').addEventListener('input', renderIngredients);
$('ingCat').addEventListener('click', () => {
  const cuantos = (c) => allIngredients.filter(i => !c || i.categoria === c).length;
  const cats = [...new Set(allIngredients.map(i => i.categoria))].sort((a, b) => (CAT_LABELS[a] || a).localeCompare(CAT_LABELS[b] || b, 'es'));
  openMenu($('ingCat'), ['', ...cats].map(c => ({ label: `${c ? CAT_LABELS[c] || c : 'Todas las categorías'} (${cuantos(c)})`, checked: c === ingCatFilter,
    onClick: () => { ingCatFilter = c; $('ingCatLabel').textContent = c ? CAT_LABELS[c] || c : 'Todas las categorías'; renderIngredients(); } })));
});
const ING_COLS = [['nombre', 'Ingrediente', ''], ['categoria', 'Categoría', 'hide-mobile'], ['kcal_100g', 'kcal', 'num'], ['proteinas_100g', 'Prot.', 'num'],
  ['carbohidratos_100g', 'Hidr.', 'num'], ['grasas_100g', 'Grasa', 'num'], ['gramos_por_unidad', 'g/ud.', 'num hide-mobile']];
$('ingredientsTable').addEventListener('click', (e) => {
  const b = e.target.closest('[data-orden]');
  if (!b) return;
  const k = b.dataset.orden, texto = k === 'nombre' || k === 'categoria';
  // Los nombres, de la A a la Z; las cifras, de más a menos; otra pulsación le da la vuelta
  ingOrden = ingOrden.k === k ? { k, dir: -ingOrden.dir } : { k, dir: texto ? 1 : -1 };
  renderIngredients();
  $('ingredientsTable').querySelector(`[data-orden="${k}"]`)?.focus();
});

function renderIngredients() {
  const issues = allIngredients.filter(i => !i.kcal_check.ok);
  $('ingValidation').innerHTML = issues.length ? `<div class="notice warn">
      ${icon('triangle-alert')}<span class="grow"><b>${issues.length} ingrediente${issues.length > 1 ? 's' : ''}</b> con kcal que no cuadran con 4·P + 4·H + 9·G.</span>
      <button type="button" class="btn btn-sm" id="toggleIssues">${ingOnlyIssues ? 'Ver todos' : 'Ver solo esos'}</button></div>` : '';
  $('toggleIssues')?.addEventListener('click', () => { ingOnlyIssues = !ingOnlyIssues; renderIngredients(); });
  const q = normalize($('ingSearch').value);
  const items = allIngredients.filter(i => (!ingCatFilter || i.categoria === ingCatFilter) && (!q || normalize(i.nombre).includes(q)) && (!ingOnlyIssues || !i.kcal_check.ok));
  if (ingOrden.k) {
    const { k, dir } = ingOrden;
    items.sort((a, b) => dir * (typeof a[k] === 'string' ? a[k].localeCompare(b[k], 'es') : (a[k] || 0) - (b[k] || 0)));
  }
  if (!items.length) {
    $('ingredientsTable').innerHTML = emptyState({ iconName: 'search', title: allIngredients.length ? 'Sin resultados' : 'Aún no hay ingredientes', compact: true });
    return;
  }
  $('ingredientsTable').innerHTML = `<div class="table-wrap"><table class="table ing-table">
    <thead><tr>${ING_COLS.map(([k, l, cls]) => { const on = ingOrden.k === k; return `<th class="${cls}"${on ? ` aria-sort="${ingOrden.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" class="th-btn" data-orden="${k}">${l}${on ? icon(ingOrden.dir > 0 ? 'chevron-up' : 'chevron-down', 'icon-sm') : ''}</button></th>`; }).join('')}<th><span class="sr-only">Acciones</span></th></tr></thead>
    <tbody>${items.map(i => `<tr>
      <td><button type="button" class="link-btn" data-edit-ing="${i.id}">${escapeHtml(i.nombre)}</button>
        ${!i.kcal_check.ok ? `<span class="warn-dot" title="Declaradas ${num(i.kcal_check.kcal)} kcal; por macros serían ${num(i.kcal_check.esperadas)}">${icon('triangle-alert', 'icon-sm')}</span>` : ''}</td>
      <td class="hide-mobile"><span class="tag">${escapeHtml(CAT_LABELS[i.categoria] || i.categoria)}</span></td>
      ${[['kcal_100g', 0, 'kcal'], ['proteinas_100g', 1, 'proteínas'], ['carbohidratos_100g', 1, 'hidratos'], ['grasas_100g', 1, 'grasas']].map(([k, d, l]) =>
        `<td class="num"><button type="button" class="ing-cell tabular" data-ing-cell="${k}" data-ing="${i.id}" aria-label="${escapeHtml(i.nombre)}: ${l} ${num(i[k], d)}; cambiar" title="Cambiar (Intro guarda, Esc cancela)">${num(i[k], d)}</button></td>`).join('')}
      <td class="num hide-mobile">${i.gramos_por_unidad ? num(i.gramos_por_unidad) : '—'}</td>
      <td class="num"><button type="button" class="btn btn-ghost btn-icon btn-sm" data-ing-menu="${i.id}" aria-label="Acciones de ${escapeHtml(i.nombre)}" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button></td>
    </tr>`).join('')}</tbody></table></div>
    <p class="tiny subtle ing-pie">${items.length} de ${allIngredients.length} · valores por 100 g</p>`;
  $('ingredientsTable').querySelectorAll('[data-edit-ing]').forEach(b => b.addEventListener('click', () => openIngredientForm(parseInt(b.dataset.editIng, 10))));
  $('ingredientsTable').querySelectorAll('[data-ing-cell]').forEach(b => b.addEventListener('click', () => editIngredientCell(b)));
  $('ingredientsTable').querySelectorAll('[data-ing-menu]').forEach(b => b.addEventListener('click', () => {
    const ing = allIngredients.find(x => x.id === parseInt(b.dataset.ingMenu, 10));
    openMenu(b, [
      { label: 'Editar', icon: 'pencil', onClick: () => openIngredientForm(ing.id) },
      { label: 'Añadir a la compra', icon: 'shopping-cart', onClick: () => addIngredientToShopping(ing) },
      { label: ing.esencial ? 'Quitar de esenciales' : 'Marcar como esencial', icon: ing.esencial ? 'x' : 'bookmark-plus', onClick: () => toggleEsencial(ing) },
      { separator: true },
      { label: 'Eliminar', icon: 'trash-2', danger: true, onClick: () => deleteIngredient(ing) },
    ]);
  }));
}

async function toggleEsencial(ing) {
  if (ing.esencial) await api(`${API}/esenciales/${ing.id}`, { method: 'DELETE' });
  else await api(`${API}/esenciales/${ing.id}`, { method: 'PUT', body: { gramos: ing.esencial_gramos || null } });
  toast(ing.esencial ? `${ing.nombre} ya no es esencial` : `${ing.nombre} es esencial: lo verás junto a la lista de la compra`);
  await loadIngredients();
  loadEsenciales();
}

const ING_FIELDS = [['ingKcal', 'kcal_100g'], ['ingProt', 'proteinas_100g'], ['ingCarb', 'carbohidratos_100g'], ['ingFat', 'grasas_100g'],
  ['ingSat', 'grasas_saturadas_100g'], ['ingSugar', 'azucares_100g'], ['ingSalt', 'sal_100g'], ['ingTrans', 'grasas_trans_100g']];
function openIngredientForm(id = null) {
  $('ingForm').reset();
  $('ingEditingId').value = id || '';
  $('ingFormTitle').textContent = id ? 'Editar ingrediente' : 'Nuevo ingrediente';
  if (id) {
    const ing = allIngredients.find(i => i.id === id);
    $('ingNombre').value = ing.nombre;
    $('ingCategoria').value = ing.categoria;
    ING_FIELDS.forEach(([el, k]) => { $(el).value = ing[k] ?? ''; });
    $('ingGpu').value = ing.gramos_por_unidad ?? '';
    $('ingUnidad').value = ing.unidad_nombre ?? '';
    $('ingEsencial').checked = !!ing.esencial;
    $('ingEsGramos').value = ing.esencial_gramos ?? '';
  }
  updateAtwater();
  openModal('ingredientModal', { focus: '#ingNombre' });
}
function updateAtwater() {
  const v = (id) => parseFloat($(id).value) || 0;
  const kcal = v('ingKcal'), exp = 4 * v('ingProt') + 4 * v('ingCarb') + 9 * v('ingFat');
  const diff = kcal - exp, pct = Math.abs(diff) / Math.max(kcal, exp, 1) * 100;
  const el = $('ingAtwater');
  if (!kcal && !exp) { el.textContent = ''; el.className = 'atwater'; return; }
  const ok = Math.abs(diff) <= 20 || pct <= 12;
  el.className = 'atwater ' + (ok ? 'ok' : 'warn');
  el.innerHTML = ok ? `${icon('circle-check', 'icon-sm')}Cuadra: por macros serían ${num(exp)} kcal.`
    : `${icon('triangle-alert', 'icon-sm')}No cuadra: por macros serían ${num(exp)} kcal (diferencia ${num(diff)}). Revisa los valores; la fibra o el alcohol explican diferencias pequeñas.`;
}
['ingKcal', 'ingProt', 'ingCarb', 'ingFat'].forEach(id => $(id).addEventListener('input', updateAtwater));
$('ingForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('ingEditingId').value;
  const payload = { nombre: $('ingNombre').value.trim(), categoria: $('ingCategoria').value,
    gramos_por_unidad: parseFloat($('ingGpu').value) || null, unidad_nombre: $('ingUnidad').value.trim() || null };
  ING_FIELDS.forEach(([el, k]) => { payload[k] = parseFloat($(el).value) || 0; });
  let saved;
  try {
    saved = await api(id ? `${API}/ingredients/${id}` : `${API}/ingredients`, { method: id ? 'PATCH' : 'POST', body: payload });
  } catch { return; }
  // P-9 · Esencial y cantidad habitual (solo si cambia)
  const ingId = id ? parseInt(id, 10) : saved?.id;
  const antes = id ? allIngredients.find(i => i.id === ingId) : null;
  const es = $('ingEsencial').checked, esG = parseFloat($('ingEsGramos').value) > 0 ? parseFloat($('ingEsGramos').value) : null;
  if (ingId && (es !== !!antes?.esencial || (es && esG !== (antes?.esencial_gramos ?? null)))) {
    await api(`${API}/esenciales/${ingId}`, es ? { method: 'PUT', body: { gramos: esG } } : { method: 'DELETE' });
    loadEsenciales();
  }
  closeModal('ingredientModal');
  toast(id ? 'Ingrediente actualizado' : 'Ingrediente creado');
  await loadIngredients();
  loadMeals();
  loadPlan();
});
async function deleteIngredient(ing) {
  const ok = await uiConfirm(`¿Eliminar «${ing.nombre}»?`, 'Irá a la papelera durante 30 días y saldrá de las recetas que lo usan; si lo restauras, vuelve a ellas.', { confirmLabel: 'Eliminar', danger: true });
  if (!ok) return;
  const res = await api(`${API}/ingredients/${ing.id}`, { method: 'DELETE' });
  undoToast('Ingrediente en la papelera', res, async () => { await loadIngredients(); loadMeals(); loadPlan(); });
  await loadIngredients();
  loadMeals();
}

/* =====================================================================
   LISTA DE LA COMPRA
   ===================================================================== */
const SOURCE_LABEL = { manual: 'Manual', planificador: 'Plan', mixto: 'Plan y manual', catalogo: 'Catálogo', esencial: 'Esencial' };
// En el orden en que se recorre la tienda; lo que no es un ingrediente del catálogo, al final
const SHOP_ORDEN = ['verdura', 'fruta', 'proteina', 'lacteo', 'legumbre', 'cereal', 'grasa', 'General'];
const SHOP_GRUPO = { verdura: 'Verdura', fruta: 'Fruta', proteina: 'Carne, pescado y huevos', lacteo: 'Lácteos', legumbre: 'Legumbres', cereal: 'Cereales y pan', grasa: 'Aceites y frutos secos', General: 'Despensa', '': 'Otras cosas' };
async function loadShoppingList() {
  let data;
  loadEsenciales();
  try { data = await api(`${API}/shopping-list`, { quiet: true }); } catch {
    showState($('shopLists'), loadFailed('No se pudo cargar la lista'), loadShoppingList);
    return;
  }
  const pend = data.items.filter(i => !i.comprado), done = data.items.filter(i => i.comprado);
  shopResumen = data.items.length ? `${num(pend.length)} por comprar · ${num(done.length)} en el carro` : 'Nada por comprar';
  paintSub();
  if (!data.items.length) {
    $('shopLists').innerHTML = emptyState({ iconName: 'shopping-cart', title: 'La lista está vacía', text: 'Escribe arriba lo que falta o trae los ingredientes del plan de la semana.', actionLabel: 'Desde el plan', action: 'plan' });
    $('shopLists').querySelector('[data-empty-action]')?.addEventListener('click', generateWeekShoppingList);
    return;
  }
  const row = (i) => {
    const nombre = escapeHtml(i.ingredient_nombre || i.nombre_libre);
    const sub = [SOURCE_LABEL[i.source] || i.source, i.gramos_por_unidad && i.cantidad_gramos ? `≈ ${num(i.cantidad_gramos / i.gramos_por_unidad, 1)} ${escapeHtml(i.unidad_nombre || 'ud.')}` : '',
      i.plan_semana ? `semana del ${new Date(i.plan_semana + 'T00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}` : ''].filter(Boolean).join(' · ');
    return `<li class="list-row shop-row${i.comprado ? ' is-done' : ''}" data-id="${i.id}">
    <label class="check-hit"><input type="checkbox" class="checkbox" data-shop-check="${i.id}" ${i.comprado ? 'checked' : ''} aria-label="${nombre}"></label>
    <span class="row-main"><span class="row-title"><span class="shop-strike">${nombre}</span></span><span class="row-sub">${sub}</span></span>
    <label class="grams-input"><span class="sr-only">Cantidad de ${nombre}</span><input type="number" class="input input-sm tabular" min="0" step="10" value="${Math.round(i.cantidad_gramos) || ''}" placeholder="—" data-nativo data-shop-qty="${i.id}"><span>g</span></label>
    <button type="button" class="btn btn-ghost btn-icon btn-sm" data-shop-del="${i.id}" aria-label="Quitar ${nombre}" title="Quitar">${icon('x', 'icon-sm')}</button></li>`;
  };
  const grupoDe = (i) => (i.ingredient_id ? (SHOP_ORDEN.includes(i.categoria) ? i.categoria : 'General') : '');
  const grupos = [...SHOP_ORDEN, ''].map(g => [g, pend.filter(i => grupoDe(i) === g)]).filter(([, l]) => l.length);
  const pintar = () => {
    $('shopLists').innerHTML = `
      <section aria-labelledby="shopPend"><h2 class="shop-h" id="shopPend">Por comprar <span class="badge tabular" data-roll="pend">${pend.length}</span></h2>
        ${!pend.length ? '<p class="small muted">Todo en el carro.</p>' : grupos.map(([g, l]) => `${grupos.length > 1 ? `<h3 class="shop-cat">${SHOP_GRUPO[g]}</h3>` : ''}<ul class="list">${l.map(row).join('')}</ul>`).join('')}</section>
      ${done.length ? `<section aria-labelledby="shopDone"><h2 class="shop-h" id="shopDone">En el carro <span class="badge tabular" data-roll="done">${done.length}</span><span class="grow"></span>
        <button type="button" class="btn btn-ghost btn-sm" data-shop-done>${icon('check-check', 'icon-sm')}Quitar los del carro</button></h2><ul class="list">${done.map(row).join('')}</ul></section>` : ''}`;
  };
  // Lo que se marca viaja al carro (y lo que se desmarca vuelve) desde su sitio; los contadores ruedan
  if (window.Mov) Mov.keepRoll($('shopLists'), '[data-roll]', 'data-roll', () => Mov.flipList($('shopLists'), '.shop-row', (el) => el.dataset.id, pintar));
  else pintar();
}
$('shopLists').addEventListener('change', async (e) => {
  const c = e.target.closest('[data-shop-check]'), q = e.target.closest('[data-shop-qty]');
  if (c) {
    // Al marcar, la raya cruza el nombre y la cantidad se aparta antes de que la fila se vaya al carro
    c.closest('.shop-row').classList.toggle('is-checking', c.checked);
    const espera = c.checked && window.Mov && !Mov.reduce() ? new Promise((r) => setTimeout(r, 420)) : null;
    await api(`${API}/shopping-list/${c.dataset.shopCheck}`, { method: 'PATCH', body: { comprado: c.checked } });
    await espera;
    loadShoppingList();
  } else if (q) api(`${API}/shopping-list/${q.dataset.shopQty}`, { method: 'PATCH', body: { cantidad_gramos: parseFloat(q.value) || 0 } });
});
$('shopLists').addEventListener('click', async (e) => {
  if (e.target.closest('[data-shop-done]')) { clearDone(); return; }
  const b = e.target.closest('[data-shop-del]');
  if (!b) return;
  const li = b.closest('.shop-row'), nombre = li.querySelector('.shop-strike').textContent;
  const vecina = (li.nextElementSibling || li.previousElementSibling)?.dataset.id;
  const r = await api(`${API}/shopping-list/${b.dataset.shopDel}`, { method: 'DELETE' });
  undoToast(`${nombre} fuera de la lista`, r, loadShoppingList);
  await loadShoppingList();
  (vecina && $('shopLists').querySelector(`[data-shop-del="${vecina}"]`) || $('shopText')).focus({ preventScroll: true });
});
async function clearDone() {
  const r = await api(`${API}/shopping-list/done`, { method: 'DELETE' });
  if (r.deleted) undoToast(r.deleted === 1 ? 'Una cosa del carro, fuera' : `${r.deleted} cosas del carro, fuera`, r, loadShoppingList);
  else toast('No hay nada en el carro', { type: 'info' });
  loadShoppingList();
}

/* ---------- Añadir escribiendo: «leche 1 l, 6 huevos»; Intro añade y sigue en el campo ---------- */
$('shopText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('shopAdd').requestSubmit(); }
});
$('shopAdd').addEventListener('submit', async (e) => {
  e.preventDefault();
  const texto = $('shopText').value.trim();
  if (!texto) { $('shopText').focus(); return; }
  const r = await api(`${API}/shopping-list/rapido`, { method: 'POST', body: { texto } });
  $('shopText').value = '';
  $('shopText').focus();
  toast(r.added === 1 ? `${r.items[0].nombre} a la lista` : `${r.added} cosas a la lista`);
  loadShoppingList();
});
async function addIngredientToShopping(ing) {
  await api(`${API}/shopping-list`, { method: 'POST', body: { ingredient_id: ing.id, cantidad_gramos: ing.esencial_gramos || ing.gramos_por_unidad || 0 } });
  toast(`${ing.nombre} a la lista`, { action: { label: 'Ver', onClick: () => switchTab('compra') } });
}

async function generateWeekShoppingList() {
  const r = await api(`${API}/shopping-list/from-week/${semana()}`, { method: 'POST' });
  // Volver a pulsarlo no duplica: se rehace la parte de esa semana y se conserva lo añadido a mano
  toast(r.added ? `Lista al día con el plan: ${r.nuevos} nuevos, ${r.actualizados} actualizados` : 'El plan de esta semana está vacío', { type: r.added ? 'success' : 'info' });
  loadShoppingList();
}
function openShopMenu(anchor) {
  openMenu(anchor, [
    { label: 'Exportar lista de la semana (.txt)', icon: 'download', onClick: () => { location.href = `${API}/shopping-list/export/${semana()}?formato=txt`; } },
    { label: 'Exportar lista de la semana (.csv)', icon: 'download', onClick: () => { location.href = `${API}/shopping-list/export/${semana()}?formato=csv`; } },
    { separator: true },
    { label: 'Quitar lo que ya está en el carro', icon: 'check-check', onClick: clearDone },
    { label: 'Vaciar todo', icon: 'trash-2', danger: true, onClick: clearShoppingList },
  ]);
}
// P-6 · Vaciar la lista entera: confirmación y «Deshacer» (la instantánea va a la papelera)
async function clearShoppingList() {
  const total = document.querySelectorAll('#shopLists [data-shop-check]').length;
  if (!total) { toast('La lista ya está vacía', { type: 'info' }); return; }
  const ok = await uiConfirm('¿Vaciar la lista de la compra?', `Se quitarán los ${total} productos, también los que ya están en el carro. Podrás deshacerlo.`,
    { confirmLabel: 'Vaciar todo', danger: true });
  if (!ok) return;
  const r = await api(`${API}/shopping-list`, { method: 'DELETE' });
  undoToast(`Lista vaciada (${r.deleted} producto${r.deleted === 1 ? '' : 's'})`, r, loadShoppingList);
  loadShoppingList();
}
/* ---------- P-9 · Esenciales ---------- */
let esenciales = [];
let esEditing = false;
const esQtyLabel = (e) => e.gramos ? `${num(e.gramos)} g` : (e.gramos_por_unidad ? `1 ${escapeHtml(e.unidad_nombre || 'ud.')}` : '');
async function loadEsenciales() {
  try { esenciales = (await api(`${API}/esenciales`, { quiet: true })).esenciales; } catch { return; }
  renderEsenciales();
}
function renderEsenciales() {
  const list = $('esList');
  const faltan = esenciales.filter(e => !e.en_lista);
  $('esAll').hidden = esEditing || faltan.length < 2;
  $('esAll').querySelector('span').textContent = `Añadir los que faltan (${faltan.length})`;
  $('esEdit').setAttribute('aria-pressed', String(esEditing));
  $('esEdit').querySelector('span').textContent = esEditing ? 'Hecho' : 'Editar';
  $('esHint').textContent = esEditing ? 'Cambia la cantidad habitual o quita los que ya no compras siempre.'
    : esenciales.length ? 'Un toque lo pone en la lista; los que ya están salen marcados.' : 'Lo que compras siempre (leche, pan, huevos…). Añádelos aquí o desde la ficha del ingrediente.';
  if (!esenciales.length) { list.innerHTML = ''; return; }
  if (esEditing) {
    list.innerHTML = `<ul class="es-edit">${esenciales.map(e => `<li>
      <span class="grow es-name">${escapeHtml(e.nombre)}</span>
      <label class="grams-input"><span class="sr-only">Cantidad habitual de ${escapeHtml(e.nombre)}</span>
        <input type="number" class="input input-sm tabular" min="1" max="1000000" step="1" inputmode="numeric" value="${e.gramos ?? ''}" placeholder="—" data-nativo data-es-qty="${e.ingredient_id}"><span>g</span></label>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-es-del="${e.ingredient_id}" aria-label="Quitar ${escapeHtml(e.nombre)} de esenciales">${icon('x', 'icon-sm')}</button></li>`).join('')}</ul>`;
    return;
  }
  list.innerHTML = `<div class="es-chips" role="group" aria-label="Esenciales">${esenciales.map(e => {
    const q = esQtyLabel(e);
    return `<button type="button" class="chip es-chip${e.comprado ? ' is-bought' : ''}" aria-pressed="${e.en_lista}" data-es="${e.ingredient_id}"
      title="${e.en_lista ? (e.comprado ? 'En el carro' : 'Ya está en la lista') : 'Añadir a la lista'}">${icon(e.en_lista ? 'check' : 'plus', 'icon-sm')}<span>${escapeHtml(e.nombre)}</span>${q ? `<span class="chip-count">${q}</span>` : ''}</button>`;
  }).join('')}</div>`;
}
$('esList').addEventListener('click', async (ev) => {
  const chip = ev.target.closest('[data-es]');
  const del = ev.target.closest('[data-es-del]');
  if (del) {
    const id = parseInt(del.dataset.esDel, 10);
    const e = esenciales.find(x => x.ingredient_id === id);
    await api(`${API}/esenciales/${id}`, { method: 'DELETE' });
    toast(`${e?.nombre || 'Ingrediente'} ya no es esencial`);
    await loadEsenciales();
    ($('esList').querySelector('[data-es-del]') || $('esName')).focus({ preventScroll: true });
    return;
  }
  if (!chip) return;
  const id = parseInt(chip.dataset.es, 10);
  const e = esenciales.find(x => x.ingredient_id === id);
  if (!e) return;
  if (!e.en_lista) {
    await api(`${API}/esenciales/${id}/lista`, { method: 'POST' });
    toast(`${e.nombre} a la lista`);
  } else if (e.lista_source === 'esencial' && !e.comprado) {
    // Deshacer un toque de más: solo si la línea la puso este botón y aún no está en el carro
    await api(`${API}/shopping-list/${e.lista_id}`, { method: 'DELETE' });
    toast(`${e.nombre} fuera de la lista`);
  } else {
    toast(e.comprado ? `${e.nombre} ya está en el carro` : `${e.nombre} ya está en la lista (viene del plan o lo añadiste a mano)`, { type: 'info' });
    return;
  }
  await loadShoppingList();
  $('esList').querySelector(`[data-es="${id}"]`)?.focus({ preventScroll: true });
});
$('esList').addEventListener('change', async (ev) => {
  const inp = ev.target.closest('[data-es-qty]');
  if (!inp) return;
  const g = parseFloat(inp.value);
  await api(`${API}/esenciales/${inp.dataset.esQty}`, { method: 'PUT', body: { gramos: g > 0 ? Math.min(g, 1000000) : null } });
  const e = esenciales.find(x => x.ingredient_id === parseInt(inp.dataset.esQty, 10));
  if (e) e.gramos = g > 0 ? g : null;
});
$('esEdit').addEventListener('click', () => { esEditing = !esEditing; renderEsenciales(); });
$('esAll').addEventListener('click', async () => {
  const faltan = esenciales.filter(e => !e.en_lista);
  for (const e of faltan) await api(`${API}/esenciales/${e.ingredient_id}/lista`, { method: 'POST' });
  toast(`${faltan.length} esenciales a la lista`);
  loadShoppingList();
});
$('esForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!allIngredients.length) await loadIngredients();
  const ing = ingredientByName($('esName').value);
  if (!ing) { toast('Elige un ingrediente del catálogo (o créalo en Ingredientes)', { type: 'info' }); $('esName').focus(); return; }
  const g = parseFloat($('esQty').value);
  await api(`${API}/esenciales/${ing.id}`, { method: 'PUT', body: { gramos: g > 0 ? g : null } });
  ing.esencial = 1; ing.esencial_gramos = g > 0 ? g : null;
  $('esForm').reset();
  toast(`${ing.nombre} añadido a esenciales`);
  await loadEsenciales();
  $('esName').focus();
});

async function addPlatosToShopping(platos) {
  for (const p of platos) await api(`${API}/shopping-list/from-meal/${p.meal_id}`, { method: 'POST' });
  toast('Ingredientes añadidos a la compra');
}

/* =====================================================================
   OBJETIVOS
   ===================================================================== */
let profSexo = 'hombre', profObjetivo = 'mantenimiento';
const AJUSTE_OBJ = { definicion: -20, mantenimiento: 0, volumen: 10 };
document.querySelectorAll('[data-sexo]').forEach(b => b.addEventListener('click', () => {
  profSexo = b.dataset.sexo;
  document.querySelectorAll('[data-sexo]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  renderGoals();
}));
document.querySelectorAll('[data-objetivo]').forEach(b => b.addEventListener('click', () => {
  profObjetivo = b.dataset.objetivo;
  document.querySelectorAll('[data-objetivo]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  renderGoals();
}));
['pEdad', 'pPeso', 'pAltura', 'pActividad', 'pAjuste', 'pProteina', 'pGrasa'].forEach(id => $(id).addEventListener('input', renderGoals));

async function loadProfile() {
  profile = await api(`${API}/profile`, { quiet: true });  // si falla, lo dice Objetivos (profileFailed)
  $('pEdad').value = profile.edad;
  $('pPeso').value = profile.peso_kg;
  $('pAltura').value = profile.altura_cm;
  $('pActividad').value = String(profile.nivel_actividad);
  $('pAjuste').value = profile.ajuste_pct ?? '';
  $('pProteina').value = profile.proteina_g_kg;
  $('pGrasa').value = profile.grasa_pct ?? 25;
  profSexo = profile.sexo;
  profObjetivo = profile.objetivo;
  document.querySelectorAll('[data-sexo]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.sexo === profSexo)));
  document.querySelectorAll('[data-objetivo]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.objetivo === profObjetivo)));
  renderGoals();
}

/* Misma fórmula que comidas/nutrition.py, para ver el efecto antes de guardar */
function computeGoals() {
  const v = (id) => parseFloat($(id).value);
  const peso = v('pPeso') || 0, altura = v('pAltura') || 0, edad = v('pEdad') || 0;
  const act = v('pActividad') || 1.2, prot = v('pProteina') || 0, grasaPct = v('pGrasa') || 25;
  const ajuste = $('pAjuste').value === '' ? AJUSTE_OBJ[profObjetivo] : v('pAjuste');
  const tmb = 10 * peso + 6.25 * altura - 5 * edad + (profSexo === 'hombre' ? 5 : -161);
  const tdee = tmb * act, kcal = tdee * (1 + ajuste / 100);
  const p = peso * prot, g = kcal * grasaPct / 100 / 9, cKcal = kcal - p * 4 - g * 9;
  return { tmb, tdee, kcal, ajuste, p, g, c: Math.max(cKcal, 0) / 4, cNeg: cKcal < 0, grasaPct };
}
function renderGoals() {
  if (!$('goalsResult')) return;
  $('ajusteHint').textContent = `Vacío = ${AJUSTE_OBJ[profObjetivo] > 0 ? '+' : ''}${AJUSTE_OBJ[profObjetivo]} % (${{ definicion: 'definición', mantenimiento: 'mantenimiento', volumen: 'volumen' }[profObjetivo]})`;
  const r = computeGoals();
  const pk = r.p * 4, gk = r.g * 9, ck = r.c * 4, tot = pk + gk + ck || 1;
  $('goalsResult').innerHTML = `
    <div class="goal-hero"><span class="goal-kcal tabular">${num(r.kcal)}</span><span class="muted">kcal al día</span></div>
    <p class="small muted goal-formula tabular">TMB ${num(r.tmb)} (Mifflin-St Jeor) × ${num($('pActividad').value, 3)} = ${num(r.tdee)} kcal de gasto · ${r.ajuste >= 0 ? '+' : ''}${num(r.ajuste)} %</p>
    <div class="split-bar" role="img" aria-label="Reparto de calorías: proteína ${Math.round(pk / tot * 100)} %, hidratos ${Math.round(ck / tot * 100)} %, grasa ${Math.round(gk / tot * 100)} %">
      <span class="sb-p" style="width:${pk / tot * 100}%"></span><span class="sb-c" style="width:${ck / tot * 100}%"></span><span class="sb-g" style="width:${gk / tot * 100}%"></span></div>
    <ul class="list goal-list">
      <li class="list-row"><span class="legend-dot sb-p"></span><span class="row-main row-title">Proteína</span><span class="tabular"><b>${num(r.p)} g</b> <span class="muted">· ${Math.round(pk / tot * 100)} %</span></span></li>
      <li class="list-row"><span class="legend-dot sb-c"></span><span class="row-main row-title">Hidratos</span><span class="tabular"><b>${num(r.c)} g</b> <span class="muted">· ${Math.round(ck / tot * 100)} %</span></span></li>
      <li class="list-row"><span class="legend-dot sb-g"></span><span class="row-main row-title">Grasa</span><span class="tabular"><b>${num(r.g)} g</b> <span class="muted">· ${Math.round(r.grasaPct)} %</span></span></li>
    </ul>
    ${r.cNeg ? `<p class="atwater warn">${icon('triangle-alert', 'icon-sm')}La proteína y la grasa ya superan las calorías: baja los g/kg o el % de grasa.</p>` : ''}
    <p class="tiny subtle goal-oms">Límites OMS: azúcares libres &lt; ${num(r.kcal * 0.1 / 4)} g · sal &lt; 5 g · fruta y verdura ≥ 400 g.</p>`;
}
$('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    edad: parseInt($('pEdad').value, 10), peso_kg: parseFloat($('pPeso').value), altura_cm: parseFloat($('pAltura').value),
    sexo: profSexo, nivel_actividad: parseFloat($('pActividad').value), objetivo: profObjetivo,
    proteina_g_kg: parseFloat($('pProteina').value), grasa_pct: parseFloat($('pGrasa').value),
    ajuste_pct: $('pAjuste').value === '' ? null : parseFloat($('pAjuste').value),
  };
  await api(`${API}/profile`, { method: 'PATCH', body: payload });
  toast('Objetivos guardados');
  await loadProfile();
  paintSub();
  loadPlan();
});

/* =====================================================================
   PESO Y MEDIDAS (comidas/planner.py: body_log, tendencia y ajuste sugerido)
   ===================================================================== */
let bodyDays = 90;
let bodyData = null;
const BODY_FIELDS = [['bPeso', 'peso_kg'], ['bCintura', 'cintura_cm'], ['bCadera', 'cadera_cm'], ['bPecho', 'pecho_cm'],
  ['bBrazo', 'brazo_cm'], ['bMuslo', 'muslo_cm'], ['bGrasa', 'grasa_pct']];

async function loadBody() {
  try { bodyData = await api(`${API}/body?dias=${bodyDays}`, { quiet: true }); } catch { return; }
  if (!$('bFecha').value) $('bFecha').value = fmtDate(new Date());
  renderBodyTrend();
  renderBodyChart();
  renderBodyTable();
}
document.querySelectorAll('[data-body-days]').forEach(b => b.addEventListener('click', () => {
  bodyDays = Number(b.dataset.bodyDays);
  document.querySelectorAll('[data-body-days]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  loadBody();
}));
$('bFecha').addEventListener('change', () => {
  const r = bodyData?.registros.find(x => x.fecha === $('bFecha').value);
  BODY_FIELDS.forEach(([id, k]) => { $(id).value = r?.[k] ?? ''; });
});
$('bodyForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(BODY_FIELDS.map(([id, k]) => [k, $(id).value === '' ? null : parseFloat($(id).value)]));
  if (Object.values(body).every(v => v === null)) { $('bPeso').focus(); toast('Escribe al menos el peso o una medida', { type: 'info' }); return; }
  await api(`${API}/body/${$('bFecha').value}`, { method: 'PUT', body });
  toast('Registro guardado');
  BODY_FIELDS.forEach(([id]) => { $(id).value = ''; });
  loadBody();
});

function renderBodyTrend() {
  const t = bodyData.tendencia, s = bodyData.sugerencia;
  if (!t) {
    $('bodyTrend').innerHTML = `<p class="small muted">${icon('info', 'icon-sm')} Con 3 pesajes en al menos una semana verás la tendencia y, si hace falta, un ajuste de las kcal.</p>`;
    return;
  }
  const dir = t.kg_semana > 0.05 ? 'sube' : t.kg_semana < -0.05 ? 'baja' : 'se mantiene';
  $('bodyTrend').innerHTML = `<div class="trend-row">
      <span class="trend-num tabular">${t.kg_semana > 0 ? '+' : ''}${num(t.kg_semana, 2)}<small> kg/semana</small></span>
      <span class="small muted">Tu peso ${dir} (${t.pesajes} pesajes desde el ${new Date(t.desde + 'T00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}).</span></div>
    ${s ? `<div class="trend-tip${s.delta_kcal ? '' : ' is-ok'}">${icon(s.delta_kcal ? 'target' : 'circle-check', 'icon-sm')}<span>${escapeHtml(s.texto)}</span>
      ${s.delta_kcal ? `<button type="button" class="btn btn-tinted btn-sm" id="btnApplyAdjust">Aplicar (${s.ajuste_pct > 0 ? '+' : ''}${num(s.ajuste_pct, 1)} %)</button>` : ''}</div>` : ''}`;
  $('btnApplyAdjust')?.addEventListener('click', async () => {
    const r = await api(`${API}/body/aplicar-ajuste`, { method: 'POST', body: { ajuste_pct: s.ajuste_pct } });
    toast(`Objetivo: ${num(r.targets.kcal_objetivo)} kcal al día`);
    await loadProfile();
    loadPlan();
    loadBody();
  });
}

// Una serie (peso) en línea de 2 px con marcadores, tendencia discontinua y tooltip al pasar
function renderBodyChart() {
  const fig = $('bodyChart');
  const pts = bodyData.registros.filter(r => r.peso_kg != null).map(r => ({ d: new Date(r.fecha + 'T00:00'), v: r.peso_kg, r }));
  if (pts.length < 2) {
    fig.innerHTML = `<p class="small muted body-empty">${pts.length ? 'Un pesaje más y aparece la gráfica.' : 'Aún no hay pesajes en este periodo.'}</p>`;
    return;
  }
  const W = 520, H = 200, L = 40, R = 10, T = 10, B = 24;
  const xs = pts.map(p => +p.d), vs = pts.map(p => p.v);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...vs), y1 = Math.max(...vs);
  const pad = Math.max(0.5, (y1 - y0) * 0.15);
  y0 = Math.floor(y0 - pad); y1 = Math.ceil(y1 + pad);
  const X = (t) => L + (t - x0) / ((x1 - x0) || 1) * (W - L - R);
  const Y = (v) => T + (1 - (v - y0) / ((y1 - y0) || 1)) * (H - T - B);
  const step = (y1 - y0) > 8 ? 2 : (y1 - y0) > 4 ? 1 : 0.5;
  let grid = '';
  for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) {
    grid += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="bc-grid"/><text x="${L - 6}" y="${Y(v) + 4}" class="bc-axis" text-anchor="end">${num(v, 1)}</text>`;
  }
  const fmtD = (d) => d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  const ticks = [pts[0], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]].filter((p, i, a) => a.indexOf(p) === i);
  const xl = ticks.map((p, i) => `<text x="${X(+p.d)}" y="${H - 6}" class="bc-axis" text-anchor="${i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}">${fmtD(p.d)}</text>`).join('');
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(+p.d).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
  let trend = '';
  const t = bodyData.tendencia;
  if (t) {  // recta de la tendencia (kg/semana) que pasa por el peso medio del periodo
    const pend = t.kg_semana / 7 / 86400000, desde = +new Date(t.desde + 'T00:00');
    const rec = pts.filter(p => +p.d >= desde);
    const mx = rec.reduce((a, p) => a + +p.d, 0) / rec.length;
    const yAt = (tt) => t.peso_medio + pend * (tt - mx);
    trend = `<path d="M${X(desde)},${Y(yAt(desde))} L${X(x1)},${Y(yAt(x1))}" class="bc-trend"/>`;
  }
  fig.innerHTML = `<figcaption class="small muted">Peso (kg)${t ? ' · discontinua: tendencia' : ''}</figcaption>
    <div class="bc-wrap"><svg viewBox="0 0 ${W} ${H}" class="bc-svg" role="img" aria-label="Peso de ${num(vs[0], 1)} a ${num(vs[vs.length - 1], 1)} kg entre el ${fmtD(pts[0].d)} y el ${fmtD(pts[pts.length - 1].d)}">
      ${grid}${xl}${trend}<path d="${line}" class="bc-line"/>
      ${pts.map(p => `<circle cx="${X(+p.d)}" cy="${Y(p.v)}" r="4" class="bc-dot"/>`).join('')}
      <line class="bc-cross" y1="${T}" y2="${H - B}" x1="0" x2="0" visibility="hidden"/>
      <rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" class="bc-hit"/></svg>
      <div class="bc-tip" hidden></div></div>`;
  const svg = fig.querySelector('svg'), tip = fig.querySelector('.bc-tip'), cross = fig.querySelector('.bc-cross');
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const vx = (ev.clientX - r.left) / r.width * W;
    const p = pts.reduce((a, b) => Math.abs(X(+b.d) - vx) < Math.abs(X(+a.d) - vx) ? b : a);
    cross.setAttribute('x1', X(+p.d)); cross.setAttribute('x2', X(+p.d)); cross.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.innerHTML = `<b class="tabular">${num(p.v, 1)} kg</b><span>${fmtD(p.d)}</span>${p.r.cintura_cm ? `<span class="tabular">Cintura ${num(p.r.cintura_cm, 1)} cm</span>` : ''}`;
    const left = X(+p.d) / W * r.width;
    tip.style.left = Math.min(Math.max(left, 60), r.width - 60) + 'px';
    tip.style.top = (Y(p.v) / H * r.height - 12) + 'px';
  };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
}

function renderBodyTable() {
  const rows = [...bodyData.registros].reverse();
  const cols = [['peso_kg', 'Peso', 'kg'], ['cintura_cm', 'Cintura', 'cm'], ['cadera_cm', 'Cadera', 'cm'], ['pecho_cm', 'Pecho', 'cm'],
    ['brazo_cm', 'Brazo', 'cm'], ['muslo_cm', 'Muslo', 'cm'], ['grasa_pct', 'Grasa', '%']].filter(([k]) => rows.some(r => r[k] != null));
  $('bodyTable').innerHTML = rows.length ? `<div class="table-wrap"><table class="table tabular"><thead><tr><th>Fecha</th>${cols.map(([, l, u]) => `<th>${l} (${u})</th>`).join('')}<th><span class="sr-only">Acciones</span></th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${new Date(r.fecha + 'T00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' })}</td>
      ${cols.map(([k]) => `<td>${r[k] != null ? num(r[k], 1) : '—'}</td>`).join('')}
      <td><button type="button" class="btn btn-ghost btn-icon btn-sm" data-body-del="${r.fecha}" aria-label="Borrar el registro del ${r.fecha}">${icon('trash-2', 'icon-sm')}</button></td></tr>`).join('')}</tbody></table></div>`
    : '<p class="small muted">Sin registros.</p>';
  $('bodyTable').querySelectorAll('[data-body-del]').forEach(b => b.addEventListener('click', async () => {
    const res = await api(`${API}/body/${b.dataset.bodyDel}`, { method: 'DELETE' });
    loadBody();
    undoToast('Registro en la papelera', res, loadBody);
  }));
}

/* ---------- Comidas del día (franjas) ---------- */
async function loadFranjas() {
  let list;
  try { list = (await api(`${API}/franjas`, { quiet: true })).franjas; } catch { return; }
  setFranjas(list);
  const total = list.filter(f => f.activa).reduce((a, f) => a + (f.fraccion || 0), 0);
  $('franjasSum').innerHTML = Math.abs(total - 1) > 0.011
    ? `${icon('triangle-alert', 'icon-sm')} Las partes suman ${Math.round(total * 100)} %: el generador las reparte en proporción.` : '';
  $('franjasList').innerHTML = list.map(f => `<li class="franja-row${f.activa ? '' : ' is-off'}" data-franja-row="${f.clave}">
      <span class="tile" data-section="comidas">${icon(FRANJA_ICONS[f.clave] || 'clock', 'icon-sm')}</span>
      <label class="grow"><span class="sr-only">Nombre</span><input class="input input-sm" data-f="nombre" value="${escapeHtml(f.nombre)}" maxlength="40"></label>
      <label><span class="sr-only">Hora de ${escapeHtml(f.nombre)}</span><input class="input input-sm" type="time" data-f="hora" value="${f.hora || ''}"></label>
      <label class="pct-field"><span class="sr-only">Parte de las kcal del día de ${escapeHtml(f.nombre)}</span><input class="input input-sm tabular" type="number" min="0" max="100" step="5" data-f="fraccion" value="${Math.round((f.fraccion || 0) * 100)}"><span>%</span></label>
      <label class="switch-field" title="${f.activa ? 'Visible en el plan' : 'Oculta'}"><input type="checkbox" class="switch" data-f="activa" ${f.activa ? 'checked' : ''}><span class="sr-only">Visible en el plan</span></label>
      ${f.base ? '' : `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-f-del aria-label="Quitar ${escapeHtml(f.nombre)}">${icon('trash-2', 'icon-sm')}</button>`}
      ${f.activa ? `<div class="franja-dias" role="group" aria-label="Días con ${escapeHtml(f.nombre.toLowerCase())}">
        ${DIAS.map((d, i) => `<button type="button" class="franja-dia" data-f-dia="${d.key}" aria-pressed="${!f.dias || f.dias.includes(d.key)}" title="${d.full}"><span aria-hidden="true">${'LMXJVSD'[i]}</span><span class="sr-only">${d.full}</span></button>`).join('')}
        <button type="button" class="btn btn-ghost btn-sm" data-f-dias="todos">Todos</button>
        <button type="button" class="btn btn-ghost btn-sm" data-f-dias="laborables">Lun a vie</button></div>` : ''}
    </li>`).join('');
  $('franjasList').querySelectorAll('[data-franja-row]').forEach(li => {
    const clave = li.dataset.franjaRow;
    li.querySelectorAll('[data-f]').forEach(inp => inp.addEventListener('change', async () => {
      const k = inp.dataset.f;
      const v = k === 'activa' ? inp.checked : k === 'fraccion' ? Math.max(0, Math.min(100, parseFloat(inp.value) || 0)) / 100 : inp.value.trim();
      if (k === 'nombre' && !v) { inp.focus(); return; }
      await api(`${API}/franjas/${clave}`, { method: 'PATCH', body: { [k]: v } });
      loadFranjas();
      loadPlan();
    }));
    const putDias = async (dias) => { await api(`${API}/franjas/${clave}`, { method: 'PATCH', body: { dias } }); await loadFranjas(); loadPlan(); };
    li.querySelectorAll('[data-f-dia]').forEach(b => b.addEventListener('click', () => {
      const on = [...li.querySelectorAll('[data-f-dia]')].filter(x => (x === b ? x.getAttribute('aria-pressed') !== 'true' : x.getAttribute('aria-pressed') === 'true')).map(x => x.dataset.fDia);
      putDias(on);
    }));
    li.querySelectorAll('[data-f-dias]').forEach(b => b.addEventListener('click', () =>
      putDias(b.dataset.fDias === 'todos' ? DIAS.map(d => d.key) : DIAS.slice(0, 5).map(d => d.key))));
    li.querySelector('[data-f-del]')?.addEventListener('click', async () => {
      const r = await api(`${API}/franjas/${clave}`, { method: 'DELETE' });
      toast(r.oculta ? 'Tiene comidas planificadas: se oculta' : 'Comida quitada');
      loadFranjas();
      loadPlan();
    });
  });
}
$('btnAddFranja').addEventListener('click', async () => {
  const nombre = await uiPrompt('Nueva comida del día', { label: 'Nombre', placeholder: 'Antes de entrenar', confirmLabel: 'Añadir' });
  if (!nombre?.trim()) return;
  await api(`${API}/franjas`, { method: 'POST', body: { nombre: nombre.trim() } });
  loadFranjas();
  loadPlan();
});

/* ---------- Arranque ----------
   La dirección manda (?vista=, ?semana=, ?dia=, ?plato=, ?escribir=1); si no dice nada, lo último de este aparato */
Prefs.ready.then(() => { plannerMode = Prefs.get('comidas.principales', false) ? 2 : 4; if (planState) renderPlan(); renderMeals(); });
document.addEventListener('prefs:changed', () => { plannerMode = Prefs.get('comidas.principales', false) ? 2 : 4; if (planState) renderPlan(); if (allMeals.length) renderMeals(); });
(async function boot() {
  const q = new URLSearchParams(location.search), esFecha = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f || '') && !Number.isNaN(+new Date(f + 'T12:00'));
  plannerMode = Prefs.get('comidas.principales', false) ? 2 : 4;
  planVista = local.get('comidas_vista', matchMedia('(max-width: 767px)').matches ? 'dia' : 'semana') === 'dia' ? 'dia' : 'semana';
  const fecha = [q.get('dia'), q.get('semana')].find(esFecha);
  if (fecha) {
    const f = new Date(fecha + 'T12:00');
    currentWeekMonday = getMonday(f);
    selectedDia = DIAS[(f.getDay() + 6) % 7].key;
    planVista = esFecha(q.get('dia')) ? 'dia' : 'semana';
  }
  const pedida = q.get('vista') || (fecha || q.has('escribir') ? 'plan' : q.has('plato') ? 'platos' : local.get('comidas_tab', 'plan'));
  switchTab(TABS.includes(pedida) ? pedida : 'plan');
  await Promise.all([loadPlan(), loadMeals(), loadIngredients(), loadProfile().then(paintSub).catch(profileFailed)]);
  if (/^\d+$/.test(q.get('plato') || '')) openRecipe(Number(q.get('plato')));
  else if (q.has('escribir')) openPlanTexto();
})();
// Lo que cambia en otra pestaña o en el móvil (al volver aquí): sin pisar lo que se esté escribiendo
const ocupado = () => !!document.querySelector('dialog[open]') || !!document.activeElement?.matches('.page-body :is(input, textarea, select)');
onDataChange(/^\/comidas\/api\/(weekly-plan|franjas|cocinados|plan)/, () => { if (!ocupado()) loadPlan(); });
onDataChange(/^\/comidas\/api\/(shopping-list|esenciales)/, () => { if (currentTab === 'compra' && !ocupado()) loadShoppingList(); });

// Sin perfil, Objetivos se oculta entero: el formulario vacío pisaría los datos al guardar y el resumen saldría
// calculado con ceros. En su lugar, el aviso con «Reintentar».
function profileFailed() {
  const partes = [$('profileForm'), $('goalsResult').closest('.panel')];
  partes.forEach(p => { p.hidden = true; });
  let box = $('profileError');
  if (!box) { $('profileForm').insertAdjacentHTML('beforebegin', '<div id="profileError" class="panel"></div>'); box = $('profileError'); }
  showState(box, loadFailed('No se pudieron cargar tus datos'), () => loadProfile().then(() => {
    box.remove();
    partes.forEach(p => { p.hidden = false; });
  }).catch(profileFailed));
}


/* =====================================================================
   ALTAS RÁPIDAS (P-3): plato e ingrediente en una línea, y un valor del ingrediente en el sitio
   ===================================================================== */
const QF = 'comidas';
// Un valor de la tabla de ingredientes, en el sitio (PATCH con la ficha entera: el servidor la pide completa)
function editIngredientCell(btn) {
  const ing = allIngredients.find(x => x.id === Number(btn.dataset.ing));
  const key = btn.dataset.ingCell;
  if (!ing) return;
  Rapido.inline(btn, {
    value: String(ing[key] ?? 0).replace('.', ','), label: btn.getAttribute('aria-label').replace('; cambiar', ''), width: '5.5em', type: 'text',
    parse: (v) => { const n = Number(v.replace(',', '.')); return Number.isFinite(n) && n >= 0 && n <= (key === 'kcal_100g' ? 900 : 100) ? n : (toast('Escribe un número por 100 g', { type: 'info' }), null); },
    onSave: async (n) => {
      const body = { ...Object.fromEntries(['nombre', 'categoria', 'gramos_por_unidad', 'unidad_nombre', ...ING_FIELDS.map(([, k]) => k)].map(k => [k, ing[k]])), [key]: n };
      await api(`${API}/ingredients/${ing.id}`, { method: 'PATCH', body });
      await loadIngredients();
      loadMeals();
      document.querySelector(`[data-ing-cell="${key}"][data-ing="${ing.id}"]`)?.focus();
    },
  });
}

/* ---------- Plato ---------- */
const qm = { ready: false, last: null };
function quickMealBody() {
  const b = { texto: $('qmLine').value.trim(), ingredientes: $('qmIngs').value, pasos: $('qmPasos').value };
  if ($('qmFranja').value) b.franja = $('qmFranja').value;
  if ($('qmTiempo').value !== '') b.tiempo_preparacion_min = Number($('qmTiempo').value) || 0;
  if ($('qmUnica').checked) b.es_racion_unica = true;
  return b;
}
const quickMealPreview = Rapido.preview(async () => {
  const b = quickMealBody();
  if (!b.texto) return null;
  return api(`${API}/meals/rapido`, { method: 'POST', body: { ...b, dry_run: true }, quiet: true });
}, (res) => {
  qm.last = res && res.status === 'success' ? res : null;
  if (!res || res.error) { $('qmPrev').innerHTML = res?.error ? Rapido.chips([{ icon: 'triangle-alert', text: res.error, kind: 'warn' }]) : ''; $('qmIngsPrev').innerHTML = ''; return; }
  const p = res.preview;
  $('qmPrev').innerHTML = Rapido.chips([
    { icon: 'utensils', text: p.nombre },
    { icon: FRANJA_ICONS[p.franja] || 'clock', text: p.franja_nombre, kind: 'plain' },
    p.tiempo_preparacion_min && { icon: 'timer', text: `${p.tiempo_preparacion_min} min`, kind: 'plain' },
    p.tags && { icon: 'tag', text: p.tags, kind: 'plain' },
    p.ingredientes.length && { icon: 'flame', text: `${num(p.kcal_receta)} kcal la receta (${num(p.gramos_receta)} g)` },
    p.pasos.length && { icon: 'list-ordered', text: `${p.pasos.length} paso${p.pasos.length > 1 ? 's' : ''}`, kind: 'plain' },
    res.sin_reconocer.length && { icon: 'triangle-alert', text: `${res.sin_reconocer.length} por revisar`, kind: 'warn' },
  ]);
  $('qmIngsPrev').innerHTML = p.ingredientes.map(f => `<li class="${f.problema ? 'is-warn' : ''}">
    <span class="qm-ing-name">${f.ingrediente ? escapeHtml(f.ingrediente.nombre) : escapeHtml(f.texto)}</span>
    <span class="qm-ing-qty tabular">${f.problema ? escapeHtml(f.problema) : f.unidades ? `${num(f.unidades, 1)} ${escapeHtml(f.unidad_nombre || 'ud.')} · ${num(f.gramos)} g` : `${num(f.gramos)} g`}</span>
    <span class="qm-ing-kcal tabular">${f.kcal != null ? `${num(f.kcal)} kcal` : ''}</span></li>`).join('');
}, 250);
function setupQuickMeal() {
  if (qm.ready) return;
  qm.ready = true;
  $('qmFranja').innerHTML = '<option value="">Según lo escrito (comida)</option>' + FRANJAS.map(f => `<option value="${escapeHtml(f.key)}">${escapeHtml(f.label)}</option>`).join('');
  Rapido.more($('qmMore'), QF + '-plato');
  ['qmLine', 'qmIngs', 'qmPasos', 'qmTiempo'].forEach(id => $(id).addEventListener('input', () => quickMealPreview()));
  ['qmFranja', 'qmUnica'].forEach(id => $(id).addEventListener('change', () => quickMealPreview()));
  $('qmForm').addEventListener('submit', (e) => { e.preventDefault(); saveQuickMeal(false); });
  $('qmForm').querySelectorAll('[data-qf-close]').forEach(b => b.addEventListener('click', closeQuickMeal));
  Rapido.keys($('qmForm'), { save: () => saveQuickMeal(false), saveNew: () => saveQuickMeal(true), cancel: closeQuickMeal });
}
function openQuickMeal() {
  setupQuickMeal();
  $('qmPanel').hidden = false;
  $('qmLine').focus();
}
function closeQuickMeal() { $('qmPanel').hidden = true; $('qmOpen').focus(); }
// «Formulario completo»: el diálogo de siempre (foto, ración, ingredientes uno a uno), con el nombre ya puesto
async function quickMealFull() {
  const name = (qm.last?.preview?.nombre || $('qmLine').value).trim();
  await openMealForm();
  if (name) $('mealNombre').value = name;
  (qm.last?.preview?.ingredientes || []).filter(f => f.ingrediente && f.gramos).forEach((f, i) => {
    const data = { id: f.ingrediente.id, nombre: f.ingrediente.nombre, gramos: f.gramos, unidades: f.unidades };
    const rows = $('ingredientRows').querySelectorAll('.ing-row');
    if (rows[i] && !rows[i].querySelector('.ing-name').value) rows[i].remove();
    addIngredientRow(data);
  });
  recalcMacros();
}
let qmSaving = false;
async function saveQuickMeal(again) {
  if (qmSaving) return;
  const b = quickMealBody();
  if (!b.texto) { toast('Escribe el nombre del plato', { type: 'info' }); $('qmLine').focus(); return; }
  qmSaving = true;
  $('qmSave').classList.add('is-loading');
  let res;
  try { res = await api(`${API}/meals/rapido`, { method: 'POST', body: b }); } catch { return; } finally { qmSaving = false; $('qmSave').classList.remove('is-loading'); }
  toast(`Plato «${res.preview.nombre}» creado`);
  $('qmForm').reset();
  quickMealPreview.cancel();
  $('qmPrev').innerHTML = ''; $('qmIngsPrev').innerHTML = '';
  qm.last = null;
  if (again) $('qmLine').focus(); else closeQuickMeal();
  await loadMeals();
  loadPlan();
}

/* ---------- Ingrediente ---------- */
const qi = { ready: false };
function quickIngBody() {
  const b = { texto: $('qiLine').value.trim() };
  if ($('qiCat').value) b.categoria = $('qiCat').value;
  if (Number($('qiGpu').value) > 0) b.gramos_por_unidad = Number($('qiGpu').value);
  if ($('qiUnidad').value.trim()) b.unidad_nombre = $('qiUnidad').value.trim();
  return b;
}
const MACRO_TXT = [['kcal_100g', 'kcal', 0], ['proteinas_100g', 'P', 1], ['carbohidratos_100g', 'H', 1], ['grasas_100g', 'G', 1], ['grasas_saturadas_100g', 'sat.', 1], ['azucares_100g', 'azúc.', 1], ['sal_100g', 'sal', 2]];
const quickIngPreview = Rapido.preview(async () => {
  const b = quickIngBody();
  if (!b.texto) return null;
  return api(`${API}/ingredients/rapido`, { method: 'POST', body: { ...b, dry_run: true }, quiet: true });
}, (res) => {
  if (!res || res.error) { $('qiPrev').innerHTML = ''; return; }
  const p = res.preview, ok = res.kcal_check?.ok !== false;
  $('qiPrev').innerHTML = Rapido.chips([
    { icon: 'apple', text: p.nombre || 'Falta el nombre', kind: p.nombre ? null : 'warn' },
    { icon: 'tag', text: (CAT_LABELS[p.categoria] || p.categoria) + (p.categoria_adivinada && p.categoria !== 'General' ? ' (adivinada)' : ''), kind: 'plain' },
    ...MACRO_TXT.filter(([k]) => p[k] != null).map(([k, l, d]) => ({ text: k === 'kcal_100g' ? `${num(p[k], d)} kcal` : `${l} ${num(p[k], d)} g`, kind: 'plain' })),
    p.kcal_100g == null && { icon: 'triangle-alert', text: 'Faltan las kcal', kind: 'warn' },
    p.kcal_100g != null && { icon: ok ? 'circle-check' : 'triangle-alert', text: ok ? 'Cuadra con los macros' : `Por macros serían ${num(res.kcal_check.esperadas)} kcal`, kind: ok ? 'plain' : 'warn' },
  ]);
}, 250);
function setupQuickIngredient() {
  if (qi.ready) return;
  qi.ready = true;
  $('qiCat').innerHTML = '<option value="">La que se adivine</option>' + Object.entries(CAT_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $('qiCat').value = Rapido.defaults.get(QF, 'categoria', '') || '';
  Rapido.more($('qiMore'), QF + '-ingrediente');
  ['qiLine', 'qiGpu', 'qiUnidad'].forEach(id => $(id).addEventListener('input', () => quickIngPreview()));
  $('qiCat').addEventListener('change', () => { Rapido.defaults.set(QF, 'categoria', $('qiCat').value); quickIngPreview(); });
  $('qiForm').addEventListener('submit', (e) => { e.preventDefault(); saveQuickIngredient(false); });
  $('qiForm').querySelectorAll('[data-qf-close]').forEach(b => b.addEventListener('click', closeQuickIngredient));
  // La línea es un textarea para poder pegar la etiqueta entera; Intro guarda igual que en un campo de una línea
  $('qiForm').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeQuickIngredient(); return; }
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || !e.target.matches('textarea, input')) return;
    e.preventDefault();
    saveQuickIngredient(e.ctrlKey || e.metaKey);
  });
}
function openQuickIngredient() {
  setupQuickIngredient();
  $('qiPanel').hidden = false;
  $('qiLine').focus();
}
function closeQuickIngredient() { $('qiPanel').hidden = true; $('qiOpen').focus(); }
function quickIngredientFull() {
  const name = $('qiLine').value.split(/\d|\n/)[0].trim();
  openIngredientForm();
  if (name) $('ingNombre').value = name;
}
let qiSaving = false;
async function saveQuickIngredient(again) {
  if (qiSaving) return;
  const b = quickIngBody();
  if (!b.texto) { toast('Escribe el nombre y sus valores', { type: 'info' }); $('qiLine').focus(); return; }
  qiSaving = true;
  $('qiSave').classList.add('is-loading');
  let res;
  try { res = await api(`${API}/ingredients/rapido`, { method: 'POST', body: b }); } catch { return; } finally { qiSaving = false; $('qiSave').classList.remove('is-loading'); }
  if (res.error) { toast(res.error, { type: 'error' }); return; }
  toast(`Ingrediente «${res.preview.nombre}» creado`);
  $('qiLine').value = ''; $('qiGpu').value = ''; $('qiUnidad').value = '';
  quickIngPreview.cancel();
  $('qiPrev').innerHTML = '';
  if (again) $('qiLine').focus(); else closeQuickIngredient();
  await loadIngredients();
  loadMeals();
}

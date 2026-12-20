/* ==========================================================================
   registro.js — Rendimiento → Registro (window.RegistroTab): el mes de un vistazo a partir de las rutinas.
   Progreso del mes y cuenta atrás a los exámenes, las rutinas de hoy para marcar, cumplimiento y rachas de cada
   paso (siempre los que existen: crear o borrar una rutina o un paso se ve aquí), estudio por asignatura, entreno,
   ajedrez, sueño, energía y palacio, notas y flashcards, y el resumen de cada semana. Empieza de cero cada mes.
   Datos en app/registro.py (/api/registro/resumen); los gráficos son los de rendimiento.js (window.RdCharts).
   Lo que se apunta a mano (sueño, energía, palacio…) va por el botón «Registrar» de la cabecera.
   ========================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => escapeHtml(String(s ?? ''));
  const NB = '\u00a0';
  const C = () => window.RdCharts;
  const corta = (f) => C().asDate(f).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '');
  const diaCorto = (f) => C().cap(C().asDate(f).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }));
  const horas = (m) => C().dur(m);
  const pct = (v) => (v == null ? '—' : `${v}${NB}%`);
  const cuando = (d) => (d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`);
  const nivel = (p) => (p == null ? 'none' : p >= 90 ? 4 : p >= 70 ? 3 : p >= 40 ? 2 : p > 0 ? 1 : 0);

  let S = null, fecha = null, semana = null;
  const TIPO_ENT = { gimnasio: ['Gimnasio', 'G'], abdomen: ['Abdomen', 'A'], cardio: ['Cardio', 'C'], otro: ['Entreno', 'E'] };
  const ESTADO = { hecho: 'Hecho', parcial: 'A medias', fallo: 'Sin hacer', pendiente: 'Pendiente hoy', libre: 'No toca', futuro: 'Aún no' };

  /* ---------- Carga ---------- */
  async function load(f) {
    fecha = f;
    const box = $('rdRegistro');
    try {
      S = await api(`/api/registro/resumen?hasta=${f}`, { quiet: true });
    } catch {
      showState(box, loadFailed('No se pudo cargar el registro', true), () => load(fecha));
      return;
    }
    const foco = document.activeElement?.closest?.('#rdRegistro') ? document.activeElement.dataset.rtCheck || document.activeElement.id : null;
    paint();
    if (foco) (box.querySelector(`[data-rt-check="${foco}"]`) || $(foco))?.focus({ preventScroll: true });
  }

  /* ---------- Pintado ---------- */
  function paint() {
    if (!S.rutinas.length) {
      $('rdRegistro').innerHTML = `${heroHTML()}<div class="rt-vacio-todo">${emptyState({ iconName: 'repeat', title: 'Aún no tienes rutinas',
        text: 'El registro se llena solo con tus rutinas y sus pasos: crea una y aparecerá aquí.' })}
        <a class="btn btn-primary btn-sm" href="/rutinas">${icon('repeat', 'icon-sm')}Ir a Rutinas</a></div>`;
      return;
    }
    const verHoy = S.hoy.rutinas.length > 0;
    $('rdRegistro').innerHTML = `
      ${heroHTML()}
      ${verHoy ? hoyHTML() : ''}
      <h2 class="rd-h2" id="rtCumplH">Cumplimiento y rachas</h2>
      <div class="rd-charts">
        ${C().chartCard('rtcPct', 'Cumplimiento diario', 'Pasos de las rutinas hechos sobre los que tocaban ese día.',
          C().table(['Día', 'Hechos', '%'], pasados().map((d) => [diaCorto(d.fecha), `${d.hechos}/${d.toca}`, pct(d.pct)])))}
        ${rutinasSemanaHTML()}
      </div>
      ${habitosHTML()}
      <h2 class="rd-h2">Estudio</h2>
      ${estudioHTML()}
      ${S.hay.entreno || S.hay.ajedrez ? `<h2 class="rd-h2">Cuerpo y mente</h2><div class="rd-charts">${S.hay.entreno ? entrenoHTML() : ''}${S.hay.ajedrez ? ajedrezHTML() : ''}</div>` : ''}
      <h2 class="rd-h2">Sueño, energía y memoria</h2>
      <div class="rd-charts rd-small">${suenoHTML()}${palacioHTML()}${horasHTML()}</div>
      <h2 class="rd-h2">Notas, recuerdo activo y flashcards</h2>
      ${notasHTML()}
      <h2 class="rd-h2" id="rtSemH">Resumen de la semana</h2>
      <section class="panel hoy-card" aria-labelledby="rtSemH" id="rtSemana">${semanaHTML()}</section>`;
    montar();
  }

  const pasados = () => S.dias.filter((d) => !d.futuro);
  const serie = () => S.dias.map((d) => ({ ...d, registrado: !d.futuro }));

  function heroHTML() {
    const M = S.mes;
    const recorrido = Math.round(100 * M.dia / M.dias);
    const ex = S.examenes;
    const primero = ex[0];
    const lejos = Math.max(1, ...ex.map((e) => e.dias));
    const titulo = C().cap(M.nombre);
    return `<section class="panel rt-hero" aria-labelledby="rtHeroH">
      <div class="rt-hero-top">
        <div class="rt-hero-ring" style="--p:${recorrido}" role="img" aria-label="${recorrido} % del mes recorrido">
          <svg viewBox="0 0 36 36" aria-hidden="true"><circle class="rt-ring-track" cx="18" cy="18" r="15.5"/><circle class="rt-ring-arc" cx="18" cy="18" r="15.5" pathLength="100" transform="rotate(-90 18 18)"/></svg>
          <span class="rt-ring-n tabular">${recorrido}${NB}%</span></div>
        <div class="rt-hero-main">
          <h2 id="rtHeroH" class="rt-hero-h">${esc(titulo)}</h2>
          <p class="small">${S.totales.pct != null ? `<b class="tabular">${S.totales.pct}${NB}%</b> de cumplimiento` : 'Aún sin pasos marcados'} · <b class="tabular">${S.totales.hechos}</b> de <b class="tabular">${S.totales.toca}</b> pasos
            ${primero ? ` · próximo examen <b>${esc(primero.sigla)}</b> <b class="tabular">${cuando(primero.dias)}</b>` : ''}</p>
          <p class="tiny muted">Día <span class="tabular">${M.dia}</span> de <span class="tabular">${M.dias}</span> · empieza de cero cada mes · sale de tus <a href="/rutinas">rutinas</a></p>
        </div>
      </div>
      <ol class="rt-tira" style="--n:${S.dias.length}" aria-label="Cumplimiento de cada día del mes">${S.dias.map((d) => {
        const txt = `${diaCorto(d.fecha)}: ${d.futuro ? 'aún no' : d.toca ? `${pct(d.pct)} (${d.hechos} de ${d.toca})` : 'no tocaba nada'}`;
        return `<li class="rt-tira-d${d.fecha === S.fecha ? ' is-hoy' : ''}" data-lv="${d.futuro ? 'fut' : nivel(d.pct)}" data-tip="${esc(txt)}"><span class="sr-only">${esc(txt)}</span></li>`;
      }).join('')}</ol>
      <ul class="tiny muted rd-legend rt-tira-leyenda" aria-hidden="true"><li><span class="rt-tira-d" data-lv="0"></span>0 %</li><li><span class="rt-tira-d" data-lv="2"></span>40 %</li><li><span class="rt-tira-d" data-lv="3"></span>70 %</li><li><span class="rt-tira-d" data-lv="4"></span>90 % o más</li></ul>
      ${ex.length ? `<div class="rt-examenes" aria-label="Cuenta atrás de los exámenes">
        <h3 class="rt-h3">${icon('graduation-cap', 'icon-sm')}Próximos exámenes</h3>
        <ul class="rt-ex-list">${ex.slice(0, 8).map((e) => `<li class="rt-ex">
          <span class="rt-ex-name"><span class="ctx-dot" style="background:var(--${esc(e.color || 'text-3')})" aria-hidden="true"></span><b>${esc(e.sigla)}</b> <span class="muted">${esc(e.titulo)}</span></span>
          <span class="rt-ex-bar" aria-hidden="true"><span style="width:${Math.max(3, Math.round(100 * Math.max(0, e.dias) / lejos))}%"></span></span>
          <span class="rt-ex-when tabular${e.dias <= 7 ? ' is-soon' : ''}">${C().cap(cuando(e.dias))} · ${corta(e.fecha)}</span></li>`).join('')}</ul></div>` : ''}
    </section>`;
  }

  /* ---------- Hoy: las rutinas que tocan, para marcarlas ---------- */
  function hoyHTML() {
    const esHoy = S.fecha === C().today();
    const titulo = esHoy ? 'Hoy' : C().cap(C().longDay(S.fecha));
    const cards = S.hoy.rutinas.map((r) => {
      const n = r.pasos.filter((p) => p.hecho).length;
      return `<section class="panel rt-rut" aria-labelledby="rtR-${r.id}">
        <div class="rt-rut-head">${icon(r.icono || 'repeat', 'icon-sm')}<h3 id="rtR-${r.id}">${esc(r.titulo)}</h3>
          ${r.hora ? `<span class="tiny muted tabular">${esc(r.hora)}</span>` : ''}<span class="grow"></span>
          <span class="rt-rut-n tabular">${Mov.ringHTML('rt-ring')}<span aria-hidden="true">${n}/${r.pasos.length}</span><span class="sr-only">${n} de ${r.pasos.length} hechos</span></span></div>
        <ul class="rt-steps">${r.pasos.map((p) => `<li class="rt-step${p.hecho ? ' is-done' : ''}">
          <button type="button" class="card-check small-check is-routine${p.hecho ? ' done' : ''}" data-rt-check="${p.id}" role="checkbox" aria-checked="${p.hecho}" aria-label="${p.hecho ? 'Desmarcar' : 'Marcar'}: ${esc(p.titulo)}">${icon('check', 'icon-sm')}</button>
          <span class="rt-step-t">${esc(r.con_pasos ? p.titulo : 'Hecha')}</span>
          ${p.duracion ? `<span class="tiny muted tabular">${p.duracion}${NB}min</span>` : ''}
          ${esHoy && !p.hecho && (p.duracion || 0) >= 15 ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-rt-play="${p.id}" aria-label="Empezar «${esc(p.titulo)}» con el contador" data-tip="Empezar con el contador">${icon('play', 'icon-sm')}</button>` : ''}
        </li>`).join('')}</ul></section>`;
    }).join('');
    return `<h2 class="rd-h2" id="rtHoyH">${esc(titulo)}</h2><div class="rt-hoy">${cards}</div>`;
  }

  /* ---------- Cumplimiento por rutina y semana ---------- */
  function rutinasSemanaHTML() {
    const semanas = S.semanas.map((w) => S.dias.filter((d) => d.fecha >= w.desde && d.fecha <= w.hasta));
    const celda = (dias, k) => {
      const t = dias.filter((d) => !d.futuro).reduce((a, d) => [a[0] + (d.rutinas[k]?.hechos || 0), a[1] + (d.rutinas[k]?.toca || 0)], [0, 0]);
      const p = t[1] ? Math.round(100 * t[0] / t[1]) : null;
      return `<td class="tabular rt-cell" data-lv="${nivel(p)}">${p == null ? '—' : `${p}${NB}%`}</td>`;
    };
    return `<section class="panel hoy-card rd-chart-card" aria-labelledby="rtRutSemH">
      <div class="panel-header"><h2 id="rtRutSemH">Cada rutina, por semana</h2></div>
      <div class="panel-body"><p class="small muted rd-chart-sub">Porcentaje de sus pasos hechos en los días ya pasados de cada semana.</p>
        <div class="table-wrap"><table class="rd-tbl rt-matriz"><thead><tr><th scope="col">Rutina</th>${S.semanas.map((w) => `<th scope="col" class="tabular" title="${corta(w.desde)} – ${corta(w.hasta)}">S${w.n}</th>`).join('')}</tr></thead>
        <tbody>${S.rutinas.map((r) => `<tr><th scope="row">${icon(r.icono || 'repeat', 'icon-sm')}<span class="rt-matriz-t">${esc(r.titulo)}</span></th>${semanas.map((w) => celda(w, String(r.id))).join('')}</tr>`).join('')}</tbody></table></div></div></section>`;
  }

  /* ---------- Hábitos y rachas (un paso = un hábito; una rutina sin pasos, también) ---------- */
  function habitosHTML() {
    const grupos = S.rutinas.map((r) => ({ r, hs: S.habitos.filter((h) => h.rutina === r.id) })).filter((g) => g.hs.length);
    const fila = (h) => `<li class="rt-hab">
        <div class="rt-hab-top"><span class="rt-hab-name">${icon(h.icono || 'circle-check', 'icon-sm')}<span class="rt-hab-t">${esc(h.nombre)}</span></span>
          <span class="rt-hab-stats tabular"><span class="rt-racha${h.racha >= 3 ? ' is-on' : ''}">${icon('flame', 'icon-sm')}<span class="sr-only">Racha: </span>${h.racha}</span>
            <span class="muted">${icon('trophy', 'icon-sm')}<span class="sr-only">mejor: </span>${h.mejor}</span>
            <span class="muted" title="Veces hechas de las que tocan este mes"><span class="sr-only">Hechas: </span>${h.hechas}/${h.veces}</span>
            <span class="rt-hab-pct">${pct(h.pct)}</span></span></div>
        <ol class="rt-hab-dias" style="--n:${h.estados.length}" aria-label="${esc(h.nombre)} día a día">${h.estados.map((st, i) => {
          const txt = `${diaCorto(S.dias[i].fecha)}: ${ESTADO[st]}`;
          return `<li class="rt-hd" data-st="${st}" data-tip="${esc(txt)}"><span class="sr-only">${esc(txt)}</span></li>`;
        }).join('')}</ol></li>`;
    return `<section class="panel hoy-card" aria-labelledby="rtHabH">
      <div class="panel-header"><h2 id="rtHabH">${icon('flame', 'icon-sm')}Hábitos</h2><span class="grow"></span><span class="tiny muted">racha · mejor · hechas · cumplimiento</span></div>
      <div class="panel-body rt-hab-grupos">${grupos.map((g) => `<div class="rt-hab-grupo">
        <h3 class="rt-h3">${icon(g.r.icono || 'repeat', 'icon-sm')}${esc(g.r.titulo)}</h3>
        <ul class="rt-habitos">${g.hs.map(fila).join('')}</ul></div>`).join('')}</div>
      <ul class="tiny muted rd-legend rt-hab-leyenda" aria-hidden="true">${['hecho', 'fallo', 'pendiente', 'libre'].map((st) => `<li><span class="rt-hd" data-st="${st}"></span>${ESTADO[st]}</li>`).join('')}</ul>
    </section>`;
  }

  /* ---------- Estudio ---------- */
  const asigOrden = () => {  // orden fijo por asignatura (el del panel), así cada una conserva su color en todos los días
    const conMin = new Set(Object.keys(S.estudio_asignaturas));
    const lista = S.asignaturas.filter((a) => conMin.has(a.codigo)).map((a) => ({ k: a.codigo, nombre: a.nombre, color: a.color }));
    [...conMin].filter((k) => !lista.some((a) => a.k === k)).forEach((k) => lista.push({ k, nombre: k === 'UNI' ? 'Universidad (sin asignatura)' : k, color: null }));
    // Dos asignaturas con el mismo color no se distinguirían: la segunda toma el primero libre (en orden fijo)
    const usados = new Set();
    lista.forEach((a) => {
      if (!a.color) return;
      if (usados.has(a.color)) a.color = Array.from({ length: 10 }, (_, i) => `cat-${i}`).find((c) => !usados.has(c)) || a.color;
      usados.add(a.color);
    });
    return lista;
  };
  function estudioHTML() {
    const ps = pasados();
    const total = ps.reduce((a, d) => a + d.estudio_min, 0);
    const hoy = S.dias.find((d) => d.fecha === S.fecha)?.estudio_min || 0;
    const sem = S.semanas.find((w) => w.desde <= S.fecha && S.fecha <= w.hasta);
    const lista = asigOrden();
    const maxA = Math.max(1, ...lista.map((a) => S.estudio_asignaturas[a.k]));
    const examen = (k) => S.examenes.find((e) => e.sigla === k);
    return `<p class="small rt-linea"><b class="tabular">${horas(total)}</b> este mes · <b class="tabular">${horas(hoy)}</b> ${S.fecha === C().today() ? 'hoy' : 'ese día'}
        ${sem ? ` · <b class="tabular">${horas(sem.estudio_min)}</b> esta semana` : ''} · media <b class="tabular">${horas(ps.length ? total / ps.length : 0)}</b> al día</p>
      <div class="rd-charts">
        ${C().chartCard('rtcStudy', 'Horas de estudio por día', 'Contador de Universidad o bloques del registro, por asignatura.',
          C().table(['Día', 'Total', ...lista.map((a) => esc(a.k))], ps.filter((d) => d.estudio_min).map((d) => [diaCorto(d.fecha), horas(d.estudio_min), ...lista.map((a) => (d.estudio[a.k] ? horas(d.estudio[a.k]) : '—'))])))}
        <section class="panel hoy-card rd-chart-card" aria-labelledby="rtAsigH">
          <div class="panel-header"><h2 id="rtAsigH">Por asignatura</h2></div>
          <div class="panel-body">${lista.length ? `<ul class="rt-asig-list">${lista.map((a) => {
            const ex = examen(a.k), m = S.estudio_asignaturas[a.k];
            return `<li><span class="rt-asig-n"><span class="ctx-dot" style="background:var(--${esc(a.color || 'text-3')})" aria-hidden="true"></span><b>${esc(a.k)}</b> <span class="muted small">${esc(a.nombre)}</span></span>
              <span class="rt-asig-bar" aria-hidden="true"><span class="c-${esc(a.color || 'none')}" style="width:${Math.round(100 * m / maxA)}%"></span></span>
              <span class="small tabular">${horas(m)}${ex ? ` <span class="tiny muted">· examen ${cuando(ex.dias)}</span>` : ''}</span></li>`;
          }).join('')}</ul>` : `<p class="small muted">Aún no hay estudio medido este mes. Empieza el contador desde una asignatura en <a href="/universidad">Universidad</a>.</p>`}
          ${lista.length ? `<ul class="tiny muted rd-legend">${lista.map((a) => `<li><span class="rt-key c-${esc(a.color || 'none')}"></span>${esc(a.k)}</li>`).join('')}</ul>` : ''}</div></section>
      </div>`;
  }

  /* ---------- Entreno, ajedrez, sueño, palacio ---------- */
  function entrenoHTML() {
    const ps = pasados().filter((d) => d.entreno);
    const hechos = ps.filter((d) => d.entreno.hecho);
    const min = ps.reduce((a, d) => a + d.entreno.min, 0);
    const tipos = Object.keys(TIPO_ENT).filter((t) => S.dias.some((d) => d.entreno?.tipo === t));
    const porTipo = tipos.map((t) => `${TIPO_ENT[t][0]} ${hechos.filter((d) => d.entreno.tipo === t).length}`).join(' · ');
    return `<section class="panel hoy-card rd-chart-card" aria-labelledby="rtEntH">
      <div class="panel-header"><h2 id="rtEntH">${icon('dumbbell', 'icon-sm')}Entrenamiento</h2></div>
      <div class="panel-body"><p class="small rd-chart-sub"><b class="tabular">${hechos.length}/${ps.length}</b> días cumplidos · <b class="tabular">${horas(min)}</b>${porTipo ? ` · ${porTipo}` : ''}</p>
        <ol class="rt-ent" style="--n:${S.dias.length}" aria-label="Entreno de cada día">${S.dias.map((d) => {
          const e = d.entreno, t = e ? TIPO_ENT[e.tipo] || TIPO_ENT.otro : null;
          const st = d.futuro ? 'futuro' : !e ? 'libre' : e.hecho ? 'hecho' : d.fecha === S.fecha ? 'pendiente' : 'fallo';
          const txt = `${diaCorto(d.fecha)}: ${e ? e.titulo : 'sin entreno'} · ${ESTADO[st]}${e && e.min ? ` · ${e.min} min` : ''}`;
          return `<li class="rt-hd rt-ent-d" data-st="${st}" data-tip="${esc(txt)}"><span aria-hidden="true">${t ? t[1] : ''}</span><span class="sr-only">${esc(txt)}</span></li>`;
        }).join('')}</ol>
        <p class="tiny muted rt-ent-leyenda">${tipos.map((t) => `${TIPO_ENT[t][1]} ${TIPO_ENT[t][0].toLowerCase()}`).join(' · ')}</p>
        <div class="rd-chart" id="rtcEnt" role="group" aria-label="Minutos de entreno por día"></div></div></section>`;
  }
  function ajedrezHTML() {
    const ps = pasados().filter((d) => d.ajedrez);
    const ses = ps.filter((d) => d.ajedrez.hecho).length, min = ps.reduce((a, d) => a + d.ajedrez.min, 0);
    return C().chartCard('rtcChess', 'Ajedrez', `<b class="tabular">${ses}</b> sesiones · <b class="tabular">${horas(min)}</b> jugando. Con el contador cuenta el tiempo real; si no, la duración del paso.`,
      C().table(['Día', 'Sesión', 'Minutos'], ps.filter((d) => d.ajedrez.min).map((d) => [diaCorto(d.fecha), d.ajedrez.hecho ? 'Sí' : 'No', d.ajedrez.min])));
  }
  function suenoHTML() {
    const ps = pasados();
    const media = (k) => { const v = ps.map((d) => d[k]).filter((x) => x != null); return v.length ? (v.reduce((a, b) => a + b, 0) / v.length) : null; };
    return `${C().chartCard('rtcSueno', 'Sueño', `Calidad de 1 a 5 · media <b class="tabular">${C().num(media('sueno'))}</b>. La línea discontinua es la tendencia (media de 3 días).`, '')}
      ${C().chartCard('rtcEnergia', 'Energía', `De 1 a 5 · media <b class="tabular">${C().num(media('energia'))}</b>.`,
        C().table(['Día', 'Sueño', 'Horas', 'Energía', 'Nota'], ps.filter((d) => d.sueno != null || d.energia != null || d.nota).map((d) => [diaCorto(d.fecha), d.sueno ?? '—', d.horas_sueno != null ? C().num(d.horas_sueno) : '—', d.energia ?? '—', esc(d.nota || '—')])))}`;
  }
  function horasHTML() {
    const v = pasados().map((d) => d.horas_sueno).filter((x) => x != null);
    if (!v.length) return '';
    return C().chartCard('rtcHoras', 'Horas de sueño', `Media <b class="tabular">${C().num(v.reduce((a, b) => a + b, 0) / v.length)}${NB}h</b> (de la hora de acostarte y la de despertar).`, '');
  }
  function palacioHTML() {
    const ps = pasados();
    const ult = [...ps].reverse().find((d) => d.palacio != null)?.palacio;
    const max = Math.max(-1, ...ps.map((d) => d.palacio ?? -1));
    const fmt = (v) => (v == null || v < 0 ? '—' : v);
    return C().chartCard('rtcPal', 'Palacio de la memoria', `Elementos recordados. Último <b class="tabular">${fmt(ult)}</b> · mejor <b class="tabular">${fmt(max)}</b>.`,
      C().table(['Día', 'Recordados', 'De'], ps.filter((d) => d.palacio != null).map((d) => [diaCorto(d.fecha), d.palacio, d.palacio_de ?? '—'])));
  }

  /* ---------- Notas y flashcards ---------- */
  function notasHTML() {
    const ps = pasados();
    const sum = (k) => ps.reduce((a, d) => a + (d[k] || 0), 0);
    const fc = sum('flashcards');
    const aciertos = fc ? Math.round(ps.reduce((a, d) => a + (d.aciertos != null ? d.aciertos * d.flashcards : 0), 0) / fc) : null;
    return `<p class="small rt-linea"><b class="tabular">${sum('notas_nuevas')}</b> notas nuevas · <b class="tabular">${sum('recuerdos')}</b> repasadas con recuerdo activo ·
        <b class="tabular">${fc}</b> flashcards repasadas (<b class="tabular">${pct(aciertos)}</b> de aciertos) · <b class="tabular">${sum('flashcards_nuevas')}</b> ${sum('flashcards_nuevas') === 1 ? 'creada' : 'creadas'}</p>
      <p class="tiny muted rt-ayuda">Recuerdo activo: en Notas, abre una nota y pulsa «Recordar» (${icon('brain', 'icon-sm')}): primero escribes lo que recuerdas sin mirar y luego comparas.</p>
      <div class="rd-charts rd-small">
        ${C().chartCard('rtcNotas', 'Notas nuevas', 'Notas creadas cada día.', '')}
        ${C().chartCard('rtcRec', 'Recuerdo activo', 'Notas repasadas recordando antes de mirar.', C().table(['Día', 'Nuevas', 'Repasadas', 'Recordado'], ps.filter((d) => d.notas_nuevas || d.recuerdos).map((d) => [diaCorto(d.fecha), d.notas_nuevas, d.recuerdos, d.recuerdo_calidad != null ? `${C().num(d.recuerdo_calidad)} / 3` : '—'])))}
        ${C().chartCard('rtcFc', 'Flashcards repasadas', 'Tarjetas repasadas cada día (y creadas, en la tabla).', C().table(['Día', 'Repasadas', 'Aciertos', 'Creadas'], ps.filter((d) => d.flashcards || d.flashcards_nuevas).map((d) => [diaCorto(d.fecha), d.flashcards, pct(d.aciertos), d.flashcards_nuevas])))}
        ${C().chartCard('rtcAc', 'Aciertos en flashcards', 'Porcentaje de tarjetas que recordaste bien (calidad 3 o más).', '')}
      </div>`;
  }

  /* ---------- Resumen semanal (semanas de lunes a domingo dentro del mes) ---------- */
  function semanaHTML() {
    const W = S.semanas.filter((w) => w.dias > 0);
    if (!W.length) return '<div class="panel-body"><p class="small muted">La primera semana aún no ha empezado.</p></div>';
    if (semana == null || !W.some((w) => w.n === semana)) semana = (W.find((w) => w.desde <= S.fecha && S.fecha <= w.hasta) || W[W.length - 1]).n;
    const w = W.find((x) => x.n === semana), prev = W.find((x) => x.n === semana - 1);
    const filas = [
      ['Cumplimiento', (x) => x.pct, (v) => pct(v)],
      ['Estudio', (x) => x.estudio_min, horas, true],
      S.hay.entreno && ['Entreno', (x) => x.entreno_dias, (v, x) => `${v}/${x.entreno_toca} días · ${horas(x.entreno_min)}`, true],
      S.hay.problemas && ['Problemas resueltos', (x) => x.problemas, (v) => v, true],
      ['Flashcards', (x) => x.flashcards, (v, x) => `${v}${x.aciertos != null ? ` · ${x.aciertos}${NB}% aciertos` : ''}`, true],
      ['Notas nuevas', (x) => x.notas_nuevas, (v) => v, true],
      ['Recuerdo activo', (x) => x.recuerdos, (v) => v, true],
      S.hay.ajedrez && ['Ajedrez', (x) => x.ajedrez_min, (v, x) => `${x.ajedrez_sesiones} sesiones · ${horas(v)}`, true],
      ['Sueño (1–5)', (x) => x.sueno, (v) => C().num(v)],
      ['Energía (1–5)', (x) => x.energia, (v) => C().num(v)],
      ['Palacio (mejor)', (x) => x.palacio, (v) => v ?? '—'],
      S.hay.limpio && ['Días sin dopamina barata', (x) => x.limpios, (v, x) => `${v}/${x.limpios_toca}`, true],
    ].filter(Boolean);
    // Una semana a medias no se compara en total con una entera: lo que se acumula, por día
    const porDia = prev && w.dias !== prev.dias;
    const cambio = (a, b, f, acumula) => {
      if (a == null || b == null) return '<span class="muted">—</span>';
      if (acumula && porDia) { a /= w.dias; b /= prev.dias; }
      const d = Math.abs(a - b);
      if (d < (f === horas ? 1 : 0.05)) return '<span class="muted">—</span>';
      const sube = a > b, txt = f === horas ? horas(Math.round(d)) : C().num(Math.round(d * 10) / 10);
      return `<span class="rt-delta${sube ? ' is-up' : ' is-down'}">${icon(sube ? 'arrow-up' : 'arrow-down', 'icon-sm')}<span class="sr-only">${sube ? 'Sube' : 'Baja'}</span>${txt}${acumula && porDia ? '<span class="muted"> /día</span>' : ''}</span>`;
    };
    const hab = Object.fromEntries(S.habitos.map((h) => [h.id, h]));
    return `<div class="panel-header"><div class="segmented" role="group" aria-label="Semana">${W.map((x) => `<button type="button" data-rt-semana="${x.n}" aria-pressed="${x.n === semana}">S${x.n}</button>`).join('')}</div>
        <span class="grow"></span><span class="tiny muted tabular">${corta(w.desde)} – ${corta(w.hasta)}${w.dias < w.largo ? ` · ${w.dias} de ${w.largo} días` : ''}</span></div>
      <div class="panel-body rt-sem">
        <div>${porDia ? `<p class="tiny muted rt-sem-nota">Semanas de distinta duración: lo que se acumula se compara por día.</p>` : ''}<div class="table-wrap"><table class="rd-tbl"><thead><tr><th scope="col">Semana ${w.n}</th><th scope="col">Esta</th><th scope="col">${prev ? `S${prev.n}` : 'Anterior'}</th><th scope="col">Cambio</th></tr></thead>
          <tbody>${filas.map(([label, get, f, acumula]) => `<tr><th scope="row">${label}</th><td class="tabular">${f(get(w), w)}</td><td class="tabular muted">${prev ? f(get(prev), prev) : '—'}</td><td class="tabular">${prev ? cambio(get(w), get(prev), f, acumula) : '—'}</td></tr>`).join('')}</tbody></table></div></div>
        <div><h3 class="rt-h3">Hábitos esta semana</h3>
          <ul class="rt-sem-hab">${w.habitos.filter((h) => h.toca && hab[h.id]).map((h) => `<li><span class="small rt-sem-hab-t">${icon(hab[h.id].icono || 'circle-check', 'icon-sm')}<span>${esc(hab[h.id].nombre)}</span></span>
            <span class="meter${h.hechos === h.toca ? ' ok' : ''}" aria-hidden="true"><span style="width:${Math.round(100 * h.hechos / h.toca)}%"></span></span><span class="tiny tabular">${h.hechos}/${h.toca}</span></li>`).join('')}</ul></div>
      </div>`;
  }

  /* ---------- Gráficos ---------- */
  function montar() {
    const D = serie(), mc = (id, cfg) => {
      const el = $(id);
      if (!el) return;
      if (!D.some((d) => cfg.value(d) != null)) { el.innerHTML = '<p class="small muted rt-vacio">Sin datos todavía.</p>'; el.classList.add('is-vacio'); return; }
      C().mountChart(el, { data: D, ...cfg });
    };
    const count = (k, extra = {}) => ({ kind: 'bar', min: 0, max: Math.max(4, ...D.map((d) => d[k] || 0)), value: (d) => (d.futuro ? null : d[k] || 0),
      fmt: (v) => String(Math.round(v)), ticks: (lo, hi) => [0, Math.round(hi / 2), hi], ...extra });
    mc('rtcPct', { kind: 'bar', min: 0, max: 100, value: (d) => d.pct, fmt: (v) => `${Math.round(v)} %`, ticks: () => [0, 50, 100],
      refs: [{ v: 80, label: '80 %' }], tipExtra: (d) => (d.toca ? ` · ${d.hechos} de ${d.toca} pasos` : '') });
    const lista = asigOrden();
    const maxEst = Math.max(120, ...D.map((d) => d.estudio_min || 0));
    mc('rtcStudy', { kind: 'stack', min: 0, max: maxEst, value: (d) => (d.futuro ? null : d.estudio_min),
      parts: (d) => lista.map((a) => ({ v: d.estudio[a.k] || 0, cls: `c-${a.color || 'none'}` })), fmt: (v) => horas(v),
      tickFmt: (v) => `${Math.round(v / 60)} h`, ticks: (lo, hi) => { const out = []; const st = hi > 480 ? 240 : 120; for (let v = 0; v <= hi; v += st) out.push(v); return out; },
      tipExtra: (d) => { const p = lista.filter((a) => d.estudio[a.k]).map((a) => `${a.k} ${horas(d.estudio[a.k])}`); return p.length ? ` · ${p.join(', ')}` : ''; } });
    mc('rtcEnt', { kind: 'bar', min: 0, max: Math.max(90, ...D.map((d) => d.entreno?.min || 0)), value: (d) => (d.futuro || !d.entreno ? null : d.entreno.min),
      fmt: (v) => horas(v), ticks: (lo, hi) => [0, 60, hi > 90 ? hi : 90].filter((v, i, a) => a.indexOf(v) === i), height: 120,
      tipExtra: (d) => (d.entreno ? ` · ${d.entreno.titulo}` : '') });
    mc('rtcChess', { kind: 'bar', min: 0, max: Math.max(30, ...D.map((d) => d.ajedrez?.min || 0)), value: (d) => (d.futuro || !d.ajedrez ? null : d.ajedrez.min),
      fmt: (v) => horas(v), ticks: (lo, hi) => [0, Math.round(hi / 2), hi] });
    const escala = { kind: 'line', min: 1, max: 5, ticks: () => [1, 3, 5], fmt: (v) => `${C().num(v)} / 5`, height: 130, left: 26, trend: true };
    mc('rtcSueno', { ...escala, value: (d) => d.sueno ?? null });
    mc('rtcEnergia', { ...escala, value: (d) => d.energia ?? null });
    mc('rtcHoras', { kind: 'line', value: (d) => d.horas_sueno ?? null, min: 4, max: 10, ticks: () => [4, 7, 10], fmt: (v) => `${C().num(v)} h`, height: 130, trend: true, refs: [{ v: 8, label: '8 h' }] });
    mc('rtcPal', { kind: 'line', value: (d) => d.palacio ?? null, pad: 1, min: 0, height: 130, tipExtra: (d) => (d.palacio_de ? ` de ${d.palacio_de}` : '') });
    mc('rtcNotas', count('notas_nuevas', { height: 120 }));
    mc('rtcRec', count('recuerdos', { height: 120 }));
    mc('rtcFc', count('flashcards', { height: 120, tipExtra: (d) => (d.flashcards_nuevas ? ` · ${d.flashcards_nuevas} creadas` : '') }));
    mc('rtcAc', { kind: 'line', min: 0, max: 100, value: (d) => d.aciertos ?? null, fmt: (v) => `${Math.round(v)} %`, ticks: () => [0, 50, 100], height: 120, trend: true,
      tipExtra: (d) => (d.flashcards ? ` de ${d.flashcards}` : '') });
    $('rdRegistro').querySelectorAll('.rt-ring').forEach((ring) => {
      const n = ring.closest('.rt-rut-n')?.querySelector('[aria-hidden="true"]:not(.mv-ring)')?.textContent.split('/').map(Number);
      if (n && n[1]) Mov.ring(ring, n[0] / n[1], { jump: true });
    });
  }

  /* ---------- Acciones ---------- */
  let recargaT = null;
  function recargar() { clearTimeout(recargaT); recargaT = setTimeout(() => load(fecha), 250); }

  async function marcar(b) {
    const done = b.getAttribute('aria-checked') !== 'true';
    b.classList.toggle('done', done);
    b.setAttribute('aria-checked', String(done));
    if (done) { b.classList.remove('is-just-checked'); void b.offsetWidth; b.classList.add('is-just-checked'); window.Sonido?.play('hecho'); }
    b.closest('.rt-step')?.classList.toggle('is-done', done);
    try { await api(`/api/items/${b.dataset.rtCheck}`, { method: 'PATCH', body: { done, day: S.fecha }, quiet: true }); } catch {
      b.classList.toggle('done', !done); b.setAttribute('aria-checked', String(!done));
      toast('No se pudo marcar', { type: 'error' });
      return;
    }
    recargar();
  }

  document.addEventListener('click', async (e) => {
    if (!e.target.closest('#rdRegistro')) return;
    const t = e.target;
    const chk = t.closest('[data-rt-check]');
    if (chk) { marcar(chk); return; }
    const play = t.closest('[data-rt-play]');
    if (play) { await Timer.start({ item_id: Number(play.dataset.rtPlay) }); return; }
    const sem = t.closest('[data-rt-semana]');
    if (sem) { semana = Number(sem.dataset.rtSemana); $('rtSemana').innerHTML = semanaHTML(); }
  });
  document.addEventListener('timer:changed', () => { if (S && document.querySelector('#rdPanel-registro:not([hidden])')) recargar(); });

  window.RegistroTab = { load };
})();

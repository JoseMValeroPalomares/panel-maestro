"""
Vistas de conjunto del Panel:
  - GET /api/today          pantalla «Hoy» (resumen de todo): eventos, rutina del día como guía, tareas de hoy (y
                             atrasadas), lo que vence en 7 días, proyectos en curso, tu semana (lo que era la
                             Revisión), comida del día con sus macros y flashcards por repasar.
  - GET /api/status         estado de las conexiones (ESP32, calendario: iCloud y ESP32, copias) con la
                             hora del último contacto y la acción para reintentar.
  - GET /api/notes-home     portada de Notas sin nota abierta: recientes, por escribir, olvidadas, recuento
                             por estado y flashcards pendientes («/api/notes/home» lo taparía /api/notes/{id}).
  - GET /api/palette/index  índice ligero para la paleta de comandos (Ctrl+K): notas, tareas, ideas,
                             rutinas, platos y eventos cercanos; la búsqueda aproximada se hace en el navegador.
"""

import sqlite3
import time
from datetime import date, datetime, timedelta

from fastapi import APIRouter

from app import backup, datos_compartidos
from app.calendar import TZ, entries, event_entries
from app.database import get_db
from app.indexer import notes_guard_status
from app.items import clean_text, item_type, origin
from app.notes_core import cuerpo_vacio
from app.search import notas_con_casillas_visibles

router = APIRouter(prefix="/api")
DIAS = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"]


# ─────────────────────────────────────────────
# Hoy
# ─────────────────────────────────────────────


def _meals_today(d: date) -> dict | None:
    try:
        from comidas.database import get_db as comidas_db
        from comidas.plan import _plan_state

        with comidas_db() as conn:
            st = _plan_state(conn, (d - timedelta(days=d.weekday())).isoformat())
    except Exception:  # noqa: BLE001 — Comidas no debe tumbar la pantalla de inicio
        return None
    dia = st["dias"][DIAS[d.weekday()]]
    nombres = {f["clave"]: f["nombre"] for f in st.get("franjas", [])}
    return {
        "comidas": [
            {
                "franja": k,
                "nombre": nombres.get(k, k),
                "platos": [
                    {
                        "id": p["meal_id"],
                        "nombre": p["nombre"],
                        "gramos": p["gramos"],
                        "rol": p.get("rol"),
                        "kcal": p["macros"]["kcal"],
                    }
                    for p in v["platos"]
                ],
                "kcal": v["total"]["kcal"],
            }
            for k, v in dia["comidas"].items()
            if v["platos"]
        ],
        "total": dia["total"],
        "objetivo": st["objetivo_dia"],
        "restante": dia["restante"],
    }


def _routines_of(todo: list[dict]) -> list[dict]:
    """Las rutinas de hoy: las que el calendario da por bloques se juntan otra vez en su rutina."""
    out, grouped = [], {}
    for e in todo:
        if e["kind"] != "routine":
            continue
        if not e.get("step"):
            out.append(e)
            continue
        g = grouped.get(e["routine_id"])
        if g is None:
            g = grouped[e["routine_id"]] = {
                **e,
                "key": f"r{e['routine_id']}@{e['day']}",
                "id": e["routine_id"],
                "item_id": e["routine_id"],
                "title": e["routine_title"],
                "steps": [],
                "step": False,
            }
            out.append(g)
        g["steps"].append(
            {
                "id": e["id"],
                "title": e["title"],
                "done": e["done"],
                "at": None if e["all_day"] else e["start"][11:16],
                "end": None if e["all_day"] or not e["end"] else e["end"][11:16],
            }
        )
        g["steps"].sort(key=lambda x: x["at"] or "99:99")
        g["done"] = all(x["done"] for x in g["steps"])
    return sorted(out, key=lambda e: (e["all_day"], e["start"]))


@router.get("/today")
def api_today(contexto: str | None = None):
    from app.calendar import ctx_param

    ctx = ctx_param(contexto)
    now = datetime.now(TZ).replace(tzinfo=None)
    d = now.date()
    todo = entries(d, d, ctx)
    from app.atrasadas import listar

    atrasadas = listar(ctx, d)  # las mismas filas que el aviso y su hoja (P-1)
    with get_db() as conn:
        flash = conn.execute(
            "SELECT COUNT(*) FROM flashcards WHERE next_review <= ?",
            (datetime.combine(d + timedelta(days=1), datetime.min.time()).timestamp(),),
        ).fetchone()[0]
        flash_notas = conn.execute(
            "SELECT COUNT(DISTINCT note_id) FROM flashcards WHERE next_review <= ?",
            (datetime.combine(d + timedelta(days=1), datetime.min.time()).timestamp(),),
        ).fetchone()[0]
        hechas_hoy = conn.execute(
            "SELECT COUNT(*) FROM item_log WHERE day=? AND action IN ('done', 'check')", (d.isoformat(),)
        ).fetchone()[0]
        dinero = _money_today(conn, d)
        proyectos = _projects_in_progress(conn)
    vence = _due_soon(d, ctx)
    semana = _week(d)
    return {
        "date": d.isoformat(),
        "now": now.strftime("%Y-%m-%dT%H:%M"),
        "contexto": ctx,
        "eventos": [e for e in todo if e["kind"] == "event"],
        "rutinas": _routines_of(todo),
        "tareas": [e for e in todo if e["kind"] == "task"],
        "atrasadas": atrasadas,
        "vence": vence,
        "proyectos": proyectos,
        "semana": semana,
        "comida": _meals_today(d),
        "flashcards": {"pendientes": flash, "notas": flash_notas},
        "hechas_hoy": hechas_hoy,
        "dinero": dinero,
        "copias": backups_notice(),
    }


VENCE_DIAS = 7


def _due_soon(d: date, ctx: str) -> list[dict]:
    """Lo que vence de mañana a 7 días: tareas e ideas con fecha (sin hacer), exámenes y entregas, y las fechas
    objetivo de las versiones abiertas y de fin de los proyectos en curso. Ordenado por fecha."""
    d0, d1 = d + timedelta(days=1), d + timedelta(days=VENCE_DIAS)
    out = []
    for e in entries(d0, d1, ctx):
        if e["kind"] == "task" and not e["done"]:
            out.append({**_soon(e, "task"), "item_id": e["item_id"], "type": e["type"], "uni_tipo": e.get("uni_tipo")})
        elif e["kind"] == "event" and e["type"] in ("examen", "entrega"):
            out.append({**_soon(e, "event"), "type": e["type"], "event_id": e["id"]})
    if ctx in ("todo", "proyectos"):
        lo, hi = d0.isoformat(), d1.isoformat()
        with get_db() as conn:
            for r in conn.execute(
                """SELECT v.id, v.nombre, v.titulo, v.fecha_objetivo, p.nombre AS proyecto, p.slug FROM versiones v
                   JOIN proyectos p ON p.id = v.proyecto_id
                   WHERE v.estado='abierta' AND v.fecha_objetivo >= ? AND v.fecha_objetivo <= ?""",
                (lo, hi),
            ):
                out.append(
                    {
                        "kind": "version",
                        "title": f"{r['proyecto']} · {r['nombre']}" + (f" «{r['titulo']}»" if r["titulo"] else ""),
                        "date": r["fecha_objetivo"],
                        "time": None,
                        "href": f"/proyectos/{r['slug']}",
                        "contexto": "proyectos",
                    }
                )
            for r in conn.execute(
                "SELECT nombre, slug, fecha_fin FROM proyectos WHERE estado='en-curso' AND fecha_fin >= ? AND fecha_fin <= ?",
                (lo, hi),
            ):
                out.append(
                    {
                        "kind": "proyecto",
                        "title": f"Fin de {r['nombre']}",
                        "date": r["fecha_fin"],
                        "time": None,
                        "href": f"/proyectos/{r['slug']}",
                        "contexto": "proyectos",
                    }
                )
    return sorted(out, key=lambda x: (x["date"], x["time"] or "99:99", x["title"].lower()))


def _soon(e: dict, kind: str) -> dict:
    return {
        "kind": kind,
        "title": e["title"],
        "date": e["start"][:10],
        "time": None if e["all_day"] else e["start"][11:16],
        "href": f"/calendario?dia={e['start'][:10]}" if kind == "event" else f"/tareas?item={e['item_id']}",
        "contexto": e.get("contexto"),
        **{k: e.get(k) for k in ("asignatura", "asignatura_id", "proyecto", "proyecto_id", "color")},
    }


def _projects_in_progress(conn) -> list[dict]:
    """Proyectos en curso: avance, versión abierta y lo siguiente (lo marcado «en curso» primero; si no, lo primero
    de la lista del proyecto)."""
    out = []
    for p in conn.execute(
        "SELECT id, nombre, slug, color, prioridad, fecha_fin FROM proyectos WHERE estado='en-curso' ORDER BY orden, nombre"
    ).fetchall():
        filas = conn.execute(
            """SELECT id, content, status, en_curso, version_id FROM inbox
               WHERE proyecto_id=? AND parent_id IS NULL AND item_type='tarea' AND archivada IS NULL
               ORDER BY en_curso DESC, sort_order DESC, id""",
            (p["id"],),
        ).fetchall()
        hechas = sum(1 for f in filas if f["status"] == "processed")
        abiertas = [f for f in filas if f["status"] != "processed"]
        archivadas = conn.execute(
            "SELECT COUNT(*) FROM inbox WHERE proyecto_id=? AND parent_id IS NULL AND item_type='tarea' AND archivada IS NOT NULL",
            (p["id"],),
        ).fetchone()[0]
        v = conn.execute(
            "SELECT id, nombre, titulo, fecha_objetivo FROM versiones WHERE proyecto_id=? AND estado='abierta' ORDER BY id LIMIT 1",
            (p["id"],),
        ).fetchone()
        version = None
        if v:
            mias = [f for f in filas if f["version_id"] == v["id"]]
            hv = sum(1 for f in mias if f["status"] == "processed")
            version = {
                "nombre": v["nombre"],
                "titulo": v["titulo"],
                "fecha_objetivo": v["fecha_objetivo"],
                "hechas": hv,
                "total": len(mias),
            }
        total = len(filas) + archivadas
        out.append(
            {
                "id": p["id"],
                "nombre": p["nombre"],
                "slug": p["slug"],
                "color": p["color"] or "cat-1",
                "abiertas": len(abiertas),
                "hechas": hechas + archivadas,
                "progreso": round(100 * (hechas + archivadas) / total) if total else 0,
                "version": version,
                "siguiente": [
                    {"id": f["id"], "title": clean_text(f["content"]).split("\n")[0], "en_curso": bool(f["en_curso"])}
                    for f in abiertas[:2]
                ],
            }
        )
    # los que tienen algo entre manos, antes; luego los parados (sin tareas abiertas) al final
    return sorted(out, key=lambda x: (not x["abiertas"], not any(t["en_curso"] for t in x["siguiente"])))


def _week(d: date) -> dict:
    """Tu semana (lo que era la página Revisión, resumido): lo hecho por día, rutinas cumplidas y tiempo medido."""
    from app import contador
    from app.review import review_week

    w = review_week(d.isoformat())
    try:
        t = contador.tiempos(w["from"], w["to"])
    except Exception:  # noqa: BLE001 — sin el contador la tarjeta sigue
        t = {"por_dia": {}, "total": 0, "elementos": []}
    return {
        "from": w["from"],
        "to": w["to"],
        "hechas": len(w["hechas"]),
        "rutinas": len(w["rutinas"]),
        "creadas": w["creadas"],
        "por_dia": {k: {**v, "segundos": t["por_dia"].get(k, 0)} for k, v in w["por_dia"].items()},
        "segundos": t["total"],
        "top": [{"titulo": e["titulo"], "segundos": e["segundos"]} for e in t["elementos"][:3]],
    }


def _money_today(conn, d) -> dict | None:
    """Gasto de hoy y del mes (Economía) para la tarjeta de Hoy; None si aún no se usa Economía."""
    try:
        if not conn.execute("SELECT 1 FROM fin_movements LIMIT 1").fetchone():
            return None
        mes = d.strftime("%Y-%m")
        hoy = conn.execute(
            "SELECT COALESCE(SUM(importe), 0) FROM fin_movements WHERE tipo='gasto' AND fecha=?", (d.isoformat(),)
        ).fetchone()[0]
        en_mes = conn.execute(
            "SELECT COALESCE(SUM(importe), 0) FROM fin_movements WHERE tipo='gasto' AND substr(fecha, 1, 7)=?", (mes,)
        ).fetchone()[0]
        ultimos = [
            {"concepto": r["concepto"] or r["categoria"] or "Gasto", "importe": r["importe"]}
            for r in conn.execute(
                "SELECT concepto, categoria, importe FROM fin_movements WHERE tipo='gasto' AND fecha=? ORDER BY id DESC LIMIT 3",
                (d.isoformat(),),
            )
        ]
    except sqlite3.OperationalError:  # BD sin la migración 13
        return None
    return {"hoy": round(hoy, 2), "mes": round(en_mes, 2), "ultimos": ultimos}


# ─────────────────────────────────────────────
# Estado de las conexiones
# ─────────────────────────────────────────────

STATE_LABEL = {
    "online": "Conectado",
    "ok": "Al día",
    "connecting": "Conectando",
    "syncing": "Sincronizando",
    "offline": "Sin conexión",
    "error": "Con errores",
    "disabled": "Desactivado",
    "idle": "En espera",
    "antigua": "Copia antigua",
    "sin-copias": "Sin copias",
    "aviso": "Aviso",
}


@router.get("/status")
def api_status():
    from estudio import calendar_sync
    from estudio.esp32_link import LINK

    esp = LINK.status()
    cal = calendar_sync.status()
    bk = backup.status()
    items = [
        {
            "key": "esp32",
            "name": "ESP32",
            "icon": "monitor",
            "state": esp["state"],
            "label": STATE_LABEL.get(esp["state"], esp["state"]),
            "last_ok": esp.get("last_ok"),
            "detail": esp.get("last_error")
            or (f"Siguiente intento en {esp['retry_in']} s" if esp.get("retry_in") else None),
            "action": {"label": "Reintentar", "method": "POST", "url": "/estudio/api/esp32/retry"}
            if esp["state"] in ("offline", "connecting", "error")
            else None,
        },
    ]
    for k, name in (("icloud", "Calendario · iCloud"), ("esp32", "Calendario · ESP32")):
        c = cal.get(k, {})
        items.append(
            {
                "key": f"cal-{k}",
                "name": name,
                "icon": "calendar",
                "state": c.get("state", "idle"),
                "label": STATE_LABEL.get(c.get("state", "idle"), c.get("state")),
                "last_ok": c.get("at"),
                "detail": c.get("error")
                or (f"{c['count']} eventos" if c.get("count") is not None else c.get("detail")),
                "action": {"label": "Sincronizar ahora", "method": "POST", "url": "/api/calendar/sync"},
            }
        )
    items.append(
        {
            "key": "backups",
            "name": "Copias de seguridad",
            "icon": "database-backup",
            "state": bk["health"],
            "label": STATE_LABEL.get(bk["health"], bk["health"]),
            "last_ok": bk["last"]["created_at"] if bk.get("last") else None,
            # El error, si lo hay (una copia correcta lo borra); si no, la edad de la última
            "detail": (bk.get("last_error") or {}).get("error")
            or (
                f"La última tiene {bk['age_h']:.0f} h · {bk['count']} copias"
                if bk.get("count")
                else "Ninguna copia todavía"
            ),
            "age_h": bk.get("age_h"),
            "action": {"label": "Copia ahora", "method": "POST", "url": "/api/backups/run"},
        }
    )
    m = bk.get("mirror")
    if m:  # espejo configurado (PANEL_BACKUP_MIRROR): si falla es un aviso, la copia local sigue valiendo
        items.append(
            {
                "key": "backup-mirror",
                "name": "Espejo de las copias",
                "icon": "archive",
                "state": "aviso" if m["state"] == "error" else m["state"] if m["state"] == "ok" else "idle",
                "label": {"ok": "Al día", "error": "No disponible"}.get(m["state"], "En espera"),
                "last_ok": m["last"]["created_at"] if m.get("last") else None,
                "detail": m.get("error")
                or (f"{m['count']} copias en {m['dir']}" + (" (mismo disco)" if m.get("same_disk") else "")),
                "action": None,
            }
        )
    guard = notes_guard_status()
    if guard:  # D-6: la carpeta de notas se leyó casi vacía y no se borró nada de la caché
        items.append(
            {
                "key": "notes-guard",
                "name": "Carpeta de notas",
                "icon": "notebook-pen",
                "state": "aviso",
                "label": "Borrado frenado",
                "last_ok": guard["at"],
                "detail": guard["detail"],
                "action": None,
            }
        )
    datos = datos_compartidos.status_item()
    if datos:  # P-12: carpeta compartida con Windows, cierre sucio recuperado o copias en la misma unidad
        items.append(datos)
    bad = [i for i in items if i["state"] in ("offline", "error", "sin-copias", "antigua", "aviso")]
    return {
        "items": items,
        "overall": "error" if bad else "ok",
        "problems": len(bad),
        "at": time.time(),
        "backups": {"health": bk["health"], "age_h": bk.get("age_h")},
    }


def backups_notice() -> dict | None:
    """Aviso de copias para Hoy: solo cuando la salud no es «ok» (antigua, error o sin copias)."""
    try:
        bk = backup.status()
    except OSError:
        return None
    if bk["health"] == "ok":
        return None
    return {"health": bk["health"], "age_h": bk.get("age_h"), "error": (bk.get("last_error") or {}).get("error")}


# ─────────────────────────────────────────────
# Índice de la paleta de comandos
# ─────────────────────────────────────────────


@router.get("/palette/index")
def api_palette_index():
    d = date.today()
    with get_db() as conn:
        notes = [
            {"id": r["id"], "title": r["title"] or r["id"], "category": r["category"]}
            for r in conn.execute(
                "SELECT id, title, category FROM notes WHERE status != 'indice' ORDER BY last_modified DESC"
            )
        ]
        visibles = notas_con_casillas_visibles(conn)
        items = []
        for r in conn.execute(
            """SELECT id, content, status, note_id, note_task, item_type, contexto
               FROM inbox WHERE parent_id IS NULL ORDER BY status, created_at DESC"""
        ):
            if r["note_task"] is not None and r["note_id"] not in visibles:
                continue
            items.append(
                {
                    "id": r["id"],
                    "text": clean_text(r["content"]).split("\n", 1)[0][:200],
                    "type": item_type(r),
                    "done": r["status"] == "processed",
                    "origin": origin(r),
                    "contexto": r["contexto"],
                }
            )
            if len(items) == 2000:
                break
        # Universidad y Proyectos: ir a cada uno y abrir su carpeta (panelmaestro://, ver scripts/desktop/abrir)
        asignaturas = [
            {"id": r["id"], "codigo": r["codigo"], "nombre": r["nombre"], "carpeta": bool(r["carpeta"])}
            for r in conn.execute(
                "SELECT id, codigo, nombre, carpeta FROM asignaturas WHERE archivada=0 ORDER BY orden"
            )
        ]
        temas = [
            {
                "id": r["id"],
                "titulo": r["titulo"],
                "asignatura_id": r["asignatura_id"],
                "codigo": r["codigo"],
                "abrible": r["tipo"] != "manual" and bool(r["carpeta"]),
            }
            for r in conn.execute(
                "SELECT t.id, t.titulo, t.asignatura_id, t.tipo, a.codigo, a.carpeta FROM temas t JOIN asignaturas a ON a.id=t.asignatura_id "
                "WHERE a.archivada=0 AND t.falta_desde IS NULL ORDER BY a.orden, t.orden LIMIT 1500"
            )
        ]
        proyectos = [
            {"id": r["id"], "slug": r["slug"], "nombre": r["nombre"], "carpeta": bool(r["carpeta"])}
            for r in conn.execute("SELECT id, slug, nombre, carpeta FROM proyectos ORDER BY orden")
        ]
    meals = []
    try:
        from comidas.database import get_db as comidas_db

        with comidas_db() as conn:
            meals = [
                {"id": r["id"], "nombre": r["nombre"], "franja": r["franja"]}
                for r in conn.execute("SELECT id, nombre, franja FROM meals ORDER BY nombre")
            ]
    except Exception:  # noqa: BLE001
        pass
    with get_db() as conn:
        events = event_entries(conn, d - timedelta(days=7), d + timedelta(days=60))
    return {
        "notes": notes,
        "items": items,
        "meals": meals,
        "asignaturas": asignaturas,
        "temas": temas,
        "proyectos": proyectos,
        "events": [{"id": e["id"], "title": e["title"], "start": e["start"], "type": e["type"]} for e in events],
    }


# ─────────────────────────────────────────────
# Portada de Notas
# ─────────────────────────────────────────────


@router.get("/notes-home")
def api_notes_home():
    now = time.time()
    tomorrow = datetime.combine(date.today() + timedelta(days=1), datetime.min.time()).timestamp()
    pick = lambda r: {
        "id": r["id"],
        "title": r["title"] or r["id"],
        "category": r["category"],
        "status": r["status"],  # noqa: E731
        "last_modified": r["last_modified"],
        "last_reviewed": r["last_reviewed"] or None,
    }
    with get_db() as conn:
        estados = {r["status"]: r["n"] for r in conn.execute("SELECT status, COUNT(*) AS n FROM notes GROUP BY status")}
        recientes = [
            pick(r)
            for r in conn.execute(
                "SELECT * FROM notes WHERE status IN ('en-desarrollo', 'consolidado') ORDER BY status = 'consolidado', last_modified DESC LIMIT 6"
            )
        ]
        por_escribir = [
            pick(r)
            for r in conn.execute(
                "SELECT * FROM notes WHERE status = 'por-escribir' ORDER BY last_modified DESC LIMIT 5"
            )
        ]
        # consolidadas que más tiempo llevan sin repasar: lo que antes se olvida (sin las vacías: no hay qué repasar)
        olvidadas = [
            pick(r)
            for r in conn.execute(
                "SELECT * FROM notes WHERE status = 'consolidado' AND encrypted = 0 ORDER BY COALESCE(last_reviewed, 0) ASC, last_modified ASC"
            )
            if not cuerpo_vacio(r["content"])
        ][:5]
        flash = conn.execute("SELECT COUNT(*) FROM flashcards WHERE next_review <= ?", (tomorrow,)).fetchone()[0]
    return {
        "estados": estados,
        "total": sum(estados.values()),
        "recientes": recientes,
        "por_escribir": por_escribir,
        "olvidadas": olvidadas,
        "flashcards": flash,
        "now": now,
    }

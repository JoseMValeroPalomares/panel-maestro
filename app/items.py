"""
Tareas e ideas: un único servicio para crearlas, editarlas, moverlas, ordenarlas,
convertirlas, completarlas y borrarlas, lo use quien lo use (Inbox, tablero,
pestaña Tareas, captura rápida, casillas de las notas, extensión de Firefox).

Todo vive en la tabla `inbox` (un elemento = una fila). Cada elemento tiene un
origen, que es el grupo en el que se ve:
  - «nota»:  una casilla «- [ ]» de una nota (note_task no nulo). El .md manda
             sobre su texto, estado, orden y anidado; aquí se escribe la línea y
             se vuelve a indexar (app/note_tasks.py).
  - «ideas»: una idea (item_type = 'nota', nombre heredado).
  - «inbox»: una tarea suelta.

Reglas (las mismas en el navegador, static/js/items.js):
  1. Un solo nivel de pasos: el padre es siempre de primer nivel y un elemento con
     pasos no puede pasar a ser paso de otro.
  2. Padre y pasos son del mismo tipo: una subtarea nunca cuelga de una idea.
  3. Un elemento con pasos no cambia de tipo (ni de grupo si eso cambia el tipo).
  4. En una nota solo hay tareas: llevar una idea sin pasos a una nota la convierte.
Orden: `sort_order` descendente (el mayor arriba) en Inbox e Ideas; en una nota,
el orden de las líneas.
"""

import json
import os
import re
import time
from datetime import date, timedelta

import frontmatter
from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from app import contextos, routines, secciones
from app.database import get_db
from app.indexer import sync_notes_to_db
from app.links import links_by_item
from app.links import rebuild_all as rebuild_links
from app.note_tasks import INDENT, NoteDoc, TaskMissing, sync_note_items, task_line
from app.notes_core import MAX_TITLE, PRIORITIES, note_path, note_slug, split_category_path, update_index_for_area
from app.versions import snapshot as snapshot_version
from core import undo
from core.db import update_fields
from core.files import atomic_write
from core.logging_config import get_logger

log = get_logger("items")
router = APIRouter(prefix="/api/items")

TARGETS = ("inbox", "nota", "ideas", "rutinas")
TYPE_DB = {"tarea": "tarea", "idea": "nota", "nota": "nota", "rutina": "rutina"}  # 'nota' = idea (nombre antiguo)
TARGET_TYPE = {"inbox": "tarea", "nota": "tarea", "ideas": "idea", "rutinas": "rutina"}
TYPE_TARGET = {"tarea": "inbox", "idea": "ideas", "rutina": "rutinas"}
MAX_TEXT = 20_000
LEGACY_DONE = re.compile(r"^---\s*")


# ─────────────────────────────────────────────
# Modelos
# ─────────────────────────────────────────────


def _clean_type(v):
    if v is None:
        return v
    if v not in TYPE_DB:
        raise ValueError("El tipo es tarea, idea o rutina")
    return {"nota": "idea", "rutina": "rutina"}.get(TYPE_DB[v], "tarea")


def _clean_time(v):
    if v in (None, ""):
        return v
    if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v):
        raise ValueError("La hora va como HH:MM")
    return v


def _clean_repeat_field(v):
    from app.routines import clean_repeat

    return clean_repeat(v)


def _clean_priority(v):
    if v in (None, ""):
        return v
    if v not in PRIORITIES:
        raise ValueError("La prioridad es alta, media o baja")
    return v


def _clean_date(v):
    if v in (None, ""):
        return v
    try:
        return date.fromisoformat(v).isoformat()
    except ValueError:
        raise ValueError("La fecha va como AAAA-MM-DD")


def _clean_uni_tipo(v):
    if v in (None, ""):
        return v
    if v not in ("entrega", "examen"):
        raise ValueError("Tipo de la universidad: entrega o examen")
    return v


def _clean_body(v):
    if v is not None and not v.strip():
        raise ValueError("Falta el texto")
    return v


class ItemIn(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT)
    type: str = Field(default="tarea", max_length=10)
    parent_id: int | None = None
    note_id: str | None = Field(default=None, max_length=200)  # crearla como casilla de esa nota
    priority: str | None = Field(default=None, max_length=10)
    category: str | None = Field(default=None, max_length=60)
    due_date: str | None = Field(default=None, max_length=10)
    limite: bool = False  # la fecha es un límite («antes del viernes»), no el día de hacerla
    details: str | None = Field(default=None, max_length=MAX_TEXT)
    due_time: str | None = Field(default=None, max_length=5)
    duration_min: int | None = Field(default=None, ge=0, le=1440)  # 0 = sin duración
    repeat: dict | None = None  # solo rutinas (app/routines.py)
    reminder_min: int | None = Field(default=None, ge=0, le=10080)
    # Contexto (app/contextos.py): la asignatura o el proyecto mandan sobre el contexto
    contexto: str | None = Field(default=None, max_length=12)
    asignatura_id: int | None = Field(default=None, ge=0)
    proyecto_id: int | None = Field(default=None, ge=0)
    version_id: int | None = Field(default=None, ge=0)
    seccion_id: int | None = Field(default=None, ge=0)  # sección del proyecto o asignatura (app/secciones.py)
    # Dónde va en la lista: antes de este (`before_id`) o al final (`al_final`); sin nada, arriba del todo
    before_id: int | None = None
    al_final: bool = False
    uni_tipo: str | None = Field(default=None, max_length=10)  # entrega | examen
    peso: float | None = Field(default=None, ge=0, le=100)  # % de la nota final
    nota: float | None = Field(default=None, ge=0, le=10)  # calificación obtenida
    temas: list[int] | None = Field(default=None, max_length=200)  # temas que entran

    @field_validator("uni_tipo")
    @classmethod
    def v_uni_tipo(cls, v):
        return _clean_uni_tipo(v) or None

    @field_validator("text")
    @classmethod
    def v_text(cls, v):
        return _clean_body(v)

    @field_validator("type")
    @classmethod
    def v_type(cls, v):
        return _clean_type(v)

    @field_validator("due_time")
    @classmethod
    def v_time(cls, v):
        return _clean_time(v) or None

    @field_validator("repeat")
    @classmethod
    def v_repeat(cls, v):
        return _clean_repeat_field(v)

    @field_validator("priority")
    @classmethod
    def v_priority(cls, v):
        return _clean_priority(v) or None

    @field_validator("due_date")
    @classmethod
    def v_date(cls, v):
        return _clean_date(v) or None


class ItemPatch(BaseModel):
    """None = no cambia; "" quita prioridad, categoría, fecha o notas."""

    text: str | None = Field(default=None, min_length=1, max_length=MAX_TEXT)
    type: str | None = Field(default=None, max_length=10)
    done: bool | None = None
    priority: str | None = Field(default=None, max_length=10)
    category: str | None = Field(default=None, max_length=60)
    due_date: str | None = Field(default=None, max_length=10)
    limite: bool | None = None  # la fecha es un límite; quitar la fecha lo quita
    details: str | None = Field(default=None, max_length=MAX_TEXT)
    due_time: str | None = Field(default=None, max_length=5)  # "" la quita
    duration_min: int | None = Field(default=None, ge=0, le=1440)  # 0 la quita
    repeat: dict | None = None
    reminder_min: int | None = Field(default=None, ge=-1, le=10080)  # -1 lo quita
    day: str | None = Field(default=None, max_length=10)  # rutina: el día que se marca (hoy por defecto)
    step_days: list[int] | None = None  # paso de rutina: sus días (0 = lunes); [] = los de su rutina
    routine_step: int | None = Field(default=None, ge=0)  # tarea o idea: rutina o paso al que va asociada; 0 la suelta
    contexto: str | None = Field(default=None, max_length=12)
    asignatura_id: int | None = Field(default=None, ge=0)  # 0 la quita
    proyecto_id: int | None = Field(default=None, ge=0)  # 0 lo quita
    version_id: int | None = Field(default=None, ge=0)  # 0 la quita
    seccion_id: int | None = Field(default=None, ge=0)  # 0 la quita
    uni_tipo: str | None = Field(default=None, max_length=10)  # "" lo quita
    peso: float | None = Field(default=None, ge=-1, le=100)  # -1 lo quita
    nota: float | None = Field(default=None, ge=-1, le=10)  # -1 la quita
    temas: list[int] | None = Field(default=None, max_length=200)
    en_curso: bool | None = None
    archivada: bool | None = None  # tarea hecha de un proyecto: al historial (True) o de vuelta a la vista (False)

    @field_validator("uni_tipo")
    @classmethod
    def v_uni_tipo(cls, v):
        return _clean_uni_tipo(v)

    @field_validator("text")
    @classmethod
    def v_text(cls, v):
        return _clean_body(v)

    @field_validator("type")
    @classmethod
    def v_type(cls, v):
        return _clean_type(v)

    @field_validator("due_time")
    @classmethod
    def v_time(cls, v):
        return _clean_time(v)

    @field_validator("repeat")
    @classmethod
    def v_repeat(cls, v):
        return _clean_repeat_field(v)

    @field_validator("priority")
    @classmethod
    def v_priority(cls, v):
        return _clean_priority(v)

    @field_validator("due_date", "day")
    @classmethod
    def v_date(cls, v):
        return _clean_date(v)


class MoveIn(BaseModel):
    target: str | None = Field(default=None, max_length=10)  # inbox | nota | ideas (lo da el padre si hay)
    note_id: str | None = Field(default=None, max_length=200)
    parent_id: int | None = None  # None = primer nivel
    before_id: int | None = None  # colocarlo antes de este; None = al final
    seccion_id: int | None = Field(default=None, ge=0)  # sacado de un padre: la sección donde queda (0 = ninguna)


class BulkIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=500)
    action: str = Field(
        max_length=20
    )  # done | reopen | delete | category | priority | move | contexto | due | (des)archivar
    value: str | None = Field(default=None, max_length=60)
    target: str | None = Field(default=None, max_length=10)
    note_id: str | None = Field(default=None, max_length=200)


class UndoIn(BaseModel):
    token: str = Field(min_length=4, max_length=64)


class ToNoteIn(BaseModel):
    note_id: str | None = Field(default=None, max_length=200)  # a una nota existente
    title: str | None = Field(default=None, max_length=MAX_TITLE)  # o a una nueva
    category: str = Field(default="Inbox", max_length=MAX_TITLE)


# ─────────────────────────────────────────────
# Lectura
# ─────────────────────────────────────────────


def origin(row) -> str:
    if row["note_task"] is not None:
        return "nota"
    return {"nota": "ideas", "rutina": "rutinas"}.get(row["item_type"], "inbox")


def item_type(row) -> str:
    return {"nota": "idea", "rutina": "rutina"}.get(row["item_type"], "tarea")


def clean_text(content: str | None) -> str:
    return LEGACY_DONE.sub("", content or "").strip()


def _get(conn, item_id: int):
    row = conn.execute("SELECT * FROM inbox WHERE id=?", (item_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Elemento no encontrado")
    return row


def _children(conn, item_id: int) -> list:
    return conn.execute(
        "SELECT * FROM inbox WHERE parent_id=? ORDER BY sort_order DESC, created_at DESC", (item_id,)
    ).fetchall()


def counts_of(rows) -> dict:
    """Mismo criterio en todas partes (Inbox, Tareas, menú, extensión): elementos de primer nivel.
    Las rutinas tienen su contador pero no suman al total (se repiten: siempre habría pendientes)."""
    out = {g: {"pendientes": 0, "hechas": 0} for g in TARGETS}
    for r in rows:
        if r["parent_id"] is None:
            out[origin(r)]["hechas" if r["status"] == "processed" else "pendientes"] += 1
    grupos = [g for g in TARGETS if g != "rutinas"]
    out["pendientes"] = sum(out[g]["pendientes"] for g in grupos)
    out["hechas"] = sum(out[g]["hechas"] for g in grupos)
    return out


def _visible_rows(conn) -> list:
    # Las casillas de notas cifradas o índice no se muestran (sync_note_items no las crea)
    return conn.execute("SELECT * FROM inbox ORDER BY sort_order DESC, created_at DESC").fetchall()


def ctx_fields(r, conts: dict | None) -> dict:
    """Contexto, contenedor y datos de la universidad o del proyecto de una fila de inbox."""
    out = contextos.label(r, conts or {"asignaturas": {}, "proyectos": {}})
    temas = _col(r, "temas")
    try:
        temas = json.loads(temas) if temas else []
    except ValueError:
        temas = []
    out.update(
        version_id=_col(r, "version_id"),
        seccion_id=_col(r, "seccion_id"),
        uni_tipo=_col(r, "uni_tipo"),
        peso=_col(r, "peso"),
        nota=_col(r, "nota"),
        temas=temas,
        en_curso=bool(_col(r, "en_curso")),
        archivada=_col(r, "archivada"),
    )
    return out


def serialize(
    r,
    notes: dict,
    links: dict | None = None,
    routine: dict | None = None,
    labels: dict | None = None,
    conts: dict | None = None,
) -> dict:
    note = notes.get(r["note_id"]) if r["note_id"] else None
    extra = {}
    if routine is not None:  # rutina: la casilla es «hecha hoy»
        extra = routine
    rs = _col(r, "routine_step")
    if rs:  # tarea o idea asociada a una rutina (o a un paso suyo)
        extra = {**extra, "routine_step": rs, "routine_label": (labels or {}).get(rs)}
    return {
        "links": (links or {}).get(r["id"], []),
        "due_time": r["due_time"],
        "duration_min": r["duration_min"],
        "reminder_min": r["reminder_min"],
        "id": r["id"],
        "text": clean_text(r["content"]),
        "type": item_type(r),
        "origin": origin(r),
        "done": r["status"] == "processed",
        "parent_id": r["parent_id"],
        "sort_order": r["sort_order"],
        "priority": r["priority"],
        "category": r["category"],
        "due_date": r["due_date"],
        "limite": bool(r["due_date"] and _col(r, "limite")),
        "details": r["details"],
        "created_at": r["created_at"],
        "note_id": r["note_id"],
        "note_index": r["note_index"],
        "note_title": note["title"] if note else None,
        "note_category": note["category"] if note else None,
        "note_position": note["position"] if note else None,
        **ctx_fields(r, conts),
        **extra,
    }


def list_items() -> dict:
    sync_notes_to_db()  # incremental: recoge notas editadas fuera del panel
    with get_db() as conn:
        rows = _visible_rows(conn)
        # note_position: el orden manual de la pestaña Notas (tabla note_order), para agrupar igual
        notes = {
            n["id"]: n
            for n in conn.execute(
                "SELECT n.id, n.title, n.category, o.position FROM notes n LEFT JOIN note_order o ON o.note_id = n.id"
            )
        }
        links = links_by_item(conn)
        by_id = {r["id"]: r for r in rows}
        routines = {
            r["id"]: routine_info(conn, r) if r["parent_id"] is None else step_info(conn, r, by_id.get(r["parent_id"]))
            for r in rows
            if r["item_type"] == "rutina"
        }
        labels = routine_labels(rows)
        conts = contextos.containers(conn)
        from app.contador import tiempo_por_item

        tiempo = tiempo_por_item(conn)  # P-2: lo cronometrado con el contador
        cats = [secciones._row(c) for c in conn.execute("SELECT * FROM secciones ORDER BY orden, id")]
    out = [serialize(r, notes, links, routines.get(r["id"]), labels, conts) for r in rows]
    for it in out:
        if it["id"] in tiempo:
            it["tiempo_s"] = tiempo[it["id"]]
    return {
        "items": out,
        "counts": counts_of(rows),
        "secciones": cats,  # las categorías de todos los sitios (pocas): el front las agrupa
    }


def _col(r, name):
    try:
        return r[name]
    except (IndexError, KeyError):
        return None


def routine_labels(rows) -> dict[int, str]:
    """«Mi día › Estudiar» para cada rutina y paso (lo que se ve en una tarea asociada)."""
    rut = {r["id"]: r for r in rows if r["item_type"] == "rutina"}
    first = lambda r: clean_text(r["content"]).split("\n")[0]  # noqa: E731
    return {
        i: (f"{first(rut[r['parent_id']])} › {first(r)}" if r["parent_id"] in rut else first(r)) for i, r in rut.items()
    }


def routine_info(conn, r, today: date | None = None) -> dict:
    """Estado de una rutina para la lista: hecha hoy, si toca hoy, regla, racha y mapa de 12 semanas."""
    today = today or date.today()
    rule = routines.parse(r["repeat"])
    since = routines.created_day(r)
    done = routines.checks(conn, r["id"])
    if done:
        since = min(since, date.fromisoformat(min(done)))
    return {
        "done": today.isoformat() in done,
        "repeat": rule,
        "repeat_text": routines.describe(rule),
        "today": routines.occurs_on(rule, today, since),
        "streak": routines.streak(rule, done, today, since),
        "heatmap": routines.heatmap(rule, done, today, since),
    }


def step_info(conn, r, parent, today: date | None = None) -> dict:
    """Paso de una rutina: hecho hoy y si toca hoy (lo que diga su rutina)."""
    today = today or date.today()
    if parent is None:
        return {"done": False, "today": True}
    rule = routines.parse(parent["repeat"])
    own = routines.step_rule(r)
    return {
        "done": today.isoformat() in routines.checks(conn, r["id"], since=today),
        "today": routines.occurs_on(rule, today, routines.created_day(parent) - timedelta(days=3650))
        and routines.step_on(r, today),
        "step_days": own["days"] if own else None,
        "days_text": routines.describe(own) if own else None,
    }


def counts() -> dict:
    sync_notes_to_db()
    with get_db() as conn:
        return counts_of(conn.execute("SELECT parent_id, status, note_task, item_type FROM inbox").fetchall())


# ─────────────────────────────────────────────
# Notas
# ─────────────────────────────────────────────


def _note_file(note_id: str) -> str:
    path = note_path(note_id)
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="La nota no existe")
    with get_db() as conn:
        row = conn.execute("SELECT encrypted, status FROM notes WHERE id=?", (note_id,)).fetchone()
    if row and row["encrypted"]:
        raise HTTPException(status_code=422, detail="La nota está cifrada: sus tareas se editan dentro de la nota")
    if row and row["status"] == "indice":
        raise HTTPException(status_code=422, detail="Una nota índice se genera sola: no admite tareas")
    return path


class Docs:
    """Notas abiertas durante una operación; al final se guardan (con versión) y se reindexan."""

    def __init__(self):
        self.docs: dict[str, NoteDoc] = {}
        self.pins: dict[str, dict[int, int]] = {}

    def pin(self, note_id: str, ks: list[int], ids: list[int]) -> None:
        """Las casillas recién escritas en las posiciones ks son estas filas."""
        self.pins.setdefault(note_id, {}).update(dict(zip(ks, ids)))

    def get(self, note_id: str) -> NoteDoc:
        if note_id not in self.docs:
            self.docs[note_id] = NoteDoc(_note_file(note_id))
        return self.docs[note_id]

    def task(self, row) -> dict:
        try:
            return self.get(row["note_id"]).task(row["note_index"], row["note_task"])
        except TaskMissing:
            raise HTTPException(status_code=409, detail="La nota ha cambiado: recarga la lista")

    def save(self) -> None:
        for note_id, doc in self.docs.items():
            snapshot_version(note_id)
            doc.save()
        with get_db() as conn:
            for note_id, doc in self.docs.items():
                sync_note_items(conn, note_id, doc.text(), self.pins.get(note_id))
        sync_notes_to_db()  # caché de las notas (vuelve a sincronizar sus casillas: ya cuadran)


def _single_line(text: str) -> tuple[str, str]:
    """Una casilla es una línea: el resto del texto pasa a las notas del elemento."""
    lines = [ln.strip() for ln in clean_text(text).splitlines()]
    first = next((ln for ln in lines if ln), "")
    rest = "\n".join(lines[lines.index(first) + 1 :]).strip() if first else ""
    return first, rest


# ─────────────────────────────────────────────
# Reglas y orden
# ─────────────────────────────────────────────


def move_error(item, n_children: int, target: str, parent, note_id: str | None) -> str | None:
    if target not in TARGETS:
        return "Destino no válido"
    if target == "nota" and not note_id:
        return "Falta la nota de destino"
    new_type = TARGET_TYPE[target]
    if parent is not None:
        if parent["id"] == item["id"]:
            return "No se puede meter dentro de sí mismo"
        if parent["parent_id"] is not None:
            return "Solo hay un nivel de pasos"
        if n_children:
            return "Tiene pasos: no puede pasar a ser paso de otro"
        if item_type(parent) != item_type(item):
            if "rutina" in (item_type(parent), item_type(item)):
                return "Una rutina solo tiene rutinas como pasos"
            return (
                "Una subtarea no puede pasar a ser subidea"
                if item_type(item) == "tarea"
                else "Una subidea no puede pasar a ser subtarea"
            )
        return None
    if new_type != item_type(item) and n_children:
        return f"Tiene pasos: no se puede convertir en {new_type}"
    return None


def _siblings(conn, target: str, parent_id: int | None, exclude: int | None = None) -> list[int]:
    if parent_id is not None:
        rows = conn.execute(
            "SELECT id FROM inbox WHERE parent_id=? AND id IS NOT ? ORDER BY sort_order DESC, created_at DESC",
            (parent_id, exclude),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT id FROM inbox WHERE parent_id IS NULL AND note_task IS NULL AND item_type=? AND id IS NOT ? "
            "ORDER BY sort_order DESC, created_at DESC",
            (TYPE_DB[TARGET_TYPE[target]], exclude),
        ).fetchall()
    return [r["id"] for r in rows]


def _place(conn, item_id: int, target: str, parent_id: int | None, before_id: int | None, top: bool = False) -> None:
    """Reescribe posiciones enteras de la lista (Inbox, Ideas o pasos de un elemento)."""
    ids = _siblings(conn, target, parent_id, exclude=item_id)
    if before_id in ids:
        ids.insert(ids.index(before_id), item_id)
    elif top:
        ids.insert(0, item_id)
    else:
        ids.append(item_id)
    n = len(ids)
    for pos, sid in enumerate(ids):
        conn.execute("UPDATE inbox SET sort_order=? WHERE id=?", (float(n - pos), sid))


# ─────────────────────────────────────────────
# Operaciones
# ─────────────────────────────────────────────


def _cuadrar_categoria(conn, item_id: int, *, por_categoria: bool) -> None:
    """Una categoría que vive dentro de una versión lleva a sus tareas en esa versión. Si se acaba de elegir la
    categoría, la tarea toma su versión; si se cambió la versión a otra, la tarea sale de esa categoría."""
    r = _get(conn, item_id)
    v = secciones.version_de(conn, r["seccion_id"])
    if not v or v == r["version_id"]:
        return
    if por_categoria:
        conn.execute("UPDATE inbox SET version_id=? WHERE id=?", (v, item_id))
    else:
        conn.execute("UPDATE inbox SET seccion_id=NULL WHERE id=?", (item_id,))


def create(data: ItemIn, *, pasos: list[str] | None = None) -> int:
    if pasos and (data.parent_id is not None or data.note_id or data.type not in ("tarea", "idea")):
        raise HTTPException(status_code=422, detail="Solo una tarea o idea nueva admite subtareas al crearla")
    with get_db() as conn:
        parent = _get(conn, data.parent_id) if data.parent_id is not None else None
    if parent is not None and parent["parent_id"] is not None:
        raise HTTPException(status_code=422, detail="Solo hay un nivel de pasos")
    type_ = item_type(parent) if parent is not None else data.type  # un paso es del tipo de su padre
    text_in, duration = data.text, data.duration_min
    if parent is not None and type_ == "rutina" and duration is None:  # «Ducha 10 min» → paso de 10 min
        text_in, duration = routines.split_duration(data.text)
    note_id = (
        parent["note_id"]
        if parent is not None and origin(parent) == "nota"
        else (None if parent is not None else data.note_id)
    )
    category = (data.category or "").strip() or None

    if note_id:  # casilla nueva en la nota
        if type_ != "tarea":
            raise HTTPException(status_code=422, detail="En una nota solo hay tareas")
        text, rest = _single_line(data.text)
        if not text:
            raise HTTPException(status_code=422, detail="Falta el texto")
        docs = Docs()
        doc = docs.get(note_id)
        at, indent = doc.anchor(parent=docs.task(parent) if parent is not None else None)
        ks = doc.insert(at, [task_line(text)], indent, base=0)
        with get_db() as conn:
            cur = conn.execute(
                "INSERT INTO inbox (content, item_type, status, note_id, note_task, priority, due_date, details) "
                "VALUES (?, 'tarea', 'pending', ?, ?, ?, ?, ?)",
                (
                    text,
                    note_id,
                    text,
                    data.priority,
                    data.due_date,
                    "\n\n".join(x for x in (rest, data.details) if x) or None,
                ),
            )
            new_id = cur.lastrowid
        docs.pin(note_id, ks, [new_id])
        docs.save()
        return new_id

    target = TYPE_TARGET[type_]
    if parent is not None and type_ == "rutina" and data.due_time:
        with get_db() as conn:
            routines.ensure_free(
                conn,
                {
                    "id": None,
                    "item_type": "rutina",
                    "parent_id": data.parent_id,
                    "content": text_in,
                    "due_time": data.due_time,
                    "duration_min": duration,
                    "repeat": None,
                },
            )
    # Una rutina se repite (cada día si no se dice otra cosa); sus pasos siguen su regla
    repeat = (data.repeat or {"freq": "daily"}) if type_ == "rutina" and parent is None else None
    with get_db() as conn:
        if parent is not None:  # un paso hereda el contexto de su elemento
            ctx, asig, proy = parent["contexto"] or "puntual", parent["asignatura_id"], parent["proyecto_id"]
        else:
            ctx, asig, proy = contextos.resolve(conn, data.contexto, data.asignatura_id, data.proyecto_id)
        version = _check_version(conn, data.version_id, proy)
        seccion = secciones.check(conn, data.seccion_id, proy, asig) if parent is None else None
        if parent is None and seccion is None and category and type_ != "rutina":  # «+Casa»: su categoría
            seccion = secciones.buscar_o_crear(conn, category, proy, asig)
        version = secciones.version_de(conn, seccion) or version  # una categoría dentro de una versión manda
        cur = conn.execute(
            "INSERT INTO inbox (content, item_type, parent_id, priority, category, due_date, details, due_time, "
            "duration_min, repeat, reminder_min, contexto, asignatura_id, proyecto_id, version_id, uni_tipo, peso, "
            "nota, temas, seccion_id, limite) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                text_in.strip(),
                TYPE_DB[type_],
                data.parent_id,
                data.priority,
                category,
                None if type_ == "rutina" else data.due_date,
                data.details,
                data.due_time,
                duration or None,
                json.dumps(repeat) if repeat else None,
                data.reminder_min,
                ctx,
                asig,
                proy,
                version,
                data.uni_tipo,
                data.peso,
                data.nota,
                json.dumps(data.temas) if data.temas else None,
                seccion,
                int(bool(data.limite and data.due_date and type_ != "rutina")),
            ),
        )
        new_id = cur.lastrowid
        routines.log(conn, _get(conn, new_id), "created")
        # Lo nuevo arriba del todo; un paso nuevo, al final de los pasos
        _place(conn, new_id, target, data.parent_id, data.before_id, top=parent is None and not data.al_final)
        if pasos:
            # El grupo acaba de nacer. Guardar todo en orden en la misma transacción, también al recuperar la cola.
            conn.executemany(
                "INSERT INTO inbox (content, item_type, parent_id, sort_order, contexto, asignatura_id, proyecto_id) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                [(texto, TYPE_DB[type_], new_id, len(pasos) - i, ctx, asig, proy) for i, texto in enumerate(pasos)],
            )
    return new_id


def _check_version(conn, version_id: int | None, proyecto_id: int | None) -> int | None:
    """La versión objetivo tiene que ser del proyecto del elemento."""
    if not version_id:
        return None
    row = conn.execute("SELECT proyecto_id FROM versiones WHERE id=?", (version_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=422, detail="Esa versión no existe")
    if row["proyecto_id"] != proyecto_id:
        raise HTTPException(status_code=422, detail="La versión es de otro proyecto")
    return version_id


def _update_context(item_id: int, data: "ItemPatch") -> None:
    """Contexto, asignatura o proyecto y los datos de la universidad o del proyecto."""
    with get_db() as conn:
        cur = _get(conn, item_id)
        if any(v is not None for v in (data.contexto, data.asignatura_id, data.proyecto_id)):
            if origin(cur) == "nota":
                raise HTTPException(status_code=422, detail="Una tarea de una nota va en el contexto de su nota")
            if cur["parent_id"] is not None:
                raise HTTPException(status_code=422, detail="Un paso va en el contexto de su elemento")
            ctx, asig, proy = contextos.resolve(
                conn,
                data.contexto,
                data.asignatura_id,
                data.proyecto_id,
                (cur["contexto"] or "puntual", cur["asignatura_id"], cur["proyecto_id"]),
            )
            conn.execute(
                "UPDATE inbox SET contexto=?, asignatura_id=?, proyecto_id=? WHERE id=? OR parent_id=?",
                (ctx, asig, proy, item_id, item_id),
            )
            if proy != cur["proyecto_id"]:  # otra versión de otro proyecto no vale
                conn.execute("UPDATE inbox SET version_id=NULL WHERE id=? OR parent_id=?", (item_id, item_id))
            if proy != cur["proyecto_id"] or asig != cur["asignatura_id"]:  # ni su sección
                conn.execute("UPDATE inbox SET seccion_id=NULL WHERE id=? OR parent_id=?", (item_id, item_id))
            if asig != cur["asignatura_id"]:
                conn.execute("UPDATE inbox SET temas=NULL WHERE id=?", (item_id,))
            cur = _get(conn, item_id)
        if data.version_id is not None:
            conn.execute(
                "UPDATE inbox SET version_id=? WHERE id=?",
                (_check_version(conn, data.version_id, cur["proyecto_id"]), item_id),
            )
        if data.seccion_id is not None:
            if cur["parent_id"] is not None and data.seccion_id:
                raise HTTPException(status_code=422, detail="Un paso va en la categoría de su tarea")
            conn.execute(
                "UPDATE inbox SET seccion_id=? WHERE id=?",
                (secciones.check(conn, data.seccion_id, cur["proyecto_id"], cur["asignatura_id"]), item_id),
            )
        if data.seccion_id is not None or data.version_id is not None:
            _cuadrar_categoria(conn, item_id, por_categoria=bool(data.seccion_id))
        if data.uni_tipo is not None:
            conn.execute("UPDATE inbox SET uni_tipo=? WHERE id=?", (data.uni_tipo or None, item_id))
        if data.peso is not None:
            conn.execute("UPDATE inbox SET peso=? WHERE id=?", (None if data.peso < 0 else data.peso, item_id))
        if data.nota is not None:
            conn.execute("UPDATE inbox SET nota=? WHERE id=?", (None if data.nota < 0 else data.nota, item_id))
        if data.temas is not None:
            conn.execute(
                "UPDATE inbox SET temas=? WHERE id=?",
                (json.dumps(sorted(set(data.temas))) if data.temas else None, item_id),
            )
        if data.en_curso is not None:
            conn.execute("UPDATE inbox SET en_curso=? WHERE id=?", (int(data.en_curso), item_id))


def set_done(item_id: int, done: bool, day: str | None = None) -> None:
    with get_db() as conn:
        row = _get(conn, item_id)
        if item_type(row) == "rutina":  # una rutina (o un paso suyo) se marca por días (hoy, si no se dice otro)
            routines.check_with_steps(conn, row, date.fromisoformat(day) if day else date.today(), done)
            return
        if (row["status"] == "processed") != done and origin(
            row
        ) != "nota":  # las de notas las anota la sincronía del .md
            routines.log(conn, row, "done" if done else "reopen")
    if not done:  # lo que vuelve a pendiente sale del historial de su proyecto
        with get_db() as conn:
            conn.execute("UPDATE inbox SET archivada=NULL WHERE id=? AND archivada IS NOT NULL", (item_id,))
    elif row["proyecto_id"]:  # tiempo automático: una tarea de un proyecto ligado a un paso de rutina lo marca
        from app import tiempo_auto

        tiempo_auto.al_completar(item_id)
    if (row["status"] == "processed") != done:  # hojas de cálculo: las celdas vinculadas a esta tarea (app/hojas.py)
        from app import hojas

        hojas.al_completar(item_id, done)
    if origin(row) == "nota":
        docs = Docs()
        t = docs.task(row)
        if t["done"] != done:
            docs.get(row["note_id"]).set_done(t, done)
            docs.pin(row["note_id"], [t["k"]], [item_id])
            docs.save()
        return
    with get_db() as conn:
        conn.execute(
            "UPDATE inbox SET status=?, content=? WHERE id=?",
            ("processed" if done else "pending", clean_text(row["content"]), item_id),
        )


# Campos de ItemPatch que van por _update_context
CAMPOS_CONTEXTO = (
    "contexto",
    "asignatura_id",
    "proyecto_id",
    "version_id",
    "seccion_id",
    "uni_tipo",
    "peso",
    "nota",
    "temas",
    "en_curso",
)


def _cambiar_tipo(item_id: int, row, data: ItemPatch) -> tuple:
    """Otro tipo = moverlo a su grupo (no en un paso). Devuelve la fila al día y si sigue siendo de una nota."""
    is_note = origin(row) == "nota"
    if data.type is not None and data.type != item_type(row):
        if row["parent_id"] is not None:
            raise HTTPException(status_code=422, detail="Un paso tiene siempre el tipo de su elemento")
        move(item_id, MoveIn(target=TYPE_TARGET[data.type]))
        with get_db() as conn:
            row = _get(conn, item_id)
        is_note = False
    return row, is_note


def _cambiar_texto(item_id: int, row, is_note: bool, texto: str) -> None:
    """En una nota manda el .md: se cambia su casilla y lo que sobre de la primera línea va a las notas."""
    if not is_note:
        with get_db() as conn:
            conn.execute("UPDATE inbox SET content=? WHERE id=?", (texto.strip(), item_id))
        return
    text, rest = _single_line(texto)
    if not text:
        raise HTTPException(status_code=422, detail="Falta el texto")
    docs = Docs()
    t = docs.task(row)
    docs.get(row["note_id"]).set_text(t, text)
    docs.pin(row["note_id"], [t["k"]], [item_id])
    with get_db() as conn:
        conn.execute("UPDATE inbox SET content=?, note_task=? WHERE id=?", (text, text, item_id))
        if rest:
            conn.execute(
                "UPDATE inbox SET details=TRIM(COALESCE(details, '') || char(10) || char(10) || ?) WHERE id=?",
                (rest, item_id),
            )
    docs.save()


def _cambiar_repeticion(conn, item_id: int, repeat: dict) -> None:
    cur = _get(conn, item_id)
    if item_type(cur) != "rutina":
        raise HTTPException(status_code=422, detail="Solo una rutina se repite")
    if cur["parent_id"] is not None:
        raise HTTPException(
            status_code=422, detail="Un paso sigue los días de su rutina: dale días propios con step_days"
        )
    conn.execute("UPDATE inbox SET repeat=? WHERE id=?", (json.dumps(repeat), item_id))


def _cambiar_campos(item_id: int, data: ItemPatch) -> None:
    """Campos sueltos, en una sola transacción: si la repetición no vale, no se guarda nada de esto."""
    with get_db() as conn:
        campos = ("priority", "category", "due_date", "details", "due_time")
        dados = {f: getattr(data, f) for f in campos if getattr(data, f) is not None}
        update_fields(
            conn,
            "inbox",
            item_id,
            {f: (v.strip() if isinstance(v, str) else v) or None for f, v in dados.items()},
            campos,
        )
        if data.duration_min is not None:
            conn.execute("UPDATE inbox SET duration_min=? WHERE id=?", (data.duration_min or None, item_id))
        if data.limite is not None:
            conn.execute("UPDATE inbox SET limite=? WHERE id=?", (int(data.limite), item_id))
        if data.due_date == "":  # sin fecha no hay límite
            conn.execute("UPDATE inbox SET limite=0 WHERE id=?", (item_id,))
        if data.reminder_min is not None:
            conn.execute(
                "UPDATE inbox SET reminder_min=? WHERE id=?",
                (None if data.reminder_min < 0 else data.reminder_min, item_id),
            )
        if data.repeat is not None:
            _cambiar_repeticion(conn, item_id, data.repeat)


def _cambiar_dias_del_paso(item_id: int, step_days: list[int]) -> None:
    with get_db() as conn:
        cur = _get(conn, item_id)
        if item_type(cur) != "rutina" or cur["parent_id"] is None:
            raise HTTPException(status_code=422, detail="Solo un paso de una rutina tiene días propios")
        days = sorted({d for d in step_days if 0 <= d <= 6})
        conn.execute(
            "UPDATE inbox SET repeat=? WHERE id=?",
            (json.dumps({"freq": "weekly", "days": days}) if days and len(days) < 7 else None, item_id),
        )


def _asociar_a_rutina(item_id: int, routine_step: int) -> None:
    """Una tarea o idea va con una rutina o uno de sus pasos; 0 la suelta."""
    with get_db() as conn:
        cur = _get(conn, item_id)
        if item_type(cur) == "rutina":
            raise HTTPException(status_code=422, detail="Una rutina no se asocia a otra: sus bloques son sus pasos")
        if routine_step:
            target = conn.execute("SELECT item_type FROM inbox WHERE id=?", (routine_step,)).fetchone()
            if not target or target["item_type"] != "rutina":
                raise HTTPException(status_code=422, detail="Solo se asocia a una rutina o a uno de sus pasos")
        conn.execute("UPDATE inbox SET routine_step=? WHERE id=?", (routine_step or None, item_id))


def update(item_id: int, data: ItemPatch) -> None:
    with get_db() as conn:
        row = _get(conn, item_id)
    row, is_note = _cambiar_tipo(item_id, row, data)
    if any(v is not None for v in (data.due_time, data.duration_min, data.step_days, data.repeat)):
        with get_db() as conn:  # antes de escribir nada: lo que choca no se guarda a medias
            routines.ensure_free(
                conn,
                row,
                due_time=data.due_time,
                duration_min=data.duration_min,
                step_days=data.step_days,
                repeat=data.repeat,
            )
    if data.category is not None and is_note and data.category.strip():
        raise HTTPException(status_code=422, detail="Una tarea de una nota lleva la categoría de su nota")
    if data.text is not None:
        _cambiar_texto(item_id, row, is_note, data.text)
    _cambiar_campos(item_id, data)
    if data.step_days is not None:
        _cambiar_dias_del_paso(item_id, data.step_days)
    if data.routine_step is not None:
        _asociar_a_rutina(item_id, data.routine_step)
    if any(getattr(data, f) is not None for f in CAMPOS_CONTEXTO):
        _update_context(item_id, data)
    if data.done is not None:
        set_done(item_id, data.done, data.day or None)
        if data.done and data.en_curso is None:
            with get_db() as conn:
                conn.execute("UPDATE inbox SET en_curso=0 WHERE id=?", (item_id,))
    if data.archivada is not None:
        archivar(item_id, data.archivada)


def archivar(item_id: int, on: bool) -> None:
    """Historial de un proyecto: una tarea HECHA sale de la vista (con sus pasos) o vuelve. Nada más cambia."""
    with get_db() as conn:
        row = _get(conn, item_id)
        if row["parent_id"] is not None:
            raise HTTPException(status_code=422, detail="Un paso va con su tarea: manda al historial la tarea entera")
        if on and row["status"] != "processed":
            raise HTTPException(status_code=422, detail="Solo lo hecho va al historial")
        conn.execute(
            "UPDATE inbox SET archivada=? WHERE id=? OR parent_id=?", (time.time() if on else None, item_id, item_id)
        )


def _destino(item, parent, data: MoveIn) -> tuple[str, str | None]:
    """Grupo y nota de destino: los da el padre si lo hay; si no, lo pedido (o donde ya está)."""
    if parent is not None:
        return origin(parent), parent["note_id"] if origin(parent) == "nota" else None
    target = data.target or origin(item)
    note_id = data.note_id if target == "nota" else None
    if target == "nota" and not note_id and origin(item) == "nota":
        note_id = item["note_id"]
    return target, note_id


def _validar_destino(item_id: int, item, kids: list, parent, before, target: str, note_id: str | None) -> None:
    error = move_error(item, len(kids), target, parent, note_id)
    if error:
        raise HTTPException(status_code=422, detail=error)
    if before is not None and (
        before["id"] == item_id
        or before["parent_id"] != (parent["id"] if parent is not None else None)
        or origin(before) != target
        or (target == "nota" and before["note_id"] != note_id)
    ):
        raise HTTPException(status_code=422, detail="El destino no está en esa lista")


def _sacar_de_su_nota(docs: "Docs", item_id: int, item, kids: list, parent, before, target, note_id):
    """Quita del .md la casilla (y sus pasos). Dentro de la misma nota la recoloca ya y devuelve None;
    si va a otro sitio, devuelve las líneas quitadas."""
    src_note = item["note_id"]
    src_t = docs.task(item)
    if not (target == "nota" and note_id == src_note):
        return docs.get(src_note).take(src_t)[1]
    # misma nota: el destino se calcula antes de quitar las líneas
    doc = docs.get(note_id)
    at, indent = doc.anchor(
        before=docs.task(before) if before is not None else None,
        parent=docs.task(parent) if parent is not None else None,
    )
    a, b = doc.block(src_t)
    if a < at < b:
        raise HTTPException(status_code=422, detail="No se puede meter dentro de sí mismo")
    _, block = doc.take(src_t)
    docs.pin(note_id, doc.insert(at - (b - a) if at >= b else at, block, indent), [item_id] + [k["id"] for k in kids])
    return None


def _meter_en_nota(docs: "Docs", item_id: int, item, kids: list, parent, before, note_id: str, block) -> None:
    """Escribe la casilla en la nota de destino: el bloque quitado de otra nota o, si viene del Inbox o de
    Ideas, una casilla nueva con sus pasos debajo, sangrados."""
    doc = docs.get(note_id)
    at, indent = doc.anchor(
        before=docs.task(before) if before is not None else None,
        parent=docs.task(parent) if parent is not None else None,
    )
    if block is not None:
        docs.pin(note_id, doc.insert(at, block, indent), [item_id] + [k["id"] for k in kids])
        return
    lines = [task_line(_single_line(item["content"])[0], item["status"] == "processed")]
    kept = [k for k in kids if _single_line(k["content"])[0]]
    lines += [INDENT + task_line(_single_line(k["content"])[0], k["status"] == "processed") for k in kept]
    docs.pin(note_id, doc.insert(at, lines, indent, base=0), [item_id] + [k["id"] for k in kept])


def _filas_a_nota(conn, item_id: int, item, kids: list, parent, note_id: str) -> None:
    """Filas de lo que ahora vive en una nota (el .md ya dice dónde está cada casilla)."""
    text, rest = _single_line(item["content"])
    conn.execute(
        "UPDATE inbox SET note_id=?, note_task=?, content=?, item_type='tarea', category=NULL, parent_id=?, "
        "details=COALESCE(details, ?) WHERE id=?",
        (note_id, text, text, parent["id"] if parent is not None else None, rest or None, item_id),
    )
    for k in kids:
        ktext = _single_line(k["content"])[0]
        conn.execute(
            "UPDATE inbox SET note_id=?, note_task=?, content=?, item_type='tarea' WHERE id=?",
            (note_id, ktext, ktext, k["id"]),
        )


def _filas_fuera_de_nota(conn, item_id: int, parent, target: str, new_type: str, src_note, before_id) -> None:
    """Filas de lo que va al Inbox, a Ideas o a Rutinas: tipo, padre, sitio en la lista y contexto del padre."""
    parent_id = parent["id"] if parent is not None else None
    if src_note:
        conn.execute(
            "UPDATE inbox SET note_id=NULL, note_task=NULL, note_index=NULL WHERE id=? OR parent_id=?",
            (item_id, item_id),
        )
    conn.execute("UPDATE inbox SET item_type=?, parent_id=? WHERE id=?", (TYPE_DB[new_type], parent_id, item_id))
    if new_type == "rutina" and parent is None:  # una rutina nueva se repite cada día (sus pasos siguen la suya)
        conn.execute(
            "UPDATE inbox SET repeat=COALESCE(repeat, ?), due_date=NULL, status='pending' WHERE id=?",
            (json.dumps({"freq": "daily"}), item_id),
        )
    _place(conn, item_id, target, parent_id, before_id)
    if parent is not None:  # un paso va en el contexto (y asignatura o proyecto) de su elemento
        conn.execute(
            "UPDATE inbox AS c SET contexto=p.contexto, asignatura_id=p.asignatura_id, proyecto_id=p.proyecto_id "
            "FROM inbox AS p WHERE p.id=c.parent_id AND (c.id=? OR c.parent_id=?)",
            (item_id, item_id),
        )


def move(item_id: int, data: MoveIn) -> None:
    """Reordenar, anidar, sacar de un padre o cambiar de grupo (Inbox, una nota, Ideas)."""
    with get_db() as conn:
        item = _get(conn, item_id)
        kids = _children(conn, item_id)
        parent = _get(conn, data.parent_id) if data.parent_id is not None else None
        before = (
            conn.execute("SELECT * FROM inbox WHERE id=?", (data.before_id,)).fetchone()
            if data.before_id is not None
            else None
        )
    target, note_id = _destino(item, parent, data)
    _validar_destino(item_id, item, kids, parent, before, target, note_id)
    new_type = TARGET_TYPE[target]
    src_note = item["note_id"] if origin(item) == "nota" else None

    docs = Docs()
    block = _sacar_de_su_nota(docs, item_id, item, kids, parent, before, target, note_id) if src_note else None
    if target == "nota" and (src_note != note_id):
        _meter_en_nota(docs, item_id, item, kids, parent, before, note_id, block)

    with get_db() as conn:
        if target == "nota":
            _filas_a_nota(conn, item_id, item, kids, parent, note_id)
        else:
            _filas_fuera_de_nota(conn, item_id, parent, target, new_type, src_note, data.before_id)
        if parent is not None:  # un paso va en la sección de su tarea, no en una propia
            conn.execute("UPDATE inbox SET seccion_id=NULL WHERE id=?", (item_id,))
        elif data.seccion_id is not None:
            r = _get(conn, item_id)
            conn.execute(
                "UPDATE inbox SET seccion_id=? WHERE id=?",
                (secciones.check(conn, data.seccion_id, r["proyecto_id"], r["asignatura_id"]), item_id),
            )
            _cuadrar_categoria(conn, item_id, por_categoria=bool(data.seccion_id))
    if docs.docs:
        docs.save()


def _subtree(conn, ids: list[int]) -> list:
    rows, seen = [], set()
    for i in ids:
        for r in [_get(conn, i)] + _children(conn, i):
            if r["id"] not in seen:
                seen.add(r["id"])
                rows.append(r)
    return rows


def remove(ids: list[int]) -> str:
    """Borra (con sus pasos) y devuelve un token para deshacer. Las casillas se quitan de su nota."""
    with get_db() as conn:
        rows = _subtree(conn, ids)
    chosen = {r["id"] for r in rows}
    tops = [r for r in rows if r["id"] in ids and r["parent_id"] not in chosen]
    docs, blocks = Docs(), []
    for r in sorted((r for r in tops if origin(r) == "nota"), key=lambda r: (r["note_id"], -(r["note_index"] or 0))):
        at, lines = docs.get(r["note_id"]).take(docs.task(r))
        blocks.append({"note_id": r["note_id"], "line": at, "lines": lines})
    with get_db() as conn:
        title = clean_text(tops[0]["content"]).split("\n")[0] if len(tops) == 1 else f"{len(tops)} tareas e ideas"
        token = undo.save(
            conn, "items", {"rows": undo.rows_to_dicts(rows), "blocks": blocks}, title=title, count=len(tops)
        )
        for r in rows:
            conn.execute("DELETE FROM inbox WHERE id=?", (r["id"],))
        # las tareas asociadas a una rutina (o paso) que se borra quedan sueltas
        conn.execute(
            f"UPDATE inbox SET routine_step=NULL WHERE routine_step IN ({','.join('?' * len(rows))})",
            [r["id"] for r in rows],
        )
    if docs.docs:
        docs.save()
    return token


def restore(token: str) -> int:
    with get_db() as conn:
        found = undo.pop(conn, token, "items")
        if not found:
            raise HTTPException(status_code=404, detail="Ya no se puede deshacer")
        payload = found[1]
        # Padres antes que pasos (la clave foránea lo exige)
        rows = sorted(payload["rows"], key=lambda r: r["parent_id"] is not None)
        n = undo.insert_rows(conn, "inbox", rows)
        rebuild_links(conn)  # los marcadores [[tarea:N]] de las notas vuelven a apuntar a ellas
    docs = Docs()
    for b in sorted(payload["blocks"], key=lambda b: (b["note_id"], b["line"])):
        try:
            doc = docs.get(b["note_id"])
        except HTTPException:
            continue  # la nota ya no está: las filas quedan, la sincronía decidirá
        doc.insert(min(b["line"], len(doc.lines)), b["lines"], 0, base=0)
    if docs.docs:
        docs.save()
    return n


BULK_ACTIONS = (
    "done",
    "reopen",
    "delete",
    "category",
    "priority",
    "move",
    "contexto",
    "due",
    "archivar",
    "desarchivar",
    "seccion",
)


def bulk(data: BulkIn) -> dict:
    """Varias a la vez. Lo que una regla no permite se salta y se cuenta en errors."""
    if data.action not in BULK_ACTIONS:
        raise HTTPException(status_code=422, detail="Acción no válida")
    ids = list(dict.fromkeys(data.ids))
    if data.action == "priority" and data.value and data.value not in PRIORITIES:
        raise HTTPException(status_code=422, detail="La prioridad es alta, media o baja")
    if data.action == "due":
        try:
            data.value = _clean_date(data.value)
        except ValueError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e
    if data.action == "delete":
        return {"undo": remove(ids), "count": len(ids), "errors": []}
    with get_db() as conn:
        rows = {r["id"]: r for r in conn.execute(f"SELECT * FROM inbox WHERE id IN ({','.join('?' * len(ids))})", ids)}
    errors, done = [], 0
    for i in ids:
        r = rows.get(i)
        if r is None:
            continue
        try:
            if data.action in ("done", "reopen"):
                set_done(i, data.action == "done")
            elif data.action in ("archivar", "desarchivar"):
                if r["parent_id"] is not None:
                    continue  # va con su tarea
                archivar(i, data.action == "archivar")
            elif data.action == "category":
                if origin(r) == "nota":
                    raise HTTPException(status_code=422, detail="Una tarea de una nota lleva la categoría de su nota")
                update(i, ItemPatch(category=data.value or ""))
            elif data.action == "seccion":  # id de la categoría; "" la quita (los pasos van con su tarea)
                if r["parent_id"] is not None:
                    continue
                update(i, ItemPatch(seccion_id=int(data.value) if (data.value or "").isdigit() else 0))
            elif data.action == "priority":
                update(i, ItemPatch(priority=data.value or ""))
            elif data.action == "due":  # nueva fecha (la hora, si la tiene, se conserva); "" la quita
                update(i, ItemPatch(due_date=data.value or ""))
            elif data.action == "contexto":  # «universidad», «asignatura:3» o «proyecto:2»
                if r["parent_id"] in rows or r["parent_id"] is not None:
                    continue  # va con su elemento
                kind, _, num = (data.value or "").partition(":")
                if kind == "asignatura" and num.isdigit():
                    update(i, ItemPatch(asignatura_id=int(num)))
                elif kind == "proyecto" and num.isdigit():
                    update(i, ItemPatch(proyecto_id=int(num)))
                else:
                    update(i, ItemPatch(contexto=kind))
            elif data.action == "move":
                if r["parent_id"] in rows:
                    continue  # va con su padre
                move(i, MoveIn(target=data.target, note_id=data.note_id))
            done += 1
        except HTTPException as e:
            errors.append({"id": i, "detail": e.detail})
    return {"count": done, "errors": errors}


def _unique_note_id(base: str) -> str:
    candidate, n = base, 2
    while os.path.exists(note_path(candidate)):
        candidate, n = f"{base}-{n}", n + 1
    return candidate


def to_note(item_id: int, data: ToNoteIn) -> str:
    """Pasa un elemento a una nota nueva o existente. Una tarea se mueve a la nota como
    casilla (con sus pasos); una idea queda como texto de la nota y se marca hecha."""
    with get_db() as conn:
        item = _get(conn, item_id)
        kids = _children(conn, item_id)
    text = clean_text(item["content"])
    if item["parent_id"] is not None:
        raise HTTPException(status_code=422, detail="Un paso va con su elemento: convierte el elemento entero")
    is_task = item_type(item) == "tarea"
    if data.note_id:
        note_id = data.note_id
        if not is_task:
            doc = NoteDoc(_note_file(note_id))
            doc.insert(
                len(doc.lines), [""] + text.splitlines() + [f"- {clean_text(k['content'])}" for k in kids], 0, base=0
            )
            snapshot_version(note_id)
            doc.save()
    else:
        title = (data.title or text.splitlines()[0])[:MAX_TITLE].strip()
        if not title:
            raise HTTPException(status_code=422, detail="Falta el título")
        note_id = _unique_note_id(note_slug(title[:180]))
        body = f"# {title}\n\n" + (
            "" if is_task else f"{text}\n\n" + "".join(f"- {clean_text(k['content'])}\n" for k in kids)
        )
        post = frontmatter.Post(body)
        post["title"], post["category"], post["category_id"] = title, data.category.strip() or "Inbox", None
        post["status"], post["tags"], post["encrypted"] = "por-escribir", [], False
        atomic_write(note_path(note_id), frontmatter.dumps(post) + "\n")
    sync_notes_to_db()
    if is_task:
        move(item_id, MoveIn(target="nota", note_id=note_id))
    else:
        with get_db() as conn:
            conn.execute(
                "UPDATE inbox SET status='processed', note_id=? WHERE id=? OR parent_id=?", (note_id, item_id, item_id)
            )
    with get_db() as conn:
        row = conn.execute("SELECT category, status FROM notes WHERE id=?", (note_id,)).fetchone()
    if row and row["status"] != "indice":
        try:
            update_index_for_area(split_category_path(row["category"])[0])
        except Exception:
            log.exception("No se pudo actualizar el índice tras convertir")
    return note_id


# ─────────────────────────────────────────────
# API
# ─────────────────────────────────────────────


@router.get("")
def api_list():
    # JSONResponse directo: los datos ya son tipos de JSON y así FastAPI no los recorre uno a uno antes de escribirlos
    return JSONResponse(list_items())


@router.get("/counts")
def api_counts():
    return counts()


@router.post("")
def api_create(data: ItemIn):
    return {"status": "success", "id": create(data)}


@router.post("/bulk")
def api_bulk(data: BulkIn):
    return {"status": "success", **bulk(data)}


@router.post("/undo")
def api_undo(data: UndoIn):
    return {"status": "success", "restored": restore(data.token)}


@router.patch("/{item_id}")
def api_update(item_id: int, data: ItemPatch):
    update(item_id, data)
    return {"status": "success"}


@router.post("/{item_id}/move")
def api_move(item_id: int, data: MoveIn):
    move(item_id, data)
    return {"status": "success"}


@router.delete("/{item_id}")
def api_delete(item_id: int):
    return {"status": "success", "undo": remove([item_id])}


@router.post("/{item_id}/to-note")
def api_to_note(item_id: int, data: ToNoteIn):
    return {"status": "success", "note_id": to_note(item_id, data)}

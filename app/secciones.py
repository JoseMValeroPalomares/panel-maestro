"""Categorías de tareas (tabla `secciones`, nombre antiguo): títulos sin casilla que agrupan tareas de primer nivel.

Viven en uno de tres sitios: un proyecto, una asignatura o la página Tareas (sueltas: ni proyecto ni asignatura).
`inbox.seccion_id` apunta a ella (sin cascada); los pasos van con su tarea y no llevan categoría.

En un proyecto se anidan con las versiones de dos formas (nunca las dos a la vez en la misma categoría):
- dentro de una versión: `secciones.version_id` (versión → categoría → tareas); sus tareas llevan esa versión;
- con versiones dentro: `versiones.seccion_id` (categoría → versiones → tareas).
Dónde se ve cada tarea lo decide una sola regla (`ruta`, la misma que `static/js/categorias.js`).

    GET    /api/secciones?proyecto_id=|asignatura_id=   en su orden (sin nada: las sueltas de Tareas)
    POST   /api/secciones                               {nombre, proyecto_id|asignatura_id|nada, version_id?,
                                                         despues_de?, mover?}
    PATCH  /api/secciones/{id}                          {nombre?, version_id?} (version_id 0 = al nivel del proyecto)
    POST   /api/secciones/orden                         {ids}: el orden nuevo de las de un mismo sitio
    DELETE /api/secciones/{id}                          sus tareas quedan «sin categoría»; a la papelera (rows.seccion)

`mover` al crear = ids de tareas que pasan a la categoría nueva (el esquema de Universidad parte una en dos así; en
Tareas y Proyectos, «Nueva categoría con lo elegido»)."""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from app.database import get_db
from core import undo

router = APIRouter(prefix="/api/secciones")

SUELTAS = "proyecto_id IS NULL AND asignatura_id IS NULL"


def _row(r) -> dict:
    keys = r.keys()
    return {
        "id": r["id"],
        "nombre": r["nombre"],
        "proyecto_id": r["proyecto_id"],
        "asignatura_id": r["asignatura_id"],
        "version_id": r["version_id"] if "version_id" in keys else None,
        "orden": r["orden"],
    }


def get_seccion(conn, sid: int):
    row = conn.execute("SELECT * FROM secciones WHERE id=?", (sid,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Esa categoría no existe")
    return row


def check(conn, seccion_id: int | None, proyecto_id: int | None, asignatura_id: int | None) -> int | None:
    """La categoría de una tarea tiene que ser de su mismo sitio (0 o None = sin categoría)."""
    if not seccion_id:
        return None
    s = get_seccion(conn, seccion_id)
    if (s["proyecto_id"] or None) == (proyecto_id or None) and (s["asignatura_id"] or None) == (asignatura_id or None):
        return seccion_id
    raise HTTPException(status_code=422, detail="La categoría es de otro sitio")


def version_de(conn, seccion_id: int | None) -> int | None:
    """La versión en la que vive una categoría (None = al nivel del proyecto o sin proyecto)."""
    if not seccion_id:
        return None
    r = conn.execute("SELECT version_id FROM secciones WHERE id=?", (seccion_id,)).fetchone()
    return r["version_id"] if r else None


def _donde(proyecto_id: int | None, asignatura_id: int | None) -> tuple[str, tuple]:
    if proyecto_id and asignatura_id:
        raise HTTPException(status_code=422, detail="Una categoría va en un proyecto, en una asignatura o en Tareas")
    if proyecto_id:
        return "proyecto_id=?", (proyecto_id,)
    if asignatura_id:
        return "asignatura_id=?", (asignatura_id,)
    return SUELTAS, ()


def _donde_de(s) -> tuple[str, tuple]:
    return _donde(s["proyecto_id"], s["asignatura_id"])


def listar(conn, proyecto_id: int | None = None, asignatura_id: int | None = None) -> list[dict]:
    where, args = _donde(proyecto_id, asignatura_id)
    rows = conn.execute(f"SELECT * FROM secciones WHERE {where} ORDER BY orden, id", args).fetchall()
    return [_row(r) for r in rows]


def buscar_o_crear(conn, nombre: str, proyecto_id: int | None, asignatura_id: int | None) -> int | None:
    """«+Casa» al capturar: la categoría de ese nombre en ese sitio (sin distinguir mayúsculas), o una nueva al final."""
    nombre = (nombre or "").strip().lstrip("#").strip()[:120]
    if not nombre:
        return None
    where, args = _donde(proyecto_id, asignatura_id)
    r = conn.execute(f"SELECT id FROM secciones WHERE {where} AND lower(nombre)=lower(?)", (*args, nombre)).fetchone()
    if r:
        return r["id"]
    orden = conn.execute(f"SELECT COALESCE(MAX(orden), 0) FROM secciones WHERE {where}", args).fetchone()[0]
    return conn.execute(
        "INSERT INTO secciones (nombre, proyecto_id, asignatura_id, orden) VALUES (?, ?, ?, ?)",
        (nombre, proyecto_id or None, asignatura_id or None, orden + 1),
    ).lastrowid


@router.get("")
def api_listar(proyecto_id: int | None = None, asignatura_id: int | None = None):
    with get_db() as conn:
        return {"secciones": listar(conn, proyecto_id, asignatura_id)}


def _limpio(v: str) -> str:
    v = v.strip().lstrip("#").strip()
    if not v:
        raise ValueError("Falta el nombre")
    return v


class SeccionIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=120)
    proyecto_id: int | None = Field(default=None, ge=1)
    asignatura_id: int | None = Field(default=None, ge=1)
    version_id: int | None = Field(default=None, ge=1)  # dentro de esa versión (solo en un proyecto)
    despues_de: int | None = Field(default=None, ge=0)  # 0 = la primera; None = la última
    mover: list[int] = Field(default_factory=list, max_length=2000)

    @field_validator("nombre")
    @classmethod
    def v_nombre(cls, v):
        return _limpio(v)


def _renumerar(conn, where: str, args: tuple, ids: list[int]) -> None:
    for i, sid in enumerate(ids):
        conn.execute(f"UPDATE secciones SET orden=? WHERE id=? AND {where}", (float(i + 1), sid, *args))


def _check_version(conn, version_id: int | None, proyecto_id: int | None) -> int | None:
    if not version_id:
        return None
    v = conn.execute("SELECT proyecto_id FROM versiones WHERE id=?", (version_id,)).fetchone()
    if v is None or v["proyecto_id"] != proyecto_id:
        raise HTTPException(status_code=422, detail="Esa versión no es de este proyecto")
    return version_id


def _mover_tareas(conn, sid: int, ids: list[int], s) -> None:
    """Las tareas de primer nivel de ese mismo sitio pasan a la categoría (y a su versión, si vive en una)."""
    if not ids:
        return
    where, args = _donde_de(s)
    marks = ",".join("?" * len(ids))
    conn.execute(
        f"UPDATE inbox SET seccion_id=? WHERE id IN ({marks}) AND parent_id IS NULL AND note_id IS NULL AND {where}",
        (sid, *ids, *args),
    )
    if s["version_id"]:
        conn.execute("UPDATE inbox SET version_id=? WHERE seccion_id=?", (s["version_id"], sid))


@router.post("")
def api_crear(data: SeccionIn):
    where, args = _donde(data.proyecto_id, data.asignatura_id)
    with get_db() as conn:
        if data.proyecto_id or data.asignatura_id:
            tabla, val = ("proyectos", data.proyecto_id) if data.proyecto_id else ("asignaturas", data.asignatura_id)
            if conn.execute(f"SELECT 1 FROM {tabla} WHERE id=?", (val,)).fetchone() is None:
                raise HTTPException(status_code=404, detail="No existe ese proyecto o asignatura")
        version = _check_version(conn, data.version_id, data.proyecto_id) if data.version_id else None
        if conn.execute(
            f"SELECT 1 FROM secciones WHERE {where} AND lower(nombre)=lower(?) AND version_id IS ?",
            (*args, data.nombre, version),
        ).fetchone():
            raise HTTPException(status_code=409, detail=f"Ya hay una categoría «{data.nombre}» ahí")
        orden = [s["id"] for s in listar(conn, data.proyecto_id, data.asignatura_id)]
        sid = conn.execute(
            "INSERT INTO secciones (nombre, proyecto_id, asignatura_id, version_id) VALUES (?, ?, ?, ?)",
            (data.nombre, data.proyecto_id, data.asignatura_id, version),
        ).lastrowid
        if data.despues_de == 0:
            orden.insert(0, sid)
        elif data.despues_de in orden:
            orden.insert(orden.index(data.despues_de) + 1, sid)
        else:
            orden.append(sid)
        _renumerar(conn, where, args, orden)
        s = get_seccion(conn, sid)
        _mover_tareas(conn, sid, data.mover, s)
        return _row(s)


class SeccionPatch(BaseModel):
    nombre: str | None = Field(default=None, min_length=1, max_length=120)
    version_id: int | None = Field(default=None, ge=0)  # 0 = sale de su versión (al nivel del proyecto)

    @field_validator("nombre")
    @classmethod
    def v_nombre(cls, v):
        return None if v is None else _limpio(v)


class TareasIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=2000)


@router.post("/orden")
def api_orden(data: dict):
    ids = [int(i) for i in (data.get("ids") or []) if str(i).isdigit()]
    if not ids:
        raise HTTPException(status_code=422, detail="Falta el orden")
    with get_db() as conn:
        s = get_seccion(conn, ids[0])
        where, args = _donde_de(s)
        todas = [x["id"] for x in listar(conn, s["proyecto_id"], s["asignatura_id"])]
        if not set(ids) <= set(todas):
            raise HTTPException(status_code=409, detail="Las categorías cambiaron: recarga")
        # Se puede ordenar solo un trozo (las de una versión): las demás conservan su sitio relativo
        resto = iter(ids)
        nuevo = [next(resto) if x in ids else x for x in todas]
        _renumerar(conn, where, args, nuevo)
        return {"secciones": listar(conn, s["proyecto_id"], s["asignatura_id"])}


@router.patch("/{sid}")
def api_editar(sid: int, data: SeccionPatch):
    with get_db() as conn:
        s = get_seccion(conn, sid)
        if data.nombre is not None:
            conn.execute("UPDATE secciones SET nombre=? WHERE id=?", (data.nombre, sid))
        if data.version_id is not None:
            if not s["proyecto_id"]:
                raise HTTPException(status_code=422, detail="Solo las categorías de un proyecto van en una versión")
            version = _check_version(conn, data.version_id, s["proyecto_id"])
            if version and conn.execute("SELECT 1 FROM versiones WHERE seccion_id=?", (sid,)).fetchone():
                raise HTTPException(
                    status_code=422, detail="Esta categoría tiene versiones dentro: sácalas antes de meterla en otra"
                )
            conn.execute("UPDATE secciones SET version_id=? WHERE id=?", (version, sid))
            if version:  # sus tareas pasan a esa versión
                conn.execute("UPDATE inbox SET version_id=? WHERE seccion_id=?", (version, sid))
        return _row(get_seccion(conn, sid))


@router.post("/{sid}/tareas")
def api_meter(sid: int, data: TareasIn):
    """Mete varias tareas (una selección) en la categoría."""
    with get_db() as conn:
        s = get_seccion(conn, sid)
        _mover_tareas(conn, sid, data.ids, s)
        n = conn.execute("SELECT COUNT(*) FROM inbox WHERE seccion_id=?", (sid,)).fetchone()[0]
    return {"status": "success", "tareas": n}


@router.delete("/{sid}")
def api_borrar(sid: int):
    with get_db() as conn:
        s = get_seccion(conn, sid)
        tareas = [r["id"] for r in conn.execute("SELECT id FROM inbox WHERE seccion_id=?", (sid,))]
        versiones = [r["id"] for r in conn.execute("SELECT id FROM versiones WHERE seccion_id=?", (sid,))]
        token = undo.save_rows(
            conn,
            "rows.seccion",
            [("secciones", undo.select(conn, "secciones", "id=?", (sid,)))],
            title=s["nombre"],
            relink=[("inbox", "seccion_id", sid, tareas), ("versiones", "seccion_id", sid, versiones)],
        )
        conn.execute("UPDATE inbox SET seccion_id=NULL WHERE seccion_id=?", (sid,))
        conn.execute("UPDATE versiones SET seccion_id=NULL WHERE seccion_id=?", (sid,))
        conn.execute("DELETE FROM secciones WHERE id=?", (sid,))
    return {"status": "success", "undo_token": token, "undo_db": "brain", "tareas": len(tareas)}

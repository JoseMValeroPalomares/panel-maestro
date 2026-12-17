"""Secciones de tareas de un proyecto o de una asignatura (Uso real, tanda 4).

Una sección es un título sin casilla que agrupa tareas de primer nivel («Diseño», «Backend», «Tema 3»…): lo que
el proyecto tiene que tener (el qué). La versión sigue diciendo el cuándo: las dos conviven en la misma tarea.
`inbox.seccion_id` apunta a ella (sin cascada); los pasos van con su tarea y no llevan sección.

    GET    /api/secciones?proyecto_id=|asignatura_id=   en su orden
    POST   /api/secciones                               {nombre, proyecto_id|asignatura_id, despues_de?, mover?}
    PATCH  /api/secciones/{id}                          {nombre?}
    POST   /api/secciones/orden                         {ids}: el orden nuevo de las de un mismo sitio
    DELETE /api/secciones/{id}                          sus tareas quedan «sin sección»; a la papelera (rows.seccion)

`mover` al crear = ids de tareas que pasan a la sección nueva (en el esquema, escribir «# Título» en medio de una
sección la parte en dos: lo de debajo va a la nueva)."""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from app.database import get_db
from core import undo

router = APIRouter(prefix="/api/secciones")


def _row(r) -> dict:
    return {
        "id": r["id"],
        "nombre": r["nombre"],
        "proyecto_id": r["proyecto_id"],
        "asignatura_id": r["asignatura_id"],
        "orden": r["orden"],
    }


def get_seccion(conn, sid: int):
    row = conn.execute("SELECT * FROM secciones WHERE id=?", (sid,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Esa sección no existe")
    return row


def check(conn, seccion_id: int | None, proyecto_id: int | None, asignatura_id: int | None) -> int | None:
    """La sección de una tarea tiene que ser de su proyecto o de su asignatura (0 o None = sin sección)."""
    if not seccion_id:
        return None
    s = get_seccion(conn, seccion_id)
    if (s["proyecto_id"] and s["proyecto_id"] == proyecto_id) or (
        s["asignatura_id"] and s["asignatura_id"] == asignatura_id
    ):
        return seccion_id
    raise HTTPException(status_code=422, detail="La sección es de otro proyecto o asignatura")


def _donde(proyecto_id: int | None, asignatura_id: int | None) -> tuple[str, int]:
    if bool(proyecto_id) == bool(asignatura_id):
        raise HTTPException(status_code=422, detail="Una sección va en un proyecto o en una asignatura")
    return ("proyecto_id", proyecto_id) if proyecto_id else ("asignatura_id", asignatura_id)  # type: ignore[return-value]


def listar(conn, proyecto_id: int | None = None, asignatura_id: int | None = None) -> list[dict]:
    col, val = _donde(proyecto_id, asignatura_id)
    rows = conn.execute(f"SELECT * FROM secciones WHERE {col}=? ORDER BY orden, id", (val,)).fetchall()
    return [_row(r) for r in rows]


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
    despues_de: int | None = Field(default=None, ge=0)  # 0 = la primera; None = la última
    mover: list[int] = Field(default_factory=list, max_length=2000)

    @field_validator("nombre")
    @classmethod
    def v_nombre(cls, v):
        return _limpio(v)


def _renumerar(conn, col: str, val: int, ids: list[int]) -> None:
    for i, sid in enumerate(ids):
        conn.execute(f"UPDATE secciones SET orden=? WHERE id=? AND {col}=?", (float(i + 1), sid, val))


@router.post("")
def api_crear(data: SeccionIn):
    col, val = _donde(data.proyecto_id, data.asignatura_id)
    with get_db() as conn:
        tabla = "proyectos" if col == "proyecto_id" else "asignaturas"
        if conn.execute(f"SELECT 1 FROM {tabla} WHERE id=?", (val,)).fetchone() is None:
            raise HTTPException(status_code=404, detail="No existe ese proyecto o asignatura")
        orden = [s["id"] for s in listar(conn, data.proyecto_id, data.asignatura_id)]
        cur = conn.execute(f"INSERT INTO secciones (nombre, {col}) VALUES (?, ?)", (data.nombre, val))
        sid = cur.lastrowid
        if data.despues_de == 0:
            orden.insert(0, sid)
        elif data.despues_de in orden:
            orden.insert(orden.index(data.despues_de) + 1, sid)
        else:
            orden.append(sid)
        _renumerar(conn, col, val, orden)
        if data.mover:  # solo tareas de primer nivel de ese mismo sitio
            marks = ",".join("?" * len(data.mover))
            conn.execute(
                f"UPDATE inbox SET seccion_id=? WHERE id IN ({marks}) AND parent_id IS NULL AND {col}=?",
                (sid, *data.mover, val),
            )
        return _row(get_seccion(conn, sid))


class SeccionPatch(BaseModel):
    nombre: str = Field(min_length=1, max_length=120)

    @field_validator("nombre")
    @classmethod
    def v_nombre(cls, v):
        return _limpio(v)


@router.post("/orden")
def api_orden(data: dict):
    ids = [int(i) for i in (data.get("ids") or []) if str(i).isdigit()]
    if not ids:
        raise HTTPException(status_code=422, detail="Falta el orden")
    with get_db() as conn:
        s = get_seccion(conn, ids[0])
        col = "proyecto_id" if s["proyecto_id"] else "asignatura_id"
        val = s[col]
        todas = [x["id"] for x in listar(conn, s["proyecto_id"], s["asignatura_id"])]
        if sorted(todas) != sorted(ids):
            raise HTTPException(status_code=409, detail="Las secciones cambiaron: recarga")
        _renumerar(conn, col, val, ids)
        return {"secciones": listar(conn, s["proyecto_id"], s["asignatura_id"])}


@router.patch("/{sid}")
def api_editar(sid: int, data: SeccionPatch):
    with get_db() as conn:
        get_seccion(conn, sid)
        conn.execute("UPDATE secciones SET nombre=? WHERE id=?", (data.nombre, sid))
        return _row(get_seccion(conn, sid))


@router.delete("/{sid}")
def api_borrar(sid: int):
    with get_db() as conn:
        s = get_seccion(conn, sid)
        tareas = [r["id"] for r in conn.execute("SELECT id FROM inbox WHERE seccion_id=?", (sid,))]
        token = undo.save_rows(
            conn,
            "rows.seccion",
            [("secciones", undo.select(conn, "secciones", "id=?", (sid,)))],
            title=s["nombre"],
            relink=[("inbox", "seccion_id", sid, tareas)],
        )
        conn.execute("UPDATE inbox SET seccion_id=NULL WHERE seccion_id=?", (sid,))
        conn.execute("DELETE FROM secciones WHERE id=?", (sid,))
    return {"status": "success", "undo_token": token, "undo_db": "brain", "tareas": len(tareas)}

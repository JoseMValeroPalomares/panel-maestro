"""Gráficas de funciones guardadas (Herramientas → Gráficas; front `static/js/grafica.js`).

`datos` (JSON) es lo que pinta la página: {"expr": [{"id", "texto", "color", "oculta", "grosor"…}], "vista": {…},
"ajustes": {…}}. El servidor no interpreta las expresiones (eso es `static/js/grafica-motor.js`): solo guarda.

    GET    /api/graficas              lista (sin datos, con las primeras expresiones para la tarjeta)
    POST   /api/graficas              {nombre, datos?}
    GET    /api/graficas/{id}
    PUT    /api/graficas/{id}         {nombre?, datos?, base_rev?}  (409 {conflict, current} si cambió)
    POST   /api/graficas/{id}/duplicar
    DELETE /api/graficas/{id}         a la papelera (rows.grafica)
"""

import json

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.database import get_db
from core import undo

router = APIRouter(prefix="/api/graficas")
MAX_DATOS = 1_000_000


class GraficaIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=120)
    datos: dict | None = None


class GraficaPut(BaseModel):
    nombre: str | None = Field(default=None, min_length=1, max_length=120)
    datos: dict | None = None
    base_rev: int | None = None
    force: bool = False


def _texto(datos: dict) -> str:
    t = json.dumps(datos or {}, ensure_ascii=False, separators=(",", ":"))
    if len(t.encode()) > MAX_DATOS:
        raise HTTPException(status_code=413, detail="La gráfica es demasiado grande")
    return t


def _leer(conn, gid: int):
    r = conn.execute("SELECT * FROM graficas WHERE id=?", (gid,)).fetchone()
    if r is None:
        raise HTTPException(status_code=404, detail="Esa gráfica ya no existe")
    return r


def _datos(r) -> dict:
    try:
        d = json.loads(r["datos"] or "{}")
        return d if isinstance(d, dict) else {}
    except ValueError:
        return {}


def _out(r, completo: bool) -> dict:
    d = _datos(r)
    out = {"id": r["id"], "nombre": r["nombre"], "rev": r["rev"], "cambiada": r["cambiada"], "creada": r["creada"]}
    if completo:
        out["datos"] = d
    else:  # la tarjeta pinta una miniatura con las primeras expresiones
        out["expr"] = [
            {k: e.get(k) for k in ("texto", "color", "oculta")}
            for e in (d["expr"] if isinstance(d.get("expr"), list) else [])[:6]
            if isinstance(e, dict)
        ]
        out["vista"] = d.get("vista")
    return out


@router.get("")
def api_listar():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM graficas ORDER BY orden, id").fetchall()
    return {"graficas": [_out(r, False) for r in rows]}


@router.post("")
def api_crear(data: GraficaIn):
    with get_db() as conn:
        orden = conn.execute("SELECT COALESCE(MAX(orden), 0) + 1 FROM graficas").fetchone()[0]
        gid = conn.execute(
            "INSERT INTO graficas (nombre, datos, orden) VALUES (?, ?, ?)",
            (data.nombre.strip(), _texto(data.datos or {}), orden),
        ).lastrowid
    return {"id": gid}


@router.get("/{gid}")
def api_leer(gid: int):
    with get_db() as conn:
        return _out(_leer(conn, gid), True)


@router.put("/{gid}")
def api_guardar(gid: int, data: GraficaPut):
    with get_db() as conn:
        r = _leer(conn, gid)
        if data.datos is not None and data.base_rev is not None and data.base_rev != r["rev"] and not data.force:
            return JSONResponse(status_code=409, content={"conflict": True, "current": _out(r, True)})
        if data.nombre is not None:
            conn.execute("UPDATE graficas SET nombre=? WHERE id=?", (data.nombre.strip(), gid))
        if data.datos is not None:
            conn.execute(
                "UPDATE graficas SET datos=?, rev=rev+1, cambiada=datetime('now','localtime') WHERE id=?",
                (_texto(data.datos), gid),
            )
        rev = conn.execute("SELECT rev FROM graficas WHERE id=?", (gid,)).fetchone()["rev"]
    return {"rev": rev}


@router.post("/{gid}/duplicar")
def api_duplicar(gid: int):
    with get_db() as conn:
        r = _leer(conn, gid)
    return api_crear(GraficaIn(nombre=f"{r['nombre']} (copia)"[:120], datos=_datos(r)))


@router.delete("/{gid}")
def api_borrar(gid: int):
    with get_db() as conn:
        r = _leer(conn, gid)
        token = undo.save_rows(conn, "rows.grafica", [("graficas", [dict(r)])], title=f"Gráfica «{r['nombre']}»")
        conn.execute("DELETE FROM graficas WHERE id=?", (gid,))
    return {"undo_token": token, "undo_db": "brain"}

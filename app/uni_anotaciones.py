"""Anotaciones del lector de PDF de Universidad (Uso real, tanda 5): subrayar, dibujar y escribir encima.

La carpeta de la universidad es de SOLO LECTURA: el PDF nunca se toca. Lo anotado va aparte, un JSON por archivo en
`data/anotaciones/<archivo_id>.json` (en las copias, `backup.TREES`), con la ruta y el nombre del PDF por si algún día
hay que recuperarlo a mano. Las coordenadas son puntos del PDF (1/72 de pulgada) desde la esquina de arriba a la
izquierda de la página: no dependen del zoom ni de la pantalla.

    GET /api/uni/archivos/{id}/anotaciones    {paginas: {"3": [anotación, …]}, total}
    PUT /api/uni/archivos/{id}/anotaciones    {pagina, items}: sustituye lo de ESA página (un dispositivo que anota
                                              otra página no pisa nada)

Anotaciones: {t: "trazo"|"resalte", c: "#rrggbb", w: grosor, p: [[x, y], …]} · {t: "texto", c, x, y, s: tamaño, v}.
Quitar un archivo de la lista (`uni_archivos.borrar_archivo`) deja su JSON: lo escrito a mano no se borra solo.
"""

import json
import threading
import time
from pathlib import Path
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.database import get_db
from app.uni_archivos import get_archivo
from core import config
from core.files import atomic_write

router = APIRouter(prefix="/api/uni/archivos")
_lock = threading.Lock()
COLOR = r"^#[0-9a-fA-F]{6}$"
COORD = 20_000  # puntos: una página A0 mide 3370; más es un dato roto


def carpeta() -> Path:
    return Path(config.DATA_DIR) / "anotaciones"


def ruta(archivo_id: int) -> Path:
    return carpeta() / f"{int(archivo_id)}.json"


def leer(archivo_id: int) -> dict:
    p = ruta(archivo_id)
    try:
        data = json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {}
    except (OSError, ValueError):
        data = {}
    return data if isinstance(data, dict) else {}


def tiene(archivo_id: int) -> bool:
    """¿Hay algo anotado? (para marcar el documento en su tema)"""
    p = ruta(archivo_id)
    return p.is_file() and p.stat().st_size > 2


Punto = tuple[float, float]


class Trazo(BaseModel):
    t: Literal["trazo", "resalte"]
    c: str = Field(pattern=COLOR)
    w: float = Field(gt=0, le=80)
    p: list[Punto] = Field(min_length=1, max_length=5000)


class Texto(BaseModel):
    t: Literal["texto"]
    c: str = Field(pattern=COLOR)
    x: float = Field(ge=-COORD, le=COORD)
    y: float = Field(ge=-COORD, le=COORD)
    s: float = Field(gt=0, le=200)
    v: str = Field(min_length=1, max_length=4000)


class PaginaIn(BaseModel):
    pagina: int = Field(ge=1, le=100_000)
    items: list[Trazo | Texto] = Field(max_length=3000)


def _redondo(n: float) -> float:
    return round(max(-COORD, min(COORD, n)), 1)


def _limpio(a: Trazo | Texto) -> dict:
    d = a.model_dump()
    if isinstance(a, Trazo):
        d["p"] = [[_redondo(x), _redondo(y)] for x, y in a.p]
    else:
        d["x"], d["y"] = _redondo(a.x), _redondo(a.y)
    return d


def _total(paginas: dict) -> int:
    return sum(len(v) for v in paginas.values() if isinstance(v, list))


@router.get("/{archivo_id}/anotaciones")
def api_leer(archivo_id: int):
    with get_db() as conn:
        get_archivo(conn, archivo_id)
    paginas = leer(archivo_id).get("paginas") or {}
    return {"paginas": paginas, "total": _total(paginas)}


@router.put("/{archivo_id}/anotaciones")
def api_guardar(archivo_id: int, data: PaginaIn):
    with get_db() as conn:
        a = get_archivo(conn, archivo_id)
    with _lock:
        doc = leer(archivo_id)
        paginas = doc.get("paginas") if isinstance(doc.get("paginas"), dict) else {}
        items = [_limpio(x) for x in data.items]
        if items:
            paginas[str(data.pagina)] = items
        else:
            paginas.pop(str(data.pagina), None)
        doc = {
            "archivo": archivo_id,
            "ruta": a["ruta"],
            "nombre": a["nombre"],
            "actualizado": time.time(),
            "paginas": paginas,
        }
        p = ruta(archivo_id)
        p.parent.mkdir(parents=True, exist_ok=True)
        atomic_write(p, json.dumps(doc, ensure_ascii=False, separators=(",", ":")))
    return {"status": "success", "total": _total(paginas)}

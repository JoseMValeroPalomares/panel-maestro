"""Cuaderno de un proyecto o de una asignatura (Uso real, tanda 4): un .md suyo, fuera de Notas.

Lo que antes era la bitácora (una nota más, en Notas, el grafo y el repaso) pasa a ser un archivo propio en
`data/cuadernos/<tipo>-<id>.md` (por id: renombrar el proyecto no lo pierde). No entra en Notas, ni en el grafo, ni en
el repaso; sí en las copias (`backup.TREES`) y en la búsqueda (Ctrl+K «Dentro del texto», `search.py`, tipo
«cuaderno»). Guardar con la versión leída (`base_version`, sha256[:16]) evita pisar lo escrito en otro dispositivo
(409 con lo de ahora, como las notas).

    GET  /api/cuadernos/{tipo}/{id}            {contenido, version, actualizado, titulo, bitacora?}
    PUT  /api/cuadernos/{tipo}/{id}            {contenido, base_version?}
    POST /api/cuadernos/{tipo}/{id}/bitacora   trae al cuaderno el texto de la bitácora antigua (la nota se queda)
"""

import hashlib
import threading
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.database import get_db
from core import config
from core.files import atomic_write

router = APIRouter(prefix="/api/cuadernos")
TIPOS = {"proyecto": "proyectos", "asignatura": "asignaturas"}
MAX = 500_000
_lock = threading.Lock()


def carpeta() -> Path:
    return Path(config.DATA_DIR) / "cuadernos"


def ruta(tipo: str, cid: int) -> Path:
    if tipo not in TIPOS:
        raise HTTPException(status_code=404, detail="Ese cuaderno no existe")
    return carpeta() / f"{tipo}-{int(cid)}.md"


def version(texto: str) -> str:
    return hashlib.sha256(texto.encode()).hexdigest()[:16]


def _dueno(tipo: str, cid: int) -> dict:
    with get_db() as conn:
        if tipo == "proyecto":
            r = conn.execute("SELECT id, nombre, slug, note_id FROM proyectos WHERE id=?", (cid,)).fetchone()
        else:
            r = conn.execute("SELECT id, nombre, codigo FROM asignaturas WHERE id=?", (cid,)).fetchone()
    if r is None:
        raise HTTPException(status_code=404, detail="No existe ese proyecto o asignatura")
    return dict(r)


def leer(tipo: str, cid: int) -> str:
    p = ruta(tipo, cid)
    return p.read_text(encoding="utf-8") if p.is_file() else ""


def todos() -> list[tuple[str, int, Path]]:
    """(tipo, id, archivo) de cada cuaderno guardado (para la búsqueda)."""
    out = []
    if carpeta().is_dir():
        for p in sorted(carpeta().glob("*.md")):
            tipo, _, num = p.stem.partition("-")
            if tipo in TIPOS and num.isdigit():
                out.append((tipo, int(num), p))
    return out


@router.get("/{tipo}/{cid}")
def api_leer(tipo: str, cid: int):
    d = _dueno(tipo, cid)
    p = ruta(tipo, cid)
    texto = leer(tipo, cid)
    out = {
        "contenido": texto,
        "version": version(texto),
        "actualizado": p.stat().st_mtime if p.is_file() else None,
        "titulo": d["nombre"],
    }
    if tipo == "proyecto" and d.get("note_id"):
        out["bitacora"] = d["note_id"]  # la nota antigua: se puede traer con un botón
    return out


class CuadernoIn(BaseModel):
    contenido: str = Field(max_length=MAX)
    base_version: str | None = Field(default=None, max_length=32)


@router.put("/{tipo}/{cid}")
def api_guardar(tipo: str, cid: int, data: CuadernoIn):
    _dueno(tipo, cid)
    p = ruta(tipo, cid)
    with _lock:
        actual = leer(tipo, cid)
        if data.contenido == actual:
            return {"status": "success", "version": version(actual)}
        if data.base_version is not None and data.base_version != version(actual):
            return JSONResponse(
                status_code=409,
                content={
                    "error": "El cuaderno cambió en otro dispositivo",
                    "conflict": True,
                    "current": actual,
                    "version": version(actual),
                },
            )
        p.parent.mkdir(parents=True, exist_ok=True)
        atomic_write(p, data.contenido)
    return {"status": "success", "version": version(data.contenido), "actualizado": p.stat().st_mtime}


@router.post("/{tipo}/{cid}/bitacora")
def api_traer_bitacora(tipo: str, cid: int):
    """La bitácora (nota) entra al principio del cuaderno, una sola vez; la nota no se toca."""
    import frontmatter

    from app.notes_core import note_path

    d = _dueno(tipo, cid)
    if tipo != "proyecto" or not d.get("note_id"):
        raise HTTPException(status_code=404, detail="No hay bitácora")
    try:
        with open(note_path(d["note_id"]), encoding="utf-8") as f:
            nota = frontmatter.load(f).content.strip()
    except OSError:
        raise HTTPException(status_code=404, detail="No se pudo leer la nota de la bitácora") from None
    with _lock:
        actual = leer(tipo, cid)
        if nota and nota not in actual:
            nuevo = f"{nota}\n\n{actual}".strip() + "\n"
            p = ruta(tipo, cid)
            p.parent.mkdir(parents=True, exist_ok=True)
            atomic_write(p, nuevo)
            actual = nuevo
    return {"contenido": actual, "version": version(actual)}

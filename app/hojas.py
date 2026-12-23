"""Hojas de cálculo (Herramientas → Hojas y la pestaña «Hojas» de cada proyecto) y vínculos tarea → celda.

Una hoja es una fila de `hojas` (migración 39) con su contenido en `datos` (JSON):

    {"celdas": {"A1": "Componente", "B2": "4", "C2": true, "D2": "=B2*2"},   # lo escrito, tal cual (fórmulas con «=»)
     "cols": {"C": {"tipo": "casilla", "ancho": 90}},                        # tipo: auto|texto|numero|moneda|
     "estilos": {"A1": {"b": 1}},                                            #   porcentaje|fecha|casilla
     "filas": 40, "ncols": 8, "cabecera": true}                              # tamaño y fila 1 como cabecera

El servidor NUNCA evalúa fórmulas (eso es `static/js/hoja-motor.js`): solo guarda y cambia valores escritos. Guardar
es mezclar (`POST …/cambios`: celda a celda, así dos sitios que tocan celdas distintas no chocan); lo que reordena
(insertar o quitar filas y columnas, importar) reemplaza el documento entero con `base_rev` (409 si cambió).

Vínculos (`hoja_vinculos`): una tarea apunta a una celda o rango de una hoja con una acción al completarla:
`marcar` (casilla a verdadero), `sumar`/`restar` un número o `poner` un valor. Al volver a pendiente se deshace
(`previo` guarda lo que había para `marcar` y `poner`; sumar y restar se invierten, por si otro cambió el número).
Se aplica en `items.set_done` (`al_completar`): vale igual desde la lista, el lote, la Waybar o la extensión. Sin
cascada, como los comentarios: borrar la tarea deja el vínculo y vuelve con ella al restaurarla.

    GET    /api/hojas?proyecto_id=|sueltas=1           lista (sin `datos`)
    POST   /api/hojas                                  {nombre, proyecto_id?, datos?}
    GET    /api/hojas/vinculos?item_ids=1,2|proyecto_id=   vínculos con el valor escrito de cada celda
    POST   /api/hojas/vinculos                         {item_id, hoja_id, rango, accion, valor?}
    PATCH  /api/hojas/vinculos/{id}                    {rango?, accion?, valor?}
    DELETE /api/hojas/vinculos/{id}
    POST   /api/hojas/orden                            {ids}
    GET    /api/hojas/{id}                             {…, datos, rev, vinculos}
    PATCH  /api/hojas/{id}                             {nombre?, proyecto_id?}
    POST   /api/hojas/{id}/cambios                     {celdas?, cols?, estilos?, meta?, base_rev?}: mezcla
    PUT    /api/hojas/{id}                             {datos, base_rev}: reemplaza (409 {conflict, current})
    POST   /api/hojas/{id}/duplicar
    POST   /api/hojas/{id}/tareas                      una tarea por fila, ya vinculada
    DELETE /api/hojas/{id}                             a la papelera (rows.hoja, con sus vínculos)
"""

import json
import re
import threading

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from app.database import get_db
from core import undo
from core.logging_config import get_logger

log = get_logger("hojas")
router = APIRouter(prefix="/api/hojas")

MAX_FILAS = 2000
MAX_COLS = 104  # hasta CZ
MAX_DATOS = 4_000_000  # bytes de JSON
ACCIONES = ("marcar", "sumar", "restar", "poner")
TIPOS = ("auto", "texto", "numero", "moneda", "porcentaje", "fecha", "casilla")
_lock = threading.Lock()  # mezclar = leer, cambiar y escribir sin que otro guardado se cuele en medio

REF_RE = re.compile(r"^\$?([A-Z]{1,2})\$?([1-9][0-9]{0,4})$")


# ---------- referencias ----------
def col_num(letras: str) -> int:
    n = 0
    for ch in letras:
        n = n * 26 + (ord(ch) - 64)
    return n  # A = 1


def col_letras(n: int) -> str:
    s = ""
    while n > 0:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def parse_ref(ref: str) -> tuple[int, int]:
    m = REF_RE.match(ref.strip().upper())
    if not m:
        raise ValueError(f"«{ref}» no es una celda (p. ej. C4)")
    return col_num(m.group(1)), int(m.group(2))


def celdas_de(rango: str) -> list[str]:
    """«C4» → [C4]; «C4:C9» o «B2:D3» → cada celda del rectángulo, por filas. Como mucho 500."""
    partes = rango.replace(" ", "").upper().split(":")
    if len(partes) == 1:
        c, f = parse_ref(partes[0])
        return [f"{col_letras(c)}{f}"]
    if len(partes) != 2:
        raise ValueError("Un rango es «C4» o «C4:C9»")
    (c1, f1), (c2, f2) = parse_ref(partes[0]), parse_ref(partes[1])
    c1, c2, f1, f2 = min(c1, c2), max(c1, c2), min(f1, f2), max(f1, f2)
    if (c2 - c1 + 1) * (f2 - f1 + 1) > 500:
        raise ValueError("Un vínculo abarca como mucho 500 celdas")
    return [f"{col_letras(c)}{f}" for f in range(f1, f2 + 1) for c in range(c1, c2 + 1)]


def normaliza_rango(rango: str) -> str:
    cs = celdas_de(rango)
    return cs[0] if len(cs) == 1 else f"{cs[0]}:{cs[-1]}"


def numero(v) -> float | None:
    """Lo escrito como número («4», «3,5», «1.5», 7, «12 %» no): None si no lo es. Una casilla no es número."""
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip().replace("\u00a0", "").replace(" ", "")
    if s.startswith("="):
        return None
    if "," in s and "." not in s:
        s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def _num_out(x: float):
    return int(x) if float(x).is_integer() else round(x, 10)


# ---------- documento ----------
def doc_vacio() -> dict:
    return {"celdas": {}, "cols": {}, "estilos": {}, "filas": 40, "ncols": 8, "cabecera": True}


def limpia_doc(d: dict | None) -> dict:
    """El documento con forma conocida: claves de celda válidas, tamaño dentro de los límites."""
    base = doc_vacio()
    if not isinstance(d, dict):
        return base
    # Una parte con otra forma (lista, número) se ignora, igual que las claves que no son celdas
    d = {k: v for k, v in d.items() if k not in ("celdas", "cols", "estilos") or isinstance(v, dict)}
    celdas = {}
    for k, v in (d.get("celdas") or {}).items():
        if REF_RE.match(str(k)) and v not in (None, "") and isinstance(v, (str, int, float, bool)):
            celdas[str(k).upper().replace("$", "")] = v if not isinstance(v, str) else v[:20000]
    cols = {}
    for k, v in (d.get("cols") or {}).items():
        if re.fullmatch(r"[A-Z]{1,2}", str(k)) and isinstance(v, dict):
            c = {}
            if v.get("tipo") in TIPOS and v.get("tipo") != "auto":
                c["tipo"] = v["tipo"]
            if isinstance(v.get("ancho"), (int, float)) and 40 <= v["ancho"] <= 800:
                c["ancho"] = int(v["ancho"])
            if isinstance(v.get("dec"), int) and 0 <= v["dec"] <= 10:
                c["dec"] = v["dec"]
            if c:
                cols[k] = c
    estilos = {}
    for k, v in (d.get("estilos") or {}).items():
        if REF_RE.match(str(k)) and isinstance(v, dict):
            e = {
                kk: vv
                for kk, vv in v.items()
                if kk in ("b", "i", "al", "color", "fondo")
                and isinstance(vv, (str, int))
                and vv not in (0, "")
                and len(str(vv)) <= 40
            }
            if v.get("tipo") in TIPOS and v.get("tipo") != "auto":
                e["tipo"] = v["tipo"]
            if isinstance(v.get("dec"), int) and not isinstance(v.get("dec"), bool) and 0 <= v["dec"] <= 10:
                e["dec"] = v["dec"]
            if e:
                estilos[str(k).upper()] = e
    filas = d.get("filas") if isinstance(d.get("filas"), int) else base["filas"]
    ncols = d.get("ncols") if isinstance(d.get("ncols"), int) else base["ncols"]
    out = {
        "celdas": celdas,
        "cols": cols,
        "estilos": estilos,
        "filas": max(1, min(MAX_FILAS, filas)),
        "ncols": max(1, min(MAX_COLS, ncols)),
        "cabecera": bool(d.get("cabecera", True)),
    }
    if isinstance(d.get("congelar"), int) and 0 <= d["congelar"] <= 5:
        out["congelar"] = d["congelar"]
    return out


def _leer(conn, hid: int):
    r = conn.execute("SELECT * FROM hojas WHERE id=?", (hid,)).fetchone()
    if r is None:
        raise HTTPException(status_code=404, detail="Esa hoja ya no existe")
    return r


def _datos(r) -> dict:
    try:
        return limpia_doc(json.loads(r["datos"] or "{}"))
    except ValueError:
        return doc_vacio()


def _escribir(conn, hid: int, datos: dict) -> int:
    texto = json.dumps(datos, ensure_ascii=False, separators=(",", ":"))
    if len(texto.encode()) > MAX_DATOS:
        raise HTTPException(status_code=413, detail="La hoja es demasiado grande (máx. 4 MB)")
    conn.execute(
        "UPDATE hojas SET datos=?, rev=rev+1, cambiada=datetime('now','localtime') WHERE id=?",
        (texto, hid),
    )
    return conn.execute("SELECT rev FROM hojas WHERE id=?", (hid,)).fetchone()["rev"]


def _resumen(r, proyectos: dict, n_vinc: dict) -> dict:
    d = _datos(r)
    llenas = len(d["celdas"])
    return {
        "id": r["id"],
        "nombre": r["nombre"],
        "proyecto_id": r["proyecto_id"],
        "proyecto": proyectos.get(r["proyecto_id"]),
        "rev": r["rev"],
        "orden": r["orden"],
        "creada": r["creada"],
        "cambiada": r["cambiada"],
        "celdas": llenas,
        "filas": d["filas"],
        "ncols": d["ncols"],
        "vinculos": n_vinc.get(r["id"], 0),
        # Para la miniatura de la tarjeta: las primeras celdas escritas (sin evaluar)
        "muestra": {k: v for k, v in d["celdas"].items() if _cabe_muestra(k)},
        "cols": d["cols"],
    }


def _cabe_muestra(ref: str) -> bool:
    c, f = parse_ref(ref)
    return c <= 5 and f <= 6


# ---------- modelos ----------
class HojaIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=120)
    proyecto_id: int | None = Field(default=None, ge=1)
    datos: dict | None = None


class HojaPatch(BaseModel):
    nombre: str | None = Field(default=None, min_length=1, max_length=120)
    proyecto_id: int | None = Field(default=None, ge=0)  # 0 = suelta (Herramientas)


class Cambios(BaseModel):
    celdas: dict[str, str | int | float | bool | None] | None = Field(default=None, max_length=50000)
    cols: dict[str, dict | None] | None = None
    estilos: dict[str, dict | None] | None = None
    meta: dict | None = None  # filas, ncols, cabecera, congelar
    base_rev: int | None = None


class Reemplazo(BaseModel):
    datos: dict
    base_rev: int | None = None
    force: bool = False


class OrdenIn(BaseModel):
    ids: list[int] = Field(max_length=1000)


class VinculoIn(BaseModel):
    item_id: int = Field(ge=1)
    hoja_id: int = Field(ge=1)
    rango: str = Field(min_length=2, max_length=20)
    accion: str = "marcar"
    valor: str | None = Field(default=None, max_length=500)

    @field_validator("accion")
    @classmethod
    def v_accion(cls, v):
        if v not in ACCIONES:
            raise ValueError("La acción es marcar, sumar, restar o poner")
        return v


class VinculoPatch(BaseModel):
    hoja_id: int | None = Field(default=None, ge=1)
    rango: str | None = Field(default=None, min_length=2, max_length=20)
    accion: str | None = None
    valor: str | None = Field(default=None, max_length=500)

    @field_validator("accion")
    @classmethod
    def v_accion(cls, v):
        if v is not None and v not in ACCIONES:
            raise ValueError("La acción es marcar, sumar, restar o poner")
        return v


class TareasIn(BaseModel):
    """Una tarea por fila entre `desde` y `hasta` cuya columna `titulo` no esté vacía."""

    desde: int = Field(ge=1, le=MAX_FILAS)
    hasta: int = Field(ge=1, le=MAX_FILAS)
    titulo: str = Field(pattern=r"^[A-Z]{1,2}$")  # columna de donde sale el nombre
    plantilla: str = Field(default="{}", max_length=200)  # «Soldar {}»: {} = el valor de la columna título
    columna: str | None = Field(default=None, pattern=r"^[A-Z]{1,2}$")  # columna vinculada (None = sin vínculo)
    accion: str = "marcar"
    valor: str | None = Field(default=None, max_length=500)
    proyecto_id: int | None = Field(default=None, ge=1)
    version_id: int | None = Field(default=None, ge=1)
    seccion_id: int | None = Field(default=None, ge=1)
    parent_id: int | None = Field(default=None, ge=1)  # como pasos de esta tarea

    @field_validator("accion")
    @classmethod
    def v_accion(cls, v):
        if v not in ACCIONES:
            raise ValueError("La acción es marcar, sumar, restar o poner")
        return v


# ---------- hojas ----------
def listar(proyecto_id: int | None = None, sueltas: bool = False) -> list[dict]:
    with get_db() as conn:
        if proyecto_id:
            rows = conn.execute("SELECT * FROM hojas WHERE proyecto_id=? ORDER BY orden, id", (proyecto_id,)).fetchall()
        elif sueltas:
            rows = conn.execute("SELECT * FROM hojas WHERE proyecto_id IS NULL ORDER BY orden, id").fetchall()
        else:
            rows = conn.execute("SELECT * FROM hojas ORDER BY proyecto_id IS NOT NULL, orden, id").fetchall()
        proyectos = {r["id"]: r["nombre"] for r in conn.execute("SELECT id, nombre FROM proyectos")}
        n_vinc = {
            r["hoja_id"]: r["n"]
            for r in conn.execute(
                "SELECT hoja_id, COUNT(*) AS n FROM hoja_vinculos v WHERE EXISTS (SELECT 1 FROM inbox WHERE id=v.item_id)"
                " GROUP BY hoja_id"
            )
        }
    return [_resumen(r, proyectos, n_vinc) for r in rows]


def _check_proyecto(conn, pid: int | None) -> None:
    if pid and not conn.execute("SELECT 1 FROM proyectos WHERE id=?", (pid,)).fetchone():
        raise HTTPException(status_code=404, detail="Ese proyecto no existe")


def crear(data: HojaIn) -> int:
    datos = limpia_doc(data.datos) if data.datos else doc_vacio()
    with get_db() as conn:
        _check_proyecto(conn, data.proyecto_id)
        orden = conn.execute(
            "SELECT COALESCE(MAX(orden), 0) + 1 FROM hojas WHERE proyecto_id IS ?", (data.proyecto_id,)
        ).fetchone()[0]
        cur = conn.execute(
            "INSERT INTO hojas (nombre, proyecto_id, datos, orden) VALUES (?, ?, ?, ?)",
            (data.nombre.strip(), data.proyecto_id, json.dumps(datos, ensure_ascii=False), orden),
        )
        return cur.lastrowid


def detalle(hid: int) -> dict:
    with get_db() as conn:
        r = _leer(conn, hid)
        proyecto = (
            conn.execute("SELECT id, nombre, slug FROM proyectos WHERE id=?", (r["proyecto_id"],)).fetchone()
            if r["proyecto_id"]
            else None
        )
    return {
        "id": r["id"],
        "nombre": r["nombre"],
        "proyecto_id": r["proyecto_id"],
        "proyecto": dict(proyecto) if proyecto else None,
        "rev": r["rev"],
        "cambiada": r["cambiada"],
        "datos": _datos(r),
        "vinculos": vinculos(hoja_id=hid),
    }


def mezclar(hid: int, c: Cambios) -> dict:
    """Celda a celda (None o "" = borrarla). Devuelve la rev nueva y, si alguien más guardó entre medias
    (`base_rev` atrasada), el documento entero para que el cliente se ponga al día."""
    with _lock, get_db() as conn:
        r = _leer(conn, hid)
        d = _datos(r)
        otro = c.base_rev is not None and c.base_rev != r["rev"]
        for k, v in (c.celdas or {}).items():
            k = k.upper().replace("$", "")
            if not REF_RE.match(k):
                continue
            if v is None or v == "":
                d["celdas"].pop(k, None)
            else:
                d["celdas"][k] = v
        for k, v in (c.cols or {}).items():
            if v is None:
                d["cols"].pop(k, None)
            else:
                d["cols"][k] = v  # el cliente manda la columna entera (así se puede quitar un ancho o los decimales)
        for k, v in (c.estilos or {}).items():
            if v is None:
                d["estilos"].pop(k.upper(), None)
            else:
                d["estilos"][k.upper()] = v
        for k in ("filas", "ncols", "cabecera", "congelar"):
            if c.meta and k in c.meta:
                d[k] = c.meta[k]
        d = limpia_doc(d)
        rev = _escribir(conn, hid, d)
    return {"rev": rev, **({"datos": d} if otro else {})}


def reemplazar(hid: int, data: Reemplazo):
    with _lock, get_db() as conn:
        r = _leer(conn, hid)
        if data.base_rev is not None and data.base_rev != r["rev"] and not data.force:
            return JSONResponse(
                status_code=409,
                content={"conflict": True, "current": {"rev": r["rev"], "datos": _datos(r)}},
            )
        rev = _escribir(conn, hid, limpia_doc(data.datos))
    return {"rev": rev}


def cambiar(hid: int, data: HojaPatch) -> None:
    with get_db() as conn:
        _leer(conn, hid)
        if data.nombre is not None:
            conn.execute("UPDATE hojas SET nombre=? WHERE id=?", (data.nombre.strip(), hid))
        if data.proyecto_id is not None:
            _check_proyecto(conn, data.proyecto_id or None)
            conn.execute("UPDATE hojas SET proyecto_id=? WHERE id=?", (data.proyecto_id or None, hid))


def duplicar(hid: int) -> int:
    with get_db() as conn:
        r = _leer(conn, hid)
    return crear(HojaIn(nombre=f"{r['nombre']} (copia)"[:120], proyecto_id=r["proyecto_id"], datos=_datos(r)))


def borrar(hid: int) -> dict:
    with get_db() as conn:
        r = _leer(conn, hid)
        vs = [dict(v) for v in conn.execute("SELECT * FROM hoja_vinculos WHERE hoja_id=?", (hid,))]
        token = undo.save_rows(
            conn, "rows.hoja", [("hojas", [dict(r)]), ("hoja_vinculos", vs)], title=f"Hoja «{r['nombre']}»"
        )
        conn.execute("DELETE FROM hoja_vinculos WHERE hoja_id=?", (hid,))
        conn.execute("DELETE FROM hojas WHERE id=?", (hid,))
    return {"undo_token": token, "undo_db": "brain"}


def ordenar(ids: list[int]) -> None:
    with get_db() as conn:
        for i, hid in enumerate(ids):
            conn.execute("UPDATE hojas SET orden=? WHERE id=?", (i + 1, hid))


# ---------- vínculos ----------
def _vinc_out(v, hoja_row, item_row) -> dict:
    d = _datos(hoja_row) if hoja_row is not None else doc_vacio()
    try:
        cs = celdas_de(v["rango"])
    except ValueError:
        cs = []
    return {
        "id": v["id"],
        "item_id": v["item_id"],
        "hoja_id": v["hoja_id"],
        "hoja": hoja_row["nombre"] if hoja_row is not None else None,
        "proyecto_id": hoja_row["proyecto_id"] if hoja_row is not None else None,
        "rango": v["rango"],
        "accion": v["accion"],
        "valor": v["valor"],
        "aplicado": bool(v["aplicado"]),
        "celdas": {c: d["celdas"].get(c) for c in cs[:50]},
        # Para que la tarjeta diga «Cantidad · Resistencia»: la cabecera de su columna y lo primero de su fila
        "etiquetas": _etiquetas(d, cs[0]) if cs else {},
        "tipo": (
            (d["estilos"].get(cs[0], {}) or {}).get("tipo")
            or (d["cols"].get(re.sub(r"\d", "", cs[0]), {}) or {}).get("tipo")
            if cs
            else None
        ),
        "item": (
            {"texto": item_row["content"], "hecha": item_row["status"] == "processed"} if item_row is not None else None
        ),
    }


def _etiquetas(d: dict, ref: str) -> dict:
    c, f = parse_ref(ref)
    col = col_letras(c)
    out = {}
    if d.get("cabecera", True) and f > 1:
        cab = d["celdas"].get(f"{col}1")
        if isinstance(cab, str) and not cab.startswith("="):
            out["columna"] = cab[:60]
    if c > 1:
        fila = d["celdas"].get(f"A{f}")
        if isinstance(fila, (str, int, float)) and not isinstance(fila, bool) and not str(fila).startswith("="):
            out["fila"] = str(fila)[:60]
    return out


def vinculos(
    item_ids: list[int] | None = None, hoja_id: int | None = None, proyecto_id: int | None = None, todos: bool = False
):
    with get_db() as conn:
        if item_ids:
            q = f"SELECT * FROM hoja_vinculos WHERE item_id IN ({','.join('?' * len(item_ids))}) ORDER BY id"
            vs = conn.execute(q, item_ids).fetchall()
        elif hoja_id:
            vs = conn.execute("SELECT * FROM hoja_vinculos WHERE hoja_id=? ORDER BY id", (hoja_id,)).fetchall()
        elif proyecto_id:
            vs = conn.execute(
                "SELECT v.* FROM hoja_vinculos v JOIN hojas h ON h.id=v.hoja_id WHERE h.proyecto_id=? ORDER BY v.id",
                (proyecto_id,),
            ).fetchall()
        elif todos:  # las listas de tareas los cargan todos de una vez (la tabla es pequeña)
            vs = conn.execute("SELECT * FROM hoja_vinculos ORDER BY id LIMIT 5000").fetchall()
        else:
            vs = []
        hojas = {}
        items = {}
        for v in vs:
            if v["hoja_id"] not in hojas:
                hojas[v["hoja_id"]] = conn.execute("SELECT * FROM hojas WHERE id=?", (v["hoja_id"],)).fetchone()
            if v["item_id"] not in items:
                items[v["item_id"]] = conn.execute(
                    "SELECT id, content, status FROM inbox WHERE id=?", (v["item_id"],)
                ).fetchone()
    return [
        _vinc_out(v, hojas[v["hoja_id"]], items[v["item_id"]])
        for v in vs
        if hojas.get(v["hoja_id"]) is not None and items.get(v["item_id"]) is not None
    ]


def _item_hecho(conn, item_id: int) -> bool:
    r = conn.execute("SELECT status FROM inbox WHERE id=?", (item_id,)).fetchone()
    if r is None:
        raise HTTPException(status_code=404, detail="Esa tarea no existe")
    return r["status"] == "processed"


def crear_vinculo(data: VinculoIn) -> dict:
    try:
        rango = normaliza_rango(data.rango)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    _valida_valor(data.accion, data.valor)
    with get_db() as conn:
        _leer(conn, data.hoja_id)
        hecha = _item_hecho(conn, data.item_id)
        vid = conn.execute(
            "INSERT INTO hoja_vinculos (item_id, hoja_id, rango, accion, valor) VALUES (?, ?, ?, ?, ?)",
            (data.item_id, data.hoja_id, rango, data.accion, data.valor),
        ).lastrowid
    if hecha:  # vincular una tarea ya hecha la aplica ya: la hoja cuenta lo que está hecho
        _aplicar_uno(vid, True)
    return {"id": vid}


def _valida_valor(accion: str, valor: str | None) -> None:
    if accion in ("sumar", "restar") and numero(valor if valor not in (None, "") else 1) is None:
        raise HTTPException(status_code=422, detail="Para sumar o restar hace falta un número")


def cambiar_vinculo(vid: int, data: VinculoPatch) -> None:
    with get_db() as conn:
        v = conn.execute("SELECT * FROM hoja_vinculos WHERE id=?", (vid,)).fetchone()
        if v is None:
            raise HTTPException(status_code=404, detail="Ese vínculo ya no existe")
    aplicado = bool(v["aplicado"])
    if aplicado:  # se deshace con lo de antes y se vuelve a aplicar con lo nuevo
        _aplicar_uno(vid, False)
    rango = v["rango"]
    if data.rango is not None:
        try:
            rango = normaliza_rango(data.rango)
        except ValueError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e
    accion = data.accion or v["accion"]
    valor = data.valor if data.valor is not None else v["valor"]
    _valida_valor(accion, valor)
    with get_db() as conn:
        hoja_id = v["hoja_id"]
        if data.hoja_id is not None and data.hoja_id != hoja_id:
            if conn.execute("SELECT 1 FROM hojas WHERE id=?", (data.hoja_id,)).fetchone() is None:
                raise HTTPException(status_code=404, detail="Esa hoja no existe")
            hoja_id = data.hoja_id
        conn.execute(
            "UPDATE hoja_vinculos SET hoja_id=?, rango=?, accion=?, valor=?, previo=NULL WHERE id=?",
            (hoja_id, rango, accion, valor, vid),
        )
    if aplicado:
        _aplicar_uno(vid, True)


def borrar_vinculo(vid: int) -> None:
    """Quitar el vínculo no toca la hoja: lo que ya marcó se queda (es un dato más de la hoja)."""
    with get_db() as conn:
        conn.execute("DELETE FROM hoja_vinculos WHERE id=?", (vid,))


def _nuevo_valor(accion: str, valor: str | None, actual, hecho: bool, previo):
    """Lo que queda en una celda al aplicar (`hecho`) o deshacer una acción."""
    if accion == "marcar":
        return True if hecho else (previo if previo not in (None, True) else False)
    if accion == "poner":
        if hecho:
            v = valor or ""
            n = numero(v)
            return _num_out(n) if n is not None and v.strip() and not v.strip().startswith("=") else v
        return previo
    paso = numero(valor if valor not in (None, "") else 1) or 0
    if accion == "restar":
        paso = -paso
    base = numero(actual) or 0
    return _num_out(base + (paso if hecho else -paso))


def _aplicar_uno(vid: int, hecho: bool) -> bool:
    """Aplica (o deshace) un vínculo. Una celda con fórmula no se toca. Devuelve si cambió algo."""
    with _lock, get_db() as conn:
        v = conn.execute("SELECT * FROM hoja_vinculos WHERE id=?", (vid,)).fetchone()
        if v is None or bool(v["aplicado"]) == hecho:
            return False
        r = conn.execute("SELECT * FROM hojas WHERE id=?", (v["hoja_id"],)).fetchone()
        if r is None:
            return False
        d = _datos(r)
        try:
            cs = celdas_de(v["rango"])
        except ValueError:
            return False
        try:
            previo = json.loads(v["previo"]) if v["previo"] else {}
        except ValueError:
            previo = {}
        guardar_previo = {}
        for c in cs:
            actual = d["celdas"].get(c)
            if isinstance(actual, str) and actual.startswith("="):
                log.info("Vínculo %s: %s tiene una fórmula, no se toca", vid, c)
                continue
            if hecho:
                guardar_previo[c] = actual
            nuevo = _nuevo_valor(v["accion"], v["valor"], actual, hecho, previo.get(c))
            if nuevo is None or nuevo == "":
                d["celdas"].pop(c, None)
            else:
                d["celdas"][c] = nuevo
        _escribir(conn, r["id"], limpia_doc(d))
        conn.execute(
            "UPDATE hoja_vinculos SET aplicado=?, previo=? WHERE id=?",
            (int(hecho), json.dumps(guardar_previo, ensure_ascii=False) if hecho else None, vid),
        )
    return True


def al_completar(item_id: int, hecho: bool) -> int:
    """Desde `items.set_done`: aplica o deshace los vínculos de esa tarea. Nunca rompe el completado."""
    try:
        with get_db() as conn:
            ids = [r["id"] for r in conn.execute("SELECT id FROM hoja_vinculos WHERE item_id=?", (item_id,))]
        return sum(_aplicar_uno(i, hecho) for i in ids)
    except Exception:  # noqa: BLE001 — la hoja no puede impedir completar una tarea
        log.exception("No se pudieron aplicar los vínculos de la tarea %s", item_id)
        return 0


def tareas_por_fila(hid: int, data: TareasIn) -> dict:
    """Una tarea por fila (del proyecto de la hoja si no se dice otro), cada una vinculada a su celda."""
    from app import items

    with get_db() as conn:
        r = _leer(conn, hid)
    d = _datos(r)
    if data.hasta < data.desde:
        raise HTTPException(status_code=422, detail="La fila final va después de la inicial")
    if data.hasta - data.desde > 300:
        raise HTTPException(status_code=422, detail="Como mucho 300 filas de una vez")
    _valida_valor(data.accion, data.valor)
    proyecto_id = data.proyecto_id or r["proyecto_id"]
    creadas = []
    for f in range(data.desde, data.hasta + 1):
        nombre = d["celdas"].get(f"{data.titulo}{f}")
        if nombre in (None, "") or isinstance(nombre, bool) or str(nombre).startswith("="):
            continue
        plantilla = data.plantilla if "{}" in data.plantilla else data.plantilla + " {}"
        texto = plantilla.replace("{}", str(nombre)).strip()[:500]
        iid = items.create(
            items.ItemIn(
                text=texto,
                type="tarea",
                proyecto_id=proyecto_id,
                version_id=data.version_id,
                seccion_id=data.seccion_id,
                parent_id=data.parent_id,
                al_final=True,
            )
        )
        if data.columna:
            crear_vinculo(
                VinculoIn(item_id=iid, hoja_id=hid, rango=f"{data.columna}{f}", accion=data.accion, valor=data.valor)
            )
        creadas.append(iid)
    return {"ids": creadas, "count": len(creadas)}


# ---------- rutas (las fijas antes que /{hid}) ----------
@router.get("")
def api_listar(proyecto_id: int | None = None, sueltas: bool = False):
    return {"hojas": listar(proyecto_id, sueltas)}


@router.post("")
def api_crear(data: HojaIn):
    return {"id": crear(data)}


@router.get("/vinculos")
def api_vinculos(item_ids: str = "", proyecto_id: int | None = None, todos: bool = False):
    ids = [int(x) for x in item_ids.split(",") if x.strip().isdigit()][:2000]
    return {"vinculos": vinculos(item_ids=ids, proyecto_id=proyecto_id if not ids else None, todos=todos and not ids)}


@router.post("/vinculos")
def api_crear_vinculo(data: VinculoIn):
    return crear_vinculo(data)


@router.patch("/vinculos/{vid}")
def api_cambiar_vinculo(vid: int, data: VinculoPatch):
    cambiar_vinculo(vid, data)
    return {"ok": True}


@router.delete("/vinculos/{vid}")
def api_borrar_vinculo(vid: int):
    borrar_vinculo(vid)
    return {"ok": True}


@router.post("/orden")
def api_orden(data: OrdenIn):
    ordenar(data.ids)
    return {"ok": True}


@router.get("/{hid}")
def api_detalle(hid: int):
    return detalle(hid)


@router.patch("/{hid}")
def api_cambiar(hid: int, data: HojaPatch):
    cambiar(hid, data)
    return {"ok": True}


@router.post("/{hid}/cambios")
def api_mezclar(hid: int, data: Cambios):
    return mezclar(hid, data)


@router.put("/{hid}")
def api_reemplazar(hid: int, data: Reemplazo):
    return reemplazar(hid, data)


@router.post("/{hid}/duplicar")
def api_duplicar(hid: int):
    return {"id": duplicar(hid)}


@router.post("/{hid}/tareas")
def api_tareas(hid: int, data: TareasIn):
    return tareas_por_fila(hid, data)


@router.delete("/{hid}")
def api_borrar(hid: int):
    return borrar(hid)

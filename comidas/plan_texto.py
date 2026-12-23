"""
comidas/plan_texto.py — el plan de la semana escrito como se decide en casa (tanda 6).

En casa se decide el martes lo que se come y se cena hasta el lunes siguiente. Aquí se escribe igual, una línea por día:

    Martes: lentejas / tortilla de patatas
    Miércoles: pasta con tomate + ensalada / pescado al horno
    Jueves: - / pizza

«/» separa comida y cena (también «comida: …, cena: …»), «+» pone otro plato en la misma comida y «-» (o nada) deja esa
comida como estaba. Cada plato se busca en el catálogo por su nombre; si no está tal cual, la vista previa propone los
`parecidos` (los que llevan esas palabras) y se elige en `usar`; si no, se crea SOLO con el nombre (sin ingredientes ni
foto) y fuera del generador, para que no proponga un plato sin datos. Nada se inventa: lo que no se entiende sale en
`avisos` y no se toca.

    GET  /api/weekly-plan/texto?desde=AAAA-MM-DD   el texto de lo que ya hay de martes a lunes (para editarlo)
    POST /api/weekly-plan/texto {desde, texto, dry_run, usar}   vista previa (dry_run) o guardar

`desde` es el martes de esa semana de comidas; los días van de martes a lunes (el lunes cae ya en la semana siguiente
del plan, que se guarda por lunes).
"""

import re
import unicodedata
from datetime import date, timedelta

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .core import _slot_id, _sync_franjas
from .database import get_db
from .plan_deshacer import guardar

router = APIRouter()

ORDEN = ["martes", "miercoles", "jueves", "viernes", "sabado", "domingo", "lunes"]  # martes → lunes
NOMBRES = {
    "martes": "Martes",
    "miercoles": "Miércoles",
    "jueves": "Jueves",
    "viernes": "Viernes",
    "sabado": "Sábado",
    "domingo": "Domingo",
    "lunes": "Lunes",
}
ALIAS = {
    "lunes": "lunes",
    "lun": "lunes",
    "l": "lunes",
    "martes": "martes",
    "mar": "martes",
    "m": "martes",
    "miercoles": "miercoles",
    "mie": "miercoles",
    "mier": "miercoles",
    "x": "miercoles",
    "jueves": "jueves",
    "jue": "jueves",
    "j": "jueves",
    "viernes": "viernes",
    "vie": "viernes",
    "v": "viernes",
    "sabado": "sabado",
    "sab": "sabado",
    "s": "sabado",
    "domingo": "domingo",
    "dom": "domingo",
    "d": "domingo",
}
FRANJAS = ("comida", "cena")
MAX_LINEAS = 40


class TextoIn(BaseModel):
    desde: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    texto: str = Field(max_length=8000)
    dry_run: bool = False
    # Lo que no está tal cual en el catálogo: clave → id del plato que es (elegido en la vista previa) o 0 = crearlo
    usar: dict[str, int] = Field(default_factory=dict, max_length=80)


def _fold(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


def _clave(nombre: str) -> str:
    """«Las lentejas» = «lentejas» = «Lentejas.»: minúsculas, sin tildes, artículos ni signos."""
    palabras = re.findall(r"[a-z0-9ñ]+", _fold(nombre))
    return " ".join(w for w in palabras if w not in {"el", "la", "los", "las", "un", "una", "unos", "unas"})


def _martes(desde: str) -> date:
    try:
        d = date.fromisoformat(desde)
    except ValueError as e:
        raise HTTPException(status_code=422, detail="Fecha no válida") from e
    if d.weekday() != 1:
        raise HTTPException(status_code=422, detail="La semana de comidas empieza en martes")
    return d


def _dia_fecha(martes: date, dia: str) -> date:
    return martes + timedelta(days=ORDEN.index(dia))


def _semana_de(d: date) -> str:
    return (d - timedelta(days=d.weekday())).isoformat()


def _platos(trozo: str) -> list[str] | None:
    """Los platos de una comida; None = «no tocar» (vacío o «-»)."""
    t = trozo.strip().strip(".;,").strip()
    if not t or re.fullmatch(r"[-–—?¿x]+", t):
        return None
    return [p.strip().strip(".;,").strip() for p in re.split(r"\s+\+\s+|\s*\+\s*", t) if p.strip().strip(".;,").strip()]


def leer(texto: str) -> tuple[dict, list[str]]:
    """{dia: {"comida": [platos] | None, "cena": [...] | None}} y avisos de lo que no se entiende."""
    out: dict = {}
    avisos: list[str] = []
    for n, bruta in enumerate(texto.splitlines()[:MAX_LINEAS], 1):
        linea = bruta.strip().lstrip("-*• ").strip()
        if not linea:
            continue
        m = re.match(r"^([A-Za-zÁÉÍÓÚáéíóúñÑ]+)\.?\s*[:\-–—]?\s*(.*)$", linea)
        dia = ALIAS.get(_fold(m.group(1))) if m else None
        if not dia:
            avisos.append(f"Línea {n}: empieza por el día («Martes: …»)")
            continue
        resto = m.group(2)
        f = _fold(resto)
        if re.search(r"\b(comida|almuerzo|cena)\b\s*:", f):  # «comida: lentejas, cena: tortilla»
            partes = {"comida": None, "cena": None}
            for k, v in re.findall(
                r"\b(comida|almuerzo|cena)\b\s*:\s*(.*?)(?=(?:[,;]\s*)?\b(?:comida|almuerzo|cena)\b\s*:|$)", resto, re.I
            ):
                partes["cena" if _fold(k) == "cena" else "comida"] = _platos(v)
        else:
            trozos = re.split(r"\s*[/|]\s*", resto, maxsplit=1)
            partes = {"comida": _platos(trozos[0]), "cena": _platos(trozos[1]) if len(trozos) > 1 else None}
        if dia in out:
            avisos.append(f"Línea {n}: {NOMBRES[dia]} ya estaba; vale la última")
        out[dia] = partes
    return out, avisos


def _catalogo(conn) -> tuple[dict, list]:
    """clave del nombre → (id, nombre) de los platos (antes los de comida y cena) y la lista para buscar parecidos."""
    por: dict = {}
    todos = []
    for r in conn.execute("SELECT id, nombre, franja FROM meals ORDER BY (franja IN ('comida','cena')) DESC, id"):
        k = _clave(r["nombre"])
        por.setdefault(k, (r["id"], r["nombre"]))
        todos.append((r["id"], r["nombre"], r["franja"], set(k.split())))
    return por, todos


def _raiz(w: str) -> str:
    return w[:-2] if w.endswith("es") and len(w) > 4 else w[:-1] if w.endswith("s") and len(w) > 3 else w


def _parecidos(clave: str, franja: str, todos: list, n: int = 5) -> list[dict]:
    """Platos que llevan todas las palabras escritas («lentejas» → «Lentejas con verduras»): los de esa franja y los
    de nombre más corto antes. Solo se proponen; no se elige ninguno sin que se diga."""
    palabras = {_raiz(w) for w in clave.split() if len(w) > 2} or {_raiz(w) for w in clave.split()}
    if not palabras:
        return []
    cand = [
        (franja != f, len(nombre), mid, nombre) for mid, nombre, f, ws in todos if palabras <= {_raiz(w) for w in ws}
    ]
    return [{"id": mid, "nombre": nombre} for *_, mid, nombre in sorted(cand)[:n]]


def _texto_actual(conn, martes: date) -> str:
    lineas = []
    for dia in ORDEN:
        d = _dia_fecha(martes, dia)
        partes = []
        for franja in FRANJAS:
            slot = conn.execute(
                "SELECT id, meal_id FROM weekly_plan WHERE semana=? AND dia=? AND franja=?",
                (_semana_de(d), dia, franja),
            ).fetchone()
            ids = []
            if slot and slot["meal_id"]:
                ids.append(slot["meal_id"])
            if slot:
                ids += [
                    r["meal_id"]
                    for r in conn.execute(
                        "SELECT meal_id FROM plan_items WHERE plan_id=? ORDER BY orden, id", (slot["id"],)
                    )
                ]
            nombres = [
                r["nombre"] for i in ids if (r := conn.execute("SELECT nombre FROM meals WHERE id=?", (i,)).fetchone())
            ]
            partes.append(" + ".join(nombres))
        lineas.append(f"{NOMBRES[dia]}: {partes[0] or '-'} / {partes[1] or '-'}")
    return "\n".join(lineas)


@router.get("/api/weekly-plan/texto")
def plan_texto(desde: str):
    martes = _martes(desde)
    with get_db() as conn:
        return {"desde": martes.isoformat(), "texto": _texto_actual(conn, martes)}


@router.post("/api/weekly-plan/texto")
def guardar_plan_texto(data: TextoIn):
    martes = _martes(data.desde)
    plan, avisos = leer(data.texto)
    with get_db() as conn:
        _sync_franjas(conn)
        cat, todos = _catalogo(conn)
        validos = {r["id"] for r in conn.execute("SELECT id FROM meals")}
        nuevos: dict = {}  # clave → {nombre, franja, parecidos} de lo que no está tal cual (una vez aunque se repita)
        dias = []
        for dia in ORDEN:
            if dia not in plan:
                continue
            d = _dia_fecha(martes, dia)
            fila = {"dia": dia, "nombre": NOMBRES[dia], "fecha": d.isoformat()}
            for franja in FRANJAS:
                platos = plan[dia][franja]
                if platos is None:
                    fila[franja] = None
                    continue
                lista = []
                for p in platos:
                    k = _clave(p)
                    if not k:
                        continue
                    if k in cat:
                        lista.append({"nombre": cat[k][1], "id": cat[k][0], "nuevo": False})
                        continue
                    if k not in nuevos:
                        nuevos[k] = {
                            "clave": k,
                            "nombre": p[:1].upper() + p[1:],
                            "franja": franja,
                            "parecidos": _parecidos(k, franja, todos),
                        }
                    elegido = data.usar.get(k)
                    if elegido and elegido in validos:
                        nombre = next((x["nombre"] for x in nuevos[k]["parecidos"] if x["id"] == elegido), None)
                        if nombre is None:
                            nombre = conn.execute("SELECT nombre FROM meals WHERE id=?", (elegido,)).fetchone()[
                                "nombre"
                            ]
                        lista.append({"nombre": nombre, "id": elegido, "nuevo": False, "clave": k})
                    else:
                        lista.append({"nombre": nuevos[k]["nombre"], "id": None, "nuevo": True, "clave": k})
                fila[franja] = lista
            dias.append(fila)
        lista_nuevos = sorted(nuevos.values(), key=lambda x: _fold(x["nombre"]))
        if data.dry_run:
            return {"status": "success", "dias": dias, "avisos": avisos, "nuevos": lista_nuevos}

        # Platos nuevos: solo el nombre, fuera del generador (sin datos no puede cuadrar nada)
        creados: dict = {}
        for fila in dias:
            for franja in FRANJAS:
                for p in fila[franja] or []:
                    if not p["nuevo"]:
                        continue
                    k = p["clave"]
                    if k not in creados:
                        creados[k] = conn.execute(
                            "INSERT INTO meals (nombre, franja, tags, tiempo_preparacion_min, es_racion_unica, "
                            "instrucciones, image_url, image_source, fuera_generador) "
                            "VALUES (?, ?, '', 0, 0, '[]', '', 'pexels', 1)",
                            (p["nombre"], nuevos[k]["franja"]),
                        ).lastrowid
                    p["id"] = creados[k]
        # Cada comida escrita se cambia entera: el primero es el principal y los demás, adicionales
        deshacer = guardar(
            conn,
            [
                _slot_id(conn, _semana_de(date.fromisoformat(fila["fecha"])), fila["dia"], franja)
                for fila in dias
                for franja in FRANJAS
                if fila[franja] is not None
            ],
        )
        for fila in dias:
            semana = _semana_de(date.fromisoformat(fila["fecha"]))
            for franja in FRANJAS:
                platos = fila[franja]
                if platos is None:
                    continue
                plan_id = _slot_id(conn, semana, fila["dia"], franja)
                conn.execute("DELETE FROM plan_items WHERE plan_id=?", (plan_id,))
                conn.execute(
                    "UPDATE weekly_plan SET meal_id=?, gramos_racion=NULL, rol=NULL WHERE id=?",
                    (platos[0]["id"] if platos else None, plan_id),
                )
                for i, p in enumerate(platos[1:], 1):
                    conn.execute(
                        "INSERT INTO plan_items (plan_id, meal_id, gramos_racion, orden, rol) VALUES (?, ?, NULL, ?, NULL)",
                        (plan_id, p["id"], i),
                    )
                for p in platos:
                    conn.execute("INSERT INTO meal_usage_log (meal_id, semana) VALUES (?, ?)", (p["id"], semana))
    return {
        "status": "success",
        "dias": dias,
        "avisos": avisos,
        "creados": [x for x in lista_nuevos if x["clave"] in creados],
        **deshacer,
    }

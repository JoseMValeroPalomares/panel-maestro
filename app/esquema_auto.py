"""
Esquema ya rellenado de un proyecto o de una asignatura: lo que se pone en un tablero nuevo de ese proyecto o asignatura,
como la hoja de ruta de un canal del Baúl (app/ruta_lienzo.py) pero con lo suyo. Las piezas son las normales del lienzo
(static/js/board.js), así que después se mueve, se borra o se añade como cualquier otra cosa:

  · Cabecera: un enlace vivo al proyecto o a la asignatura (título y línea de abajo al día) y, si la hay, su descripción.
  · Proyecto: un bloque por versión, en su orden y unidos por flechas (la ruta del proyecto); dentro, sus tareas como
    tarjetas vivas del Inbox (con sus pasos, se marcan en el lienzo). Debajo, «Sin versión» e «Ideas».
  · Asignatura: un bloque por tema, en su orden y unidos por flechas; dentro, las tareas de ese tema y sus exámenes y
    entregas. Debajo, las tareas sin tema y los exámenes y entregas sin tema.

`doc_proyecto` y `doc_asignatura` son puras (sin BD); `para_proyecto` y `para_asignatura` leen los datos.
Los identificadores llevan el prefijo `auto_` y el id de lo que representan: rellenar dos veces no repite nada
(`quitar_repetidos`).
"""

import json
import math
from datetime import date

# Medidas del lienzo (DEFAULTS de board.js): tarjeta del Inbox 220 × 96, enlace 230 × 84; un paso 26, el pie 26
TARJETA_W = 220
TARJETA_H = 96
TARJETA_MIN = 64  # sin pasos, la tarjeta solo lleva su título (CARD_MIN de board.js)
PASO_H = 26
PIE_H = 26
ENLACE_W = 230
ENLACE_H = 84
HUECO = 16  # entre tarjetas de un bloque
MARGEN = 20  # dentro del bloque
CABEZA = 52  # título del bloque
SEPARACION = 120  # entre bloques
CABECERA_ALTO = 150  # fila de la cabecera
ANCHO_FILA = 2600  # los bloques bajan a otra fila pasado este ancho
COLOR_ENLACE = "#89b4fa"
COLOR_TAREA = "#94e2d5"
COLOR_IDEA = "#fab387"
COLOR_HECHO = "#a6e3a1"
COLOR_SUELTOS = "#7f849c"
COLOR_EXAMEN = "#f38ba8"
# Acentos de la paleta del lienzo (los mismos que las ramas de una hoja de ruta), alternando tonos
COLORES = "#89b4fa #cba6f7 #fab387 #f5c2e7 #94e2d5 #f9e2af #b4befe #eba0ac #74c7ec #89dceb".split()  # noqa: SIM905
MESES = "ene feb mar abr may jun jul ago sep oct nov dic".split()  # noqa: SIM905


def dia(iso: str | None) -> str:
    """«3 ene» a partir de «AAAA-MM-DD…» (vacío si no hay fecha o no se entiende)."""
    try:
        d = date.fromisoformat((iso or "")[:10])
    except ValueError:
        return ""
    return f"{d.day} {MESES[d.month - 1]}"


def alto_tarjeta(titulo: str, pasos: int) -> int:
    """Alto con el que la tarjeta lleva su título y sus pasos sin crecer después (cardHeight de board.js, por lo alto)."""
    lineas = max(1, math.ceil(len(titulo) / 24))
    if not pasos:
        return max(TARJETA_MIN, 2 * 9 + lineas * 19 + 12)
    return math.ceil(2 * 9 + lineas * 14 * 1.3 + (pasos * PASO_H + PIE_H + 10))


def _tarjeta(t: dict) -> dict:
    """Tarjeta viva del Inbox (kind 'inbox'): el lienzo lee el texto, el estado y los pasos de la tarea."""
    tipo = t.get("tipo") or "tarea"
    return {
        "id": f"auto_t:{t['id']}",
        "kind": "inbox",
        "w": TARJETA_W,
        "h": alto_tarjeta(t["titulo"], t.get("pasos", 0)),
        "text": t["titulo"],
        "inboxId": t["id"],
        "itemType": tipo,
        "stroke": COLOR_IDEA if tipo == "idea" else COLOR_TAREA,
    }


def _enlace(tipo: str, ref, titulo: str, sub: str, url: str, color: str, w: int = ENLACE_W, h: int = ENLACE_H) -> dict:
    """Enlace vivo (kind 'enlace', lienzo-paneles.js): evento, proyecto, asignatura, tema o nota."""
    return {
        "id": f"auto_{tipo}:{ref}",
        "kind": "enlace",
        "w": w,
        "h": h,
        "tipo": tipo,
        "ref": ref,
        "text": titulo,
        "sub": sub,
        "url": url,
        "stroke": color,
    }


def _bloque(bid: str, titulo: str, color: str, piezas: list[dict], vacio: str = "") -> list[dict]:
    """Un contenedor con sus piezas en columnas (cada una en la más corta). Devuelve el contenedor y las piezas,
    colocados desde (0, 0): quien lo pone suma su sitio."""
    cols = 1 if len(piezas) <= 4 else 2 if len(piezas) <= 10 else 3
    alturas = [0] * cols
    for p in piezas:
        c = alturas.index(min(alturas))
        p["x"], p["y"] = MARGEN + c * (ENLACE_W + HUECO), CABEZA + alturas[c]
        alturas[c] += p["h"] + HUECO
    w = MARGEN * 2 + cols * (ENLACE_W + HUECO) - HUECO
    h = CABEZA + max(max(alturas) - HUECO, 0) + MARGEN
    nota = []
    if not piezas and vacio:
        nota = [{"id": f"{bid}:vacio", "kind": "text", "x": MARGEN, "y": CABEZA, "w": w - 2 * MARGEN, "h": 40,
                 "text": vacio, "fontSize": 13, "color": "#9399b2"}]  # fmt: skip
        h = CABEZA + 40 + MARGEN
    caja = {"id": bid, "kind": "container", "x": 0, "y": 0, "w": w, "h": max(h, 120), "text": titulo,
            "stroke": color, "fill": color + "14"}  # fmt: skip
    return [caja, *piezas, *nota]


def _mover(piezas: list[dict], dx: float, dy: float) -> None:
    for p in piezas:
        p["x"] += dx
        p["y"] += dy


def _flecha(a: str, b: str, color: str = COLOR_ENLACE, etiqueta: str = "") -> dict:
    e = {"id": f"auto_e:{a}>{b}", "from": a, "to": b, "color": color, "width": 2, "endHead": "arrow"}
    if etiqueta:
        e["label"] = etiqueta
    return e


def _filas(bloques: list[list[dict]], y0: float) -> float:
    """Coloca los bloques en orden de lectura, por filas de como mucho ANCHO_FILA. Devuelve dónde acaba lo puesto."""
    x, y, alto = 0.0, y0, 0.0
    for b in bloques:
        w, h = b[0]["w"], b[0]["h"]
        if x and x + w > ANCHO_FILA:
            x, y, alto = 0.0, y + alto + SEPARACION, 0.0
        _mover(b, x, y)
        x += w + SEPARACION
        alto = max(alto, h)
    return y + alto if bloques else y0


def _cabecera(enlace: dict, descripcion: str | None) -> list[dict]:
    enlace.update(x=0, y=0, w=380, h=96, fontSize=16)
    out = [enlace]
    texto = " ".join((descripcion or "").split())
    if texto:
        if len(texto) > 280:
            texto = texto[:279].rstrip() + "…"
        out.append({"id": "auto_desc", "kind": "text", "x": 410, "y": 0, "w": 460, "h": max(44, 16 + math.ceil(len(texto) / 50) * 20),
                    "text": texto, "color": "#bac2de", "fontSize": 14})  # fmt: skip
    return out


def _doc(nodos: list[dict], flechas: list[dict]) -> dict:
    # Los contenedores, antes: quedan debajo de lo que llevan
    nodos = sorted(nodos, key=lambda n: n["kind"] != "container")
    for n in nodos:
        n["x"], n["y"] = round(n["x"]), round(n["y"])
    return {"format": 2, "nodes": nodos, "edges": flechas, "strokes": []}


def doc_proyecto(p: dict, versiones: list[dict], tareas: list[dict]) -> dict:
    """p: id, slug, nombre, descripcion, progreso, tareas_abiertas. versiones: id, nombre, titulo, estado,
    fecha_objetivo (en orden). tareas: id, titulo, tipo ('tarea' o 'idea'), version_id, hecha, pasos (solo las de
    arriba, sin archivar)."""
    sub = f"{p.get('progreso', 0)} % · {p.get('tareas_abiertas', 0)} abiertas"
    nodos = _cabecera(
        _enlace("proyecto", p["slug"], p["nombre"], sub, f"/proyectos/{p['slug']}", COLOR_ENLACE), p.get("descripcion")
    )
    solo = [t for t in tareas if t.get("tipo") != "idea"]
    ideas = [t for t in tareas if t.get("tipo") == "idea"]
    ids = {v["id"] for v in versiones}
    ruta, flechas = [], []
    for i, v in enumerate(versiones):
        cerrada = v.get("estado") == "cerrada"
        partes = [v["nombre"] + (f" · {v['titulo']}" if v.get("titulo") else "")]
        if v.get("fecha_objetivo") and not cerrada:
            partes.append(f"para el {dia(v['fecha_objetivo'])}")
        if cerrada:
            partes.append("cerrada")
        mias = [_tarjeta(t) for t in solo if t.get("version_id") == v["id"]]
        mias.sort(key=lambda n: next(t["hecha"] for t in solo if t["id"] == n["inboxId"]))  # lo pendiente, arriba
        color = COLOR_HECHO if cerrada else COLORES[i % len(COLORES)]
        ruta.append(_bloque(f"auto_v:{v['id']}", " · ".join(partes), color, mias, "Sin tareas todavía"))
    for a, b in zip(ruta, ruta[1:], strict=False):
        flechas.append(_flecha(a[0]["id"], b[0]["id"]))
    fin = _filas(ruta, CABECERA_ALTO)
    resto = []
    sueltas = [_tarjeta(t) for t in solo if t.get("version_id") not in ids and not t.get("hecha")]
    if sueltas or not versiones:
        resto.append(_bloque("auto_v:0", "Sin versión", COLOR_SUELTOS, sueltas, "Nada suelto"))
    if ideas:
        resto.append(
            _bloque(
                "auto_ideas",
                "Ideas",
                COLOR_IDEA,
                [_tarjeta(t) for t in ideas if not t.get("hecha")],
                "Sin ideas abiertas",
            )
        )
    _filas(resto, fin + SEPARACION if ruta else CABECERA_ALTO)
    if ruta:
        flechas.insert(0, _flecha(nodos[0]["id"], ruta[0][0]["id"], COLOR_SUELTOS))
    return _doc([*nodos, *(n for b in ruta + resto for n in b)], flechas)


def doc_asignatura(a: dict, temas: list[dict], tareas: list[dict], entregas: list[dict]) -> dict:
    """a: id, nombre, codigo. temas: id, titulo, estado (en orden). tareas: id, titulo, tipo, temas (ids), hecha,
    pasos. entregas: exámenes y entregas del calendario: id, titulo, tipo, fecha, temas (ids)."""
    sub = f"{a.get('codigo') or ''}{' · ' if a.get('codigo') else ''}{len(temas)} temas"
    nodos = _cabecera(
        _enlace("asignatura", a["id"], a["nombre"], sub, f"/universidad?asignatura={a['id']}", "#a6e3a1"), None
    )
    estado = {"estudiando": "estudiando", "repasado": "repasado"}
    usadas, puestas = set(), set()

    def evento(e: dict) -> dict:
        puestas.add(e["id"])
        sub = f"{dia(e['fecha'])} · {e['tipo']}" if e.get("fecha") else e["tipo"]
        return _enlace(
            "evento", e["id"], e["titulo"], sub, f"/calendario?dia={(e.get('fecha') or '')[:10]}", COLOR_EXAMEN
        )

    ruta, flechas = [], []
    for i, t in enumerate(temas):
        mias = [x for x in tareas if t["id"] in (x.get("temas") or []) and x["id"] not in usadas]
        usadas.update(x["id"] for x in mias)
        piezas = [_tarjeta(x) for x in sorted(mias, key=lambda x: x.get("hecha", False))]
        piezas += [evento(e) for e in entregas if t["id"] in (e.get("temas") or []) and e["id"] not in puestas]
        titulo = t["titulo"] + (f" · {estado[t['estado']]}" if t.get("estado") in estado else "")
        color = COLOR_HECHO if t.get("estado") == "repasado" else COLORES[i % len(COLORES)]
        ruta.append(_bloque(f"auto_tema:{t['id']}", titulo, color, piezas))
    for x, y in zip(ruta, ruta[1:], strict=False):
        flechas.append(_flecha(x[0]["id"], y[0]["id"]))
    fin = _filas(ruta, CABECERA_ALTO)
    resto = []
    sueltas = [_tarjeta(x) for x in tareas if x["id"] not in usadas and not x.get("hecha")]
    resto.append(_bloque("auto_tema:0", "Tareas sin tema", COLOR_SUELTOS, sueltas, "Nada suelto"))
    pendientes = [
        evento(e) for e in entregas if e["id"] not in puestas and (e.get("fecha") or "") >= date.today().isoformat()
    ]
    if pendientes:
        resto.append(_bloque("auto_entregas", "Exámenes y entregas", COLOR_EXAMEN, pendientes))
    _filas(resto, fin + SEPARACION if ruta else CABECERA_ALTO)
    if ruta:
        flechas.insert(0, _flecha(nodos[0]["id"], ruta[0][0]["id"], COLOR_SUELTOS))
    return _doc([*nodos, *(n for b in ruta + resto for n in b)], flechas)


# ─────────────────────────────────────────────
# Con la BD
# ─────────────────────────────────────────────


def _pasos(conn, ids: list[int]) -> dict[int, int]:
    if not ids:
        return {}
    marcas = ",".join("?" * len(ids))
    return {
        r["parent_id"]: r["n"]
        for r in conn.execute(
            f"SELECT parent_id, COUNT(*) AS n FROM inbox WHERE parent_id IN ({marcas}) GROUP BY parent_id", ids
        )
    }


def _tareas(conn, where: str, args: tuple) -> list[dict]:
    from app.items import clean_text

    filas = conn.execute(
        f"""SELECT * FROM inbox WHERE {where} AND parent_id IS NULL AND item_type != 'rutina'
            AND COALESCE(archivada, 0) = 0 ORDER BY sort_order, id""",
        args,
    ).fetchall()
    pasos = _pasos(conn, [r["id"] for r in filas])
    out = []
    for r in filas:
        titulo = clean_text(r["content"]).split("\n")[0].strip()
        if not titulo:
            continue
        out.append({
            "id": r["id"], "titulo": titulo, "tipo": "idea" if r["item_type"] == "nota" else "tarea",
            "version_id": r["version_id"], "hecha": r["status"] == "processed", "pasos": pasos.get(r["id"], 0),
            "temas": _lista(r["temas"]) if "temas" in r.keys() else [],
        })  # fmt: skip
    return out


def _lista(v) -> list:
    try:
        out = json.loads(v or "[]")
    except ValueError:
        return []
    return out if isinstance(out, list) else []


def para_proyecto(conn, proyecto_id: int) -> dict | None:
    from app import proyectos

    r = conn.execute("SELECT * FROM proyectos WHERE id=?", (proyecto_id,)).fetchone()
    if not r:
        return None
    p = proyectos.resumen(conn, r)
    return doc_proyecto(p, p["versiones"], _tareas(conn, "proyecto_id=?", (proyecto_id,)))


def para_asignatura(conn, asignatura_id: int) -> dict | None:
    a = conn.execute("SELECT * FROM asignaturas WHERE id=?", (asignatura_id,)).fetchone()
    if not a:
        return None
    cols = {c["name"] for c in conn.execute("PRAGMA table_info(temas)")}
    sin_fusionar = " AND fusionado_en IS NULL" if "fusionado_en" in cols else ""
    temas = [dict(t) for t in conn.execute(
        f"SELECT id, titulo, estado FROM temas WHERE asignatura_id=?{sin_fusionar} ORDER BY orden, id", (asignatura_id,)
    )]  # fmt: skip
    entregas = [
        {"id": e["id"], "titulo": e["title"], "tipo": e["kind"], "fecha": e["start"], "temas": _lista(e["temas"])}
        for e in conn.execute(
            "SELECT * FROM events WHERE asignatura_id=? AND kind IN ('examen', 'entrega') ORDER BY start",
            (asignatura_id,),
        )
    ]
    return doc_asignatura(dict(a), temas, _tareas(conn, "asignatura_id=?", (asignatura_id,)), entregas)


def para(conn, proyecto_id: int | None = None, asignatura_id: int | None = None) -> dict | None:
    if proyecto_id:
        return para_proyecto(conn, proyecto_id)
    if asignatura_id:
        return para_asignatura(conn, asignatura_id)
    return None

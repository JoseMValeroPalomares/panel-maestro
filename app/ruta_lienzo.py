"""
Dibuja una hoja de ruta (app/rutas.py) en un tablero del Inbox, sin pisar lo que haya tocado la persona. Sin BD ni red.

Lo que pone la hoja lleva identificadores fijos, así que volver a dibujar actualiza en vez de duplicar:
  ruta_canal            cabecera del canal (kind 'ruta')
  ruta_b:<rama>         bloque de una rama, con su nombre y su progreso (kind 'rama': un contenedor; 0 = sin clasificar)
  ruta_v:<vídeo>        un vídeo (kind 'video')
  ruta_c:<a>:<b>        paso al siguiente dentro de la rama
  ruta_d:<a>:<b>        dependencia: <a> conviene antes que <b>
El estado (visto, pendiente…) no se guarda en el tablero: lo pinta static/js/board.js con lo que diga /api/rutas.

`dibujado` recuerda qué se puso y dónde ({id: [x, y, w, h]}, null = lo borró la persona, 1 = línea):
  · Si todo sigue donde se puso y no hay nada más en el tablero, se recoloca entero con lo nuevo.
  · Si se ha movido algo o se ha añadido algo, nada cambia de sitio: lo nuevo entra en los huecos de su rama y, si el bloque
    tiene que crecer, lo de debajo baja a la vez (como insertar una fila en una hoja de cálculo).
  · Lo que se borró del tablero no vuelve (salvo con `recolocar`).
"""

import math

TARJETA = 200  # ancho y alto de un vídeo
PASO = 240  # tarjeta + hueco
MARGEN = 20
CABECERA = 100  # del bloque: nombre, progreso y siguiente
SEPARACION = 160  # entre bloques: bastante más que entre vídeos (PASO - TARJETA), para que cada rama se lea aparte
CANAL_ALTO = 140
MAX_COLUMNAS = 8
COLOR_SUELTOS = "#7f849c"
COLOR_DEP = "#cba6f7"
# Acentos de la paleta del lienzo (static/js/board.js), alternando tonos para que dos ramas vecinas no se confundan
COLORES = "#89b4fa #a6e3a1 #fab387 #f5c2e7 #94e2d5 #f9e2af #b4befe #eba0ac #74c7ec #f38ba8 #89dceb #f2cdcd".split()  # noqa: SIM905


def _id_rama(rid: int) -> str:
    return f"ruta_b:{rid}"


def _id_video(vid: str) -> str:
    return f"ruta_v:{vid}"


def columnas(n: int) -> int:
    """Vídeos por fila: unas tres filas por rama, y nunca menos de dos columnas (la cabecera necesita sitio)."""
    return max(2, n if n <= 3 else min(MAX_COLUMNAS, math.ceil(n / 3)))


def celda(k: int, cols: int) -> tuple[int, int]:
    """Posición del vídeo k dentro del bloque: las filas van y vuelven para que cada paso quede al lado del anterior."""
    fila, col = divmod(k, cols)
    if fila % 2:
        col = cols - 1 - col
    return MARGEN + col * PASO, CABECERA + fila * PASO


def medidas(n: int, cols: int) -> tuple[int, int]:
    return cols * PASO, CABECERA + max(1, math.ceil(n / cols)) * PASO - (PASO - TARJETA) + MARGEN


def colocar(ramas: list[dict]) -> dict[str, list[int]]:
    """Sitio de cada cosa en un tablero recién hecho: los bloques, en orden de lectura, por filas de ancho parecido."""
    cajas = []
    for r in ramas:
        cols = columnas(len(r["videos"]))
        cajas.append((r, cols, *medidas(len(r["videos"]), cols)))
    if not cajas:
        return {"ruta_canal": [0, 0, 720, CANAL_ALTO]}
    area = sum((w + SEPARACION) * (h + SEPARACION) for _, _, w, h in cajas)
    ancho = max(max(w for _, _, w, _ in cajas), math.sqrt(area * 1.8))
    out: dict[str, list[int]] = {}
    x, y, alto, derecha = 0, CANAL_ALTO + SEPARACION, 0, 0
    for r, cols, w, h in cajas:
        if x and x + w > ancho:
            x, y, alto = 0, y + alto + SEPARACION, 0
        out[_id_rama(r["id"])] = [x, y, w, h]
        for k, v in enumerate(r["videos"]):
            cx, cy = celda(k, cols)
            out[_id_video(v["id"])] = [x + cx, y + cy, TARJETA, TARJETA]
        alto, derecha = max(alto, h), max(derecha, x + w)
        x += w + SEPARACION
    out["ruta_canal"] = [0, 0, max(720, derecha), CANAL_ALTO]
    return out


def _nuestro(i: str) -> bool:
    return i == "ruta_canal" or i.startswith(("ruta_b:", "ruta_v:", "ruta_c:", "ruta_d:"))


def _caja(n: dict) -> list:
    return [n["x"], n["y"], n["w"], n["h"]]


def leer_flechas(doc: dict, dibujado: dict) -> tuple[list[tuple[str, str]], list[tuple[str, str]]]:
    """Dependencias tocadas en el propio tablero, como (vídeo, el que necesita): las flechas que alguien ha puesto entre
    dos vídeos y las de la hoja que ha borrado."""
    nodos = {n["id"] for n in doc.get("nodes") or []}
    hay = {e["id"] for e in doc.get("edges") or []}
    puestas = []
    for e in doc.get("edges") or []:
        a, b = e.get("from") or "", e.get("to") or ""
        if e["id"].startswith("ruta_") or not (a.startswith("ruta_v:") and b.startswith("ruta_v:")) or a == b:
            continue
        fin, ini = e.get("endHead", "arrow") != "none", e.get("startHead", "none") != "none"
        if fin == ini:  # una línea sin punta, o con las dos, no dice qué va antes
            continue
        u, v = (a, b) if fin else (b, a)
        puestas.append((v[7:], u[7:]))
    quitadas = []
    for i, donde in dibujado.items():
        if i.startswith("ruta_d:") and donde and i not in hay:
            u, v = i[7:].split(":")
            # Si lo borrado fue uno de los vídeos, su flecha se fue con él: no es una corrección de la dependencia
            if {_id_video(u), _id_video(v)} <= nodos:
                quitadas.append((v, u))
    return puestas, quitadas


def dibujar(doc: dict, ruta: dict, dibujado: dict, recolocar: bool = False) -> tuple[dict, dict]:
    """`ruta`: {id, titulo, ramas: [{id, nombre, color, videos: [{id, titulo}]}], deps: [(vídeo, necesita)]}; la rama con
    id 0 es «Sin clasificar» (sin cadena). Devuelve (tablero, dibujado) nuevos; no toca los que recibe."""
    nodos = [dict(n) for n in doc.get("nodes") or []]
    lineas = [dict(e) for e in doc.get("edges") or []]
    trazos = [dict(s) for s in doc.get("strokes") or []]
    por_id = {n["id"]: n for n in nodos}
    ramas = [r for r in ruta["ramas"] if r["videos"] or r["id"]]
    quieren = {"ruta_canal": None} | {_id_rama(r["id"]): r for r in ramas}
    videos = {_id_video(v["id"]): (r, v, k) for r in ramas for k, v in enumerate(r["videos"])}

    presentes = [n for n in nodos if _nuestro(n["id"])]
    # Borrado a mano: se puso y ya no está. Si no queda nada de la hoja (tablero vaciado o nuevo), se empieza de cero
    borrado = set() if recolocar or not presentes else {i for i in dibujado if dibujado[i] is None or i not in por_id}
    borrado = {i for i in borrado if not i.startswith(("ruta_c:", "ruta_d:"))}
    antes = {n["id"]: _caja(n) for n in nodos}

    # 1. Fuera lo que ya no está en la hoja
    sobran = {n["id"] for n in presentes if n["id"] not in quieren and n["id"] not in videos}
    nodos = [n for n in nodos if n["id"] not in sobran]
    lineas = [e for e in lineas if e.get("from") not in sobran and e.get("to") not in sobran]

    intacto = (
        recolocar
        or not presentes
        or (
            all(_caja(n) == dibujado.get(n["id"]) for n in presentes)
            and all(_nuestro(n["id"]) for n in nodos)
            and not trazos
        )
    )
    donde = {}
    if intacto:
        a_la_vista = [
            {**r, "videos": [v for v in r["videos"] if _id_video(v["id"]) not in borrado]}
            for r in ramas
            if _id_rama(r["id"]) not in borrado
        ]
        donde = colocar(a_la_vista)
        if recolocar:  # lo que haya puesto la persona se queda; la hoja se coloca debajo si le estorba
            ajenos = [n for n in nodos if not _nuestro(n["id"])]
            _apartar(donde, ajenos)
    else:
        donde = _encajar(nodos, trazos, lineas, ramas, dibujado, borrado)

    # 2. Nodos: se actualiza lo que dice la hoja (texto, rama) y se respeta todo lo demás (color, tamaño de letra…)
    por_id = {n["id"]: n for n in nodos}
    detras, encima = [], []
    for i, r in quieren.items():
        if i in borrado or i not in donde:
            continue
        datos = (
            {"kind": "ruta", "ruta": ruta["id"], "text": ruta["titulo"]}
            if r is None
            else {"kind": "rama", "ruta": ruta["id"], "rama": r["id"], "text": r["nombre"]}
        )
        color = "#b4befe" if r is None else r.get("color") or COLOR_SUELTOS
        n = por_id.get(i)
        if n is None:
            n = {"id": i, "fill": color + ("1f" if r is None else "14"), "stroke": color}
            (encima if r is None else detras).append(n)
        n.update(datos)
        n["x"], n["y"], n["w"], n["h"] = donde[i]
    for i, (r, v, k) in videos.items():
        if i in borrado or i not in donde:
            continue
        n = por_id.get(i)
        if n is None:
            n = {"id": i, "stroke": r.get("color") or COLOR_SUELTOS}
            encima.append(n)
        elif n.get("rama") != r["id"]:
            n["stroke"] = r.get("color") or COLOR_SUELTOS  # cambia de rama: toma su color
        n.update({"kind": "video", "ruta": ruta["id"], "rama": r["id"], "video": v["id"], "text": v["titulo"]})
        n["num"] = k + 1 if r["id"] else 0
        n["x"], n["y"], n["w"], n["h"] = donde[i]
    nodos = detras + nodos + encima  # los bloques van detrás de lo que contienen

    # 3. Flechas
    por_id = {n["id"]: n for n in nodos}
    pares = {(e.get("from"), e.get("to")) for e in lineas if not e["id"].startswith("ruta_")}
    pares |= {(b, a) for a, b in pares}
    querer: dict[str, dict] = {}
    for r in ramas:
        vs = [v["id"] for v in r["videos"] if _id_video(v["id"]) in por_id]
        for a, b in zip(vs, vs[1:], strict=False) if r["id"] else ():
            querer[f"ruta_c:{a}:{b}"] = {"color": r.get("color") or COLOR_SUELTOS, "width": 2, "route": "straight"}
    representadas = set()
    for v, u in ruta["deps"]:
        i = f"ruta_d:{u}:{v}"
        if (_id_video(u), _id_video(v)) in pares:
            representadas.add(i)  # ya la dibujó la persona con su propia flecha
        elif _id_video(u) in por_id and _id_video(v) in por_id:
            querer[i] = {"color": COLOR_DEP, "width": 2, "route": "curved", "dash": "dashed"}
    quedan = {}
    for e in lineas:
        if not e["id"].startswith(("ruta_c:", "ruta_d:")) or e["id"] in querer:
            quedan[e["id"]] = e
    for i, estilo in querer.items():
        pref, u, v = i.split(":")
        a, b = _id_video(u), _id_video(v)
        if i not in quedan:
            if dibujado.get(i) and pref == "ruta_c" and not recolocar and presentes:
                continue  # el paso entre estos dos lo borró a mano
            quedan[i] = {"id": i, "from": a, "to": b, "endHead": "arrow", **estilo}
        elif antes.get(a) == _caja(por_id[a]) and antes.get(b) == _caja(por_id[b]):
            continue  # nada se ha movido: los lados que tenga se respetan
        if pref == "ruta_c":
            quedan[i]["fromSide"], quedan[i]["toSide"] = _lados(por_id[a], por_id[b])
    lineas = list(quedan.values())

    nuevo = {n["id"]: _caja(n) for n in nodos if _nuestro(n["id"])}
    nuevo |= dict.fromkeys((i for i in borrado if i in quieren or i in videos), None)
    nuevo |= {i: 1 for i in quedan if i.startswith(("ruta_c:", "ruta_d:"))} | dict.fromkeys(representadas, 0)
    nuevo |= {i: 1 for i in querer if i not in quedan}  # pasos borrados a mano: se siguen recordando
    return {**doc, "format": 2, "nodes": nodos, "edges": lineas, "strokes": trazos}, nuevo


def _lados(a: dict, b: dict) -> tuple[str, str]:
    dx, dy = b["x"] - a["x"], b["y"] - a["y"]
    if abs(dx) >= abs(dy):
        return ("e", "w") if dx >= 0 else ("w", "e")
    return ("s", "n") if dy >= 0 else ("n", "s")


def _apartar(donde: dict[str, list[int]], ajenos: list[dict]) -> None:
    if not ajenos or not donde:
        return
    x2, y2 = max(c[0] + c[2] for c in donde.values()), max(c[1] + c[3] for c in donde.values())
    if any(n["x"] < x2 and n["x"] + n["w"] > 0 and n["y"] < y2 and n["y"] + n["h"] > 0 for n in ajenos):
        dy = math.ceil((max(n["y"] + n["h"] for n in ajenos) + SEPARACION) / 20) * 20
        for c in donde.values():
            c[1] += dy


def _bajar(desde: float, cuanto: int, nodos: list[dict], trazos: list[dict], lineas: list[dict]) -> None:
    for n in nodos:
        if n["y"] >= desde:
            n["y"] += cuanto
    for s in trazos:
        if min((p[1] for p in s.get("points") or []), default=-1e9) >= desde:
            s["points"] = [[x, y + cuanto] for x, y in s["points"]]
    for e in lineas:
        for p in ("p1", "p2"):
            if e.get(p) and e[p][1] >= desde:
                e[p] = [e[p][0], e[p][1] + cuanto]


def _encajar(nodos, trazos, lineas, ramas, dibujado, borrado) -> dict[str, list]:
    """Tablero ya tocado: cada rama conserva sus sitios, en orden; lo que no cabe ocupa celdas libres de su bloque."""
    por_id = {n["id"]: n for n in nodos}
    sitios: dict[int, list[list]] = {}  # rama → cajas de los vídeos que tenía, en su orden
    for n in sorted((n for n in nodos if n["id"].startswith("ruta_v:")), key=lambda n: n.get("num") or 0):
        sitios.setdefault(n.get("rama") or 0, []).append(_caja(n))
    asignado: dict[str, int] = {}  # vídeo → índice de sitio de su rama
    faltan: list[tuple[dict, list[str]]] = []
    tamano = {n["id"]: (n["w"], n["h"]) for n in nodos}
    donde: dict[str, list] = {}
    for r in ramas:
        ids = [i for v in r["videos"] if (i := _id_video(v["id"])) not in borrado]
        hay = sitios.get(r["id"], [])
        mios = [i for i in ids if i in por_id and (por_id[i].get("rama") or 0) == r["id"]]
        orden_previo = sorted(mios, key=lambda i: por_id[i].get("num") or 0)
        if mios == orden_previo and len(mios) == len(hay):
            # Nadie se ha ido ni ha cambiado el orden relativo: cada uno se queda donde está y solo entran los nuevos
            for i in mios:
                donde[i] = _caja(por_id[i])
            nuevos = [i for i in ids if i not in donde]
        else:
            for k, i in enumerate(ids[: len(hay)]):
                asignado[i] = k
                donde[i] = [*hay[k][:2], *tamano.get(i, (TARJETA, TARJETA))]
            nuevos = ids[len(hay) :]
        if nuevos:
            faltan.append((r, nuevos))

    for r, nuevos in faltan:
        bloque = por_id.get(_id_rama(r["id"]))
        if bloque is None and _id_rama(r["id"]) not in borrado:
            continue  # rama nueva: abajo, entera
        if bloque is None:  # borró el bloque: detrás del último vídeo que quede
            x, y = max(
                (c[:2] for i, c in donde.items() if i.startswith("ruta_v:")), key=lambda c: (c[1], c[0]), default=[0, 0]
            )
            for k, i in enumerate(nuevos, 1):
                donde[i] = [x + k * PASO, y, TARJETA, TARJETA]
            continue
        cols = max(1, round(bloque["w"] / PASO))
        ocupado = [donde[i] for i in donde if i.startswith("ruta_v:")]
        ocupado += [_caja(n) for n in nodos if not _nuestro(n["id"])]
        k, puestos = 0, []
        while len(puestos) < len(nuevos):
            cx, cy = celda(k, cols)
            x, y = bloque["x"] + cx, bloque["y"] + cy
            k += 1
            dentro = y + TARJETA <= bloque["y"] + bloque["h"]
            if dentro and any(
                x < o[0] + o[2] and o[0] < x + TARJETA and y < o[1] + o[3] and o[1] < y + TARJETA for o in ocupado
            ):
                continue
            puestos.append([x, y, TARJETA, TARJETA])
        fondo, hasta = bloque["y"] + bloque["h"], max(c[1] + c[3] for c in puestos) + MARGEN
        if hasta > fondo:
            for c in donde.values():
                if c[1] >= fondo:
                    c[1] += hasta - fondo
            _bajar(fondo, hasta - fondo, nodos, trazos, lineas)
            bloque["h"] += hasta - fondo
        donde |= dict(zip(nuevos, puestos, strict=True))

    # Bloques y cabecera que ya estaban, donde estén ahora; las ramas nuevas, debajo de todo
    for n in nodos:
        if n["id"] == "ruta_canal" or n["id"].startswith("ruta_b:"):
            donde[n["id"]] = _caja(n)
    nuevas = [r for r in ramas if _id_rama(r["id"]) not in por_id and _id_rama(r["id"]) not in borrado]
    if nuevas:
        sitio = colocar(
            [{**r, "videos": [v for v in r["videos"] if _id_video(v["id"]) not in borrado]} for r in nuevas]
        )
        base = max((c[1] + c[3] for c in [*donde.values(), *(_caja(n) for n in nodos)]), default=0)
        izq = min((c[0] for i, c in donde.items() if i.startswith("ruta_b:")), default=0)
        for i, c in sitio.items():
            if i != "ruta_canal":
                donde[i] = [c[0] + izq, c[1] - CANAL_ALTO + base, c[2], c[3]]
    if "ruta_canal" not in donde and "ruta_canal" not in borrado:
        donde["ruta_canal"] = [0, min(c[1] for c in donde.values()) - CANAL_ALTO - SEPARACION, 720, CANAL_ALTO]
    return donde

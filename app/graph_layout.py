"""
Diseño automático del grafo («Generar automático»). Función pura: sin BD ni red.

    disenar(nodos, aristas, fijados=None) -> {id: (x, y)}

Entrada = lo que devuelve /api/graph: nodos `type` category|note (con `depth`, `group`, `label`) y aristas `type: category`
(padre → hijo) y de enlace. Reglas:
  · Cada categoría es un racimo: su nombre en medio y sus notas en corros alrededor, con aire entre racimos
    (GAP_RACIMOS) para que se vea de quién es cada nota. Los racimos parten empacados junto a su categoría madre y
    después se atraen según lo que se enlazan (`_atraer`): los temas que se relacionan acaban juntos, también entre
    categorías distintas, que guardan entre ellas un hueco mayor (GAP_GRUPOS).
  · Dentro de su racimo, cada nota ocupa el sitio que mira hacia las notas con las que se enlaza.
  · «Independientes» = notas sin categoría (la raíz ficticia «Sin categoría» de /api/graph): anillo(s) exterior(es), por título.
  · Sin solapes: cajas de nodo+etiqueta (`caja`) y una relajación con rejilla; `fijados` (posiciones que el usuario quiere
    conservar) no se mueven y los demás los esquivan.
"""

import math
from collections import defaultdict

GAP_GRUPOS = 130.0  # hueco mínimo entre los círculos de dos grupos
COMPACTAR = 0.74  # los círculos dejan esquinas libres: se aprietan y la relajación separa solo lo que se pisa
GAP_RACIMOS = 56.0  # entre los racimos de dos subcategorías
ANCHO_CORRO = 1.3  # los corros son más anchos que altos: las etiquetas también
MARGEN = 8.0  # margen entre cajas
SIN_CATEGORIA = "sin categoría"


def _lineas(label: str) -> list[str]:
    """Mismo ajuste de línea que graph.js:wrapLabel (18 caracteres)."""
    if len(label) <= 18:
        return [label]
    out, cur = [], ""
    for w in label.split(" "):
        if len((cur + w).strip()) > 18:
            out.append(cur.strip())
            cur = w + " "
        else:
            cur += w + " "
    if cur.strip():
        out.append(cur.strip())
    return out


def caja(nodo: dict) -> tuple[float, float]:
    """Ancho y alto (px) de la caja de un nodo con su etiqueta, como las dibuja graph.js. En las notas la etiqueta cuelga
    BAJO el punto, así que la caja se simetriza respecto al punto (alto = 2 × lo que baja la etiqueta): conservador."""
    label = nodo.get("label") or ""
    if nodo.get("type") == "category":
        return min(260.0, 24 + 9.5 * len(label)), 44.0
    lineas = _lineas(label)
    ancho = max(40.0, 7.4 * max(len(x) for x in lineas) + 10)
    return min(160.0, ancho), 2 * (17 + 16.0 * len(lineas))


def disenar(
    nodos: list[dict], aristas: list[dict], fijados: dict[str, tuple[float, float]] | None = None
) -> dict[str, tuple[float, float]]:
    por_id = {n["id"]: n for n in nodos}
    hijos: dict[str, list[str]] = defaultdict(list)
    tiene_padre = set()
    for e in aristas:
        if e.get("type") == "category" and e["from"] in por_id and e["to"] in por_id:
            hijos[e["from"]].append(e["to"])
            tiene_padre.add(e["to"])
    raices = [n["id"] for n in nodos if n["type"] == "category" and n["id"] not in tiene_padre]
    independientes = [n["id"] for n in nodos if n["type"] == "note" and n["id"] not in tiene_padre]
    for r in list(raices):  # la raíz «Sin categoría» no es un grupo: sus notas son independientes
        if (por_id[r].get("label") or "").strip().lower() == SIN_CATEGORIA:
            independientes += [h for h in hijos[r] if por_id[h]["type"] == "note"]
            raices.remove(r)
            for h in hijos[r]:
                if por_id[h]["type"] == "category":
                    raices.append(h)
    titulo = lambda i: (por_id[i].get("label") or "").lower()  # noqa: E731
    vecinos: dict[str, list[str]] = defaultdict(list)
    for e in aristas:
        if e.get("type") != "category" and e["from"] in por_id and e["to"] in por_id and e["from"] != e["to"]:
            vecinos[e["from"]].append(e["to"])
            vecinos[e["to"]].append(e["from"])

    # ── 1. Cada categoría raíz con todo lo suyo, en coordenadas locales (raíz en 0,0) ──
    corros: list[list[str]] = []
    grupos = [_grupo(r, por_id, hijos, vecinos, titulo, corros) for r in raices]
    grupos.sort(key=lambda g: (-len(g["pos"]), titulo(g["raiz"])))
    for k, g in enumerate(grupos):
        if k:  # su centro es el de lo que ocupa, no el de su nombre: así se empaca sin huecos
            xs, ys = [p[0] for p in g["pos"].values()], [p[1] for p in g["pos"].values()]
            mx, my = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
            g["pos"] = {i: (x - mx, y - my) for i, (x, y) in g["pos"].items()}
            g["circulos"] = [(x - mx, y - my, r) for x, y, r in g["circulos"]]
        g["radio"] = _radio(g["pos"], por_id) + GAP_GRUPOS / 2

    # ── 2. La mayor al centro y las demás empacadas alrededor, cerca de aquellas con las que más se enlazan ──
    final: dict[str, tuple[float, float]] = {}
    extension = 0.0
    racimos: list[dict] = []
    for k, (g, (cx, cy)) in enumerate(zip(grupos, _apretar(grupos, _empacar(grupos, vecinos)))):
        base = len(racimos)
        for q, (x, y, _) in zip(g["racimos"], g["circulos"]):
            madre = None if q["madre"] is None else base + q["madre"]
            racimos.append({**q, "grupo": k, "madre": madre, "x": x + cx, "y": y + cy})
    _atraer(racimos, vecinos)
    for q in racimos:
        for i, (x, y) in q["pos"].items():
            final[i] = (x + q["x"] - racimos[0]["x"], y + q["y"] - racimos[0]["y"])
    if final:
        extension = max(math.hypot(x, y) for x, y in final.values()) + 90
    _acercar_enlazadas(final, corros, vecinos)

    # ── 3. Independientes: anillo(s) exterior(es) ordenados por título ──
    if independientes:
        independientes.sort(key=titulo)
        paso = 170.0
        r = max(extension + 40.0, 240.0)
        resto = list(independientes)
        while resto:
            capacidad = max(1, int(2 * math.pi * r / paso))
            tanda, resto = resto[:capacidad], resto[capacidad:]
            for k, i in enumerate(tanda):
                a = -math.pi / 2 + 2 * math.pi * k / len(tanda)
                final[i] = (r * math.cos(a), r * math.sin(a))
            r += 95.0

    # ── 4. Fijados: se respetan y los demás los esquivan ──
    inmov = set()
    for i, p in (fijados or {}).items():
        if i in final:
            final[i] = (float(p[0]), float(p[1]))
            inmov.add(i)
    _relajar(final, por_id, inmov)
    return {i: (round(x, 1), round(y, 1)) for i, (x, y) in final.items()}


def _corros(notas: list[str], por_id: dict, hueco: float) -> list[tuple[float, float]]:
    """Sitios en corros concéntricos alrededor de (0, 0), tan apretados como dejan las etiquetas."""

    def ancho(i: str, a: float) -> float:  # lo que ocupa su caja a lo largo del corro, a ese ángulo
        w, h = caja(por_id[i])
        return w * abs(math.sin(a)) / ANCHO_CORRO + h * abs(math.cos(a)) + MARGEN

    sitios: list[tuple[float, float]] = []
    r, resto = hueco, list(notas)
    while resto:
        # Si lo que queda cabe abriendo un poco el corro, va todo aquí: nada de una nota suelta en otro más lejano
        necesita = sum(ancho(i, 2 * math.pi * k / len(resto) - math.pi / 2) for k, i in enumerate(resto)) / (
            2 * math.pi
        )
        entero = necesita <= 1.4 * r
        r = max(r, necesita) if entero else r
        tanda, ocupado, alto = [], 0.0, 0.0
        while resto:
            w = ancho(resto[0], ocupado - math.pi / 2) / r
            if tanda and not entero and ocupado + w > 2 * math.pi:
                break
            tanda.append(ocupado + w / 2)
            ocupado += w
            alto = max(alto, caja(por_id[resto.pop(0)])[1])
        for a in tanda:  # repartidas por todo el corro
            ang = a * 2 * math.pi / ocupado - math.pi / 2
            sitios.append((r * ANCHO_CORRO * math.cos(ang), r * math.sin(ang)))
        r += alto + MARGEN
    return sitios


def _grupo(raiz: str, por_id: dict, hijos: dict, vecinos: dict, titulo, corros: list) -> dict:
    """Una categoría raíz: un racimo por cada (sub)categoría, empacados todos juntos y cada uno junto al de su madre."""
    racimos: list[dict] = []
    cola: list[tuple[str, int | None]] = [(raiz, None)]
    while cola:
        cat, madre = cola.pop(0)
        suyos = hijos.get(cat, [])
        notas = sorted((h for h in suyos if por_id[h]["type"] == "note"), key=titulo)
        pos = {cat: (0.0, 0.0)}
        pos.update(zip(notas, _corros(notas, por_id, 74.0)))
        corros.append(notas)
        _relajar(pos, por_id, {cat}, 200)
        racimos.append({"raiz": cat, "pos": pos, "radio": _radio(pos, por_id) + GAP_RACIMOS / 2, "madre": madre})
        aqui = len(racimos) - 1
        subs = [h for h in suyos if por_id[h]["type"] == "category"]
        cola += [(h, aqui) for h in sorted(subs, key=lambda h: (-len(hijos.get(h, [])), titulo(h)))]
    todo: dict[str, tuple[float, float]] = {}
    circulos = []
    for g, (cx, cy) in zip(racimos, _empacar(racimos, vecinos)):
        cx, cy = cx * COMPACTAR, cy * COMPACTAR
        todo.update({i: (x + cx, y + cy) for i, (x, y) in g["pos"].items()})
        circulos.append((cx, cy, g["radio"] * COMPACTAR))
    _relajar(todo, por_id, {raiz}, 200)
    return {"raiz": raiz, "pos": todo, "radio": _radio(todo, por_id), "circulos": circulos, "racimos": racimos}


def _radio(pos: dict, por_id: dict) -> float:
    return max(
        math.hypot(abs(x) + caja(por_id[i])[0] / 2, abs(y) + caja(por_id[i])[1] / 2) for i, (x, y) in pos.items()
    )


def _empacar(grupos: list[dict], vecinos: dict) -> list[tuple[float, float]]:
    """Centros de los círculos: el primero en (0, 0); cada uno de los demás, tocando a dos ya puestos, en el hueco libre
    más cercano al centro y a los grupos con los que comparte enlaces."""
    if not grupos:
        return []
    de = {i: k for k, g in enumerate(grupos) for i in g["pos"]}
    enlaces: dict[tuple[int, int], int] = defaultdict(int)
    for i, k in de.items():
        for j in vecinos.get(i, []):
            if j in de and de[j] != k:
                enlaces[(k, de[j])] += 1
    radios = [g["radio"] for g in grupos]
    centros = [(0.0, 0.0)]
    for k in range(1, len(grupos)):
        r = radios[k]
        candidatos = []
        for a, (ax, ay) in enumerate(centros):
            ra = radios[a] + r
            if k == 1 or a == 0:
                candidatos += [
                    (ax + ra * math.cos(t * math.pi / 12), ay + ra * math.sin(t * math.pi / 12)) for t in range(24)
                ]
            for b in range(a):
                bx, by = centros[b]
                rb, d = radios[b] + r, math.hypot(bx - ax, by - ay)
                if d == 0 or d > ra + rb or d < abs(ra - rb):
                    continue
                m = (ra * ra - rb * rb + d * d) / (2 * d)
                h = math.sqrt(max(0.0, ra * ra - m * m))
                ux, uy = (bx - ax) / d, (by - ay) / d
                candidatos += [
                    (ax + m * ux - h * uy, ay + m * uy + h * ux),
                    (ax + m * ux + h * uy, ay + m * uy - h * ux),
                ]
        suyos = [(j, n) for j in range(k) if (n := enlaces[(k, j)])]
        total = sum(n for _, n in suyos)
        mejor, coste = None, math.inf
        for x, y in candidatos:
            if any(math.hypot(x - cx, y - cy) < radios[j] + r - 0.01 for j, (cx, cy) in enumerate(centros)):
                continue
            # el alto cuenta algo más: la pantalla es apaisada
            c = math.hypot(x, 1.25 * y) + r
            madre = grupos[k].get("madre")
            if madre is not None:
                c += 0.9 * math.hypot(x - centros[madre][0], y - centros[madre][1])
            if total:
                c += 0.6 * sum(n * math.hypot(x - centros[j][0], y - centros[j][1]) for j, n in suyos) / total
            if c < coste - 1e-6:
                mejor, coste = (x, y), c
        centros.append(mejor or (max(cx + radios[j] for j, (cx, _) in enumerate(centros)) + r, 0.0))
    return centros


def _apretar(grupos: list[dict], centros: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Los grupos no son redondos: cada uno se arrima al centro mientras sus racimos no se acerquen demasiado a otros."""
    centros = list(centros)

    def cabe(k: int, x: float, y: float) -> bool:
        return all(
            math.hypot(x + ax - cx - bx, y + ay - cy - by) >= ra + rb + GAP_GRUPOS * 0.6
            for j, (cx, cy) in enumerate(centros)
            if j != k
            for bx, by, rb in grupos[j]["circulos"]
            for ax, ay, ra in grupos[k]["circulos"]
        )

    for _ in range(3):
        for k in sorted(range(1, len(grupos)), key=lambda k: math.hypot(*centros[k])):
            x, y = centros[k]
            while (d := math.hypot(x, y)) > 40:
                # derecho al centro o, si no puede, resbalando a un lado
                opciones = [
                    (x - 40 * math.cos(a), y - 40 * math.sin(a)) for a in (g + math.atan2(y, x) for g in (0, 0.9, -0.9))
                ]
                nuevo = next((o for o in opciones if math.hypot(*o) < d - 5 and cabe(k, *o)), None)
                if nuevo is None:
                    break
                x, y = nuevo
            centros[k] = (x, y)
    return centros


def _atraer(racimos: list[dict], vecinos: dict, pasos: int = 300) -> None:
    """Cada racimo es un círculo: se acerca a su madre, a los suyos y a aquellos con los que comparte enlaces, sin pisar a
    nadie. Empiezan encogidos, para poder cruzarse hasta dar con su sitio, y van cogiendo su tamaño. Cambia `x` e `y`."""
    n = len(racimos)
    de = {i: k for k, q in enumerate(racimos) for i in q["pos"]}
    cuenta: dict[tuple[int, int], int] = defaultdict(int)
    for i, k in de.items():
        for j in vecinos.get(i, []):
            if (m := de.get(j)) is not None and m > k:
                cuenta[(k, m)] += 1
    # Lo que tira un enlace depende de cuántas notas hay: diez enlaces entre dos temas pequeños los juntan mucho más
    tiran = [
        (a, b, min(0.16, 0.1 * c / math.sqrt(len(racimos[a]["pos"]) * len(racimos[b]["pos"]))))
        for (a, b), c in cuenta.items()
    ]
    tiran += [(q["madre"], k, 0.1) for k, q in enumerate(racimos) if q["madre"] is not None]
    grupos: dict[int, list[int]] = defaultdict(list)
    for k, q in enumerate(racimos):
        grupos[q["grupo"]].append(k)
    peso = [len(q["pos"]) for q in racimos]
    x, y = [q["x"] for q in racimos], [q["y"] for q in racimos]
    radio = [q["radio"] for q in racimos]
    for paso in range(pasos):
        calor = 1 - 0.7 * paso / pasos
        talla = min(1.0, 0.25 + paso / (0.75 * pasos))
        dx, dy = [0.0] * n, [0.0] * n
        for a, b, k in tiran:
            ex, ey = x[b] - x[a], y[b] - y[a]
            d = math.hypot(ex, ey) or 1.0
            f = max(0.0, d - talla * (radio[a] + radio[b])) / d * k * calor
            pa = peso[b] / (peso[a] + peso[b])
            dx[a] += ex * f * pa
            dy[a] += ey * f * pa
            dx[b] -= ex * f * (1 - pa)
            dy[b] -= ey * f * (1 - pa)
        for suyos in grupos.values():
            total = sum(peso[k] for k in suyos)
            gx, gy = sum(x[k] * peso[k] for k in suyos) / total, sum(y[k] * peso[k] for k in suyos) / total
            for k in suyos:  # los de una categoría, juntos; y todo hacia el centro, más a lo alto (pantalla apaisada)
                dx[k] += ((gx - x[k]) * 0.05 - gx * 0.02) * calor
                dy[k] += ((gy - y[k]) * 0.05 - gy * 0.032) * calor
        for k in range(n):
            x[k] += dx[k]
            y[k] += dy[k]
        for _ in range(1 if paso < pasos - 40 else 4):
            for a in range(n):
                for b in range(a + 1, n):
                    hueco = GAP_RACIMOS * 0.4 if racimos[a]["grupo"] == racimos[b]["grupo"] else GAP_GRUPOS
                    ex, ey, dist = x[b] - x[a], y[b] - y[a], talla * (radio[a] + radio[b] + hueco)
                    if abs(ex) >= dist or abs(ey) >= dist or (d := math.hypot(ex, ey) or 1.0) >= dist:
                        continue
                    f = (dist - d) / d * 0.5
                    pa = peso[b] / (peso[a] + peso[b])
                    x[a] -= ex * f * pa
                    y[a] -= ey * f * pa
                    x[b] += ex * f * (1 - pa)
                    y[b] += ey * f * (1 - pa)
    for q, qx, qy in zip(racimos, x, y):
        q["x"], q["y"] = qx, qy


def _acercar_enlazadas(pos: dict, corros: list[list[str]], vecinos: dict) -> None:
    """Dentro de cada corro, dos notas se cambian el sitio si así sus enlaces quedan más cortos."""

    def largo(i: str, p: tuple[float, float], otra: str) -> float:
        return sum(math.dist(p, pos[v]) for v in vecinos.get(i, []) if v != otra and v in pos)

    for _ in range(2):
        for notas in corros:
            con = [i for i in notas if vecinos.get(i)]
            if len(notas) > 120:
                continue
            for a in con:
                for b in notas:
                    if (
                        a != b
                        and largo(a, pos[b], b) + largo(b, pos[a], a) < largo(a, pos[a], b) + largo(b, pos[b], a) - 1
                    ):
                        pos[a], pos[b] = pos[b], pos[a]


def _relajar(pos: dict[str, tuple[float, float]], por_id: dict, inmoviles: set[str], max_pasadas: int = 80) -> None:
    """Separa cajas solapadas (rejilla espacial). Modifica `pos` en sitio."""
    ids = list(pos)
    medias = {i: tuple(c / 2 + MARGEN / 2 for c in caja(por_id[i])) for i in ids}
    celda = 200.0
    for _ in range(max_pasadas):
        rejilla: dict[tuple[int, int], list[str]] = defaultdict(list)
        for i in ids:
            x, y = pos[i]
            rejilla[(int(x // celda), int(y // celda))].append(i)
        movido = False
        visto = set()
        for (cx, cy), lista in rejilla.items():
            vecinos = [j for dx in (-1, 0, 1) for dy in (-1, 0, 1) for j in rejilla.get((cx + dx, cy + dy), [])]
            for i in lista:
                for j in vecinos:
                    if i >= j or (i, j) in visto:
                        continue
                    visto.add((i, j))
                    xi, yi = pos[i]
                    xj, yj = pos[j]
                    ox = medias[i][0] + medias[j][0] - abs(xi - xj)
                    oy = medias[i][1] + medias[j][1] - abs(yi - yj)
                    if ox <= 0 or oy <= 0:
                        continue
                    if i in inmoviles and j in inmoviles:
                        continue
                    movido = True
                    fi = 0.0 if i in inmoviles else (1.0 if j in inmoviles else 0.5)
                    fj = 1.0 - fi
                    if ox < oy:  # separar por el eje de menor solape
                        d = (1 if xi >= xj else -1) * (ox + 0.5)
                        pos[i] = (xi + d * fi, yi)
                        pos[j] = (xj - d * fj, yj)
                    else:
                        d = (1 if yi >= yj else -1) * (oy + 0.5)
                        pos[i] = (xi, yi + d * fi)
                        pos[j] = (xj, yj - d * fj)
        if not movido:
            return


def solapes(pos: dict[str, tuple[float, float]], por_id: dict) -> list[tuple[str, str]]:
    """Pares de cajas que se pisan (para tests y diagnóstico)."""
    out = []
    ids = list(pos)
    for a in range(len(ids)):
        wa, ha = caja(por_id[ids[a]])
        for b in range(a + 1, len(ids)):
            wb, hb = caja(por_id[ids[b]])
            if (
                abs(pos[ids[a]][0] - pos[ids[b]][0]) < (wa + wb) / 2
                and abs(pos[ids[a]][1] - pos[ids[b]][1]) < (ha + hb) / 2
            ):
                out.append((ids[a], ids[b]))
    return out

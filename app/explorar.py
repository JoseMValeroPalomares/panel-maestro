"""
«Explorar» el grafo (static/js/grafo-explorar.js): lo que se aprende de cómo están enlazadas las notas.

    GET /api/graph/explorar          resumen, historia, temas, puentes, centrales, entre áreas, otra categoría y por escribir
    GET /api/graph/viaje?a=&b=       el camino más corto entre dos notas, con la frase donde se enlaza cada paso
    GET /api/graph/viaje             lo mismo con dos notas al azar, lejanas y mejor si son de áreas distintas

Se cuenta cada pareja enlazada una vez, sin mirar el sentido. Fuera: índices y plantillas (enlazan con todo su área y
todos los caminos pasarían por ellos). El cálculo es puro y solo se rehace si cambia algún enlace o nota.
"""

import random
import re
import threading
from collections import Counter, defaultdict, deque
from datetime import date

from fastapi import APIRouter, HTTPException

from app import afinidad, enlaces, prefs
from app.autoenlace import _VER_TAMBIEN
from app.database import get_db
from app.notes_core import note_path, split_category_path

router = APIRouter(prefix="/api/graph")

HISTORIA = "grafo.historia"  # ui_prefs privada: [[día, notas, parejas, sueltas], …]
MAX_HISTORIA = 1500  # días: unos 45 kB, por debajo de prefs.MAX_BYTES
TEMA_MINIMO = 4  # notas
TEMAS = 10  # los colores de categoría que hay
FUERA_PARTE = 0.7  # parte de los enlaces que va a otra área para dudar de la categoría…
FUERA_ENLACES = 4  # …con al menos estos enlaces
MUESTRA = 400  # con más notas, los puentes se estiman saliendo solo desde estas
LEJOS = 4  # pasos mínimos de un viaje al azar

Grafo = dict[str, set[str]]


# ─────────────────────────────────────────────
# Cálculo (puro)
# ─────────────────────────────────────────────


def distancias(g: Grafo, desde: str) -> tuple[dict[str, int], dict[str, str]]:
    """Pasos hasta cada nota alcanzable y de cuál se viene. En orden alfabético: el camino es siempre el mismo."""
    d, previa, cola = {desde: 0}, {}, deque([desde])
    while cola:
        v = cola.popleft()
        for w in sorted(g[v]):
            if w not in d:
                d[w], previa[w] = d[v] + 1, v
                cola.append(w)
    return d, previa


def camino(g: Grafo, a: str, b: str) -> list[str]:
    """Las notas de `a` a `b`, las dos incluidas; vacío si no hay forma de llegar."""
    if a not in g or b not in g:
        return []
    d, previa = distancias(g, a)
    if b not in d:
        return []
    out = [b]
    while out[-1] != a:
        out.append(previa[out[-1]])
    return out[::-1]


def puentes(g: Grafo) -> tuple[dict[str, float], float]:
    """Qué parte de los caminos más cortos pasa por cada nota (Brandes) y los pasos que hay de media entre dos."""
    todas = sorted(i for i in g if g[i])
    fuentes = todas if len(todas) <= MUESTRA else todas[:: -(-len(todas) // MUESTRA)]
    pasa: dict[str, float] = defaultdict(float)
    pares = pasos = 0
    for s in fuentes:
        d, cuantos, orden, vienen = {s: 0}, Counter({s: 1}), [], defaultdict(list)
        cola = deque([s])
        while cola:
            v = cola.popleft()
            orden.append(v)
            for w in g[v]:
                if w not in d:
                    d[w] = d[v] + 1
                    cola.append(w)
                if d[w] == d[v] + 1:
                    cuantos[w] += cuantos[v]
                    vienen[w].append(v)
        pares += len(d) - 1
        pasos += sum(d.values())
        carga: dict[str, float] = defaultdict(float)
        for w in reversed(orden):
            for v in vienen[w]:
                carga[v] += cuantos[v] / cuantos[w] * (1 + carga[w])
            if w != s:
                pasa[w] += carga[w]
    return {i: p / pares for i, p in pasa.items()} if pares else {}, pasos / pares if pares else 0.0


def temas(g: Grafo) -> list[list[str]]:
    """Grupos de notas más enlazadas entre sí que con el resto (modularidad, método de Louvain), de más a menos notas."""
    peso: dict[str, dict[str, float]] = {i: dict.fromkeys(v, 1.0) for i, v in g.items() if v}
    miembros = {i: [i] for i in peso}
    total = sum(sum(v.values()) for v in peso.values())
    while peso:
        grupo = {i: i for i in peso}
        grado = {i: sum(v.values()) for i, v in peso.items()}
        suma = dict(grado)
        movido = False
        for _ in range(50):
            quieto = True
            for i in sorted(peso):
                de = grupo[i]
                suma[de] -= grado[i]
                hacia: dict[str, float] = defaultdict(float)
                for j, p in peso[i].items():
                    if j != i:
                        hacia[grupo[j]] += p
                mejor, gana = de, hacia.get(de, 0.0) - suma[de] * grado[i] / total
                for k in sorted(hacia):
                    v = hacia[k] - suma[k] * grado[i] / total
                    if v > gana + 1e-9:
                        mejor, gana = k, v
                suma[mejor] += grado[i]
                if mejor != de:
                    grupo[i], quieto, movido = mejor, False, True
            if quieto:
                break
        if not movido:
            break
        nuevo: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        juntos: dict[str, list[str]] = defaultdict(list)
        for i, v in peso.items():
            juntos[grupo[i]] += miembros[i]
            for j, p in v.items():
                nuevo[grupo[i]][grupo[j]] += p
        peso, miembros = {i: dict(v) for i, v in nuevo.items()}, dict(juntos)
    return sorted((sorted(m) for m in miembros.values()), key=lambda m: (-len(m), m))


def analizar(notas: dict[str, dict], g: Grafo, citas: dict[str, set[str]]) -> dict:
    """`notas`: id → {title, area, status}; `g`: vecinas de cada una; `citas`: quién la enlaza."""
    por_grado = sorted((i for i in g if g[i]), key=lambda i: (-len(g[i]), i))
    pasa, media = puentes(g)
    grupos = [m for m in temas(g) if len(m) >= TEMA_MINIMO][:TEMAS]
    entre: dict[tuple[str, str], list[list[str]]] = defaultdict(list)
    for a in sorted(g):
        for b in sorted(g[a]):
            x, y = notas[a]["area"], notas[b]["area"]
            if a < b and x != y:
                entre[(x, y) if x < y else (y, x)].append([a, b])
    otra = []
    for i in por_grado:
        area, n = Counter(notas[j]["area"] for j in sorted(g[i])).most_common(1)[0]
        if area != notas[i]["area"] and len(g[i]) >= FUERA_ENLACES and n / len(g[i]) >= FUERA_PARTE:
            otra.append({"id": i, "area": notas[i]["area"], "otra": area, "n": n, "total": len(g[i])})
    dentro = {i: k for k, m in enumerate(grupos) for i in m}

    def centrales_de(m: list[str], k: int) -> list[str]:
        return sorted(m, key=lambda i: (-sum(dentro.get(j) == k for j in g[i]), i))[:2]

    return {
        "resumen": {
            "notas": len(notas),
            "parejas": sum(len(v) for v in g.values()) // 2,
            "sueltas": sum(not g[i] for i in g),
            "pasos": round(media, 1),
        },
        "temas": [{"notas": m, "centrales": centrales_de(m, k)} for k, m in enumerate(grupos)],
        "puentes": [
            {"id": i, "parte": round(p, 3), "enlaces": len(g[i]), "areas": sorted({notas[j]["area"] for j in g[i]})}
            for i, p in sorted(pasa.items(), key=lambda x: (-x[1], x[0]))[:6]
            if p >= 0.02
        ],
        "centrales": [{"id": i, "enlaces": len(g[i])} for i in por_grado[:6]],
        "areas": [
            {"a": k[0], "b": k[1], "parejas": v} for k, v in sorted(entre.items(), key=lambda x: (-len(x[1]), x[0]))
        ],
        "otra_categoria": otra[:8],
        "escribir": [
            {"id": i, "citan": sorted(citas[i])}
            for i in sorted(citas, key=lambda i: (-len(citas[i]), i))
            if notas[i]["status"] == "por-escribir"
        ][:15],
    }


# ─────────────────────────────────────────────
# Con los datos del panel
# ─────────────────────────────────────────────

_cache: tuple[tuple, dict] | None = None
_candado = threading.Lock()


def _red(conn) -> tuple[dict[str, dict], Grafo, dict[str, set[str]]]:
    notas = {}
    for r in conn.execute("SELECT id, title, category, status FROM notes WHERE status <> 'indice' ORDER BY id"):
        area = split_category_path(r["category"])[0].strip()
        if area != "Plantillas":
            notas[r["id"]] = {"title": r["title"] or r["id"], "area": area, "status": r["status"]}
    g: Grafo = {i: set() for i in notas}
    citas: dict[str, set[str]] = defaultdict(set)
    for a in enlaces.aristas(conn):
        s, t = a["source"], a["target"]
        if s in g and t in g:
            g[s].add(t)
            g[t].add(s)
            citas[t].add(s)
    return notas, g, dict(citas)


def _analisis() -> dict:
    global _cache
    with _candado, get_db() as conn:
        notas, g, citas = _red(conn)
        firma = (
            tuple((i, *n.values()) for i, n in notas.items()),
            frozenset((s, t) for t, quienes in citas.items() for s in quienes),
        )
        if _cache is None or _cache[0] != firma:
            _cache = (firma, analizar(notas, g, citas))
        return _cache[1]


def apuntar_dia() -> list[list]:
    """Guarda cómo está hoy el grafo (la última lectura del día manda): las notas no llevan fecha de creación, así que
    es la única forma de ver cómo crece. Lo llama el planificador cada hora y la propia ventana."""
    r = _analisis()["resumen"]
    hoy = [date.today().isoformat(), r["notas"], r["parejas"], r["sueltas"]]
    historia = prefs.get(HISTORIA, []) or []
    if historia and historia[-1] == hoy:
        return historia
    historia = [*(d for d in historia if d[0] != hoy[0]), hoy][-MAX_HISTORIA:]
    prefs.put(HISTORIA, historia, private=True)
    return historia


def _limpio(texto: str) -> str:
    texto = enlaces.WIKI_RE.sub(lambda m: enlaces.visible(m.group(1)), texto)
    return re.sub(r"\*\*|__|~~|`|^[ \t]*(?:[-*+]|\d+\.|>+|#{1,6})[ \t]+", "", texto)


def frase(texto: str, destino: str, busca, margen: int = 90) -> list[str] | None:
    """[antes, enlace, después] de la primera vez que el texto enlaza `destino` en una frase; None si solo lo hace en
    «Ver también» o en una tabla."""
    visto = enlaces.sin_codigo(texto)
    ver = _VER_TAMBIEN.search(visto)
    for m in enlaces.WIKI_RE.finditer(visto, 0, ver.start() if ver else len(visto)):
        if busca(m.group(1)) != destino:
            continue
        ini, fin = texto.rfind("\n", 0, m.start()) + 1, texto.find("\n", m.end())
        if texto[ini : m.start()].lstrip().startswith("|"):
            continue
        antes, despues = _limpio(texto[ini : m.start()]), _limpio(texto[m.end() : fin if fin >= 0 else len(texto)])
        if len(antes) > margen:
            antes = "…" + antes[-margen:].split(" ", 1)[-1]
        if len(despues) > margen:
            despues = despues[:margen].rsplit(" ", 1)[0] + "…"
        return [antes, enlaces.visible(m.group(1)), despues]
    return None


# ─────────────────────────────────────────────
# Rutas
# ─────────────────────────────────────────────


@router.get("/explorar")
def api_explorar():
    return {**_analisis(), "historia": apuntar_dia()}


def _al_azar(notas: dict[str, dict], g: Grafo) -> tuple[str, str]:
    con = [i for i in g if g[i]]
    if len(con) < 2:
        raise HTTPException(status_code=409, detail="Todavía no hay dos notas enlazadas entre las que viajar")
    a = random.choice(con)
    d = {i: k for i, k in distancias(g, a)[0].items() if k}
    lejos = [i for i, k in d.items() if k >= LEJOS] or [i for i, k in d.items() if k == max(d.values())]
    return a, random.choice([i for i in lejos if notas[i]["area"] != notas[a]["area"]] or lejos)


@router.get("/viaje")
def api_viaje(a: str | None = None, b: str | None = None):
    """`pasos`: cada nota y, salvo en la última, la frase que lleva a la siguiente, en cuál de las dos está escrita y
    qué palabras comparten (lo que se enseña si solo se enlazan en «Ver también»)."""
    with get_db() as conn:
        notas, g, citas = _red(conn)
        if a is None or b is None:
            a, b = _al_azar(notas, g)
        note_path(a)
        note_path(b)
        if a not in g or b not in g:
            raise HTTPException(status_code=404, detail="Esa nota no está en el grafo (los índices no cuentan)")
        ruta = camino(g, a, b)
        busca = enlaces.resolutor(conn)
        textos = {
            r["id"]: r["content"] or ""
            for r in conn.execute(
                f"SELECT id, content FROM notes WHERE encrypted = 0 AND id IN ({','.join('?' * len(ruta))})", ruta
            )
        }
        comunes = {(x, y): motivos for _, x, y, motivos in afinidad.parecidas(conn)}
    pasos = []
    for i, nota in enumerate(ruta):
        paso: dict = {"id": nota}
        if i + 1 < len(ruta):
            sig = ruta[i + 1]
            sentidos = [(x, y) for x, y in ((nota, sig), (sig, nota)) if x in citas.get(y, ())]
            dichas = [(x, f) for x, y in sentidos if (f := frase(textos.get(x, ""), y, busca))]
            paso["en"], paso["frase"] = dichas[0] if dichas else (sentidos[0][0], None)
            paso["motivos"] = comunes.get(afinidad.pareja(nota, sig), [])
        pasos.append(paso)
    return {"a": a, "b": b, "pasos": pasos}

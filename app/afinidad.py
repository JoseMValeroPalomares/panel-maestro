"""
Conexiones ocultas: parejas de notas que hablan de lo mismo y todavía no se enlazan, con las palabras que lo delatan.
Es el panel «Descubrir» del grafo (static/js/grafo-descubrir.js).

    GET  /api/graph/ocultas              {parejas: [{a, b, puntos, nivel, motivos, otra_area, suelta}], descartadas: [{a, b}]}
    POST /api/graph/ocultas/enlazar      {a, b} → enlaza las dos en una sola nota; se deshace con /api/enlaces/deshacer
    POST /api/graph/ocultas/descartar    {a, b, quitar?}: «no me la vuelvas a proponer»

Se diferencia de los enlaces sugeridos (app/autoenlace.py) en que no hace falta que una nota nombre a la otra: se compara
el vocabulario de su prosa (TF-IDF y coseno), sin fórmulas, código, webs, tablas ni flashcards. Cada nota sale como
mucho en POR_NOTA parejas, las mejores. Medido con las notas reales (2026-12-22): la mitad de las parejas que ya están
enlazadas pasa de 0,14, y de ahí salen los niveles.

Nunca enlaza por su cuenta. Fuera: notas cifradas, índices, plantillas y vacías. Aquí no interviene ninguna IA.
"""

import math
import re
import threading
from collections import Counter, defaultdict

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app import autoenlace, enlaces, prefs
from app.autoenlace import Nota
from app.database import get_db
from app.notes_core import note_path

router = APIRouter(prefix="/api/graph/ocultas")

DESCARTES = "grafo.descartes"  # ui_prefs privada: [[id, id], …], cada pareja en orden alfabético
MINIMO = 0.12
NIVELES = ((0.18, "alto"), (0.14, "medio"), (0.0, "bajo"))
POR_NOTA = 3
COMUNES = 4  # palabras en común: con menos, dos notas cortas se parecen por casualidad
MUY_VISTA = 0.25  # una palabra que sale en más de esta parte de las notas no dice de qué tratan
MOTIVOS = 4
MAX_DESCARTES = 700  # caben de sobra en una preferencia (prefs.MAX_BYTES); se olvidan las más viejas

_VER_TAMBIEN_RE = re.compile(r"^[ \t]*#{1,6}[ \t]*(?:ver tambi[eé]n|notas relacionadas)\b[^\n]*$", re.I | re.M)
_TITULO_RE = re.compile(r"^[ \t]*#{1,6}[ \t]", re.M)

Pareja = tuple[str, str]


def pareja(a: str, b: str) -> Pareja:
    return (a, b) if a < b else (b, a)


# ─────────────────────────────────────────────
# Cálculo (puro)
# ─────────────────────────────────────────────


def _cuentan(raices) -> list[str]:
    return [w for w in raices if len(w) > 2 and not w.isdigit()]


def parecidos(notas: list[Nota]) -> list[tuple[float, str, str, list[str]]]:
    """(parecido, a, b, motivos) de cada pareja que llega al MINIMO, de más a menos. Enlazadas también."""
    llenas = [n for n in notas if not n.vacia]
    formas: dict[str, Counter] = defaultdict(Counter)  # raíz → cómo está escrita en las notas
    veces: dict[str, Counter] = {}
    for n in llenas:
        for ini, fin, w in n.palabras:
            formas[w][n.contenido[ini:fin].lower()] += 1
        for m in enlaces.PALABRA_RE.finditer(n.titulo):
            formas[enlaces.raiz(enlaces.plegar(m.group()))][m.group().lower()] += 1
        veces[n.id] = Counter(_cuentan([*(p[2] for p in n.palabras), *enlaces.raices(n.titulo)]))
    en = Counter(w for v in veces.values() for w in v)
    tope = max(2, len(llenas) * MUY_VISTA)
    # Índice invertido: solo se cruzan las notas que comparten alguna palabra
    con: dict[str, list[tuple[str, float]]] = defaultdict(list)
    for n in llenas:
        # La palabra que solo sale en una nota no la une con nadie, y contarla castigaría a las notas largas
        pesos = {
            w: (1 + math.log(k)) * math.log((len(llenas) + 1) / en[w])
            for w, k in veces[n.id].items()
            if 1 < en[w] <= tope
        }
        norma = math.sqrt(sum(p * p for p in pesos.values()))
        for w, p in pesos.items():
            con[w].append((n.id, p / norma))
    suma: dict[Pareja, float] = defaultdict(float)
    aporta: dict[Pareja, list[tuple[float, str]]] = defaultdict(list)
    for w, lista in con.items():
        for i, (a, pa) in enumerate(lista):
            for b, pb in lista[i + 1 :]:
                k = pareja(a, b)
                suma[k] += pa * pb
                aporta[k].append((pa * pb, w))
    out = []
    for k, puntos in suma.items():
        if puntos >= MINIMO and len(aporta[k]) >= COMUNES:
            mejores = sorted(aporta[k], key=lambda x: (-x[0], x[1]))[:MOTIVOS]
            out.append((puntos, *k, [_escrita(formas[w]) for _, w in mejores]))
    out.sort(key=lambda p: (-p[0], p[1], p[2]))
    return out


def _escrita(formas: Counter) -> str:
    """La forma que más se usa; a igualdad, la más corta (el singular)."""
    return min(formas, key=lambda f: (-formas[f], len(f), f))


def _nivel(puntos: float) -> str:
    return next(nombre for minimo, nombre in NIVELES if puntos >= minimo)


# ─────────────────────────────────────────────
# Con los datos del panel
# ─────────────────────────────────────────────

_cache: tuple[tuple, list] | None = None
_candado = threading.Lock()


def parecidas(conn) -> list[tuple[float, str, str, list[str]]]:
    """Los parecidos, que solo se rehacen si cambia alguna nota (medio segundo con 150)."""
    global _cache
    with _candado:
        firma = autoenlace.firma_notas(conn)
        if _cache is None or _cache[0] != firma:
            _cache = (firma, parecidos(autoenlace._cargar(conn)[0]))
        return _cache[1]


def _descartes() -> list[Pareja]:
    return [pareja(*p) for p in prefs.get(DESCARTES, []) or []]


def ocultas() -> list[dict]:
    fuera = set(_descartes())
    with get_db() as conn:
        areas = {
            r["id"]: autoenlace.split_category_path(r["category"])[0].strip().lower()
            for r in conn.execute("SELECT id, category FROM notes WHERE status <> 'indice'")
        }
        enlazadas = {pareja(a["source"], a["target"]) for a in enlaces.aristas(conn)}
        todas = parecidas(conn)
    grado = Counter(i for p in enlazadas if p[0] in areas and p[1] in areas for i in p)
    salen: Counter = Counter()
    out = []
    for puntos, a, b, motivos in todas:
        if (a, b) in fuera or (a, b) in enlazadas or salen[a] >= POR_NOTA or salen[b] >= POR_NOTA:
            continue
        salen.update((a, b))
        a, b = sorted((a, b), key=lambda i: (grado[i], i))  # el enlace se escribe en `a`: la menos conectada
        out.append(
            {
                "a": a,
                "b": b,
                "puntos": round(puntos, 3),
                "nivel": _nivel(puntos),
                "motivos": motivos,
                "otra_area": areas[a] != areas[b],
                "suelta": not grado[a],
            }
        )
    return out


# ─────────────────────────────────────────────
# Enlazar en el texto
# ─────────────────────────────────────────────


def _enlace_a(destino: str, titulo: str, busca) -> str:
    if not re.search(r"[\[\]|\n]", titulo) and busca(titulo) == destino:
        return f"[[{titulo}]]"
    return f"[[{destino}|{re.sub(r'[\[\]|]', '', titulo)}]]"


def en_ver_tambien(texto: str, enlace: str) -> str:
    """El texto con el enlace al final de «## Ver también», como lo escriben las notas («[[A]] · [[B]]», o en lista si
    así están los demás). Sin esa sección, se crea al final."""
    visto = enlaces.sin_codigo(texto)
    m = _VER_TAMBIEN_RE.search(visto)
    if not m:
        antes = texto.rstrip()
        return f"{antes}\n\n## Ver también\n\n{enlace}\n" if antes else f"## Ver también\n\n{enlace}\n"
    sig = _TITULO_RE.search(visto, m.end())
    fin = sig.start() if sig else len(texto)
    lineas = [x for x in re.finditer(r"[^\n]+", texto[m.end() : fin]) if "[[" in x.group() and ">>" not in x.group()]
    if not lineas:
        return f"{texto[: m.end()]}\n\n{enlace}\n\n{texto[m.end() :].lstrip()}".rstrip("\n") + "\n"
    ultima = lineas[-1]
    corte = m.end() + ultima.start() + len(ultima.group().rstrip())
    vineta = re.match(r"[ \t]*[-*+][ \t]+", ultima.group())
    return f"{texto[:corte]}{chr(10) + vineta.group() if vineta else ' · '}{enlace}{texto[corte:]}"


def _enlazar(nota_id: str, destino: str, conn) -> tuple[str, list[str]]:
    """Enlaza la mención si la hay; si no, lo añade a «Ver también». Vacío si ya está o no se puede."""
    texto, hechos = autoenlace.enlazar(nota_id, [destino], conn)
    if hechos:
        return texto, hechos
    notas, busca = autoenlace._cargar(conn)
    por_id = {n.id: n for n in notas}
    a, b = por_id.get(nota_id), por_id.get(destino)
    if a is None or b is None or destino in a.enlaza:
        return texto, []
    nuevo = en_ver_tambien(a.contenido, _enlace_a(destino, b.titulo, busca))
    # Con un bloque de código sin cerrar, el enlace quedaría dentro y no valdría
    return (nuevo, [destino]) if destino in {busca(e) for e in enlaces.enlaces(nuevo)} else (texto, [])


# ─────────────────────────────────────────────
# Rutas
# ─────────────────────────────────────────────


class ParejaIn(BaseModel):
    a: str = Field(max_length=200)
    b: str = Field(max_length=200)


class DescartarIn(ParejaIn):
    quitar: bool = False


def _validar(data: ParejaIn) -> None:
    note_path(data.a)
    note_path(data.b)
    if data.a == data.b:
        raise HTTPException(status_code=422, detail="Son la misma nota")


@router.get("")
def api_ocultas():
    with get_db() as conn:
        ids = {r["id"] for r in conn.execute("SELECT id FROM notes")}
    quitadas = [{"a": a, "b": b} for a, b in reversed(_descartes()) if a in ids and b in ids]
    return {"parejas": ocultas(), "descartadas": quitadas}


@router.post("/enlazar")
def api_enlazar(data: ParejaIn):
    """En la nota que ya nombra a la otra, enlazando esa mención; si ninguna la nombra, en el «Ver también» de `a`."""
    _validar(data)
    with get_db() as conn:
        if pareja(data.a, data.b) in {pareja(x["source"], x["target"]) for x in enlaces.aristas(conn)}:
            raise HTTPException(status_code=409, detail="Esas dos notas ya están enlazadas")
        al_reves = not autoenlace.enlazar(data.a, [data.b], conn)[1] and autoenlace.enlazar(data.b, [data.a], conn)[1]
    origen, destino = (data.b, data.a) if al_reves else (data.a, data.b)
    r = autoenlace.escribir_enlaces({origen: [destino]}, lambda nid, destinos, conn: _enlazar(nid, destinos[0], conn))
    if r is None:
        raise HTTPException(status_code=409, detail="No se han podido enlazar: alguna ha cambiado o ya no está")
    return {"status": "success", "nota": origen, "token": r["token"]}


@router.post("/descartar")
def api_descartar(data: DescartarIn):
    _validar(data)
    k = pareja(data.a, data.b)
    lista = [p for p in _descartes() if p != k]
    if not data.quitar:
        lista.append(k)
    prefs.put(DESCARTES, lista[-MAX_DESCARTES:], private=True)
    return {"status": "success"}

"""
Enlaces entre notas: `[[Título]]` y `[[Título|texto que se ve]]`. Una sola regla para todo el panel (grafo, «Enlazan
aquí», enlaces sugeridos, validador de la IA) y la MISMA en el front: static/js/enlaces.js. Los casos de
tests/fixtures/enlaces.json se prueban contra las dos; si cambias una, cambia la otra.

Un enlace encuentra su nota, por este orden:
  1. por su id o su título, sin mirar mayúsculas, tildes ni signos («[[potencial de accion]]»);
  2. por la `clave`: además sin artículo delante y sin plural («[[neurotransmisor]]» → «Neurotransmisores»);
  3. por el nombre corto del título: lo que va antes de «:» o «(», cada parte de «A/B» y sin «¿Qué es…?».
En 2 y 3, si dos notas comparten la clave no se elige ninguna: adivinar sería peor que dejarlo sin enlazar.

Funciones puras: sin BD ni disco (salvo `resolutor`, que lee id y título de las notas).
"""

import re
import unicodedata
from collections.abc import Iterable
from functools import lru_cache

# [[tarea:N]] / [[idea:N]] enlazan elementos de la lista, no notas (app/links.py)
ITEM_RE = re.compile(r"(?:tarea|idea|rutina|item):\d+")
WIKI_RE = re.compile(r"\[\[(.+?)\]\]")
_CODIGO_RE = re.compile(r"^[ \t]*(```|~~~)[^\n]*\n.*?(?:^[ \t]*\1[ \t]*$|\Z)|`[^`\n]+`", re.S | re.M)
PALABRA_RE = re.compile(r"[^\W_]+")
_ARTICULOS = frozenset({"el", "la", "los", "las", "un", "una", "unos", "unas"})
_QUE_ES_RE = re.compile(r"^\W*qu[eé]\s+(?:es|son)\s+(?:realmente\s+)?", re.I)


def sin_codigo(texto: str) -> str:
    """El texto con bloques de código, simulaciones y `código` en blanco, conservando las posiciones: `[[1, 2], [3]]`
    dentro de una simulación es una matriz, no un enlace."""
    return _CODIGO_RE.sub(lambda m: re.sub(r"[^\n]", " ", m.group(0)), texto)


def plegar(texto: str) -> str:
    """Minúsculas y sin tildes."""
    t = unicodedata.normalize("NFD", texto.lower())
    return "".join(c for c in t if unicodedata.category(c) != "Mn")


def raiz(palabra: str) -> str:
    """La palabra (ya plegada) sin su plural: «neurotransmisores» = «neurotransmisor», «luces» = «luz»."""
    w = palabra
    if len(w) <= 3 or any(c.isdigit() for c in w) or w.endswith(("is", "us", "ss")):
        return w  # «sinapsis», «virus»: iguales en singular
    if w.endswith("ces"):
        w = w[:-3] + "z"
    elif w.endswith("s"):
        w = w[:-1]
    return w[:-1] if len(w) > 3 and w.endswith("e") else w


# `plano` y `clave` solo se calculan de títulos, ids y enlaces, y casi siempre de los mismos: el resolutor se rehace en
# cada lectura con todas las notas. Se recuerdan (son funciones puras); los textos enteros van por `raices`, sin caché.
@lru_cache(maxsize=8192)
def plano(texto: str) -> str:
    return "-".join(PALABRA_RE.findall(plegar(texto)))


def raices(texto: str) -> list[str]:
    palabras = PALABRA_RE.findall(plegar(texto))
    if len(palabras) > 1 and palabras[0] in _ARTICULOS:
        palabras = palabras[1:]
    return [raiz(p) for p in palabras]


@lru_cache(maxsize=8192)
def clave(texto: str) -> str:
    return "-".join(raices(texto))


def nombres_cortos(titulo: str) -> list[str]:
    """Otras formas de llamar a la nota: «LUCA (último ancestro…)» → «LUCA»; «VIH/SIDA» → «VIH» y «SIDA»."""
    corto = re.split(r"[:(]", titulo, maxsplit=1)[0].strip()
    partes = [corto, *(p.strip() for p in corto.split("/"))] if "/" in corto else [corto]
    partes += [_QUE_ES_RE.sub("", p) for p in partes]
    claro = clave(titulo)
    out: list[str] = []
    for p in partes:
        p = p.strip(" ¿?¡!.")
        if len(p) >= 3 and clave(p) != claro and p not in out:
            out.append(p)
    return out


def destino(enlace: str) -> str:
    """«Título|texto» → «Título»."""
    return enlace.split("|", 1)[0].strip()


def visible(enlace: str) -> str:
    """Lo que se lee: el texto propio si lo lleva; si no, el título."""
    partes = enlace.split("|", 1)
    return (partes[1].strip() if len(partes) == 2 else "") or partes[0].strip()


class Resolutor:
    def __init__(self, notas: Iterable[tuple[str, str]]):
        self.ids: set[str] = set()
        self._plano: dict[str, str] = {}
        self._clave: dict[str, str | None] = {}
        self._corta: dict[str, str | None] = {}
        pares = [(i, t or i) for i, t in notas]
        for nota_id, titulo in pares:
            self.ids.add(nota_id)
            self._plano.setdefault(plano(titulo), nota_id)
        for nota_id, titulo in pares:  # el título manda sobre el id: un id viejo no le quita el enlace a otra nota
            self._plano.setdefault(plano(nota_id), nota_id)
            self._anota(self._clave, clave(titulo), nota_id)
            for n in nombres_cortos(titulo):
                self._anota(self._corta, clave(n), nota_id)

    @staticmethod
    def _anota(mapa: dict[str, str | None], k: str, nota_id: str) -> None:
        if k:
            mapa[k] = nota_id if mapa.get(k, nota_id) == nota_id else None  # compartida por dos notas: ninguna

    def __call__(self, enlace: str) -> str | None:
        texto = destino(enlace)
        if texto in self.ids:
            return texto
        if (p := self._plano.get(plano(texto))) is not None:
            return p
        k = clave(texto)
        return self._clave[k] if k in self._clave else self._corta.get(k)


def resolutor(conn) -> Resolutor:
    return Resolutor((r["id"], r["title"]) for r in conn.execute("SELECT id, title FROM notes ORDER BY id"))


def enlaces(texto: str) -> list[str]:
    """Lo que hay dentro de cada `[[…]]` a una nota, en orden y sin los que van en código."""
    return [m for m in WIKI_RE.findall(sin_codigo(texto)) if not ITEM_RE.fullmatch(m.strip())]


def slug_enlace(enlace: str) -> str:
    return destino(enlace).lower().replace(" ", "-").replace("/", "-")


def guardar_enlaces(conn, note_id: str, texto: str | None) -> None:
    """Rehace los enlaces automáticos de la nota en graph_edges (None = cifrada: ninguno). El que aún no tiene nota se
    guarda con su slug: `aristas` lo resuelve al leer, así que crear la nota después basta para que se una."""
    conn.execute("DELETE FROM graph_edges WHERE source=? AND type='auto'", (note_id,))
    if texto is None:
        return
    busca = resolutor(conn)
    for e in enlaces(texto):
        t = busca(e) or slug_enlace(e)
        if t != note_id:
            conn.execute("INSERT OR IGNORE INTO graph_edges (source, target, type) VALUES (?, ?, 'auto')", (note_id, t))


def rehacer_enlaces(conn) -> int:
    """Al arrancar: pone al día los enlaces de las notas que no cuadran con su texto (una importación o una versión
    anterior del panel pudo dejarlos atrás) y dice cuántas eran. Los índices no: enlazan con todo su área y en el grafo
    solo repetirían la categoría."""
    busca = resolutor(conn)
    hay: dict[str, set[str]] = {}
    autos: dict[str, set[str]] = {}
    for r in conn.execute("SELECT source, target, type FROM graph_edges"):
        hay.setdefault(r["source"], set()).add(r["target"])
        if r["type"] == "auto":
            autos.setdefault(r["source"], set()).add(r["target"])
    n = 0
    for r in conn.execute("SELECT id, content, encrypted FROM notes WHERE status <> 'indice'").fetchall():
        texto = None if r["encrypted"] else r["content"] or ""
        quiere = {busca(e) or slug_enlace(e) for e in enlaces(texto or "")} - {r["id"]}
        if quiere - hay.get(r["id"], set()) or autos.get(r["id"], set()) - quiere:
            guardar_enlaces(conn, r["id"], texto)
            n += 1
    return n


def aristas(conn) -> list[dict]:
    """Enlaces entre notas que existen, con el destino ya resuelto y sin repetir."""
    busca = resolutor(conn)
    out, vistas = [], set()
    for r in conn.execute("SELECT id, source, target, type FROM graph_edges ORDER BY type = 'auto', id"):
        t = busca(r["target"])
        if r["source"] not in busca.ids or t is None or t == r["source"] or (r["source"], t) in vistas:
            continue
        vistas.add((r["source"], t))
        out.append({"id": r["id"], "source": r["source"], "target": t, "type": r["type"], "crudo": r["target"]})
    return out

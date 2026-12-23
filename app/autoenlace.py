"""
Enlaces sugeridos: menciones de una nota en el texto de otra que todavía no son un enlace, y solo las que aportan.

    GET  /api/enlaces/sugeridos                 todas las notas: [{id, title, sugerencias}] (solo las recomendadas)
    GET  /api/notes/{id}/enlaces-sugeridos      esta nota: lo que podría enlazar y quién la menciona sin enlazarla
    POST /api/enlaces/aplicar                   {pares: [{note_id, target}]} → enlaza la PRIMERA mención de cada una
    POST /api/enlaces/deshacer                  {token}: devuelve esas notas a como estaban (si no han cambiado después)
    POST /api/enlaces/descartar                 {note_id | null, target, quitar?}: «aquí no» / «nunca propongas esta nota»

Nunca enlaza por su cuenta: propone y tú aceptas. Para no llenar las notas de enlaces, una mención solo se RECOMIENDA si:
  - las dos notas hablan de lo mismo (`afinidad`: vocabulario en común —TF-IDF, sin contar el propio nombre—, rama de
    la categoría y notas que ambas enlazan). Una palabra corriente que tiene nota en otro tema («agua» en una de
    física de partículas, «concentración» de iones y la de atención) se queda fuera;
  - el nombre es concreto: cuanto más sale en todas tus notas («energía», «tiempo»), más afinidad se le pide;
  - la nota mencionada tiene algo escrito;
  - cabe: como mucho `MAX_NUEVOS` por nota, y menos si es corta o ya tiene bastantes enlaces (`cupo`).
Lo demás se ve en «Otras menciones» de cada nota, sin marcar.

No se miran (ni se tocan) títulos, código, simulaciones, fórmulas, tablas, casillas, flashcards, «Ver también» ni lo que ya
es un enlace. Fuera: notas cifradas, índices y plantillas. Los textos no salen del equipo: aquí no interviene ninguna IA.
"""

import math
import os
import re
import threading
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field

import frontmatter
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app import enlaces, prefs, search, versions
from app.database import get_db
from app.notes import _save_lock, note_version
from app.notes_core import cuerpo_vacio, note_path, split_category_path
from core.files import atomic_write

router = APIRouter(prefix="/api")

DESCARTES = "enlaces.descartados"  # ui_prefs: ["nota>destino", "*>destino"]
UMBRAL = 0.325  # puntuación mínima para recomendar (afinada con notas reales; casos en tests/test_autoenlace.py)
MAX_NUEVOS = 5
PALABRAS_POR_ENLACE = 60  # contando los que ya hay: una nota de 300 palabras admite 5
RAMA = (0.0, 0.3, 0.45)  # afinidad por niveles de categoría en común
MAX_DESHACER = 20

_MARCA = re.compile(
    r"\$\$[\s\S]+?\$\$"  # fórmulas
    r"|\$[^\$\n]+?\$"
    r"|\{\{[a-z]+:[\s\S]+?\}\}"  # anotaciones
    r"|\[\[.+?\]\]"
    r"|!?\[[^\]\n]*\]\([^)\n]*\)"
    r"|<!--[\s\S]*?-->"
    r"|<[^>\n]+>"
    r"|https?://\S+"
    r"|^[ \t]*#{1,6}[ \t][^\n]*$"
    r"|^[ \t]*\|[^\n]*$"
    r"|^[^\n]*>>[^\n]*$"
    r"|^[ \t]*[-*+] \[[ xX]\][^\n]*$",
    re.M,
)
_VER_TAMBIEN = re.compile(r"^[ \t]*#{1,6}[ \t]*(?:ver tambi[eé]n|notas relacionadas|enlaces|fuentes)\b", re.I | re.M)


def prosa(texto: str) -> str:
    """El texto con todo lo que no es prosa en blanco y las mismas posiciones: lo que se encuentra aquí se puede
    cambiar en el original por su índice."""
    blanco = lambda m: re.sub(r"[^\n]", " ", m.group(0))  # noqa: E731
    t = _MARCA.sub(blanco, enlaces.sin_codigo(texto))
    m = _VER_TAMBIEN.search(enlaces.sin_codigo(texto))
    return t if not m else t[: m.start()] + re.sub(r"[^\n]", " ", t[m.start() :])


# ─────────────────────────────────────────────
# Análisis
# ─────────────────────────────────────────────


@dataclass
class Nota:
    id: str
    titulo: str
    categoria: str
    contenido: str
    rama: list[str]
    vacia: bool
    palabras: list[tuple[int, int, str]] = field(default_factory=list)  # (inicio, fin, raíz) de su prosa
    enlaza: set[str] = field(default_factory=set)
    pesos: dict[str, float] = field(default_factory=dict)  # TF-IDF


def _excluida(n) -> bool:
    return bool(n["encrypted"]) or n["status"] == "indice" or split_category_path(n["category"])[0] == "Plantillas"


def _claves(notas: list[Nota]) -> dict[tuple[str, ...], str]:
    """Nombre de cada nota (raíces) → su id. Sin los que comparten dos notas ni los nombres cortos de una palabra que
    también están en otro título («Relatividad» con «Relatividad especial»): no se sabe a cuál se refiere."""
    en_titulos = Counter(w for n in notas for w in set(enlaces.raices(n.titulo)))
    mapa: dict[tuple[str, ...], set[str]] = defaultdict(set)
    for n in notas:
        entero = tuple(enlaces.raices(n.titulo))
        mapa[entero].add(n.id)
        for corto in enlaces.nombres_cortos(n.titulo):
            k = tuple(enlaces.raices(corto))
            if len(k) > 1 or (k and en_titulos[k[0]] == 1):
                mapa[k].add(n.id)
    return {k: next(iter(v)) for k, v in mapa.items() if len(v) == 1 and len("".join(k)) >= 3}


def _menciones(n: Nota, claves: dict[tuple[str, ...], str]) -> dict[str, list[tuple[int, int, int]]]:
    """Destino → sus menciones en la prosa de `n`: (inicio, fin, palabras). Gana siempre el nombre más largo."""
    if not claves:
        return {}
    raices = [p[2] for p in n.palabras]
    largo = max(len(k) for k in claves)
    out: dict[str, list[tuple[int, int, int]]] = defaultdict(list)
    i = 0
    while i < len(raices):
        for l in range(min(largo, len(raices) - i), 0, -1):
            t = claves.get(tuple(raices[i : i + l]))
            ini, fin = n.palabras[i][0], n.palabras[i + l - 1][1]
            if t and "\n\n" not in n.contenido[ini:fin]:  # un nombre no salta de párrafo
                if t != n.id:
                    out[t].append((ini, fin, l))
                i += l - 1
                break
        i += 1
    return out


def _cargar(conn) -> tuple[list[Nota], enlaces.Resolutor]:
    busca = enlaces.resolutor(conn)
    notas = []
    for r in conn.execute("SELECT id, title, category, status, content, encrypted FROM notes ORDER BY id"):
        if _excluida(r):
            continue
        texto = r["content"] or ""
        n = Nota(
            r["id"],
            r["title"] or r["id"],
            r["category"] or "",
            texto,
            [p.lower() for p in split_category_path(r["category"])],
            cuerpo_vacio(texto),
        )
        n.palabras = [
            (m.start(), m.end(), enlaces.raiz(enlaces.plegar(m.group())))
            for m in enlaces.PALABRA_RE.finditer(prosa(texto))
        ]
        n.enlaza = {t for e in enlaces.enlaces(texto) if (t := busca(e))}
        notas.append(n)
    return notas, busca


def _pesar(notas: list[Nota]) -> None:
    frecuencias = []
    for n in notas:
        todas = enlaces.raices(n.titulo) + enlaces.raices(enlaces.sin_codigo(n.contenido))
        frecuencias.append(Counter(w for w in todas if len(w) > 2 and not w.isdigit()))
    en = Counter(w for f in frecuencias for w in f)
    for n, f in zip(notas, frecuencias, strict=True):
        n.pesos = {
            w: (1 + math.log(c)) * p
            for w, c in f.items()
            if (p := math.log((len(notas) + 1) / (en[w] + 0.5)) - 0.4) > 0
        }


def _parecido(a: Nota, b: Nota, sin: set[str]) -> float:
    """Coseno de su vocabulario sin contar el nombre de la mencionada: si no, toda mención parecería del tema."""
    pa, pb = ({w: v for w, v in n.pesos.items() if w not in sin} for n in (a, b))
    na, nb = (math.sqrt(sum(v * v for v in p.values())) for p in (pa, pb))
    return sum(v * pb[w] for w, v in pa.items() if w in pb) / (na * nb) if na and nb else 0.0


def _rama_comun(a: Nota, b: Nota) -> int:
    n = 0
    for x, y in zip(a.rama, b.rama):
        if x != y:
            break
        n += 1
    return n


def puntuar(a: Nota, b: Nota, menciones: list[tuple[int, int, int]], en_notas: int, comunes: int) -> float:
    nombre = set(enlaces.raices(b.titulo)) | {p[2] for p in a.palabras if menciones[0][0] <= p[0] < menciones[0][1]}
    afinidad = (
        3 * _parecido(a, b, nombre)
        + RAMA[min(_rama_comun(a, b), 2)]
        + 0.1 * min(comunes, 2)  # notas que las dos enlazan o que enlazan a las dos
        + (0.25 if a.id in b.enlaza else 0)
        + min(0.3, 0.03 * (len(menciones) - 1))
    )
    rareza = 1 / (1 + (en_notas - 1) / 5)
    if menciones[0][2] > 1:  # un nombre de varias palabras no se dice por casualidad
        rareza = max(rareza, 0.8)
    return afinidad * (0.2 + 0.8 * rareza)


def cupo(n: Nota) -> int:
    admite = max(2, round(len(n.palabras) / PALABRAS_POR_ENLACE))
    return max(0, min(MAX_NUEVOS, admite - len(n.enlaza)))


def _fragmento(texto: str, ini: int, fin: int, margen: int = 70) -> list[str]:
    """[antes, mención, después] en una línea, cortado por palabras."""
    a, z = texto.rfind("\n", 0, ini) + 1, texto.find("\n", fin)
    z = len(texto) if z < 0 else z
    antes, despues = texto[a:ini], texto[fin:z]
    if len(antes) > margen:
        antes = "…" + antes[-margen:].split(" ", 1)[-1]
    if len(despues) > margen:
        despues = despues[:margen].rsplit(" ", 1)[0] + "…"
    limpia = lambda s: re.sub(r"\*\*|__|~~|`|\[\[|\]\]", "", s)  # noqa: E731
    return [limpia(antes).lstrip("-*+> "), texto[ini:fin], limpia(despues)]


def _descartes() -> set[str]:
    return set(prefs.get(DESCARTES, []) or [])


_cache: tuple[tuple, dict[str, list[dict]]] | None = None
_candado = threading.Lock()


def firma_notas(conn) -> tuple:
    """Cambia si cambia alguna nota: para no rehacer un análisis que ya está hecho."""
    return tuple(
        tuple(r)
        for r in conn.execute(
            "SELECT id, title, category, status, encrypted, last_modified, length(content) FROM notes ORDER BY id"
        )
    )


def sugerencias() -> dict[str, list[dict]]:
    """Nota → sus menciones sin enlazar, de mejor a peor, con `recomendada`. Se rehace solo si cambian las notas."""
    global _cache
    descartes = _descartes()
    with _candado, get_db() as conn:
        firma = (firma_notas(conn), frozenset(descartes))
        if _cache and _cache[0] == firma:
            return _cache[1]
        notas, _ = _cargar(conn)
        out = _analizar(notas, descartes)
        _cache = (firma, out)
    return out


def _analizar(notas: list[Nota], descartes: set[str]) -> dict[str, list[dict]]:
    _pesar(notas)
    por_id = {n.id: n for n in notas}
    claves = _claves(notas)
    menciones = {n.id: _menciones(n, claves) for n in notas}
    en_notas = Counter(t for m in menciones.values() for t in m)
    entrantes: dict[str, set[str]] = defaultdict(set)
    for n in notas:
        for t in n.enlaza:
            entrantes[t].add(n.id)
    out: dict[str, list[dict]] = {}
    for a in notas:
        lista = []
        for t, donde in menciones[a.id].items():
            if t in a.enlaza or f"{a.id}>{t}" in descartes or f"*>{t}" in descartes:
                continue
            b = por_id[t]
            comunes = len((a.enlaza & b.enlaza) | (entrantes[a.id] & entrantes[t]))
            p = puntuar(a, b, donde, en_notas[t], comunes)
            ini, fin, _ = donde[0]
            lista.append(
                {
                    "target": t,
                    "title": b.titulo,
                    "category": b.categoria,
                    "mencion": a.contenido[ini:fin],
                    "contexto": _fragmento(a.contenido, ini, fin),
                    "veces": len(donde),
                    "vacia": b.vacia,
                    "puntos": round(p, 3),
                    "recomendada": p >= UMBRAL and not b.vacia,
                }
            )
        lista.sort(key=lambda x: (not x["recomendada"], -x["puntos"], x["title"]))
        for i, x in enumerate(lista):
            x["recomendada"] = x["recomendada"] and i < cupo(a)
        if lista:
            out[a.id] = lista
    return out


# ─────────────────────────────────────────────
# Enlazar en el texto
# ─────────────────────────────────────────────


def texto_enlace(mencion: str, destino: str, titulo: str, busca) -> str:
    """`[[mención]]` si así ya encuentra la nota; si no, `[[Título|mención]]`. La frase se lee igual que estaba."""
    if "\n" not in mencion and busca(mencion) == destino:
        return f"[[{mencion}]]"
    nombre = destino if re.search(r"[\[\]|]", titulo) or busca(titulo) != destino else titulo
    return f"[[{nombre}|{' '.join(mencion.split())}]]"


def enlazar(nota_id: str, destinos: list[str], conn) -> tuple[str, list[str]]:
    """El texto de la nota con la primera mención de cada destino enlazada, y los que se han podido enlazar."""
    notas, busca = _cargar(conn)
    a = next((n for n in notas if n.id == nota_id), None)
    if a is None:
        return "", []
    titulos = {n.id: n.titulo for n in notas}
    menciones = _menciones(a, _claves(notas))
    texto, hechos = a.contenido, []
    elegidos = [(menciones[t][0], t) for t in dict.fromkeys(destinos) if t in menciones and t not in a.enlaza]
    for (ini, fin, _), t in sorted(elegidos, reverse=True):  # de atrás adelante: las posiciones siguen valiendo
        texto = texto[:ini] + texto_enlace(texto[ini:fin], t, titulos[t], busca) + texto[fin:]
        hechos.append(t)
    return texto, hechos


# ─────────────────────────────────────────────
# Rutas
# ─────────────────────────────────────────────


@router.get("/enlaces/sugeridos")
def api_todas():
    """Solo lo recomendado, por nota (la que más gana, primero)."""
    with get_db() as conn:
        info = {r["id"]: r for r in conn.execute("SELECT id, title, category FROM notes")}
    out = []
    for nid, lista in sugerencias().items():
        rec = [x for x in lista if x["recomendada"]]
        if rec and nid in info:
            r = info[nid]
            out.append({"id": nid, "title": r["title"], "category": r["category"], "sugerencias": rec})
    out.sort(key=lambda n: -sum(x["puntos"] for x in n["sugerencias"]))
    return {"notas": out, "total": sum(len(n["sugerencias"]) for n in out), "ocultas": _ocultas()}


def _ocultas() -> list[dict]:
    """Notas marcadas como «nunca la propongas», para poder quitarlas de la lista."""
    ids = sorted(d[2:] for d in _descartes() if d.startswith("*>"))
    with get_db() as conn:
        titulos = {r["id"]: r["title"] for r in conn.execute("SELECT id, title FROM notes")}
    return [{"id": i, "title": titulos[i]} for i in ids if i in titulos]


@router.get("/notes/{note_id}/enlaces-sugeridos")
def api_nota(note_id: str):
    note_path(note_id)  # valida el identificador
    todas = sugerencias()
    with get_db() as conn:
        info = {r["id"]: r for r in conn.execute("SELECT id, title, category FROM notes")}
    entrantes = [
        {**x, "id": nid, "title": info[nid]["title"], "category": info[nid]["category"]}
        for nid, lista in todas.items()
        for x in lista
        if x["target"] == note_id and nid in info
    ]
    entrantes.sort(key=lambda x: (not x["recomendada"], -x["puntos"]))
    return {"sugerencias": todas.get(note_id, []), "entrantes": entrantes}


class Par(BaseModel):
    note_id: str = Field(max_length=200)
    target: str = Field(max_length=200)


class AplicarIn(BaseModel):
    pares: list[Par] = Field(min_length=1, max_length=500)


_deshacer: dict[str, dict[str, tuple[str, str | None]]] = {}  # token → nota → (archivo antes, versión después)


def _escribir(note_id: str, path: str, raw: str) -> None:
    """Escribe el .md conservando su fecha (enlazar 40 notas viejas no las convierte en «Seguir escribiendo») y pone al
    día lo que sale del texto. Casillas y flashcards no cambian: sus líneas nunca se tocan (`prosa`)."""
    fecha = os.stat(path)
    atomic_write(path, raw)
    os.utime(path, ns=(fecha.st_atime_ns, fecha.st_mtime_ns))
    texto = frontmatter.loads(raw).content
    with get_db() as conn:
        conn.execute("UPDATE notes SET content=?, last_modified=? WHERE id=?", (texto, os.path.getmtime(path), note_id))
        enlaces.guardar_enlaces(conn, note_id, texto)
    search.invalidate("nota", note_id)


def escribir_enlaces(por_nota: dict[str, list[str]], cambio=enlazar) -> dict | None:
    """Pasa cada nota por `cambio(nota, destinos, conn) → (texto, enlazados)` y la escribe, con versión previa y token
    para deshacer. None si no se ha podido enlazar nada."""
    antes: dict[str, tuple[str, str | None]] = {}
    total = 0
    with _save_lock:  # ningún autoguardado entre leer el texto y escribirlo
        for note_id, destinos in por_nota.items():
            path = note_path(note_id)
            if not os.path.exists(path):
                continue
            with open(path, encoding="utf-8", newline="") as f:
                raw = f.read()
            post = frontmatter.loads(raw)
            if post.get("encrypted"):
                continue
            with get_db() as conn:
                conn.execute("UPDATE notes SET content=? WHERE id=?", (post.content, note_id))  # el .md manda
                texto, hechos = cambio(note_id, destinos, conn)
            if not hechos:
                continue
            versions.snapshot(note_id, force=True)
            post.content = texto
            _escribir(note_id, path, frontmatter.dumps(post))
            antes[note_id] = (raw, note_version(path))
            total += len(hechos)
    if not total:
        return None
    token = uuid.uuid4().hex[:16]
    _deshacer[token] = antes
    for viejo in list(_deshacer)[:-MAX_DESHACER]:
        del _deshacer[viejo]
    return {"enlaces": total, "notas": list(antes), "token": token}


@router.post("/enlaces/aplicar")
def api_aplicar(data: AplicarIn):
    por_nota: dict[str, list[str]] = defaultdict(list)
    for p in data.pares:
        note_path(p.note_id)
        por_nota[p.note_id].append(p.target)
    r = escribir_enlaces(por_nota)
    if r is None:
        raise HTTPException(status_code=409, detail="Esas menciones ya no están en las notas: vuelve a mirar")
    return {"status": "success", **r}


class DeshacerIn(BaseModel):
    token: str = Field(max_length=40)


@router.post("/enlaces/deshacer")
def api_deshacer(data: DeshacerIn):
    antes = _deshacer.pop(data.token, None)
    if antes is None:
        raise HTTPException(
            status_code=404, detail="Ya no se puede deshacer; cada nota conserva su historial de versiones"
        )
    vueltas, cambiadas = [], []
    with _save_lock:
        for note_id, (raw, version) in antes.items():
            path = note_path(note_id)
            if note_version(path) != version:  # la has editado después: no se pisa
                cambiadas.append(note_id)
                continue
            _escribir(note_id, path, raw)
            vueltas.append(note_id)
    return {"status": "success", "notas": vueltas, "cambiadas": cambiadas}


class DescartarIn(BaseModel):
    note_id: str | None = Field(default=None, max_length=200)  # None = en ninguna nota
    target: str = Field(max_length=200)
    quitar: bool = False


@router.post("/enlaces/descartar")
def api_descartar(data: DescartarIn):
    note_path(data.target)
    if data.note_id is not None:
        note_path(data.note_id)
    d = _descartes()
    marca = f"{data.note_id or '*'}>{data.target}"
    d = d - {marca} if data.quitar else d | {marca}
    prefs.put(DESCARTES, sorted(d), private=True)
    return {"status": "success"}

"""
Clasificación de los vídeos de un canal en ramas, con su orden y sus dependencias (hojas de ruta, app/rutas.py).

Todo es local y determinista: ni IA ni red. Pistas, de más a menos fiable:
  1. Las listas de reproducción del propio canal: quien hace los vídeos ya los ha agrupado y ordenado. Dos listas que
     dicen lo mismo son una rama, y un vídeo que está en varias va a la más concreta.
  2. Las series del título («Parte 2», «Cap. 3», «#4»): van seguidas y en la misma rama.
  3. Las palabras del título, comparadas con lo que ya tiene cada rama (la misma regla que propone categoría en el Baúl,
     app/categoria_baul.py): si no hay pista clara, no se adivina.
  4. Las categorías de tus notas que salen en varios títulos (muchas notas nacen de vídeos: es un tema que ya es tuyo).
  5. Temas que se repiten en los títulos de lo que sobra: la única pista en los canales sin listas.
Lo demás queda «Sin clasificar».

Dependencias entre ramas (cada una guarda su motivo): la parte anterior de una serie, un título que habla del tema de otra
rama, un concepto que otro vídeo ya presentó y las listas compartidas. Las redundantes (la cadena ya lo implica) y las que
cerrarían un círculo se quitan.

`incorporar` solo coloca los vídeos que se le dan como nuevos: lo que ya estaba colocado no se mueve nunca. La primera
importación es el mismo caso con las ramas vacías.
"""

import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from app import categoria_baul as texto

MIN_RAMA = 2  # vídeos para que una lista sea rama
MIN_TEMA = 4  # y para que lo sea una palabra repetida en los títulos
MAX_DEPS = 2  # dependencias automáticas por vídeo
LISTA_CORTA = 12  # hasta aquí, el orden de una lista se toma como recorrido


@dataclass
class Vid:
    id: str
    titulo: str
    publicado: float | None = None


@dataclass
class Grupo:
    """Una lista del canal (o varias que dicen lo mismo)."""

    claves: list[str]
    nombre: str
    videos: list[str]


@dataclass
class Rama:
    nombre: str
    claves: list[str] = field(default_factory=list)
    videos: list[str] = field(default_factory=list)
    id: int | None = None  # None = nueva


@dataclass(frozen=True)
class Dep:
    video: str
    necesita: str  # el que conviene haber visto antes
    motivo: str = ""


@dataclass
class Resultado:
    ramas: list[Rama]
    sueltos: list[str]
    deps: list[Dep]


# ── Títulos ───────────────────────────────────────────────────────────────────

_ROMANOS = {"i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6, "vii": 7, "viii": 8, "ix": 9, "x": 10}
_SERIE = re.compile(
    r"(?:\b(?:parte|part|cap[ií]tulo|cap|episodio|ep|lecci[oó]n|clase|tema|v[ií]deo|tutorial)\.?\s*(?:n[ºo°.]\s*)?#?\s*"
    r"(\d{1,3}|[ivx]{1,4})\b|#\s?(\d{1,3})\b|\(\s*(\d{1,3})\s*(?:/|de)\s*\d{1,3}\s*\)|^\s*(\d{1,3})\s*[.)\-–:]\s)",
    re.IGNORECASE,
)


def serie(titulo: str) -> tuple[str, int] | None:
    """«Curso de SQL · Parte 3» → («curso sql», 3). None si el título no lleva número de serie."""
    m = _SERIE.search(titulo or "")
    if not m:
        return None
    bruto = next(g for g in m.groups() if g)
    n = int(bruto) if bruto.isdigit() else _ROMANOS.get(bruto.lower())
    if n is None:
        return None
    # Lo que identifica la serie es lo que va antes del número («Curso de SQL»); si el número abre el título, lo de detrás
    # hasta el separador no sirve (cambia en cada parte), así que la base es el propio formato
    antes = titulo[: m.start()].strip(" -–—|:·,([")
    base = " ".join(sorted(set(texto.palabras(antes, 2))))
    if not base:
        resto = re.split(r"[|:]", titulo[m.end() :])
        base = " ".join(sorted(set(texto.palabras(resto[-1], 2)))) if len(resto) > 1 else ""
    return (base, n) if base else None


_GENERICAS = re.compile(
    r"\b(directos?|streams?|lives?|shorts?|todos? los v[ií]deos|all videos|favoritos|populares|lo m[aá]s visto|miembros|"
    r"members|trailers?|colaboraciones|collabs?|entrevistas|especiales?|a[ñn]os de|anuncios|preguntas y respuestas|q&a)\b",
    re.IGNORECASE,
)
_RELLENO_NOMBRE = {
    "serie",
    "lista",
    "curso",
    "trilogia",
    "videos",
    "todo",
    "sobre",
    "playlist",
    "saga",
    "completo",
    "completa",
}


def _clave_nombre(nombre: str) -> frozenset[str]:
    return frozenset(_raiz(p) for p in texto.palabras(nombre, 2) if p not in _RELLENO_NOMBRE)


def _raiz(p: str) -> str:
    """Singular aproximado, para juntar «agujero» y «agujeros»."""
    if len(p) > 5 and p.endswith("es") and p[-3] not in "aeiou":
        return p[:-2]
    return p[:-1] if len(p) > 4 and p.endswith("s") else p


# ── Listas → grupos ───────────────────────────────────────────────────────────


def agrupar_listas(listas: list[tuple[str, str, list[str]]], videos: dict[str, Vid]) -> list[Grupo]:
    """[(id, título, ids de vídeo)] → grupos: sin las que abarcan casi todo el canal y con las repetidas unidas."""
    grupos: list[Grupo] = []
    tope = 0.6 * len(videos) if len(videos) > 20 else len(videos)
    for lid, nombre, ids in sorted(listas, key=lambda x: -len(x[2])):
        ids = [v for v in dict.fromkeys(ids) if v in videos]
        if len(ids) < MIN_RAMA or len(ids) > max(tope, MIN_RAMA):
            continue
        ids = _en_orden(ids, videos)
        clave, conjunto = _clave_nombre(nombre), set(ids)
        igual = None
        for g in grupos:
            comunes = len(conjunto & set(g.videos))
            mismo_nombre = bool(clave) and clave == _clave_nombre(g.nombre)
            if mismo_nombre or comunes >= 0.6 * len(conjunto | set(g.videos)):
                igual = g
                break
        if igual is None:
            grupos.append(Grupo([lid], _limpia_nombre(nombre), ids))
            continue
        igual.claves.append(lid)
        if len(_limpia_nombre(nombre)) < len(igual.nombre):  # «Cuántica» antes que «La Serie de Física Cuántica»
            igual.nombre = _limpia_nombre(nombre)
        for i, v in enumerate(ids):  # lo que solo está en la segunda entra detrás de su anterior
            if v not in igual.videos:
                previo = next((u for u in reversed(ids[:i]) if u in igual.videos), None)
                igual.videos.insert(igual.videos.index(previo) + 1 if previo else len(igual.videos), v)
    return grupos


def _limpia_nombre(nombre: str) -> str:
    return re.sub(r"\s+", " ", nombre).strip(" -–—|:·")[:120] or "Sin nombre"


def _en_orden(ids: list[str], videos: dict[str, Vid]) -> list[str]:
    """El orden de la lista, salvo que esté del revés (muchos canales la dejan con lo último arriba) o que los títulos
    estén numerados."""
    numeros = [serie(videos[v].titulo) for v in ids]
    series = {s[0] for s in numeros if s}
    if len(series) == 1 and all(numeros) and len({s[1] for s in numeros if s}) == len(ids):
        return [v for _, v in sorted(zip((s[1] for s in numeros if s), ids, strict=True))]
    fechas = [videos[v].publicado for v in ids]
    pares = [(a, b) for a, b in zip(fechas, fechas[1:], strict=False) if a and b and abs(a - b) > 86400]
    baja = sum(a > b for a, b in pares)
    if len(pares) >= 2 and baja >= 0.75 * len(pares):
        return ids[::-1]
    return ids


# ── Colocar vídeos ────────────────────────────────────────────────────────────


def incorporar(
    nuevos: list[str],
    videos: dict[str, Vid],
    grupos: list[Grupo],
    ramas: list[Rama],
    quitadas: set[str] | None = None,
    temas: bool = True,
    categorias: list[str] | None = None,
) -> Resultado:
    """Coloca `nuevos` en las ramas que haya o en otras nuevas. `quitadas`: claves de ramas que borraste (no vuelven).
    `temas`: buscar temas repetidos en lo que sobre (solo al importar por primera vez o al reclasificar).
    `categorias`: las de tus notas («Ciencia/Física/Cuántica»): un tema tuyo que sale en varios títulos es mejor rama
    que una palabra repetida, así que va antes."""
    quitadas = quitadas or set()
    ramas = [Rama(r.nombre, list(r.claves), list(r.videos), r.id) for r in ramas]
    pendientes = [v for v in dict.fromkeys(nuevos) if v in videos]
    nuevo = set(pendientes)
    grupos = [g for g in grupos if not set(g.claves) & quitadas]

    _por_listas(pendientes, grupos, ramas)
    colocado = {v for r in ramas for v in r.videos}
    pendientes = [v for v in pendientes if v not in colocado]

    pendientes = _por_series(pendientes, videos, ramas, quitadas)
    pendientes = _por_palabras(pendientes, videos, ramas)
    if temas:
        pendientes = _por_categorias(pendientes, videos, ramas, quitadas, categorias or [])
        pendientes = _por_temas(pendientes, videos, ramas, quitadas)
        pendientes = _por_palabras(pendientes, videos, ramas)  # las ramas nuevas traen vocabulario
    pendientes.sort(key=lambda v: videos[v].publicado or 0)
    deps = dependencias(nuevo, videos, grupos, ramas)
    if not any(r.id for r in ramas):
        ramas = _ordenar_ramas(ramas, deps)
    return Resultado(ramas, pendientes, deps)


def _por_listas(pendientes: list[str], grupos: list[Grupo], ramas: list[Rama]) -> None:
    """Cada vídeo, a la lista más concreta (la de menos vídeos) de las que lo tienen; las genéricas («Directos»), solo si
    no hay otra. Una lista que se quede con un solo vídeo no es rama: el suyo pasa a la siguiente."""
    de_rama = {id(g): next((r for r in ramas if set(r.claves) & set(g.claves)), None) for g in grupos}
    orden = sorted(grupos, key=lambda g: (bool(_GENERICAS.search(g.nombre)), len(g.videos)))
    validos = list(orden)
    while True:
        reparto: dict[int, list[str]] = defaultdict(list)
        for v in pendientes:
            g = next((g for g in validos if v in g.videos), None)
            if g:
                reparto[id(g)].append(v)
        floja = next((g for g in validos if not de_rama[id(g)] and len(reparto[id(g)]) < MIN_RAMA), None)
        if floja is None:
            break
        validos.remove(floja)
    for g in grupos:
        suyos = reparto.get(id(g)) or []
        if not suyos:
            continue
        rama = de_rama[id(g)]
        if rama is None:
            rama = Rama(g.nombre, list(g.claves))
            ramas.append(rama)
        for v in (x for x in g.videos if x in set(suyos)):
            _tras_su_anterior(v, g.videos, rama)


def _tras_su_anterior(v: str, orden: list[str], rama: Rama) -> None:
    """Detrás del vídeo que lo precede en `orden` si está en la rama; si no, al final."""
    previo = next((u for u in reversed(orden[: orden.index(v)]) if u in rama.videos), None)
    rama.videos.insert(rama.videos.index(previo) + 1 if previo else len(rama.videos), v)


def _por_series(pendientes: list[str], videos: dict[str, Vid], ramas: list[Rama], quitadas: set[str]) -> list[str]:
    donde: dict[str, list[tuple[int, str, Rama]]] = defaultdict(list)
    for r in ramas:
        for v in r.videos:
            s = serie(videos[v].titulo) if v in videos else None
            if s:
                donde[s[0]].append((s[1], v, r))
    sueltas: dict[str, list[tuple[int, str]]] = defaultdict(list)
    quedan = []
    for v in pendientes:
        s = serie(videos[v].titulo)
        if not s:
            quedan.append(v)
        elif donde.get(s[0]):
            antes = [x for x in donde[s[0]] if x[0] <= s[1]]
            _, u, rama = max(antes, key=lambda x: x[0]) if antes else min(donde[s[0]], key=lambda x: x[0])
            rama.videos.insert(rama.videos.index(u) + (1 if antes else 0), v)
            donde[s[0]].append((s[1], v, rama))
        else:
            sueltas[s[0]].append((s[1], v))
    for base, partes in sueltas.items():
        clave = "serie:" + base
        if len(partes) < 3 or clave in quitadas:
            quedan += [v for _, v in partes]
            continue
        partes.sort()
        titulo = videos[partes[0][1]].titulo
        m = _SERIE.search(titulo)
        nombre = _limpia_nombre(titulo[: m.start()] if m and m.start() > 3 else re.split(r"[|:]", titulo)[-1])
        ramas.append(Rama(nombre, [clave], [v for _, v in partes]))
    return quedan


def _por_palabras(pendientes: list[str], videos: dict[str, Vid], ramas: list[Rama]) -> list[str]:
    """La regla del Baúl para proponer categoría, con las ramas como categorías: si hay empate o poca pista, no decide."""
    por_nombre = {r.nombre: r for r in ramas if r.videos and not _GENERICAS.search(r.nombre)}
    if len(por_nombre) < 2:
        return pendientes
    filas = [
        {"category": n, "title": videos[v].titulo, "description": "", "channel": ""}
        for n, r in por_nombre.items()
        for v in r.videos
        if v in videos
    ]
    quedan = []
    for v in pendientes:
        p = texto.por_texto(videos[v].titulo, filas)
        if p:
            por_nombre[p["category"]].videos.append(v)
        else:
            quedan.append(v)
    return quedan


_COMUNES = frozenset(
    """mundo vida anos ano dia dias forma hacer hace hacen hacemos saber sabes sabemos sabias historia real realidad verdad
    nuevo nueva nuevos gran grande grandes nunca siempre asi entender entiende vez veces cosa cosas persona personas gente
    todos todas puede pueden podria podemos podrian dice dicen decir creer crees explicar explica explicada tiempo final
    primer primera primero segundo segunda minuto minutos hora horas parece facil dificil secreto misterio problema error
    errores mal bien poco mucho mucha muchos alguien nadie funciona funcionan sirve existe existen pasa pasaria paso pasar
    cada otro otra otros otras mismo misma solo aqui ahora hoy ayer porque donde quienes cual cuales cuanto cuantos esto
    reaccion reaccionando especial resumen noticias gracias subs suscriptores directo novedades aprende aprender conocer
    quiero quieres tienes tenemos tener eres somos estan estas estamos voy vamos hecho sigue aun todavia junto entre tres
    cuatro cinco diez mil probando probar usar uso truco trucos consejos razones feat con torrelles unboxing review
    using make making made with without from home best awesome amazing simple easy project projects tutorial beginners video
    videos what when where which there this that your have your into here most more every everyone ever never could would
    should about explained explanation full part episode official shorts proyecto proyectos tutoriales casa crear usando
    inspire award""".split()  # noqa: SIM905
)


MIN_CATEGORIA = 2  # vídeos para que una categoría de tus notas sea rama (es un tema que ya es tuyo: basta con menos)


def _por_categorias(
    pendientes: list[str], videos: dict[str, Vid], ramas: list[Rama], quitadas: set[str], categorias: list[str]
) -> list[str]:
    """Cada parte de una categoría de las notas («Física», «Cuántica») cuyas palabras salgan todas en los títulos de al
    menos MIN_CATEGORIA vídeos que quedan es una rama con su nombre. Las más concretas (más hondas, más palabras) van
    antes; un nombre que salga en más de un tercio del canal no distingue nada y no cuenta."""
    nombres: dict[frozenset[str], tuple[int, str]] = {}
    for ruta in categorias:
        partes = [x.strip() for x in str(ruta).split("/") if x.strip()]
        for hondo, nombre in enumerate(partes):
            raices = frozenset(_raiz(p) for p in texto.palabras(nombre, 4) if p not in _COMUNES)
            if raices and (raices not in nombres or nombres[raices][0] < hondo):
                nombres[raices] = (hondo, nombre)
    if not nombres:
        return pendientes
    raices_de = {v: {_raiz(p) for p in texto.palabras(videos[v].titulo, 4)} for v in pendientes}
    tope = max(MIN_CATEGORIA * 2, len(videos) // 3)
    en_canal = Counter(_raiz(p) for v in videos.values() for p in set(texto.palabras(v.titulo, 4)))
    quedan = list(pendientes)
    for raices, (_, nombre) in sorted(nombres.items(), key=lambda x: (-x[1][0], -len(x[0]), x[1][1])):
        clave = "nota:" + "+".join(sorted(raices))
        if clave in quitadas or any(en_canal[r] > tope for r in raices):
            continue
        suyos = [v for v in quedan if raices <= raices_de[v]]
        if len(suyos) < MIN_CATEGORIA:
            continue
        ya = next((r for r in ramas if clave in r.claves), None)
        suyos.sort(key=lambda v: videos[v].publicado or 0)
        if ya:
            ya.videos += suyos
        else:
            ramas.append(Rama(_limpia_nombre(nombre), [clave], suyos))
        quedan = [v for v in quedan if v not in set(suyos)]
    return quedan


def _por_temas(pendientes: list[str], videos: dict[str, Vid], ramas: list[Rama], quitadas: set[str]) -> list[str]:
    """La palabra que más se repite en los títulos que quedan es una rama; con el resto, otra vez."""
    raices = {v: {_raiz(p) for p in texto.palabras(videos[v].titulo, 4) if p not in _COMUNES} for v in pendientes}
    tope = max(MIN_TEMA, len(videos) // 3)  # más de un tercio del canal no distingue nada (el nombre del canal, p. ej.)
    en_canal = Counter(_raiz(p) for v in videos.values() for p in set(texto.palabras(v.titulo, 4)))
    quedan = list(pendientes)
    while True:
        cuenta = Counter(p for v in quedan for p in raices[v])
        cand = [
            (n, p) for p, n in cuenta.items() if n >= MIN_TEMA and en_canal[p] <= tope and f"tema:{p}" not in quitadas
        ]
        if not cand:
            return quedan
        _, p = max(cand, key=lambda c: (c[0], c[1]))
        suyos = sorted((v for v in quedan if p in raices[v]), key=lambda v: videos[v].publicado or 0)
        ramas.append(Rama(_nombre_tema(p, [videos[v].titulo for v in suyos]), [f"tema:{p}"], suyos))
        quedan = [v for v in quedan if v not in set(suyos)]


def _nombre_tema(raiz: str, titulos: list[str]) -> str:
    """La palabra como más se escribe en los títulos; con su pareja si casi siempre van juntas («Agujeros negros»)."""
    formas: Counter = Counter()
    parejas: Counter = Counter()
    for t in titulos:
        ps = re.findall(r"[^\W_]+", t)
        for i, p in enumerate(ps):
            if _raiz(texto.normalizar(p)) == raiz:
                formas[p.lower()] += 1
                sig = ps[i + 1].lower() if i + 1 < len(ps) else ""
                if len(sig) > 3 and texto.palabras(sig, 4) and texto.normalizar(sig) not in _COMUNES:
                    parejas[f"{p.lower()} {sig}"] += 1
                break
    nombre = formas.most_common(1)[0][0] if formas else raiz
    if parejas:
        par, n = parejas.most_common(1)[0]
        if n >= 0.6 * len(titulos):
            nombre = par
    return nombre[:1].upper() + nombre[1:]


# ── Dependencias ──────────────────────────────────────────────────────────────


def alcanza(aristas: dict[str, set[str]], desde: str, hasta: str) -> bool:
    """¿Se llega de `desde` a `hasta` siguiendo «necesita»?"""
    pila, vistos = [desde], set()
    while pila:
        x = pila.pop()
        if x == hasta:
            return True
        if x not in vistos:
            vistos.add(x)
            pila.extend(aristas.get(x, ()))
    return False


def cadena(ramas: list[list[str]]) -> dict[str, set[str]]:
    """Lo que implica el orden de cada rama: cada vídeo necesita el anterior."""
    out: dict[str, set[str]] = defaultdict(set)
    for vs in ramas:
        for a, b in zip(vs, vs[1:], strict=False):
            out[b].add(a)
    return out


def _tronco(p: str) -> str:
    """Sin número ni género: «cuánticos» y «cuántica» son lo mismo."""
    r = _raiz(p)
    return r[:-1] if len(r) > 4 and r[-1] in "aoe" else r


_VACIAS = _COMUNES | frozenset(
    """ciencia fisica sistema puedo capas teoria curso clase guia parte capitulo verdadera historias humanidad sociedad
    actualidad cantidad oportunidad capacidad necesidad opinion situacion solucion ocasion""".split()  # noqa: SIM905
)
_INICIAL = re.compile(
    r"\b(b[aá]sic[oa]s?|introducci[oó]n|iniciaci[oó]n|principiantes|fundamentos|cero|especial)\b", re.IGNORECASE
)
# Palabras que suelen nombrar un concepto y no una anécdota («entrelazamiento», «gravedad», «programación»)
_CONCEPTO = re.compile(r"(?:dad|miento|cion|sion|ismo|logia|metria|nomia|grafia|namica|tica|ptica)$")


def _conceptos(titulo: str, corrientes: frozenset[str] = frozenset()) -> set[str]:
    """Parejas de palabras seguidas («agujero negro») y nombres de concepto sueltos."""
    ps = [texto.normalizar(p) for p in re.findall(r"[^\W\d_]+", titulo or "")]
    utiles = [p if len(p) >= 4 and texto.palabras(p, 4) and p not in _VACIAS else "" for p in ps]
    utiles = ["" if _tronco(p) in corrientes else p for p in utiles]
    pares = {f"{_tronco(a)} {_tronco(b)}" for a, b in zip(utiles, utiles[1:], strict=False) if a and b}
    return pares | {_tronco(p) for p in utiles if len(p) >= 7 and _CONCEPTO.search(_raiz(p))}


def _raices(nombre: str) -> set[str]:
    """Las palabras de un nombre de rama que dicen de qué va."""
    return {
        _tronco(p) for p in texto.palabras(nombre, 4) if p not in _VACIAS | _RELLENO_NOMBRE and not _INICIAL.match(p)
    }


def _tema(nombre: str) -> set[str]:
    """Lo que tiene que aparecer en un título para que hable de esa rama: todo su nombre, no una palabra suelta."""
    if not _raices(nombre):
        return set()
    return {_tronco(p) for p in texto.palabras(nombre, 4) if p not in _RELLENO_NOMBRE | {"fisica"}}


def dependencias(nuevos: set[str], videos: dict[str, Vid], grupos: list[Grupo], ramas: list[Rama]) -> list[Dep]:
    en = {v: r for r in ramas for v in r.videos if v in videos}
    necesita = cadena([r.videos for r in ramas])
    out: list[Dep] = []
    por_video: Counter = Counter()

    def poner(v: str, u: str | None, motivo: str) -> None:
        if not u or por_video[v] >= MAX_DEPS or v not in nuevos or u == v or en[u] is en[v]:
            return
        # Ya lo implica la cadena (o un anterior de su rama lo pide), o cerraría un círculo
        if alcanza(necesita, v, u) or alcanza(necesita, u, v):
            return
        necesita[v].add(u)
        por_video[v] += 1
        out.append(Dep(v, u, motivo))

    # 1. «Parte 2» en una rama y «Parte 1» en otra
    series: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for v in en:
        s = serie(videos[v].titulo)
        if s:
            series[s[0]].append((s[1], v))
    for partes in series.values():
        partes.sort()
        for (n1, u), (n2, v) in zip(partes, partes[1:], strict=False):
            if n1 < n2:
                poner(v, u, "Es la parte anterior")

    fijas = [r for r in ramas if r.videos and not _GENERICAS.search(r.nombre)]
    temas = {id(r): _tema(r.nombre) for r in fijas}
    # 2. «SQL básico» antes que «SQL avanzado», «Relatividad Especial» antes que «Relatividad General»
    for a in fijas:
        for b in fijas:
            if _INICIAL.search(a.nombre) and not _INICIAL.search(b.nombre) and _raices(a.nombre) & _raices(b.nombre):
                poner(b.videos[0], a.videos[0], f"«{a.nombre}» es el principio de este tema")
    veces = Counter(p for v in en for p in {_tronco(p) for p in texto.palabras(videos[v].titulo, 4)})
    corrientes = frozenset(p for p, n in veces.items() if n > max(8, len(en) // 10))
    conceptos = {v: _conceptos(videos[v].titulo, corrientes) for v in en}
    menciones: dict[str, list[str]] = defaultdict(list)
    for r in fijas:
        for v in r.videos:
            if v in videos:
                for c in conceptos[v]:
                    menciones[c].append(v)

    raro = min(6, max(2, len(en) // 25))  # un concepto que sale en todas partes no distingue nada

    for r in fijas:  # en el orden de cada rama: el primero que lo pide se queda la flecha
        for v in (x for x in r.videos if x in videos):
            titulo = {_tronco(p) for p in texto.palabras(videos[v].titulo, 4)}
            # 3. El título habla del tema de otra rama: conviene haberla empezado
            for otra in fijas:
                if (
                    otra is not r
                    and temas[id(otra)]
                    and temas[id(otra)] <= titulo
                    and not temas[id(otra)] & temas[id(r)]
                ):
                    poner(v, otra.videos[0], f"Habla de «{otra.nombre}»")
            # 4. Un concepto que otro vídeo, más antiguo, ya presentó en su rama
            for c in sorted(conceptos[v], key=lambda c: (len(menciones[c]), c)):
                otros = [u for u in menciones[c] if u != v]
                if otros and len(menciones[c]) <= raro:
                    u = min(otros, key=lambda x: (videos[x].publicado or 0, en[x].videos.index(x)))
                    if (videos[u].publicado or 0) <= (videos[v].publicado or 0):
                        poner(v, u, "Presenta un concepto que aquí se da por sabido")
            # 5. También está en la lista que dio lugar a otra rama. Si la lista es corta, cuenta su orden; si es larga
            #    es un cajón de un tema y basta con su primer vídeo
            for g in grupos:
                if v not in g.videos or set(g.claves) & set(r.claves) or _GENERICAS.search(g.nombre):
                    continue
                suya = next((x for x in fijas if set(x.claves) & set(g.claves)), None)
                if suya is None or suya is r:
                    continue
                antes = [x for x in g.videos[: g.videos.index(v)] if x in suya.videos]
                if antes and len(g.videos) > LISTA_CORTA:
                    antes = antes[:1]
                poner(v, antes[-1] if antes else None, f"También está en la lista «{g.nombre}»")
    return out


def _ordenar_ramas(ramas: list[Rama], deps: list[Dep]) -> list[Rama]:
    """Primero las que hacen falta para otras; a igualdad, las más largas; al final, las genéricas."""
    en = {v: i for i, r in enumerate(ramas) for v in r.videos}
    peso: Counter = Counter()
    for d in deps:
        peso[en[d.necesita]] += 1
        peso[en[d.video]] -= 1
    orden = sorted(
        range(len(ramas)),
        key=lambda i: (bool(_GENERICAS.search(ramas[i].nombre)), -peso[i], -len(ramas[i].videos), ramas[i].nombre),
    )
    return [ramas[i] for i in orden]

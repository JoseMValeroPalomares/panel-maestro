"""
Tiempo automático: lo que se hace en el panel o en el navegador cuenta solo para el paso de rutina que toca, sin
pulsar nada. Guía: docs/tiempo-automatico.md.

Cómo llega el tiempo: los clientes mandan un «pulso» cada minuto mientras una actividad está de verdad en marcha
(pestaña a la vista y alguien tocando, o un vídeo reproduciéndose). Cada pulso cubre como mucho el último minuto:

    POST /api/tiempo-auto/pulso   {fuente, clase?, asignatura_id?, archivo_id?, texto?, at?, segundos?}
        fuente: pdf (lector de Universidad), uni (Universidad en el panel), notas (escribir), lectura_nota (leer una
        nota), recuerdo (recordar sin mirar), flashcards, youtube_baul (vídeo de un canal del Baúl) o web (el
        navegador, vía la extensión: `clase` la decide ella con las reglas de abajo). `texto` = título de la página
        o del vídeo (para saber la asignatura). `at` = cuándo, si llega tarde desde la cola sin conexión.
    GET  /api/tiempo-auto/reglas   lo que la extensión necesita para clasificar sin mandar nada fuera de lo que
                                   cuenta: palabras de cada clase, webs con su modo (siempre / preguntar / nunca)
                                   y nombres de las asignaturas
    GET  /api/tiempo-auto/hoy      cada clase con su paso de hoy, minutos y objetivo (Ajustes, extensión)
    GET|PUT /api/tiempo-auto/ajustes   preferencia `tiempo_auto`

Dónde se guarda: como sesiones ya cerradas del contador (`sesiones.origen` = «fuente:clase», migración 38), una por
(origen, paso, asignatura, día), con un tramo por cada rato seguido. Así todo lo que ya lee el contador
(Revisión, Registro, Rendimiento, el tiempo de cada tarea) lo ve sin cambiar nada, y el estudio con asignatura
entra en los minutos de estudio por asignatura.

Reglas:
  - A qué paso va: los pasos que tocan hoy y encajan con la clase (por su título: `registro.CLASES`; ajedrez = todo
    paso que nombre el ajedrez). El de la rutina en curso (la última que ya ha empezado); si ya está hecho, uno
    pendiente de una rutina anterior y, si no queda ninguno, el mismo: lo que se haga de más es extra suyo. Antes de
    que empiece ninguna, la próxima. Sin
    paso que encaje, el tiempo se guarda suelto («Ajedrez») y sigue contando en Rendimiento. Ajustes puede fijar
    el paso de una clase (`destinos`).
  - Completar: al llegar a la duración del paso (sin duración, 15 min) se marca hecho ese día; lo que siga es extra.
  - Nada cuenta dos veces: con el contador de siempre en marcha, el pulso no suma (cuenta el contador, y el pulso le
    sirve de latido); dos actividades a la vez (un vídeo de fondo y un PDF) no se solapan: cada pulso empieza
    donde acabó lo último que se contó solo.
  - Pasos ligados a un proyecto («Resolver un problema del proyecto «Problemas»», o «Lectura» con el proyecto
    «Lecturas»): el contador sobre sus tareas cuenta para el paso y completar una de ellas lo marca.
  - Flashcards: el paso también se da por hecho al repasar la última tarjeta pendiente del día.
"""

import json
import re
import time
from datetime import date, datetime, timedelta
from datetime import time as dtime
from urllib.parse import parse_qs, urlsplit

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app import contador, prefs, registro
from app.calendar import TZ
from app.contextos import detectar_asignatura, fold
from app.database import get_db

router = APIRouter(prefix="/api/tiempo-auto")

HUECO = 150  # s: dos pulsos más separados que esto son dos ratos distintos
OBJETIVO_MIN = 15  # un paso sin duración se da por hecho con esto
PREF = "tiempo_auto"

# Clases de actividad: qué pasos las reciben (por su título) y las palabras que las reconocen en el navegador.
CLASES = {
    "estudio": {"etiqueta": "Estudio", "icono": "graduation-cap"},
    "ajedrez": {"etiqueta": "Ajedrez", "icono": "crown"},
    "notas": {"etiqueta": "Escribir notas", "icono": "pencil"},
    "recuerdo": {"etiqueta": "Repasar notas", "icono": "book-open"},
    "flashcards": {"etiqueta": "Flashcards", "icono": "layers"},
    "lectura": {"etiqueta": "Lectura", "icono": "book"},
}
LECTURA = r"^\W*lectura\b|leer (un |el )?libro"

# Lo que el navegador reconoce por las palabras del título (página o vídeo). Sin palabras genéricas («apertura»,
# «examen»): mejor no contar un rato que contarlo en lo que no es. El estudio se reconoce por las asignaturas.
PALABRAS = {
    "ajedrez": r"ajedrez|ajedrec|\bchess|lichess|gambito|gambit|jaque mate|checkmate|gothamchess|magnus carlsen|"
    r"hikaru|chessbase|stockfish",
    "flashcards": r"\banki\b|ankiweb",
    "lectura": r"kindle",
}

# Webs conocidas: host (y sus subdominios) → clase y modo. «preguntar»: la extensión pregunta si ese rato cuenta.
WEBS = [
    {"host": "chess.com", "clase": "ajedrez", "modo": "siempre"},
    {"host": "lichess.org", "clase": "ajedrez", "modo": "siempre"},
    {"host": "chess24.com", "clase": "ajedrez", "modo": "siempre"},
    {"host": "chessable.com", "clase": "ajedrez", "modo": "siempre"},
    {"host": "chesstempo.com", "clase": "ajedrez", "modo": "siempre"},
    {"host": "ankiweb.net", "clase": "flashcards", "modo": "siempre"},
    {"host": "read.amazon.com", "clase": "lectura", "modo": "siempre"},
    {"host": "leer.amazon.es", "clase": "lectura", "modo": "siempre"},
]
MODOS = ("siempre", "preguntar", "nunca")

# Fuentes: de dónde viene un pulso y la clase que da (None = la dice el cliente; youtube_baul = la de ajustes)
FUENTES = {
    "pdf": {"clase": "estudio", "etiqueta": "Leer un PDF de Universidad"},
    "uni": {"clase": "estudio", "etiqueta": "Universidad en el panel (temas, ejercicios, cuaderno)"},
    "notas": {"clase": "notas", "etiqueta": "Escribir o editar notas"},
    "lectura_nota": {"clase": "recuerdo", "etiqueta": "Leer una nota"},
    "recuerdo": {"clase": "recuerdo", "etiqueta": "Recordar una nota sin mirar"},
    "flashcards": {"clase": "flashcards", "etiqueta": "Repasar flashcards"},
    "youtube_baul": {"clase": None, "etiqueta": "Vídeos de canales del Baúl"},
    "web": {"clase": None, "etiqueta": "Webs y vídeos del navegador (extensión)"},
}

DEFECTO = {
    "activo": True,
    "fuentes": {k: True for k in FUENTES},
    "destinos": {},  # clase → id del paso (fijado a mano); sin él, el que toca
    "youtube_baul": "notas",  # vídeos de canales del Baúl sin otra pista: cuentan para esta clase
    "webs": [],  # las del usuario: [{host, clase, modo}] (la universidad, otras); mandan sobre WEBS
}


class PulsoIn(BaseModel):
    fuente: str = Field(max_length=30)
    clase: str | None = Field(default=None, max_length=30)
    asignatura_id: int | None = Field(default=None, ge=1)
    archivo_id: int | None = Field(default=None, ge=1)
    texto: str | None = Field(default=None, max_length=300)
    url: str | None = Field(default=None, max_length=2048)  # la página (solo para saber la asignatura por su enlace)
    at: float | None = None
    segundos: int = Field(default=60, ge=5, le=120)


class WebIn(BaseModel):
    host: str = Field(min_length=3, max_length=120)
    clase: str = Field(max_length=30)
    modo: str = Field(default="siempre", max_length=10)


class AjustesIn(BaseModel):
    activo: bool | None = None
    fuentes: dict[str, bool] | None = None
    destinos: dict[str, int | None] | None = None
    youtube_baul: str | None = Field(default=None, max_length=30)
    webs: list[WebIn] | None = Field(default=None, max_length=60)


# ─────────────────────────────────────────────
# Ajustes y reglas
# ─────────────────────────────────────────────


def ajustes() -> dict:
    guardado = prefs.get(PREF, {}) or {}
    aj = {**DEFECTO, **{k: v for k, v in guardado.items() if k in DEFECTO}}
    aj["fuentes"] = {**DEFECTO["fuentes"], **(guardado.get("fuentes") or {})}
    aj["destinos"] = {k: v for k, v in (guardado.get("destinos") or {}).items() if k in CLASES and v}
    if aj["youtube_baul"] not in CLASES and aj["youtube_baul"] != "nada":
        aj["youtube_baul"] = DEFECTO["youtube_baul"]
    return aj


def limpiar_host(h: str) -> str:
    h = (h or "").strip().lower()
    h = re.sub(r"^[a-z]+://", "", h).split("/")[0].split(":")[0]
    return h[4:] if h.startswith("www.") else h


def guardar_ajustes(data: AjustesIn) -> dict:
    aj = ajustes()
    if data.activo is not None:
        aj["activo"] = data.activo
    if data.fuentes is not None:
        aj["fuentes"].update({k: bool(v) for k, v in data.fuentes.items() if k in FUENTES})
    if data.destinos is not None:
        for k, v in data.destinos.items():
            if k not in CLASES:
                raise HTTPException(status_code=422, detail=f"No hay ninguna clase «{k}»")
            if v:
                aj["destinos"][k] = v
            else:
                aj["destinos"].pop(k, None)
    if data.youtube_baul is not None:
        if data.youtube_baul not in CLASES and data.youtube_baul != "nada":
            raise HTTPException(status_code=422, detail="Esa clase no existe")
        aj["youtube_baul"] = data.youtube_baul
    if data.webs is not None:
        webs, vistos = [], set()
        for w in data.webs:
            host = limpiar_host(w.host)
            if not re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}", host):
                raise HTTPException(status_code=422, detail=f"«{w.host}» no es una web")
            if w.clase not in CLASES or w.modo not in MODOS:
                raise HTTPException(status_code=422, detail="Clase o modo no válidos")
            if host not in vistos:
                vistos.add(host)
                webs.append({"host": host, "clase": w.clase, "modo": w.modo})
        aj["webs"] = webs
    prefs.put(PREF, aj)
    return aj


def _lista(raw) -> list:
    try:
        v = json.loads(raw or "[]")
    except ValueError:
        return []
    return v if isinstance(v, list) else []


def _asignaturas(conn) -> list[dict]:
    """Nombres (nombre y alias) y enlaces de cada asignatura: el enlace de su curso en el campus virtual dice de qué
    asignatura es una pestaña aunque el título no la nombre."""
    out = []
    for r in conn.execute(
        "SELECT id, codigo, nombre, alias, enlaces FROM asignaturas WHERE archivada=0 ORDER BY orden, id"
    ):
        alias = [a for a in _lista(r["alias"]) if isinstance(a, str)]
        urls = [e["url"] for e in _lista(r["enlaces"]) if isinstance(e, dict) and isinstance(e.get("url"), str)]
        out.append({"id": r["id"], "codigo": r["codigo"], "nombres": [r["nombre"], *alias], "urls": urls})
    return out


def misma_pagina(url: str, enlace: str) -> bool:
    """¿`url` es la página de `enlace`? Misma web (sin «www.») y misma ruta; si el enlace lleva `?id=…` (un curso de
    Moodle: campus.example.edu/course/view.php?id=1234), también el mismo id. La misma regla que lib/tiempo.js."""
    a, b = urlsplit(url or ""), urlsplit(enlace or "")
    if not a.hostname or limpiar_host(a.hostname) != limpiar_host(b.hostname or ""):
        return False
    if a.path.rstrip("/") != b.path.rstrip("/"):
        return False
    quiere = parse_qs(b.query).get("id")
    return not quiere or parse_qs(a.query).get("id") == quiere


def asignatura_de_url(asigs: list[dict], url: str) -> dict | None:
    hits = [a for a in asigs if any(misma_pagina(url, u) for u in a["urls"])]
    return hits[0] if len(hits) == 1 else None


def reglas() -> dict:
    """Lo que la extensión necesita para decidir sola qué cuenta (y no mandar nada de lo demás)."""
    aj = ajustes()
    propias = {w["host"] for w in aj["webs"]}
    with get_db() as conn:
        asigs = _asignaturas(conn)
    return {
        "activo": aj["activo"] and aj["fuentes"].get("web", True),
        "youtube": aj["fuentes"].get("youtube_baul", True),
        "clases": {k: {**v, "palabras": PALABRAS.get(k)} for k, v in CLASES.items()},
        "webs": aj["webs"] + [w for w in WEBS if w["host"] not in propias],
        "youtube_baul": aj["youtube_baul"] if aj["youtube_baul"] in CLASES else None,
        "asignaturas": asigs,
    }


def clasificar(texto: str | None, host: str | None = None, webs: list[dict] | None = None) -> str | None:
    """La misma regla que la extensión (lib/tiempo.js): la web manda; si no, las palabras del título."""
    host = limpiar_host(host or "")
    for w in webs if webs is not None else WEBS:
        if host == w["host"] or host.endswith("." + w["host"]):
            return w["clase"] if w["modo"] != "nunca" else None
    t = fold(texto or "")
    for clase, rx in PALABRAS.items():
        if re.search(rx, t):
            return clase
    return None


# ─────────────────────────────────────────────
# A qué paso va
# ─────────────────────────────────────────────


def casa(clase: str, u: dict) -> bool:
    if clase == "ajedrez":
        return u["clase"] == "ajedrez" or "ajedrez" in fold(u["titulo"] or "")
    if clase == "lectura":
        return u["clase"] is None and bool(re.search(LECTURA, fold(u["titulo"] or "")))
    return u["clase"] == clase


def _min_del_dia(ts: float) -> int:
    d = datetime.fromtimestamp(ts, TZ)
    return d.hour * 60 + d.minute


def candidatos(conn, clase: str, d: date) -> list[tuple[dict, dict]]:
    return [(r, u) for r in registro.rutinas(conn) for u in r["unidades"] if casa(clase, u) and registro.toca(r, u, d)]


def destino(conn, clase: str, ts: float, aj: dict | None = None) -> dict | None:
    """El paso (unidad de registro.rutinas) que recibe un rato de esa clase a esa hora, o None."""
    aj = aj or ajustes()
    d = datetime.fromtimestamp(ts, TZ).date()
    cands = candidatos(conn, clase, d)
    if not cands:
        return None
    fijo = aj["destinos"].get(clase)
    for _, u in cands:
        if u["id"] == fijo:
            return u
    hechos = registro.marcas(conn, [u["id"] for _, u in cands], d.isoformat(), d.isoformat())
    ahora = _min_del_dia(ts)

    def inicio(c) -> int:
        r, u = c
        m = registro._hhmm_min(u["hora"])
        m = registro._hhmm_min(r["hora"]) if m is None else m
        return m if m is not None else 24 * 60

    def en_curso(lista):
        empezadas = [c for c in lista if inicio(c) <= ahora]
        return max(empezadas, key=inicio) if empezadas else None

    pend = [c for c in cands if (c[1]["id"], d.isoformat()) not in hechos]
    actual = en_curso(cands)
    if actual is None:  # aún no ha empezado ninguna: la próxima pendiente
        return min(pend or cands, key=inicio)[1]
    if actual in pend:
        return actual[1]
    # La en curso ya está hecha: antes, lo que quedó pendiente de una anterior; si no, es tiempo extra de esta
    atrasadas = [c for c in pend if inicio(c) <= ahora]
    return (min(atrasadas, key=inicio) if atrasadas else actual)[1]


# ─────────────────────────────────────────────
# Pasos ligados a un proyecto
# ─────────────────────────────────────────────


def _singular(s: str) -> str:
    s = fold(s).strip()
    return s[:-1] if len(s) > 4 and s.endswith("s") else s


def vinculos(conn) -> dict[int, int]:
    """id del paso → id del proyecto que nombra: entre comillas («Problemas») o con su mismo nombre («Lectura» y
    el proyecto «Lecturas»)."""
    proys = {_singular(r["nombre"]): r["id"] for r in conn.execute("SELECT id, nombre FROM proyectos")}
    if not proys:
        return {}
    out = {}
    for r in registro.rutinas(conn):
        for u in r["unidades"]:
            t = u["titulo"] or ""
            citado = re.search(r"[«\"“]([^»\"”]{2,60})[»\"”]", t)
            nombre = citado.group(1) if citado else t
            p = proys.get(_singular(nombre))
            if p:
                out[u["id"]] = p
    return out


# ─────────────────────────────────────────────
# Tiempo de un paso en un día
# ─────────────────────────────────────────────


def _limites(dia: str) -> tuple[float, float]:
    lo = datetime.combine(date.fromisoformat(dia), dtime.min, tzinfo=TZ).timestamp()
    return lo, contador.medianoche_tras(dia)


def segundos_dia(conn, item_ids: list[int], dia: str, now: float | None = None, proyecto_id: int | None = None) -> int:
    """Segundos de ese día de unos elementos (sus sesiones, también la que está en marcha) y, si se da, de las
    tareas de un proyecto."""
    now = time.time() if now is None else now
    lo, hi = _limites(dia)
    cond, args = [], []
    if item_ids:
        cond.append(f"s.item_id IN ({','.join('?' * len(item_ids))})")
        args += item_ids
    if proyecto_id:
        cond.append("s.item_id IN (SELECT id FROM inbox WHERE proyecto_id=?)")
        args.append(proyecto_id)
    if not cond:
        return 0
    r = conn.execute(
        f"""SELECT SUM(MAX(0, MIN(COALESCE(t.fin, ?), ?) - MAX(t.inicio, ?))) AS seg
            FROM sesion_tramos t JOIN sesiones s ON s.id = t.sesion_id WHERE {" OR ".join(cond)}""",
        (now, hi, lo, *args),
    ).fetchone()
    return int(r["seg"] or 0)


def minutos_vinculados(conn, desde: str, hasta: str) -> dict[int, dict[str, int]]:
    """Registro: minutos por día de las tareas del proyecto ligado a cada paso."""
    out: dict[int, dict[str, int]] = {}
    d0, d1 = date.fromisoformat(desde), date.fromisoformat(hasta)
    for paso, proy in vinculos(conn).items():
        d = d0
        while d <= d1:
            m = round(segundos_dia(conn, [], d.isoformat(), proyecto_id=proy) / 60)
            if m:
                out.setdefault(paso, {})[d.isoformat()] = m
            d += timedelta(days=1)
    return out


def _hecho(conn, item_id: int, dia: str) -> bool:
    return conn.execute("SELECT 1 FROM routine_checks WHERE item_id=? AND day=?", (item_id, dia)).fetchone() is not None


def comprobar(item_id: int, dia: str, now: float | None = None) -> dict | None:
    """Si el paso ya llega a su duración ese día y no está hecho, lo marca. Devuelve {id, titulo, minutos} si lo
    acaba de marcar."""
    from app.items import set_done

    with get_db() as conn:
        row = conn.execute("SELECT * FROM inbox WHERE id=?", (item_id,)).fetchone()
        if not row or row["item_type"] != "rutina" or _hecho(conn, item_id, dia):
            return None
        proy = vinculos(conn).get(item_id)
        seg = segundos_dia(conn, [item_id], dia, now, proyecto_id=proy)
        objetivo = (row["duration_min"] or OBJETIVO_MIN) * 60
        if seg < objetivo:
            return None
        titulo = row["content"]
    try:
        set_done(item_id, True, dia)  # fuera del bloque: abre su propia conexión de escritura
    except HTTPException:
        return None
    return {"id": item_id, "titulo": titulo, "minutos": round(seg / 60)}


# ─────────────────────────────────────────────
# Pulsos
# ─────────────────────────────────────────────


def _clase_de(data: PulsoIn, aj: dict) -> str | None:
    f = FUENTES[data.fuente]
    if f["clase"]:
        return f["clase"]
    if data.fuente == "youtube_baul":
        return data.clase if data.clase in CLASES else (aj["youtube_baul"] if aj["youtube_baul"] in CLASES else None)
    return data.clase if data.clase in CLASES else clasificar(data.texto)


def _asignatura(conn, data: PulsoIn, clase: str) -> int | None:
    if clase != "estudio":
        return None
    if data.archivo_id:
        r = conn.execute("SELECT asignatura_id FROM uni_archivos WHERE id=?", (data.archivo_id,)).fetchone()
        if r:
            return r["asignatura_id"]
    if data.asignatura_id and conn.execute("SELECT 1 FROM asignaturas WHERE id=?", (data.asignatura_id,)).fetchone():
        return data.asignatura_id
    if data.url:
        a = asignatura_de_url(_asignaturas(conn), data.url)
        if a:
            return a["id"]
    a = detectar_asignatura(conn, data.texto) if data.texto else None
    return a["id"] if a else None


def _apuntar(conn, origen: str, paso: dict | None, clase: str, asig: int | None, t: float, seg: int) -> float:
    """Guarda el último rato (hasta `t`) en la sesión de ese origen, paso, asignatura y día. Devuelve los segundos
    que suma (0 si ya estaba contado)."""
    dia = contador.dia_de(t)
    lo, _ = _limites(dia)
    item_id = paso["id"] if paso else None
    s = conn.execute(
        "SELECT * FROM sesiones WHERE origen=? AND item_id IS ? AND asignatura_id IS ? AND dia=?",
        (origen, item_id, asig, dia),
    ).fetchone()
    # Lo último que se contó solo (de cualquier origen): nada se cuenta dos veces
    otra = conn.execute(
        "SELECT MAX(t.fin) AS fin FROM sesion_tramos t JOIN sesiones s ON s.id = t.sesion_id "
        "WHERE s.origen IS NOT NULL AND s.dia=? AND t.fin <= ?",
        (dia, t + 1),
    ).fetchone()["fin"]
    ultimo = (
        conn.execute("SELECT * FROM sesion_tramos WHERE sesion_id=? ORDER BY fin DESC LIMIT 1", (s["id"],)).fetchone()
        if s
        else None
    )
    seguido = ultimo is not None and t - ultimo["fin"] <= HUECO
    desde = ultimo["fin"] if seguido else t - seg
    desde = max(desde, otra or 0, lo)
    if desde >= t - 1:
        return 0
    if s is None:
        titulo = paso["titulo"] if paso else CLASES[clase]["etiqueta"]
        cur = conn.execute(
            """INSERT INTO sesiones (item_id, titulo, tipo, contexto, asignatura_id, prevista_min, dia, inicio, fin,
                                     cierre, activa, latido, origen)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto', NULL, ?, ?)""",
            (
                item_id,
                titulo[:200],
                "paso" if paso and paso["es_paso"] else ("rutina" if paso else "libre"),
                "universidad" if clase == "estudio" else None,
                asig,
                paso["duracion"] if paso else None,
                dia,
                desde,
                t,
                t,
                origen,
            ),
        )
        sid = cur.lastrowid
    else:
        sid = s["id"]
        conn.execute("UPDATE sesiones SET fin=MAX(COALESCE(fin, 0), ?), latido=? WHERE id=?", (t, t, sid))
    if seguido and ultimo is not None and desde == ultimo["fin"]:
        conn.execute("UPDATE sesion_tramos SET fin=? WHERE id=?", (t, ultimo["id"]))
    else:
        conn.execute("INSERT INTO sesion_tramos (sesion_id, inicio, fin) VALUES (?, ?, ?)", (sid, desde, t))
    return t - desde


def pulso(data: PulsoIn, now: float | None = None) -> dict:
    now = time.time() if now is None else now
    if data.fuente not in FUENTES:
        raise HTTPException(status_code=422, detail="Fuente desconocida")
    t = min(now, data.at) if data.at else now
    if now - t > 2 * 86400:
        return {"contado": False, "motivo": "viejo"}
    aj = ajustes()
    if not aj["activo"] or not aj["fuentes"].get(data.fuente, True):
        return {"contado": False, "motivo": "apagado"}
    clase = _clase_de(data, aj)
    if not clase:
        return {"contado": False, "motivo": "sin_clase"}
    with contador._lock, get_db() as conn:
        contador.normalizar(conn, now, senal=False)
        s = contador._activa(conn)
        if s and contador._tramo_abierto(conn, s["id"]) and now - t < 90:
            # El contador de siempre ya mide este rato: el pulso solo le dice que seguimos aquí
            conn.execute("UPDATE sesiones SET latido=? WHERE id=?", (now, s["id"]))
            return {"contado": False, "motivo": "contador", "clase": clase}
        paso = destino(conn, clase, t, aj)
        asig = _asignatura(conn, data, clase)
        sumado = _apuntar(conn, f"{data.fuente}:{clase}", paso, clase, asig, t, data.segundos)
        contador._cambio()
        dia = contador.dia_de(t)
        out: dict = {
            "contado": sumado > 0,
            "clase": clase,
            "etiqueta": CLASES[clase]["etiqueta"],
            "asignatura_id": asig,
        }
        if paso:
            seg = segundos_dia(conn, [paso["id"]], dia, now, proyecto_id=vinculos(conn).get(paso["id"]))
            out["paso"] = {
                "id": paso["id"],
                "titulo": paso["titulo"],
                "minutos": round(seg / 60),
                "segundos": round(seg),  # el reloj de la extensión: sin redondear al minuto
                "objetivo": paso["duracion"] or OBJETIVO_MIN,
                "hecho": _hecho(conn, paso["id"], dia),
            }
    if paso and not out["paso"]["hecho"]:
        hecho = comprobar(paso["id"], dia, now)
        if hecho:
            out["completado"] = hecho
            out["paso"]["hecho"] = True
    return out


# ─────────────────────────────────────────────
# Enganches: contador, tareas de un proyecto, flashcards
# ─────────────────────────────────────────────


def revisar_contador(now: float | None = None) -> dict | None:
    """Con el contador en marcha sobre un paso (o sobre una tarea de un proyecto ligado a un paso): si ya llega a su
    duración, el paso se marca (y el contador sigue: lo de más es extra)."""
    now = time.time() if now is None else now
    with get_db() as conn:
        s = contador._activa(conn)
        if not s or not s["item_id"]:
            return None
        row = conn.execute("SELECT id, item_type, proyecto_id FROM inbox WHERE id=?", (s["item_id"],)).fetchone()
        if not row:
            return None
        if row["item_type"] == "rutina":
            paso = row["id"]
        elif row["proyecto_id"]:
            paso = next((p for p, pr in vinculos(conn).items() if pr == row["proyecto_id"]), None)
        else:
            paso = None
    return comprobar(paso, contador.dia_de(now), now) if paso else None


def al_completar(item_id: int, day: date | None = None) -> None:
    """Una tarea hecha de un proyecto ligado a un paso marca ese paso hoy (si toca)."""
    from app.items import set_done

    d = day or date.today()
    with get_db() as conn:
        row = conn.execute("SELECT proyecto_id, item_type FROM inbox WHERE id=?", (item_id,)).fetchone()
        if not row or not row["proyecto_id"] or row["item_type"] == "rutina":
            return
        pasos = [p for p, pr in vinculos(conn).items() if pr == row["proyecto_id"]]
        rs = registro.rutinas(conn)
        tocan = {u["id"] for r in rs for u in r["unidades"] if registro.toca(r, u, d)}
        pasos = [p for p in pasos if p in tocan and not _hecho(conn, p, d.isoformat())]
    for p in pasos:
        try:
            set_done(p, True, d.isoformat())
        except HTTPException:
            pass


def completar_clase(clase: str, now: float | None = None) -> dict | None:
    """Da por hecho hoy el paso de esa clase (p. ej., no quedan flashcards pendientes)."""
    from app.items import set_done

    now = time.time() if now is None else now
    dia = contador.dia_de(now)
    with get_db() as conn:
        paso = destino(conn, clase, now)
        if not paso or _hecho(conn, paso["id"], dia):
            return None
    try:
        set_done(paso["id"], True, dia)
    except HTTPException:
        return None
    return {"id": paso["id"], "titulo": paso["titulo"]}


# ─────────────────────────────────────────────
# Hoy
# ─────────────────────────────────────────────


def hoy(now: float | None = None) -> dict:
    now = time.time() if now is None else now
    aj = ajustes()
    dia = contador.dia_de(now)
    d = date.fromisoformat(dia)
    lo, hi = _limites(dia)
    out = []
    with get_db() as conn:
        vinc = vinculos(conn)
        auto = {}
        for r in conn.execute(
            """SELECT s.origen, SUM(MAX(0, MIN(COALESCE(t.fin, ?), ?) - MAX(t.inicio, ?))) AS seg
               FROM sesion_tramos t JOIN sesiones s ON s.id = t.sesion_id
               WHERE s.origen IS NOT NULL AND s.dia=? GROUP BY s.origen""",
            (now, hi, lo, dia),
        ):
            clase = r["origen"].split(":", 1)[-1]
            auto[clase] = auto.get(clase, 0) + (r["seg"] or 0)
        for clase, info in CLASES.items():
            cands = candidatos(conn, clase, d)
            paso = destino(conn, clase, now, aj) if cands else None
            fila = {"clase": clase, **info, "auto_min": round(auto.get(clase, 0) / 60), "pasos": []}
            for _, u in cands:
                seg = segundos_dia(conn, [u["id"]], dia, now, proyecto_id=vinc.get(u["id"]))
                fila["pasos"].append(
                    {
                        "id": u["id"],
                        "titulo": u["titulo"],
                        "minutos": round(seg / 60),
                        "objetivo": u["duracion"] or OBJETIVO_MIN,
                        "hecho": _hecho(conn, u["id"], dia),
                        "ahora": bool(paso and paso["id"] == u["id"]),
                    }
                )
            if fila["pasos"] or fila["auto_min"]:
                out.append(fila)
    return {"activo": aj["activo"], "dia": dia, "clases": out}


def opciones_de_paso() -> list[dict]:
    """Ajustes: los pasos de cada clase, para fijar uno a mano."""
    with get_db() as conn:
        rs = registro.rutinas(conn)
    out = []
    for r in rs:
        for u in r["unidades"]:
            clases = [c for c in CLASES if casa(c, u)]
            out.append({"id": u["id"], "titulo": u["titulo"], "rutina": r["titulo"], "clases": clases})
    return out


# ─────────────────────────────────────────────
# Rutas
# ─────────────────────────────────────────────


@router.post("/pulso")
def api_pulso(data: PulsoIn):
    return pulso(data)


@router.get("/reglas")
def api_reglas():
    return reglas()


@router.get("/hoy")
def api_hoy():
    return hoy()


@router.get("/ajustes")
def api_ajustes():
    return {
        "ajustes": ajustes(),
        "clases": CLASES,
        "fuentes": {k: v["etiqueta"] for k, v in FUENTES.items()},
        "webs_conocidas": WEBS,
        "pasos": opciones_de_paso(),
    }


@router.put("/ajustes")
def api_guardar(data: AjustesIn):
    return {"ajustes": guardar_ajustes(data)}

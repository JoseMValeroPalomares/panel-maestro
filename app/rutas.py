"""
Hojas de ruta de los canales de YouTube del Baúl: /api/rutas.

Un canal → sus vídeos en ramas ordenadas, con dependencias, dibujados en un tablero del Inbox.
  · Se leen con app/youtube_canal.py (API oficial o páginas públicas), los ordena app/ruta_clasificar.py (sin IA) y los
    dibuja app/ruta_lienzo.py. Aquí: la importación en segundo plano, las correcciones y el estado de cada vídeo.
  · Importar otra vez solo añade lo nuevo. Lo que ya estaba no cambia de rama ni de orden, y lo corregido a mano (moverlo,
    quitarlo de la hoja, añadir o quitar una dependencia, borrar una rama) se recuerda.
  · Todo se descarga antes de escribir y se guarda en una sola transacción: si algo falla, la hoja queda como estaba.
  · El estado no se duplica: visto / quiero verlo sale del Baúl (resources) y de lo que detecta la extensión (yt_vistos).
"""

import json
import threading
import time
import uuid
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

from app import ruta_clasificar as clasificar
from app import ruta_lienzo as lienzo
from app import vault, youtube_canal
from app.boards import BoardCanvasSave, BoardIn, create_board, save_board_canvas
from app.database import get_db
from app.extension import VIDEO_RE, VistoIn, _canal_clave, _canal_en_baul, youtube_visto
from app.scraper import cache_thumbnail, canonical_youtube_url, youtube_video_id
from core import undo
from core.logging_config import get_logger

log = get_logger("rutas")
router = APIRouter()

MAX_TRABAJOS = 30
HILOS_MINIATURAS = 4
_EN_MARCHA = ("cola", "leyendo", "ordenando", "miniaturas")

_lock = threading.Lock()  # la lista de trabajos
_escritura = threading.RLock()  # cambios de una hoja: importar, corregir y dibujar, de uno en uno
_ejecutor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="rutas")  # un canal cada vez: sin prisas con YouTube


@dataclass
class Trabajo:
    clave: str
    resource_id: int
    titulo: str
    id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    estado: str = "cola"  # cola | leyendo | ordenando | miniaturas | listo | error | cancelado
    texto: str = "En cola"
    hecho: int = 0
    total: int = 0
    ruta_id: int | None = None
    nuevos: int = 0
    primera: bool = False
    error: str | None = None
    avisos: list[str] = field(default_factory=list)
    inicio: float = field(default_factory=time.time)
    cancelar: threading.Event = field(default_factory=threading.Event)

    def publico(self) -> dict:
        return {k: v for k, v in self.__dict__.items() if k not in ("cancelar", "inicio")}


_trabajos: dict[str, Trabajo] = {}


# ── Lectura ───────────────────────────────────────────────────────────────────


def _ruta(conn, ruta_id: int):
    r = conn.execute("SELECT * FROM rutas WHERE id=?", (ruta_id,)).fetchone()
    if not r:
        raise HTTPException(404, "Esa hoja de ruta ya no existe")
    return r


def estados(conn, ids: Iterable[str]) -> dict[str, str]:
    """{vídeo: visto | quiero | pendiente}. Manda el Baúl; si el vídeo no está en él, lo que detectó la extensión."""
    ids = set(ids)
    out = {r[0]: "visto" for r in conn.execute("SELECT video_id FROM yt_vistos") if r[0] in ids}
    for r in conn.execute("SELECT url, watched, watch_later FROM resources WHERE url LIKE '%youtu%'"):
        vid = youtube_video_id(r["url"])
        if vid in ids:
            out[vid] = "visto" if r["watched"] else "quiero" if r["watch_later"] else "pendiente"
    return {i: out.get(i, "pendiente") for i in ids}


def _hoja(conn, ruta_id: int) -> dict:
    """Todo lo de una hoja: ramas con su progreso y su siguiente, vídeos con estado y número, y dependencias."""
    ruta = _ruta(conn, ruta_id)
    filas = conn.execute(
        "SELECT * FROM ruta_videos WHERE ruta_id=? ORDER BY posicion, publicado, id", (ruta_id,)
    ).fetchall()
    estado = estados(conn, [f["video_id"] for f in filas])
    visibles = {f["video_id"]: f for f in filas if not f["oculto"]}
    deps = [
        {"video": d["video_id"], "necesita": d["necesita"], "motivo": d["motivo"], "manual": bool(d["manual"])}
        for d in conn.execute("SELECT * FROM ruta_deps WHERE ruta_id=? AND quitada=0 ORDER BY id", (ruta_id,))
        if d["video_id"] in visibles and d["necesita"] in visibles
    ]
    necesita: dict[str, list[str]] = {}
    for d in deps:
        necesita.setdefault(d["video"], []).append(d["necesita"])
    ramas, videos = [], []
    cabeceras = [
        dict(r) for r in conn.execute("SELECT * FROM ruta_ramas WHERE ruta_id=? ORDER BY posicion, id", (ruta_id,))
    ]
    for r in [*cabeceras, {"id": 0, "nombre": "Sin clasificar", "color": None}]:
        suyos = [f for f in filas if (f["rama_id"] or 0) == r["id"] and not f["oculto"]]
        siguiente = next((f for f in suyos if estado[f["video_id"]] != "visto"), None) if r["id"] else None
        faltan = [u for u in necesita.get(siguiente["video_id"], []) if estado[u] != "visto"] if siguiente else []
        if not r["id"] and not suyos:
            continue
        ramas.append(
            {
                "id": r["id"],
                "nombre": r["nombre"],
                "color": r["color"],
                "total": len(suyos),
                "vistos": sum(estado[f["video_id"]] == "visto" for f in suyos),
                "siguiente": siguiente["video_id"] if siguiente else None,
                "siguiente_necesita": faltan,
            }
        )
        videos += [
            {
                "id": f["video_id"],
                "titulo": f["titulo"],
                "miniatura": f["miniatura"],
                "duracion_s": f["duracion_s"],
                "rama_id": r["id"],
                "num": k if r["id"] else 0,
                "estado": estado[f["video_id"]],
                "manual": bool(f["manual"]),
            }
            for k, f in enumerate(suyos, 1)
        ]
    canal = _canal_en_baul(conn, ruta["clave"])
    tablero = ruta["board_id"] and conn.execute("SELECT 1 FROM boards WHERE id=?", (ruta["board_id"],)).fetchone()
    return {
        "id": ruta["id"],
        "clave": ruta["clave"],
        "titulo": ruta["titulo"],
        "imagen": canal["image"] if canal else None,
        "url": canal["url"] if canal else None,
        "resource_id": canal["id"] if canal else None,
        "board_id": ruta["board_id"] if tablero else None,
        "fuente": ruta["fuente"],
        "completa": bool(ruta["completa"]),
        "synced_at": ruta["synced_at"],
        "total": len(visibles),
        "vistos": sum(estado[v] == "visto" for v in visibles),
        "ramas": ramas,
        "videos": videos,
        "deps": deps,
        "ocultos": [{"id": f["video_id"], "titulo": f["titulo"]} for f in filas if f["oculto"]],
    }


@router.get("/api/rutas")
def listar():
    """Resumen de cada hoja (para el Baúl) y las importaciones en marcha."""
    with get_db() as conn:
        rutas = conn.execute(
            "SELECT r.*, EXISTS (SELECT 1 FROM boards b WHERE b.id = r.board_id) AS tiene FROM rutas r ORDER BY r.id"
        ).fetchall()
        por_ruta: dict[int, list[str]] = {}
        for f in conn.execute("SELECT ruta_id, video_id FROM ruta_videos WHERE oculto=0"):
            por_ruta.setdefault(f["ruta_id"], []).append(f["video_id"])
        estado = estados(conn, [v for vs in por_ruta.values() for v in vs])
        recursos = {
            _canal_clave(r["url"]): r["id"]
            for r in conn.execute("SELECT id, url FROM resources WHERE url LIKE '%youtube.com/%' ORDER BY id DESC")
            if "watch?" not in r["url"]
        }
    with _lock:
        activos = [t.publico() for t in _trabajos.values() if t.estado in _EN_MARCHA]
    return {
        "rutas": [
            {
                "id": r["id"],
                "titulo": r["titulo"],
                "resource_id": recursos.get(r["clave"]),
                "board_id": r["board_id"] if r["tiene"] else None,
                "total": len(por_ruta.get(r["id"], [])),
                "vistos": sum(estado[v] == "visto" for v in por_ruta.get(r["id"], [])),
            }
            for r in rutas
        ],
        "trabajos": activos,
    }


# ── Importar ──────────────────────────────────────────────────────────────────


@router.post("/api/resources/{resource_id}/ruta")
def importar(resource_id: int):
    """Pone en marcha la importación del canal (o devuelve la que ya está en marcha)."""
    with get_db() as conn:
        r = conn.execute("SELECT * FROM resources WHERE id=?", (resource_id,)).fetchone()
    if not r:
        raise HTTPException(404, "Ese canal ya no está en el Baúl")
    try:
        youtube_canal.base_canal(r["url"])
    except youtube_canal.YouTubeError as e:
        raise HTTPException(422, str(e)) from e
    clave = _canal_clave(r["url"])
    with _lock:
        for t in _trabajos.values():
            if t.clave == clave and t.estado in _EN_MARCHA and not t.cancelar.is_set():
                return t.publico()
        for viejo in [t.id for t in _trabajos.values() if t.estado not in _EN_MARCHA][:-MAX_TRABAJOS]:
            del _trabajos[viejo]
        t = Trabajo(clave=clave, resource_id=resource_id, titulo=r["title"] or clave)
        _trabajos[t.id] = t
    _ejecutor.submit(_trabajar, t, r["url"])
    return t.publico()


@router.get("/api/rutas/trabajos/{trabajo_id}")
def ver_trabajo(trabajo_id: str):
    t = _trabajos.get(trabajo_id)
    if not t:
        raise HTTPException(404, "Esa importación ya no existe")
    return t.publico()


@router.delete("/api/rutas/trabajos/{trabajo_id}")
def cancelar_trabajo(trabajo_id: str):
    t = _trabajos.get(trabajo_id)
    if t:
        t.cancelar.set()
        if t.estado == "cola":
            t.estado = "cancelado"
    return {"status": "success"}


def _trabajar(t: Trabajo, url: str) -> None:
    try:
        if t.cancelar.is_set():
            t.estado = "cancelado"
            return
        _importar(t, url)
        t.estado, t.texto = "listo", "Listo"
    except youtube_canal.YouTubeError as e:
        if t.cancelar.is_set():
            t.estado, t.texto = "cancelado", "Cancelado"
        else:
            t.estado, t.error = "error", str(e)
    except Exception:
        log.exception("Hoja de ruta de %s: la importación falló", t.clave)
        t.estado, t.error = "error", "No se pudo preparar la hoja de ruta. Lo que hubiera sigue como estaba."


def _importar(t: Trabajo, url: str) -> None:
    with get_db() as conn:
        ruta = conn.execute("SELECT * FROM rutas WHERE clave=?", (t.clave,)).fetchone()
        conocidos = (
            {r[0] for r in conn.execute("SELECT video_id FROM ruta_videos WHERE ruta_id=?", (ruta["id"],))}
            if ruta
            else set()
        )
    t.primera = ruta is None
    fuente = "api" if youtube_canal.clave_api() else "web"
    # Si ahora se lee de otra forma (has puesto la clave de la API), lo de antes no sirve para saltarse nada
    misma = ruta is not None and ruta["fuente"] == fuente
    listas = json.loads(ruta["listas"]) if misma else {}

    def progreso(texto: str, hecho: int, total: int) -> None:
        t.texto, t.hecho, t.total = texto, hecho, total

    t.estado = "leyendo"
    canal = youtube_canal.leer_canal(
        url,
        conocidos,
        listas,
        progreso,
        t.cancelar.is_set,
        estaba_completa=bool(misma and ruta["completa"]),
    )
    t.avisos = canal.avisos
    if t.cancelar.is_set():
        raise youtube_canal.YouTubeError("Cancelado")
    t.estado, t.texto, t.hecho, t.total = "ordenando", "Ordenando los vídeos", 0, 0
    with _escritura, get_db() as conn:
        t.ruta_id, t.nuevos = _guardar(conn, t, canal, listas)
    _miniaturas(t)
    with get_db() as conn:
        con_tablero = _hoja(conn, t.ruta_id)["board_id"]
    if con_tablero:
        _dibujar(t.ruta_id)


def _del_baul(conn, clave: str, nombres: set[str]) -> dict[str, str]:
    """Vídeos del canal que ya estaban en el Baúl o vistos según la extensión, con su título: con las páginas públicas
    YouTube no enseña todos."""
    vistos = {
        r["video_id"]: r["title"]
        for r in conn.execute("SELECT video_id, title FROM yt_vistos WHERE channel=?", (clave,))
    }
    out = {}
    for r in conn.execute("SELECT url, title, channel FROM resources WHERE url LIKE '%youtu%'"):
        vid = youtube_video_id(r["url"])
        if not vid or (vid not in vistos and (r["channel"] or "").strip().casefold() not in nombres):
            continue
        if r["title"] and not r["title"].startswith("http"):
            out[vid] = r["title"]
    return {v: ti for v, ti in vistos.items() if ti} | out


def _guardar(conn, t: Trabajo, canal: youtube_canal.Canal, listas_antes: dict) -> tuple[int, int]:
    recurso = _canal_en_baul(conn, t.clave)
    titulo = canal.titulo or t.titulo
    conn.execute("INSERT INTO rutas (clave, titulo) VALUES (?, ?) ON CONFLICT(clave) DO NOTHING", (t.clave, titulo))
    ruta = conn.execute("SELECT * FROM rutas WHERE clave=?", (t.clave,)).fetchone()
    rid = ruta["id"]
    nombres = {titulo.casefold()} | {(recurso[c] or "").strip().casefold() for c in ("title", "channel") if recurso}
    for vid, ti in _del_baul(conn, t.clave, nombres - {""}).items():
        canal.videos.setdefault(vid, youtube_canal.Video(vid, ti[:500]))

    filas = conn.execute("SELECT * FROM ruta_videos WHERE ruta_id=? ORDER BY posicion, id", (rid,)).fetchall()
    previos = {f["video_id"]: f for f in filas}
    for v in canal.videos.values():  # los títulos cambian; el sitio, no
        f = previos.get(v.id)
        if f and (
            v.titulo != f["titulo"] or (v.duracion_s and not f["duracion_s"]) or (v.publicado and not f["publicado"])
        ):
            conn.execute(
                "UPDATE ruta_videos SET titulo=?, duracion_s=COALESCE(duracion_s, ?), publicado=COALESCE(publicado, ?) WHERE id=?",
                (v.titulo, v.duracion_s, v.publicado, f["id"]),
            )
    nuevos = [v for v in canal.videos if v not in previos]

    ramas = [
        clasificar.Rama(
            r["nombre"],
            json.loads(r["claves"]),
            [f["video_id"] for f in filas if f["rama_id"] == r["id"] and not f["oculto"]],
            r["id"],
        )
        for r in conn.execute("SELECT * FROM ruta_ramas WHERE ruta_id=? ORDER BY posicion, id", (rid,))
    ]
    vids = {f["video_id"]: clasificar.Vid(f["video_id"], f["titulo"], f["publicado"]) for f in filas}
    vids |= {v.id: clasificar.Vid(v.id, v.titulo, v.publicado) for v in canal.videos.values()}
    grupos = clasificar.agrupar_listas([(li.id, li.titulo, li.videos) for li in canal.listas if li.videos], vids)
    res = clasificar.incorporar(
        nuevos,
        vids,
        grupos,
        ramas,
        quitadas=set(json.loads(ruta["quitadas"])) - {c for r in ramas for c in r.claves},
        temas=not previos or len(nuevos) >= 20,
    )
    _colocar_nuevos(conn, rid, res, canal, set(nuevos))
    descartadas = {
        (d["video_id"], d["necesita"])
        for d in conn.execute("SELECT video_id, necesita FROM ruta_deps WHERE ruta_id=?", (rid,))
    }
    conn.executemany(
        "INSERT INTO ruta_deps (ruta_id, video_id, necesita, motivo) VALUES (?, ?, ?, ?)",
        [(rid, d.video, d.necesita, d.motivo) for d in res.deps if (d.video, d.necesita) not in descartadas],
    )
    listas = {**listas_antes, **{li.id: li.total for li in canal.listas if li.total >= 0}}
    conn.execute(
        "UPDATE rutas SET canal_id=COALESCE(NULLIF(?, ''), canal_id), titulo=?, fuente=?, completa=?, listas=?, synced_at=? WHERE id=?",
        (canal.id, titulo, canal.fuente, int(canal.completa), json.dumps(listas), time.time(), rid),
    )
    return rid, len(nuevos)


def _colocar_nuevos(conn, rid: int, res: clasificar.Resultado, canal: youtube_canal.Canal, nuevos: set[str]) -> None:
    """Inserta los vídeos nuevos entre los que ya había, que conservan su posición."""

    def meter(vids: list[str], rama_id: int | None) -> None:
        pos = {
            f["video_id"]: f["posicion"]
            for f in conn.execute(
                "SELECT video_id, posicion FROM ruta_videos WHERE ruta_id=? AND rama_id IS ?", (rid, rama_id)
            )
        }
        sitio, previa, i = {}, 0.0, 0
        while i < len(vids):
            if vids[i] in pos:
                previa, i = pos[vids[i]], i + 1
                continue
            tanda = []
            while i < len(vids) and vids[i] not in pos:
                tanda.append(vids[i])
                i += 1
            # entre los dos vecinos que ya estaban; al final, de uno en uno
            paso = (pos[vids[i]] - previa) / (len(tanda) + 1) if i < len(vids) else 1
            for k, v in enumerate(tanda, 1):
                sitio[v] = previa + paso * k
        for v, donde in sitio.items():
            vi = canal.videos[v]
            conn.execute(
                """INSERT INTO ruta_videos (ruta_id, video_id, titulo, duracion_s, publicado, rama_id, posicion)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (rid, v, vi.titulo, vi.duracion_s, vi.publicado, rama_id, donde),
            )

    orden = conn.execute(
        "SELECT COALESCE(MAX(posicion), 0), COUNT(*) FROM ruta_ramas WHERE ruta_id=?", (rid,)
    ).fetchone()
    pos, cuantas = orden[0], orden[1]
    for r in res.ramas:
        if r.id is None:
            pos, cuantas = pos + 1, cuantas + 1
            color = lienzo.COLORES[(cuantas - 1) % len(lienzo.COLORES)]
            r.id = conn.execute(
                "INSERT INTO ruta_ramas (ruta_id, nombre, claves, posicion, color) VALUES (?, ?, ?, ?, ?)",
                (rid, r.nombre, json.dumps(r.claves), pos, color),
            ).lastrowid
        elif not set(r.videos) & nuevos:
            continue
        meter(r.videos, r.id)
    ya = [
        f[0]
        for f in conn.execute(
            "SELECT video_id FROM ruta_videos WHERE ruta_id=? AND rama_id IS NULL ORDER BY posicion", (rid,)
        )
    ]
    meter([*ya, *res.sueltos], None)


def _miniaturas(t: Trabajo) -> None:
    """Las que falten, a la caché del Baúl (misma dirección = mismo archivo). Que falle una no estropea nada: la próxima
    vez se vuelve a intentar."""
    with get_db() as conn:
        faltan = [
            r[0]
            for r in conn.execute(
                "SELECT video_id FROM ruta_videos WHERE ruta_id=? AND miniatura IS NULL", (t.ruta_id,)
            )
        ]
        del_baul = {
            youtube_video_id(r["url"]): r["image"]
            for r in conn.execute(
                "SELECT url, image FROM resources WHERE image LIKE '/static/uploads/thumbs/%' AND url LIKE '%youtu%'"
            )
        }
    t.estado, t.texto, t.hecho, t.total = "miniaturas", "Guardando las miniaturas", 0, len(faltan)

    def una(vid: str) -> tuple[str, str]:
        if t.cancelar.is_set():
            return vid, ""
        local = del_baul.get(vid) or ""
        if not local or not vault.os.path.exists(vault._thumb_file(local)):
            local = cache_thumbnail(f"https://img.youtube.com/vi/{vid}/hqdefault.jpg", vault.THUMBS_DIR)
        t.hecho += 1
        return vid, local

    with ThreadPoolExecutor(max_workers=HILOS_MINIATURAS, thread_name_prefix="rutas-min") as hilos:
        listas = [(img, t.ruta_id, vid) for vid, img in hilos.map(una, faltan) if img]
    with get_db() as conn:
        conn.executemany("UPDATE ruta_videos SET miniatura=? WHERE ruta_id=? AND video_id=?", listas)


# ── Tablero ───────────────────────────────────────────────────────────────────


def _recoger_flechas(conn, ruta) -> None:
    """Pasa a la hoja las dependencias tocadas en el tablero: las flechas puestas entre dos vídeos y las borradas."""
    if not ruta["board_id"]:
        return
    c = conn.execute("SELECT data, rev FROM board_canvas WHERE board_id=?", (ruta["board_id"],)).fetchone()
    if not c or c["rev"] == ruta["rev_leida"]:
        return
    doc = json.loads(c["data"] or "{}")
    if not doc.get("nodes"):  # vaciado o recién hecho: no es que se quitaran todas
        return
    puestas, quitadas = lienzo.leer_flechas(doc, json.loads(ruta["dibujado"]))
    for v, u in puestas:
        if not _cierra_circulo(conn, ruta["id"], v, u):
            _poner_dep(conn, ruta["id"], v, u)
    for v, u in quitadas:
        _quitar_dep(conn, ruta["id"], v, u)
    conn.execute("UPDATE rutas SET rev_leida=? WHERE id=?", (c["rev"], ruta["id"]))


def _dibujar(ruta_id: int, recolocar: bool = False) -> dict:
    for _ in range(4):  # si alguien guarda el tablero justo a la vez, se rehace con lo suyo
        with _escritura:
            with get_db() as conn:
                _recoger_flechas(conn, _ruta(conn, ruta_id))
                ruta = _ruta(conn, ruta_id)
                hoja = _hoja(conn, ruta_id)
                c = (
                    hoja["board_id"]
                    and conn.execute(
                        "SELECT data, rev FROM board_canvas WHERE board_id=?", (hoja["board_id"],)
                    ).fetchone()
                )
                canal = _canal_en_baul(conn, ruta["clave"])
            doc = json.loads(c["data"] or "{}") if c else {}
            ramas = [{**r, "videos": [v for v in hoja["videos"] if v["rama_id"] == r["id"]]} for r in hoja["ramas"]]
            modelo = {
                "id": ruta_id,
                "titulo": hoja["titulo"],
                "ramas": ramas,
                "deps": [(d["video"], d["necesita"]) for d in hoja["deps"]],
            }
            nuevo, dibujado = lienzo.dibujar(
                doc if doc.get("format") == 2 else {}, modelo, json.loads(ruta["dibujado"]) if c else {}, recolocar
            )
            data = json.dumps(nuevo, ensure_ascii=False)
            if not c:
                ctx = {k: canal[k] or None for k in ("contexto", "asignatura_id", "proyecto_id")} if canal else {}
                board_id = create_board(BoardIn(name=hoja["titulo"][:200], data=data, **ctx))["id"]
                rev = 0
            else:
                board_id = hoja["board_id"]
                g = save_board_canvas(board_id, BoardCanvasSave(data=data, base_rev=c["rev"]))
                if not isinstance(g, dict):
                    continue
                rev = g["rev"]
            with get_db() as conn:
                conn.execute(
                    "UPDATE rutas SET board_id=?, dibujado=?, rev_leida=? WHERE id=?",
                    (board_id, json.dumps(dibujado), rev, ruta_id),
                )
        return {"status": "success", "board_id": board_id, "rev": rev}
    raise HTTPException(409, "El tablero se está editando en otro sitio. Prueba otra vez.")


class TableroIn(BaseModel):
    recolocar: bool = False  # volver a colocarlo todo en su sitio (y recuperar lo borrado del tablero)


@router.post("/api/rutas/{ruta_id}/tablero")
def dibujar(ruta_id: int, data: TableroIn):
    """Crea el tablero de la hoja o lo pone al día respetando lo que se haya movido, añadido o borrado en él."""
    return _dibujar(ruta_id, data.recolocar)


@router.get("/api/rutas/{ruta_id}")
def ver(ruta_id: int):
    with _escritura, get_db() as conn:
        _recoger_flechas(conn, _ruta(conn, ruta_id))
        return _hoja(conn, ruta_id)


# ── Correcciones ──────────────────────────────────────────────────────────────


class VideoIn(BaseModel):
    rama_id: int | None = Field(default=None, ge=0)  # 0 = sin clasificar
    antes_de: str | None = Field(default=None, max_length=11)  # vídeo de esa rama; "" = al final
    oculto: bool | None = None


@router.patch("/api/rutas/{ruta_id}/videos/{video_id}")
def mover_video(ruta_id: int, video_id: str, data: VideoIn):
    """Cambia de rama o de sitio un vídeo, o lo quita de la hoja. Queda como corrección tuya."""
    with _escritura, get_db() as conn:
        _ruta(conn, ruta_id)
        f = conn.execute("SELECT * FROM ruta_videos WHERE ruta_id=? AND video_id=?", (ruta_id, video_id)).fetchone()
        if not f:
            raise HTTPException(404, "Ese vídeo no está en la hoja")
        if data.oculto is not None:
            conn.execute("UPDATE ruta_videos SET oculto=?, manual=1 WHERE id=?", (int(data.oculto), f["id"]))
        if data.rama_id is None and data.antes_de is None:
            return _hoja(conn, ruta_id)
        rama = f["rama_id"] if data.rama_id is None else data.rama_id or None
        if rama and not conn.execute("SELECT 1 FROM ruta_ramas WHERE id=? AND ruta_id=?", (rama, ruta_id)).fetchone():
            raise HTTPException(404, "Esa rama ya no existe")
        ids = [
            r["id"]
            for r in conn.execute(
                "SELECT id FROM ruta_videos WHERE ruta_id=? AND rama_id IS ? AND id<>? ORDER BY posicion, publicado, id",
                (ruta_id, rama, f["id"]),
            )
        ]
        sitio = len(ids)
        if data.antes_de:
            otro = conn.execute(
                "SELECT id FROM ruta_videos WHERE ruta_id=? AND video_id=?", (ruta_id, data.antes_de)
            ).fetchone()
            if otro and otro["id"] in ids:
                sitio = ids.index(otro["id"])
        ids.insert(sitio, f["id"])
        conn.execute("UPDATE ruta_videos SET rama_id=?, manual=1 WHERE id=?", (rama, f["id"]))
        conn.executemany("UPDATE ruta_videos SET posicion=? WHERE id=?", [(k, i) for k, i in enumerate(ids, 1)])
        return _hoja(conn, ruta_id)


class RamaIn(BaseModel):
    nombre: str | None = Field(default=None, min_length=1, max_length=120)
    antes_de: int | None = Field(default=None, ge=0)  # id de rama; 0 = al final


@router.post("/api/rutas/{ruta_id}/ramas")
def crear_rama(ruta_id: int, data: RamaIn):
    nombre = (data.nombre or "").strip()
    if not nombre:
        raise HTTPException(422, "Ponle un nombre a la rama")
    with _escritura, get_db() as conn:
        _ruta(conn, ruta_id)
        n, pos = conn.execute(
            "SELECT COUNT(*), COALESCE(MAX(posicion), 0) FROM ruta_ramas WHERE ruta_id=?", (ruta_id,)
        ).fetchone()
        conn.execute(
            "INSERT INTO ruta_ramas (ruta_id, nombre, posicion, color) VALUES (?, ?, ?, ?)",
            (ruta_id, nombre, pos + 1, lienzo.COLORES[n % len(lienzo.COLORES)]),
        )
        return _hoja(conn, ruta_id)


@router.patch("/api/rutas/{ruta_id}/ramas/{rama_id}")
def cambiar_rama(ruta_id: int, rama_id: int, data: RamaIn):
    with _escritura, get_db() as conn:
        ids = [
            r["id"] for r in conn.execute("SELECT id FROM ruta_ramas WHERE ruta_id=? ORDER BY posicion, id", (ruta_id,))
        ]
        if rama_id not in ids:
            raise HTTPException(404, "Esa rama ya no existe")
        if data.nombre and data.nombre.strip():
            conn.execute("UPDATE ruta_ramas SET nombre=? WHERE id=?", (data.nombre.strip(), rama_id))
        if data.antes_de is not None:
            ids.remove(rama_id)
            ids.insert(ids.index(data.antes_de) if data.antes_de in ids else len(ids), rama_id)
            conn.executemany("UPDATE ruta_ramas SET posicion=? WHERE id=?", [(k, i) for k, i in enumerate(ids, 1)])
        return _hoja(conn, ruta_id)


@router.delete("/api/rutas/{ruta_id}/ramas/{rama_id}")
def borrar_rama(ruta_id: int, rama_id: int):
    """Sus vídeos pasan a «Sin clasificar» y la rama va a la papelera; al volver a importar no se crea sola."""
    with _escritura, get_db() as conn:
        ruta = _ruta(conn, ruta_id)
        filas = undo.select(conn, "ruta_ramas", "id=? AND ruta_id=?", (rama_id, ruta_id))
        if not filas:
            raise HTTPException(404, "Esa rama ya no existe")
        suyos = [r[0] for r in conn.execute("SELECT id FROM ruta_videos WHERE rama_id=? ORDER BY posicion", (rama_id,))]
        token = undo.save_rows(
            conn,
            "rows.rama-ruta",
            [("ruta_ramas", filas)],
            title=f"{filas[0]['nombre']} ({ruta['titulo']})",
            relink=[("ruta_videos", "rama_id", rama_id, suyos)],
        )
        ultima = conn.execute(
            "SELECT COALESCE(MAX(posicion), 0) FROM ruta_videos WHERE ruta_id=? AND rama_id IS NULL", (ruta_id,)
        ).fetchone()[0]
        conn.executemany(
            "UPDATE ruta_videos SET rama_id=NULL, posicion=?, manual=1 WHERE id=?",
            [(ultima + k, i) for k, i in enumerate(suyos, 1)],
        )
        quitadas = sorted({*json.loads(ruta["quitadas"]), *json.loads(filas[0]["claves"])})
        conn.execute("UPDATE rutas SET quitadas=? WHERE id=?", (json.dumps(quitadas), ruta_id))
        conn.execute("DELETE FROM ruta_ramas WHERE id=?", (rama_id,))
        return {**_hoja(conn, ruta_id), "undo_token": token, "undo_db": "brain"}


class DepIn(BaseModel):
    video: str = Field(min_length=11, max_length=11)
    necesita: str = Field(min_length=11, max_length=11)


def _cierra_circulo(conn, ruta_id: int, video: str, necesita: str) -> bool:
    """¿Para ver `necesita` ya hacía falta `video`? (por el orden de las ramas o por otras dependencias)"""
    ramas: dict[int, list[str]] = {}
    for f in conn.execute(
        "SELECT video_id, rama_id FROM ruta_videos WHERE ruta_id=? AND rama_id IS NOT NULL AND oculto=0 ORDER BY posicion, publicado, id",
        (ruta_id,),
    ):
        ramas.setdefault(f["rama_id"], []).append(f["video_id"])
    aristas = clasificar.cadena(list(ramas.values()))
    for d in conn.execute("SELECT video_id, necesita FROM ruta_deps WHERE ruta_id=? AND quitada=0", (ruta_id,)):
        if (d["video_id"], d["necesita"]) != (video, necesita):
            aristas.setdefault(d["video_id"], set()).add(d["necesita"])
    return clasificar.alcanza(aristas, necesita, video)


def _poner_dep(conn, ruta_id: int, video: str, necesita: str) -> None:
    conn.execute(
        """INSERT INTO ruta_deps (ruta_id, video_id, necesita, manual) VALUES (?, ?, ?, 1)
           ON CONFLICT(ruta_id, video_id, necesita) DO UPDATE SET quitada=0, manual=MAX(manual, quitada)""",
        (ruta_id, video, necesita),
    )


def _quitar_dep(conn, ruta_id: int, video: str, necesita: str) -> None:
    # La fila se queda: si la propuso la clasificación, no la vuelve a proponer
    conn.execute(
        "UPDATE ruta_deps SET quitada=1 WHERE ruta_id=? AND video_id=? AND necesita=?", (ruta_id, video, necesita)
    )


@router.put("/api/rutas/{ruta_id}/deps")
def poner_dependencia(ruta_id: int, data: DepIn):
    with _escritura, get_db() as conn:
        _recoger_flechas(conn, _ruta(conn, ruta_id))
        hay = {r[0] for r in conn.execute("SELECT video_id FROM ruta_videos WHERE ruta_id=?", (ruta_id,))}
        if not {data.video, data.necesita} <= hay:
            raise HTTPException(404, "Ese vídeo no está en la hoja")
        if data.video == data.necesita or _cierra_circulo(conn, ruta_id, data.video, data.necesita):
            raise HTTPException(422, "No puede ser: ese vídeo ya va después de este, y se esperarían el uno al otro")
        _poner_dep(conn, ruta_id, data.video, data.necesita)
        return _hoja(conn, ruta_id)


@router.delete("/api/rutas/{ruta_id}/deps/{video}/{necesita}")
def quitar_dependencia(ruta_id: int, video: str, necesita: str):
    with _escritura, get_db() as conn:
        _recoger_flechas(conn, _ruta(conn, ruta_id))
        _quitar_dep(conn, ruta_id, video, necesita)
        return _hoja(conn, ruta_id)


@router.delete("/api/rutas/{ruta_id}")
def borrar(ruta_id: int):
    """La hoja y su tablero van juntos a la papelera. El canal y lo visto no cambian."""
    with _escritura, get_db() as conn:
        ruta = _ruta(conn, ruta_id)
        b = ruta["board_id"] or 0
        tablas = [
            ("rutas", undo.select(conn, "rutas", "id=?", (ruta_id,))),
            *((t, undo.select(conn, t, "ruta_id=?", (ruta_id,))) for t in ("ruta_ramas", "ruta_videos", "ruta_deps")),
            ("boards", undo.select(conn, "boards", "id=?", (b,))),
            *((t, undo.select(conn, t, "board_id=?", (b,))) for t in ("board_canvas", "board_canvas_prev")),
        ]
        token = undo.save_rows(conn, "rows.ruta", tablas, title=ruta["titulo"])
        conn.execute("DELETE FROM rutas WHERE id=?", (ruta_id,))
        conn.execute("DELETE FROM boards WHERE id=?", (b,))
    return {"status": "success", "undo_token": token, "undo_db": "brain"}


# ── Estado de un vídeo ────────────────────────────────────────────────────────


class EstadoIn(BaseModel):
    estado: str = Field(pattern="^(visto|quiero|pendiente)$")
    ruta_id: int


@router.put("/api/resources/youtube/{video_id}/estado")
def cambiar_estado(video_id: str, data: EstadoIn, background_tasks: BackgroundTasks):
    """Lo mismo que marcarlo en el Baúl o verlo con la extensión: «visto» y «quiero verlo» lo guardan en el Baúl."""
    if not VIDEO_RE.match(video_id):
        raise HTTPException(400, "Identificador de vídeo no válido")
    with get_db() as conn:
        ruta = _ruta(conn, data.ruta_id)
        f = conn.execute(
            "SELECT titulo FROM ruta_videos WHERE ruta_id=? AND video_id=?", (data.ruta_id, video_id)
        ).fetchone()
        if not f:
            raise HTTPException(404, "Ese vídeo no está en la hoja")
        canal = _canal_en_baul(conn, ruta["clave"])
        previo = vault.find_video(conn, video_id)
        if previo or data.estado == "pendiente":
            if data.estado != "visto":
                conn.execute("DELETE FROM yt_vistos WHERE video_id=?", (video_id,))
            if previo:
                conn.execute(
                    "UPDATE resources SET watched=?, watch_later=? WHERE id=?",
                    (int(data.estado == "visto"), int(data.estado == "quiero"), previo["id"]),
                )
            if data.estado != "visto":
                return {"status": "success", "estado": data.estado}
    if data.estado == "visto":
        r = youtube_visto(VistoIn(video_id=video_id, channel=ruta["clave"], title=f["titulo"]), background_tasks)
        if not r["tracked"] and not previo:
            raise HTTPException(409, "El canal ya no está en el Baúl: vuelve a guardarlo para marcar sus vídeos")
        return {"status": "success", "estado": "visto"}
    with get_db() as conn:
        conn.execute("DELETE FROM yt_vistos WHERE video_id=?", (video_id,))
    vault.add_resource(
        vault.ResourceIn(
            url=canonical_youtube_url(video_id), category=(canal and canal["category"]) or "General", watch_later=True
        ),
        background_tasks,
    )
    return {"status": "success", "estado": "quiero"}

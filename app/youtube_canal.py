"""
Vídeos y listas de reproducción de un canal de YouTube (para las hojas de ruta, app/rutas.py).

Dos fuentes, con la misma salida (`Canal`):
  · YouTube Data API v3 (oficial) si hay YOUTUBE_API_KEY en .env: la lista entera, con fechas y duraciones.
    Cuota: ~40 unidades de las 10 000 diarias para un canal de 300 vídeos y 30 listas.
  · Sin clave, las páginas públicas del canal (las mismas que abre el navegador, como ya hace app/scraper.py): los
    ~30 vídeos más recientes y lo que haya en sus listas (hasta 100 por lista). `completa` dice si falta algo.

Solo lee: quien llama decide qué se guarda. `conocidos` (ids ya importados) y `listas` ({id: cuántos tenía}) evitan
volver a pedir lo que no ha cambiado. Los errores de red y de cuota salen como YouTubeError con un texto para enseñar.
"""

import json
import os
import re
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import datetime

import httpx

from app.scraper import YT_COOKIES, YT_HEADERS, safe_get
from core.logging_config import get_logger

log = get_logger("youtube")

API = "https://www.googleapis.com/youtube/v3/"
MAX_PAGINA = 6 * 1024 * 1024
MAX_LISTAS = 80  # listas de un canal que se leen como mucho
MAX_VIDEOS = 3000
PAUSA_S = 0.4  # entre páginas públicas: sin prisas
CORTO_S = 60  # la API mezcla los «shorts» con los vídeos: hasta un minuto y sin lista, fuera
_transport: httpx.BaseTransport | None = None  # los tests inyectan un httpx.MockTransport

_ID_VIDEO = re.compile(r"^[\w-]{11}$")
_PRIVADO = {"private video", "deleted video", "vídeo privado", "vídeo eliminado"}


class YouTubeError(Exception):
    """No se pudo leer el canal. El texto es para la persona que usa el panel."""

    def __init__(self, mensaje: str, cuota: bool = False):
        super().__init__(mensaje)
        self.cuota = cuota


@dataclass
class Video:
    id: str
    titulo: str
    duracion_s: int | None = None
    publicado: float | None = None  # epoch; aproximado con las páginas públicas («hace 7 a»)


@dataclass
class Lista:
    id: str
    titulo: str
    total: int
    videos: list[str] | None = None  # en su orden; None = no ha cambiado desde la última vez y no se ha vuelto a leer


@dataclass
class Canal:
    id: str = ""
    titulo: str = ""
    videos: dict[str, Video] = field(default_factory=dict)  # de más nuevo a más antiguo, hasta donde se sabe
    listas: list[Lista] = field(default_factory=list)
    completa: bool = False
    fuente: str = "web"  # web | api
    avisos: list[str] = field(default_factory=list)


Progreso = Callable[[str, int, int], None]


def clave_api() -> str:
    return os.environ.get("YOUTUBE_API_KEY", "").strip()


def leer_canal(
    url: str,
    conocidos: set[str] | None = None,
    listas: dict[str, int] | None = None,
    progreso: Progreso = lambda texto, hecho, total: None,
    cancelado: Callable[[], bool] = lambda: False,
    dormir: Callable[[float], None] = time.sleep,
    estaba_completa: bool = False,
) -> Canal:
    """Lee el canal entero en memoria. Con la API sin cuota o rechazada se sigue con las páginas públicas, avisando."""
    conocidos, listas = conocidos or set(), listas or {}
    clave = clave_api()
    if clave:
        try:
            return _Api(clave, progreso, cancelado, dormir).leer(url, conocidos, listas, estaba_completa)
        except YouTubeError as e:
            if cancelado():
                raise
            log.warning("YouTube: la API no respondió (%s); se usan las páginas públicas", e)
            canal = _Web(progreso, cancelado, dormir).leer(url, conocidos, listas)
            canal.avisos.insert(0, f"{e} Se han usado las páginas públicas del canal.")
            return canal
    return _Web(progreso, cancelado, dormir).leer(url, conocidos, listas)


# ── Un vídeo suelto ───────────────────────────────────────────────────────────

_ENLACE_VIDEO = re.compile(r"(?:youtu\.be/|youtube\.com/(?:watch\?(?:[^\s#]*&)?v=|shorts/|live/))([\w-]{11})")


@dataclass
class Ficha:
    """Lo que dice la página de un vídeo. `sugeridos`: los que el autor enlaza desde él (tarjetas «i»/«?» y pantalla
    final) y `en_descripcion`: los que pone en la descripción, en el orden en que aparecen."""

    id: str
    titulo: str = ""
    duracion_s: int | None = None
    publicado: float | None = None
    canal_id: str = ""
    autor: str = ""
    sugeridos: list[str] = field(default_factory=list)
    en_descripcion: list[str] = field(default_factory=list)


def respuesta_reproductor(html: str) -> dict:
    """El JSON (`ytInitialPlayerResponse`) de la página de un vídeo: título, duración, fecha, tarjetas y pantalla final."""
    m = re.search(r"ytInitialPlayerResponse\s*=\s*(?=\{)", html)
    if not m:
        raise YouTubeError("YouTube no ha devuelto la página del vídeo como se esperaba.")
    try:
        return json.JSONDecoder().raw_decode(html, m.end())[0]
    except ValueError as e:
        raise YouTubeError("La página del vídeo llegó cortada.") from e


def ficha_de(datos: dict, vid: str) -> Ficha:
    det = datos.get("videoDetails") or {}
    micro = (datos.get("microformat") or {}).get("playerMicroformatRenderer") or {}
    f = Ficha(
        id=vid,
        titulo=(det.get("title") or "").strip()[:500],
        duracion_s=int(det["lengthSeconds"]) if str(det.get("lengthSeconds") or "").isdigit() else None,
        publicado=_epoch(micro.get("publishDate") or micro.get("uploadDate")),
        canal_id=det.get("channelId") or "",
        autor=(det.get("author") or "").strip(),
    )
    vistos = {vid}
    for zona in ("cards", "endscreen"):
        for w in buscar(datos.get(zona) or {}, "watchEndpoint"):
            otro = (w or {}).get("videoId") or ""
            if _ID_VIDEO.match(otro) and otro not in vistos:
                vistos.add(otro)
                f.sugeridos.append(otro)
    for otro in _ENLACE_VIDEO.findall(det.get("shortDescription") or ""):
        if otro not in vistos:
            vistos.add(otro)
            f.en_descripcion.append(otro)
    return f


def leer_video(vid: str) -> Ficha:
    """La página pública de un vídeo (una petición, sin clave). YouTubeError si no se puede leer."""
    if not _ID_VIDEO.match(vid or ""):
        raise YouTubeError("Ese no es un vídeo de YouTube.")
    try:
        _r, cuerpo = safe_get(
            f"https://www.youtube.com/watch?v={vid}", max_bytes=MAX_PAGINA, headers=YT_HEADERS, cookies=YT_COOKIES
        )
    except (httpx.HTTPError, ValueError) as e:
        raise YouTubeError("No se pudo leer la página del vídeo.") from e
    return ficha_de(respuesta_reproductor(cuerpo.decode("utf-8", errors="replace")), vid)


# ── Páginas públicas ──────────────────────────────────────────────────────────


def buscar(o, clave: str) -> Iterator:
    """Todos los valores de `clave` en un JSON, a cualquier profundidad y en orden (sin recursión: es muy hondo)."""
    pila = [o]
    while pila:
        x = pila.pop()
        if isinstance(x, dict):
            if clave in x:
                yield x[clave]
            pila.extend(reversed([v for k, v in x.items() if k != clave and isinstance(v, dict | list)]))
        elif isinstance(x, list):
            pila.extend(reversed([v for v in x if isinstance(v, dict | list)]))


def datos_iniciales(html: str) -> dict:
    """El JSON (`ytInitialData`) con el que YouTube pinta la página."""
    m = re.search(r"ytInitialData\s*=\s*(?=\{)", html)
    if not m:
        raise YouTubeError("YouTube no ha devuelto la página del canal como se esperaba. Prueba más tarde.")
    try:
        return json.JSONDecoder().raw_decode(html, m.end())[0]
    except ValueError as e:
        raise YouTubeError("La página del canal llegó cortada. Prueba otra vez.") from e


def segundos(texto: str | None) -> int | None:
    """«1:02:33» → 3753."""
    if not texto or not re.fullmatch(r"\d+(?::\d{2}){1,2}", texto.strip()):
        return None
    total = 0
    for p in texto.strip().split(":"):
        total = total * 60 + int(p)
    return total


# «hace 12 a», «hace 3 sem», «hace 2 meses», «hace 11 días», «hace 5 h»… y «Emitido hace …»
_HACE = re.compile(r"hace\s+(\d+)\s*([a-zñáéíóú]+)", re.IGNORECASE)
_UNIDAD = (("mes", 30.44), ("min", 1 / 1440), ("sem", 7.0), ("seg", 1 / 86400), ("s", 1 / 86400), ("h", 1 / 24))
_UNIDAD_2 = (("a", 365.25), ("d", 1.0), ("m", 30.44))


def fecha_relativa(texto: str, ahora: float | None = None) -> float | None:
    m = _HACE.search(texto or "")
    if not m:
        return None
    n, u = int(m.group(1)), m.group(2).lower()
    for pref, dias in (*_UNIDAD, *_UNIDAD_2):
        if u.startswith(pref):
            return (time.time() if ahora is None else ahora) - n * dias * 86400
    return None


def _texto(o: dict | None) -> str:
    o = o or {}
    return o.get("content") or o.get("simpleText") or "".join(r.get("text", "") for r in o.get("runs") or [])


def _partes(meta: dict) -> list[dict]:
    filas = ((meta.get("metadata") or {}).get("contentMetadataViewModel") or {}).get("metadataRows") or []
    return [p.get("text") or {} for f in filas for p in f.get("metadataParts") or []]


def _insignias(nodo: dict) -> list[str]:
    return [b.get("text") or "" for b in buscar(nodo.get("contentImage") or {}, "thumbnailBadgeViewModel")]


def videos_de(datos: dict, canal_id: str = "") -> list[Video]:
    """Vídeos de una página (pestaña «Vídeos» o una lista), en su orden. Con `canal_id`, solo los de ese canal: una
    lista puede llevar vídeos de otros."""
    out, vistos = [], set()
    for n in buscar(datos, "lockupViewModel"):
        vid = n.get("contentId") or ""
        if n.get("contentType") != "LOCKUP_CONTENT_TYPE_VIDEO" or not _ID_VIDEO.match(vid) or vid in vistos:
            continue
        meta = (n.get("metadata") or {}).get("lockupMetadataViewModel") or {}
        titulo = _texto(meta.get("title")).strip()
        if not titulo or titulo.lower().strip("[]") in _PRIVADO:
            continue
        partes = _partes(meta)
        autores = {b.get("browseId") for b in buscar(partes, "browseEndpoint")}
        autores = {a for a in autores if a and a.startswith("UC")}
        if canal_id and autores and canal_id not in autores:
            continue
        dur = next((s for s in map(segundos, _insignias(n)) if s is not None), None)
        fecha = next((f for f in (fecha_relativa(_texto(p)) for p in partes) if f is not None), None)
        vistos.add(vid)
        out.append(Video(vid, titulo[:500], dur, fecha))
    for r in buscar(datos, "playlistVideoRenderer"):  # el diseño anterior, que YouTube sigue sirviendo a ratos
        vid, titulo = r.get("videoId") or "", _texto(r.get("title")).strip()
        if not _ID_VIDEO.match(vid) or vid in vistos or not titulo or titulo.lower().strip("[]") in _PRIVADO:
            continue
        autores = {b.get("browseId") for b in buscar(r.get("shortBylineText") or {}, "browseEndpoint")}
        if canal_id and autores and canal_id not in autores:
            continue
        seg = r.get("lengthSeconds")
        vistos.add(vid)
        out.append(Video(vid, titulo[:500], int(seg) if str(seg or "").isdigit() else None))
    return out


def listas_de(datos: dict) -> list[Lista]:
    out, vistas = [], set()
    for n in buscar(datos, "lockupViewModel"):
        pid = n.get("contentId") or ""
        # Los pódcast (contentType …_PODCAST) son otra cosa: episodios largos que no forman parte del recorrido
        if n.get("contentType") != "LOCKUP_CONTENT_TYPE_PLAYLIST" or pid in vistas:
            continue
        if not re.fullmatch(r"[\w-]{10,64}", pid):
            continue
        titulo = _texto(((n.get("metadata") or {}).get("lockupMetadataViewModel") or {}).get("title")).strip()
        num = next((re.sub(r"\D", "", t) for t in _insignias(n) if re.search(r"\d", t)), "")
        vistas.add(pid)
        if titulo:
            out.append(Lista(pid, titulo[:200], int(num or 0)))
    return out


class _Web:
    def __init__(self, progreso: Progreso, cancelado, dormir):
        self.progreso, self.cancelado, self.dormir = progreso, cancelado, dormir

    def _pagina(self, url: str, obligatoria: bool = True) -> dict:
        for intento in range(3):
            if self.cancelado():
                raise YouTubeError("Cancelado")
            try:
                _r, cuerpo = safe_get(url, max_bytes=MAX_PAGINA, headers=YT_HEADERS, cookies=YT_COOKIES)
                return datos_iniciales(cuerpo.decode("utf-8", errors="replace"))
            except httpx.HTTPStatusError as e:
                codigo = e.response.status_code
                if codigo == 404:
                    raise YouTubeError("YouTube no encuentra ese canal: puede que haya cambiado de dirección.") from e
                if codigo == 429:  # insistir solo lo alarga
                    raise YouTubeError("YouTube pide esperar (demasiadas peticiones). Prueba en un rato.") from e
                fallo: Exception = e
            except (httpx.HTTPError, ValueError, YouTubeError) as e:  # red, DNS (UnsafeURLError) o página rara
                fallo = e
            if not obligatoria and intento == 1:
                break
            self.dormir(1.5 * 2**intento)
        if isinstance(fallo, YouTubeError):
            raise fallo
        raise YouTubeError("No se pudo conectar con YouTube. Revisa la conexión y vuelve a probar.") from fallo

    def leer(self, url: str, conocidos: set[str], listas: dict[str, int]) -> Canal:
        base = base_canal(url)
        self.progreso("Leyendo los vídeos del canal", 0, 0)
        datos = self._pagina(f"{base}/videos")
        meta = next(buscar(datos, "channelMetadataRenderer"), {}) or {}
        canal = Canal(id=meta.get("externalId") or "", titulo=(meta.get("title") or "").strip(), fuente="web")
        for i, v in enumerate(videos_de(datos)):  # de más nuevo a más antiguo: desempata los «hace 2 años»
            v.publicado = v.publicado - i * 60 if v.publicado else None
            canal.videos[v.id] = v
        rejilla = next(buscar(datos, "richGridRenderer"), {}) or {}
        canal.completa = not any("continuationItemRenderer" in c for c in rejilla.get("contents") or [])
        try:
            self.dormir(PAUSA_S)
            canal.listas = listas_de(self._pagina(f"{base}/playlists", obligatoria=False))[:MAX_LISTAS]
        except YouTubeError as e:
            if self.cancelado():
                raise
            canal.avisos.append("No se pudieron leer las listas del canal: se ha ordenado solo por los títulos.")
            log.info("YouTube: sin listas de %s (%s)", base, e)
        for i, lista in enumerate(canal.listas):
            if lista.total and listas.get(lista.id) == lista.total:
                continue  # igual que la última vez
            self.progreso(f"Lista «{lista.titulo}»", i, len(canal.listas))
            self.dormir(PAUSA_S)
            try:
                pagina = self._pagina(f"https://www.youtube.com/playlist?list={lista.id}", obligatoria=False)
            except YouTubeError as e:
                if self.cancelado() or "esperar" in str(e):
                    raise
                lista.total = -1  # sin recordar: la próxima vez se vuelve a intentar
                canal.avisos.append(f"No se pudo leer la lista «{lista.titulo}».")
                continue
            vs = videos_de(pagina, canal.id)
            lista.videos = [v.id for v in vs]
            for v in vs:
                previo = canal.videos.get(v.id)
                if previo is None:
                    canal.videos[v.id] = v
                elif previo.publicado is None:
                    previo.publicado = v.publicado
        if not canal.videos:
            raise YouTubeError("No se ha encontrado ningún vídeo en el canal.")
        return canal


def base_canal(url: str) -> str:
    """Dirección del canal sin pestañas ni parámetros: https://www.youtube.com/@nombre"""
    m = re.search(r"youtube\.com/(@[^/?#\s]+|(?:channel|c|user)/[^/?#\s]+)", url)
    if not m:
        raise YouTubeError("Ese recurso no es un canal de YouTube.")
    return "https://www.youtube.com/" + m.group(1)


# ── API oficial ───────────────────────────────────────────────────────────────


def duracion_iso(texto: str | None) -> int | None:
    """«PT1H2M3S» → 3723."""
    m = re.fullmatch(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?", texto or "")
    if not m:
        return None
    d, h, mi, s = (int(x or 0) for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + s


def _epoch(iso: str | None) -> float | None:
    try:
        return datetime.fromisoformat((iso or "").replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


class _Api:
    def __init__(self, clave: str, progreso: Progreso, cancelado, dormir):
        self.clave, self.progreso, self.cancelado, self.dormir = clave, progreso, cancelado, dormir
        self.http: httpx.Client | None = None

    def _pide(self, recurso: str, **params) -> dict:
        assert self.http is not None
        for intento in range(3):
            if self.cancelado():
                raise YouTubeError("Cancelado")
            try:
                # La clave va en una cabecera, no en la dirección: así no acaba en ningún registro
                r = self.http.get(API + recurso, params=params, headers={"X-Goog-Api-Key": self.clave})
            except httpx.HTTPError as e:
                if intento == 2:
                    raise YouTubeError("No se pudo conectar con la API de YouTube.") from e
                self.dormir(1.5 * 2**intento)
                continue
            if r.status_code == 200:
                return r.json()
            motivo = _motivo(r)
            if motivo in ("quotaExceeded", "dailyLimitExceeded"):
                raise YouTubeError("Se ha agotado la cuota diaria de la API de YouTube.", cuota=True)
            if r.status_code == 404:
                return {}
            if r.status_code in (400, 401, 403) and motivo not in ("rateLimitExceeded", "userRateLimitExceeded"):
                raise YouTubeError("La API de YouTube no acepta la clave (YOUTUBE_API_KEY).")
            if intento < 2:
                self.dormir(1.5 * 2**intento)
        raise YouTubeError("La API de YouTube no responde ahora mismo.")

    def _paginas(self, recurso: str, **params) -> Iterator[dict]:
        token = ""
        for _ in range(MAX_VIDEOS // 50):
            d = self._pide(recurso, maxResults=50, **params, **({"pageToken": token} if token else {}))
            yield d
            token = d.get("nextPageToken") or ""
            if not token:
                return

    def leer(self, url: str, conocidos: set[str], listas: dict[str, int], estaba_completa: bool) -> Canal:
        base = base_canal(url)
        nombre = base.rsplit("/", 1)[1]
        with httpx.Client(timeout=15, transport=_transport) as self.http:
            self.progreso("Leyendo el canal", 0, 0)
            if nombre.startswith("@"):
                quien = {"forHandle": httpx.URL(base).path.rsplit("/", 1)[1]}
            elif "/channel/" in base:
                quien = {"id": nombre}
            else:  # /user/… (los /c/… antiguos no se pueden buscar por la API)
                quien = {"forUsername": nombre}
            d = self._pide("channels", part="snippet,contentDetails,statistics", **quien)
            if not d.get("items"):
                raise YouTubeError("La API de YouTube no encuentra ese canal.")
            c = d["items"][0]
            canal = Canal(id=c["id"], titulo=c["snippet"]["title"], fuente="api", completa=True)
            total = int(c.get("statistics", {}).get("videoCount") or 0)
            subidas = c["contentDetails"]["relatedPlaylists"]["uploads"]
            for p in self._paginas("playlistItems", part="snippet,contentDetails", playlistId=subidas):
                ids = self._recoge(p, canal)
                self.progreso("Leyendo los vídeos del canal", len(canal.videos), total)
                if estaba_completa and any(i in conocidos for i in ids):
                    break  # van de más nuevo a más antiguo: lo que sigue ya se tiene
            subidos = set(canal.videos)
            propias = []
            for p in self._paginas("playlists", part="snippet,contentDetails", channelId=canal.id):
                for it in p.get("items") or []:
                    propias.append(
                        Lista(it["id"], it["snippet"]["title"][:200], int(it["contentDetails"].get("itemCount") or 0))
                    )
            canal.listas = propias[:MAX_LISTAS]
            for i, lista in enumerate(canal.listas):
                if not lista.total or listas.get(lista.id) == lista.total:
                    continue
                self.progreso(f"Lista «{lista.titulo}»", i, len(canal.listas))
                lista.videos = []
                for p in self._paginas("playlistItems", part="snippet,contentDetails", playlistId=lista.id):
                    lista.videos += self._recoge(p, canal)
            self._duraciones(canal, conocidos)
            en_lista = {v for lista in canal.listas for v in lista.videos or []}
            for vid in subidos - en_lista - conocidos:
                v = canal.videos[vid]
                if (v.duracion_s is not None and v.duracion_s <= CORTO_S) or "#short" in v.titulo.lower():
                    del canal.videos[vid]
        if not canal.videos and not conocidos:
            raise YouTubeError("No se ha encontrado ningún vídeo en el canal.")
        return canal

    def _recoge(self, pagina: dict, canal: Canal) -> list[str]:
        ids = []
        for it in pagina.get("items") or []:
            s, vid = it.get("snippet") or {}, (it.get("contentDetails") or {}).get("videoId") or ""
            titulo = (s.get("title") or "").strip()
            if not _ID_VIDEO.match(vid) or not titulo or titulo.lower() in _PRIVADO:
                continue
            if s.get("videoOwnerChannelId") not in (None, canal.id):
                continue
            ids.append(vid)
            if vid not in canal.videos and len(canal.videos) < MAX_VIDEOS:
                fecha = _epoch((it.get("contentDetails") or {}).get("videoPublishedAt"))
                canal.videos[vid] = Video(vid, titulo[:500], None, fecha)
        return ids

    def _duraciones(self, canal: Canal, conocidos: set[str]) -> None:
        faltan = [i for i in canal.videos if i not in conocidos]
        for k in range(0, len(faltan), 50):
            self.progreso("Leyendo las duraciones", k, len(faltan))
            d = self._pide("videos", part="contentDetails", id=",".join(faltan[k : k + 50]), maxResults=50)
            for it in d.get("items") or []:
                if it["id"] in canal.videos:
                    canal.videos[it["id"]].duracion_s = duracion_iso((it.get("contentDetails") or {}).get("duration"))


def _motivo(r: httpx.Response) -> str:
    try:
        return r.json()["error"]["errors"][0]["reason"]
    except (ValueError, KeyError, IndexError, TypeError):
        return ""

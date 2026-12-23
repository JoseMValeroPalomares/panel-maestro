"""Convertidor (Herramientas → Convertidor; front `static/js/convertir.js`): lo que el navegador no sabe hacer solo.
Imágenes con Pillow (SVG con rsvg-convert y HEIC con magick, si están), audio y vídeo con ffmpeg. PDF → imágenes o
texto, tablas (CSV, JSON, XLSX) y Markdown → HTML se hacen en el navegador.

    GET  /api/convertir/formatos   qué sale de cada tipo en este equipo (según lo instalado)
    POST /api/convertir/archivo    archivo + a (formato) + calidad (1–100) + lado (px, 0 = igual) → el convertido
    POST /api/convertir/pdf        varias imágenes (en orden) → un PDF, una por página

Nada se guarda: cada petición usa un directorio temporal que se borra al terminar (también si falla). El tipo se
decide por la firma, no por el nombre. Pillow solo abre formatos de imagen de mapa de bits (nunca EPS ni PDF, que
llamarían a Ghostscript) y con tope de píxeles; ffmpeg lee con el demuxer forzado y `-protocol_whitelist file`
(las mismas reglas que SinRastro, `app/sinrastro.py`).
"""

import functools
import io
import shutil
import subprocess
import tempfile
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, ImageOps, features
from starlette.background import BackgroundTask

from app import sinrastro

router = APIRouter(prefix="/api/convertir")

MAX_IMAGEN = 100 * 1024 * 1024  # 100 MB por imagen
MAX_PDF_TOTAL = 300 * 1024 * 1024
MAX_PDF_IMAGENES = 200
MAX_PIXELES = 89_000_000  # el aviso de Pillow (~9 400 × 9 400); se comprueba antes de decodificar
TIEMPO_EXTERNO = 60  # s (rsvg-convert, magick)

# Solo mapa de bits: ni EPS/PS (Ghostscript) ni PDF
ENTRADA_PIL = [
    "PNG", "JPEG", "MPO", "WEBP", "GIF", "BMP", "DIB", "TIFF", "ICO", "PPM", "TGA", "QOI", "PCX", "ICNS", "AVIF",
]  # fmt: skip

# formato de salida → (extensión, formato de Pillow, mime)
IMAGEN = {
    "png": ("png", "PNG", "image/png"),
    "jpg": ("jpg", "JPEG", "image/jpeg"),
    "webp": ("webp", "WEBP", "image/webp"),
    "avif": ("avif", "AVIF", "image/avif"),
    "gif": ("gif", "GIF", "image/gif"),
    "bmp": ("bmp", "BMP", "image/bmp"),
    "tiff": ("tiff", "TIFF", "image/tiff"),
    "ico": ("ico", "ICO", "image/x-icon"),
    "pdf": ("pdf", "PDF", "application/pdf"),
}
ANIMABLES = {"gif", "webp", "png"}

# formato de salida → (extensión, mime, argumentos de ffmpeg según la calidad alta/media/baja)
AUDIO = {
    "mp3": ("mp3", "audio/mpeg", lambda q: ["-c:a", "libmp3lame", "-q:a", {"alta": "0", "media": "2", "baja": "6"}[q]]),
    "m4a": ("m4a", "audio/mp4", lambda q: ["-c:a", "aac", "-b:a", {"alta": "256k", "media": "192k", "baja": "96k"}[q]]),
    "ogg": ("ogg", "audio/ogg", lambda q: ["-c:a", "libvorbis", "-q:a", {"alta": "7", "media": "5", "baja": "2"}[q]]),
    "opus": ("opus", "audio/ogg", lambda q: ["-c:a", "libopus", "-b:a", {"alta": "160k", "media": "112k", "baja": "64k"}[q]]),
    "flac": ("flac", "audio/flac", lambda q: ["-c:a", "flac"]),
    "wav": ("wav", "audio/wav", lambda q: ["-c:a", "pcm_s16le"]),
}  # fmt: skip
VIDEO = {
    "mp4": ("mp4", "video/mp4"),
    "webm": ("webm", "video/webm"),
    "mkv": ("mkv", "video/x-matroska"),
    "gif": ("gif", "image/gif"),
}
CRF = {"mp4": {"alta": 19, "media": 23, "baja": 29}, "webm": {"alta": 28, "media": 33, "baja": 40}}
SOLO_AUDIO = {"mp3", "m4a", "ogg", "opus", "flac", "wav", "aac"}


def _calidad(calidad: int) -> str:
    return "alta" if calidad >= 85 else "media" if calidad >= 60 else "baja"


@functools.cache
def _herramienta(nombre: str) -> str | None:
    return shutil.which(nombre)


@functools.cache
def _magick_heic() -> bool:
    exe = _herramienta("magick")
    if not exe:
        return False
    try:
        r = subprocess.run([exe, "-list", "format"], capture_output=True, timeout=10, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return any(ln.strip().upper().startswith("HEIC") for ln in r.stdout.decode("utf-8", "replace").splitlines())


def capacidades() -> dict:
    avif = bool(features.check("avif"))
    imagen = [f for f in IMAGEN if f != "avif" or avif]
    ffmpeg = bool(_herramienta("ffmpeg"))
    return {
        "imagen": imagen,
        "svg": bool(_herramienta("rsvg-convert")),
        "heic": _magick_heic(),
        "audio": list(AUDIO) if ffmpeg else [],
        "video": [*VIDEO, *AUDIO] if ffmpeg else [],
        "max_imagen": MAX_IMAGEN,
        "max_media": sinrastro.MAX_BYTES,
    }


def tipo(cabeza: bytes, nombre: str = "") -> tuple[str, str | None]:
    """→ (tipo, formato de media): «heic», «svg», «audio», «video» o «imagen» (Pillow dirá si lo es)."""
    if cabeza[4:8] == b"ftyp" and cabeza[8:12] in (b"heic", b"heix", b"hevc", b"heim", b"heis", b"mif1", b"msf1"):
        return "heic", None
    if cabeza[4:8] == b"ftyp" and cabeza[8:12] in (b"avif", b"avis"):
        return "imagen", None
    texto = cabeza.lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    if texto.startswith(b"<svg") or (texto.startswith(b"<?xml") and b"<svg" in cabeza.lower()):
        return "svg", None
    fmt = sinrastro.detectar(cabeza, nombre)
    if fmt:
        return ("audio" if fmt in SOLO_AUDIO else "video"), fmt
    return "imagen", None


def _recibir(archivo: UploadFile, tmp: Path, nombre: str, maximo: int) -> tuple[Path, bytes]:
    """Copia lo subido a `tmp/nombre` sin pasar de `maximo` → (ruta, primeros 512 bytes)."""
    ruta = tmp / nombre
    cabeza = archivo.file.read(512)
    total = len(cabeza)
    with open(ruta, "wb") as f:
        f.write(cabeza)
        while chunk := archivo.file.read(1024 * 1024):
            total += len(chunk)
            if total > maximo:
                raise HTTPException(status_code=413, detail=f"El archivo pasa de {maximo // (1024 * 1024)} MB")
            f.write(chunk)
    if total == 0:
        raise HTTPException(status_code=400, detail="El archivo está vacío")
    return ruta, cabeza


def _externo(args: list[str], que: str) -> None:
    try:
        r = subprocess.run(args, capture_output=True, timeout=TIEMPO_EXTERNO, check=False)
    except subprocess.TimeoutExpired as e:
        raise HTTPException(status_code=504, detail=f"{que} tardó demasiado") from e
    if r.returncode != 0:
        raise HTTPException(status_code=422, detail=f"{que} no pudo leer el archivo")


def _abrir(ruta: Path, clase: str, lado: int) -> Image.Image:
    """La imagen lista para guardar (SVG y HEIC se pasan antes a PNG con su programa)."""
    if clase == "svg":
        exe = _herramienta("rsvg-convert")
        if not exe:
            raise HTTPException(status_code=415, detail="Para SVG hace falta rsvg-convert (librsvg) en el equipo")
        png = ruta.with_name("svg.png")
        tam = ["-w", str(lado)] if lado else []
        # rsvg-convert solo carga recursos de la carpeta del archivo, y en el temporal no hay nada más
        _externo([exe, *tam, "-a", "-o", str(png), str(ruta)], "rsvg-convert")
        ruta = png
    elif clase == "heic":
        exe = _herramienta("magick")
        if not exe or not _magick_heic():
            raise HTTPException(status_code=415, detail="Este equipo no sabe abrir HEIC (falta libheif en ImageMagick)")
        png = ruta.with_name("heic.png")
        _externo([exe, f"heic:{ruta}[0]", "-auto-orient", f"png:{png}"], "magick")
        ruta = png
    try:
        Image.init()  # registra todos los lectores (sin esto, MPO o ICNS pueden no estar aún)
        img = Image.open(ruta, formats=[f for f in ENTRADA_PIL if f in Image.OPEN])
        if img.width * img.height > MAX_PIXELES:
            img.close()
            raise HTTPException(status_code=413, detail="La imagen tiene demasiados píxeles")
        img.load()
    except Image.DecompressionBombError as e:
        raise HTTPException(status_code=413, detail="La imagen tiene demasiados píxeles") from e
    except (OSError, SyntaxError, ValueError) as e:
        raise HTTPException(status_code=415, detail="No es una imagen que se pueda convertir") from e
    return img


def _cuadros(img: Image.Image, lado: int, destino: str) -> list[Image.Image]:
    """Los cuadros a guardar (uno salvo animaciones hacia GIF/WebP/APNG), girados según el EXIF y reducidos."""
    animada = getattr(img, "n_frames", 1) > 1 and destino in ANIMABLES
    cuadros = []
    for i in range(img.n_frames if animada else 1):
        if animada:
            img.seek(i)
        c = img.copy() if animada else ImageOps.exif_transpose(img.copy())
        if lado and max(c.size) > lado:
            c.thumbnail((lado, lado), Image.Resampling.LANCZOS)
        cuadros.append(c)
    return cuadros


def _modo(c: Image.Image, destino: str) -> Image.Image:
    if c.mode == "P" and destino not in ("gif", "png", "bmp", "tiff"):
        c = c.convert("RGBA")
    if c.mode in ("I;16", "I", "F"):
        c = ImageOps.autocontrast(c.convert("I").point(lambda v: v / 256).convert("L"))
    if c.mode == "CMYK" and destino not in ("jpg", "tiff", "pdf"):
        c = c.convert("RGB")
    con_alfa = c.mode in ("RGBA", "LA", "PA") or (c.mode == "P" and "transparency" in c.info)
    if destino in ("jpg", "pdf", "bmp") and con_alfa:
        fondo = Image.new("RGB", c.size, (255, 255, 255))
        rgba = c.convert("RGBA")
        fondo.paste(rgba, mask=rgba.getchannel("A"))
        return fondo
    if destino in ("jpg", "pdf") and c.mode not in ("RGB", "L", "CMYK"):
        return c.convert("RGB")
    return c


def guardar_imagen(img: Image.Image, destino: str, calidad: int, lado: int) -> bytes:
    """Imagen → bytes del formato pedido, sin metadatos (ni EXIF, ni XMP, ni ICC salvo en JPG/WebP/AVIF)."""
    _, pil, _ = IMAGEN[destino]
    cuadros = [_modo(c, destino) for c in _cuadros(img, lado, destino)]
    primero = cuadros[0]
    opts: dict = {}
    icc = img.info.get("icc_profile")
    if destino in ("jpg", "webp", "avif"):
        opts["quality"] = max(1, min(100, calidad))
        if icc:
            opts["icc_profile"] = icc
    if destino == "jpg":
        opts.update(optimize=True, progressive=True)
    elif destino == "png":
        opts["optimize"] = len(cuadros) == 1 and primero.width * primero.height < 4_000_000
    elif destino == "webp":
        opts["method"] = 4
        if calidad >= 100:
            opts["lossless"] = True
    elif destino == "ico":
        lados = [s for s in (16, 24, 32, 48, 64, 128, 256) if s <= max(primero.size)] or [16]
        opts["sizes"] = [(s, s) for s in lados]
        if primero.width != primero.height:
            m = max(primero.size)
            lienzo = Image.new("RGBA", (m, m), (0, 0, 0, 0))
            lienzo.paste(primero, ((m - primero.width) // 2, (m - primero.height) // 2))
            primero = lienzo
    elif destino == "tiff":
        opts["compression"] = "tiff_deflate"
    elif destino == "pdf":
        opts["resolution"] = 150.0
    if len(cuadros) > 1:
        opts.update(save_all=True, append_images=cuadros[1:], loop=img.info.get("loop", 0))
        if "duration" in img.info:
            opts["duration"] = img.info["duration"]
        if destino == "gif":
            opts["disposal"] = 2
    buf = io.BytesIO()
    primero.save(buf, pil, **opts)
    return buf.getvalue()


def _nombre(original: str, ext: str) -> str:
    base = Path(original or "archivo").stem.strip() or "archivo"
    return f"{base[:120]}.{ext}"


def _media(ruta: Path, fmt: str, clase: str, destino: str, calidad: int, lado: int, tmp: Path) -> tuple[Path, str]:
    if destino in AUDIO:
        ext, mime, args = AUDIO[destino]
        cod = [*args(_calidad(calidad)), "-vn", "-map", "0:a:0"]
    elif clase == "video" and destino in VIDEO:
        ext, mime = VIDEO[destino]
        q = _calidad(calidad)
        escala = f"scale='min({lado},iw)':-2" if lado else "scale=trunc(iw/2)*2:trunc(ih/2)*2"
        if destino == "gif":
            ancho = lado or {"alta": 720, "media": 480, "baja": 320}[q]
            fps = {"alta": 15, "media": 12, "baja": 10}[q]
            filtro = f"fps={fps},scale='min({ancho},iw)':-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4"  # noqa: E501
            cod = ["-filter_complex", f"[0:v:0]{filtro}", "-an", "-loop", "0"]
        elif destino == "webm":
            cod = ["-map", "0:v:0", "-map", "0:a:0?", "-vf", escala, "-c:v", "libvpx-vp9", "-crf", str(CRF["webm"][q])]
            cod += [
                "-b:v",
                "0",
                "-row-mt",
                "1",
                "-deadline",
                "good",
                "-cpu-used",
                "4",
                "-c:a",
                "libopus",
                "-b:a",
                "128k",
            ]
        else:
            cod = ["-map", "0:v:0", "-map", "0:a:0?", "-vf", escala, "-c:v", "libx264", "-crf", str(CRF["mp4"][q])]
            cod += ["-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k"]
            if destino == "mp4":
                cod += ["-movflags", "+faststart"]
    else:
        raise HTTPException(status_code=400, detail=f"De {clase} no se puede pasar a {destino}")
    salida = tmp / f"out.{ext}"
    entrada = ["-protocol_whitelist", "file", "-f", sinrastro.FORMATOS[fmt][1], "-i", str(ruta)]
    r = sinrastro._correr([*entrada, *cod, "-map_metadata", "-1", "-map_chapters", "-1", "-y", str(salida)])
    if r.returncode != 0 or not salida.is_file() or salida.stat().st_size == 0:
        lineas = [x for x in r.stderr.decode("utf-8", "replace").replace(str(tmp), "").splitlines() if x.strip()]
        raise HTTPException(status_code=422, detail=f"ffmpeg no pudo convertirlo: {(lineas or [''])[-1][:160]}")
    return salida, mime


def _validar(destino: str, calidad: int, lado: int) -> str:
    destino = (destino or "").lower().strip().lstrip(".")
    destino = {"jpeg": "jpg", "tif": "tiff"}.get(destino, destino)
    if not 1 <= calidad <= 100:
        raise HTTPException(status_code=400, detail="La calidad va de 1 a 100")
    if not 0 <= lado <= 16384:
        raise HTTPException(status_code=400, detail="El lado máximo va de 0 (igual) a 16384 px")
    return destino


@router.get("/formatos")
def api_formatos():
    return capacidades()


@router.post("/archivo")
def api_archivo(
    archivo: UploadFile = File(...),
    a: str = Form(...),
    calidad: int = Form(85),
    lado: int = Form(0),
):
    destino = _validar(a, calidad, lado)
    tmp = Path(tempfile.mkdtemp(prefix="convertir-"))
    try:
        cabeza = archivo.file.read(512)
        archivo.file.seek(0)
        clase, fmt = tipo(cabeza, archivo.filename or "")
        if clase in ("audio", "video"):
            ruta, _ = _recibir(archivo, tmp, f"in.{sinrastro.FORMATOS[fmt][0]}", sinrastro.MAX_BYTES)
            salida, mime = _media(ruta, fmt, clase, destino, calidad, lado, tmp)
            nombre = _nombre(archivo.filename or "", salida.suffix.lstrip("."))
        else:
            if destino not in IMAGEN or (destino == "avif" and not features.check("avif")):
                raise HTTPException(status_code=400, detail=f"Una imagen no se puede pasar a {destino}")
            ruta, _ = _recibir(archivo, tmp, "in.svg" if clase == "svg" else "in", MAX_IMAGEN)
            img = _abrir(ruta, clase, lado)
            try:
                datos = guardar_imagen(img, destino, calidad, lado)
            finally:
                img.close()
            ext, _, mime = IMAGEN[destino]
            salida = tmp / f"out.{ext}"
            salida.write_bytes(datos)
            nombre = _nombre(archivo.filename or "", ext)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return FileResponse(
        salida,
        media_type=mime,
        filename=nombre,
        headers={"Cache-Control": "no-store"},
        background=BackgroundTask(shutil.rmtree, tmp, ignore_errors=True),
    )


@router.post("/pdf")
def api_pdf(
    archivos: list[UploadFile] = File(...),
    calidad: int = Form(85),
    lado: int = Form(0),
    nombre: str = Form("imagenes"),
):
    _validar("pdf", calidad, lado)
    if not archivos:
        raise HTTPException(status_code=400, detail="No hay imágenes")
    if len(archivos) > MAX_PDF_IMAGENES:
        raise HTTPException(status_code=413, detail=f"Como mucho {MAX_PDF_IMAGENES} imágenes en un PDF")
    tmp = Path(tempfile.mkdtemp(prefix="convertir-"))
    try:
        paginas: list[Image.Image] = []
        total = 0
        for i, arch in enumerate(archivos):
            cabeza = arch.file.read(512)
            arch.file.seek(0)
            clase, _ = tipo(cabeza, arch.filename or "")
            if clase in ("audio", "video"):
                raise HTTPException(status_code=415, detail=f"«{arch.filename}» no es una imagen")
            ruta, _ = _recibir(arch, tmp, f"in{i}.svg" if clase == "svg" else f"in{i}", MAX_IMAGEN)
            total += ruta.stat().st_size
            if total > MAX_PDF_TOTAL:
                raise HTTPException(status_code=413, detail="Las imágenes juntas pasan de 300 MB")
            with _abrir(ruta, clase, lado) as img:
                c = _modo(_cuadros(img, lado, "pdf")[0], "pdf")
                if calidad < 100 and c.mode == "RGB":
                    # JPEG dentro del PDF: mucho más pequeño que el PNG que pondría Pillow
                    buf = io.BytesIO()
                    c.save(buf, "JPEG", quality=calidad, optimize=True)
                    c = Image.open(io.BytesIO(buf.getvalue()))
                    c.load()
                paginas.append(c)
            ruta.unlink(missing_ok=True)
        salida = tmp / "out.pdf"
        paginas[0].save(salida, "PDF", save_all=True, append_images=paginas[1:], resolution=150.0)
        for p in paginas:
            p.close()
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return FileResponse(
        salida,
        media_type="application/pdf",
        filename=_nombre(nombre, "pdf"),
        headers={"Cache-Control": "no-store"},
        background=BackgroundTask(shutil.rmtree, tmp, ignore_errors=True),
    )

"""SinRastro (Herramientas → SinRastro; front `static/js/sinrastro/`): solo audio y vídeo pasan por aquí. Imágenes,
PDF y Office se limpian en el navegador; esto hace lo que en el proyecto original hacía ffmpeg.wasm, con el ffmpeg
del equipo.

    POST /api/sinrastro/sondear    archivo → {log}: lo que dice `ffmpeg -i` (el front lo lee con parseFfmpegLog)
    POST /api/sinrastro/limpiar    archivo → el archivo sin etiquetas (-map_metadata -1, -c copy, bitexact)
                                   cabecera X-Sinrastro-Omitidas: 1 si hubo que dejar fuera pistas secundarias

Nada se guarda: cada petición usa un directorio temporal que se borra al terminar (también si falla). El formato se
decide por la firma del archivo, nunca por el nombre, y se fuerza el demuxer (`-f`) con `-protocol_whitelist file`:
una lista HLS o un «concat» disfrazados no pueden leer otros archivos del equipo ni ir a la red.
"""

import shutil
import subprocess
import tempfile
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

router = APIRouter(prefix="/api/sinrastro")

MAX_BYTES = 2 * 1024 * 1024 * 1024  # 2 GB
TIEMPO_MAX = 15 * 60  # s
MAX_LOG = 200_000

# formato → (extensión, demuxer de ffmpeg, mime)
FORMATOS = {
    "mp3": ("mp3", "mp3", "audio/mpeg"),
    "mp4": ("mp4", "mov", "video/mp4"),
    "m4a": ("m4a", "mov", "audio/mp4"),
    "m4v": ("m4v", "mov", "video/x-m4v"),
    "mov": ("mov", "mov", "video/quicktime"),
    "3gp": ("3gp", "mov", "video/3gpp"),
    "mkv": ("mkv", "matroska", "video/x-matroska"),
    "webm": ("webm", "matroska", "video/webm"),
    "ogg": ("ogg", "ogg", "audio/ogg"),
    "opus": ("opus", "ogg", "audio/ogg"),
    "flac": ("flac", "flac", "audio/flac"),
    "wav": ("wav", "wav", "audio/wav"),
    "avi": ("avi", "avi", "video/x-msvideo"),
    "aac": ("aac", "aac", "audio/aac"),
}


def detectar(cabeza: bytes, nombre: str = "") -> str | None:
    """Formato por la firma, con las mismas reglas que `static/js/sinrastro/core/formats.js` (el nombre solo
    desempata dentro de una familia: mp4/m4v/mov/m4a, mkv/webm, ogg/opus, y el MP3 sin ID3)."""
    ext = Path(nombre).suffix.lower().lstrip(".")
    b = cabeza
    if b[4:8] == b"ftyp":
        marca = b[8:12]
        if marca == b"qt  ":
            return "mov"
        if marca in (b"M4A ", b"M4B "):
            return "m4a"
        if marca.startswith(b"3g"):
            return "3gp"
        return ext if ext in ("m4v", "mov", "m4a") else "mp4"
    if b[:3] == b"ID3" or (len(b) > 1 and b[0] == 0xFF and (b[1] & 0xE0) == 0xE0 and ext == "mp3"):
        return "mp3"
    if len(b) > 1 and b[0] == 0xFF and (b[1] & 0xF6) == 0xF0:
        return "aac"
    if b[:4] == b"fLaC":
        return "flac"
    if b[:4] == b"OggS":
        return "opus" if ext == "opus" else "ogg"
    if b[:4] == b"RIFF" and b[8:12] == b"WAVE":
        return "wav"
    if b[:4] == b"RIFF" and b[8:12] == b"AVI ":
        return "avi"
    if b[:4] == b"\x1a\x45\xdf\xa3":
        return "webm" if ext == "webm" else "mkv"
    return None


def _ffmpeg() -> str:
    exe = shutil.which("ffmpeg")
    if not exe:
        raise HTTPException(status_code=503, detail="Falta ffmpeg en el equipo: instálalo para limpiar audio y vídeo")
    return exe


def _recibir(archivo: UploadFile) -> tuple[Path, str]:
    """Copia lo subido a un directorio temporal nuevo → (directorio, formato). Quien llama lo borra."""
    tmp = Path(tempfile.mkdtemp(prefix="sinrastro-"))
    try:
        cabeza = archivo.file.read(64)
        fmt = detectar(cabeza, archivo.filename or "")
        if not fmt:
            raise HTTPException(status_code=415, detail="No es un archivo de audio o vídeo que se pueda limpiar")
        total = len(cabeza)
        with open(tmp / f"in.{FORMATOS[fmt][0]}", "wb") as f:
            f.write(cabeza)
            while chunk := archivo.file.read(1024 * 1024):
                total += len(chunk)
                if total > MAX_BYTES:
                    raise HTTPException(status_code=413, detail="El archivo pasa de 2 GB")
                f.write(chunk)
        if total == 0:
            raise HTTPException(status_code=400, detail="El archivo está vacío")
        return tmp, fmt
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise


def _correr(args: list[str]) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            [_ffmpeg(), "-hide_banner", "-nostdin", *args],
            capture_output=True,
            timeout=TIEMPO_MAX,
            check=False,
        )
    except subprocess.TimeoutExpired as e:
        raise HTTPException(status_code=504, detail="ffmpeg tardó demasiado con este archivo") from e


def _entrada(tmp: Path, fmt: str) -> list[str]:
    ext, demuxer, _ = FORMATOS[fmt]
    return ["-protocol_whitelist", "file", "-f", demuxer, "-i", str(tmp / f"in.{ext}")]


@router.post("/sondear")
def api_sondear(archivo: UploadFile = File(...)):
    tmp, fmt = _recibir(archivo)
    try:
        r = _correr(_entrada(tmp, fmt))
        log = r.stderr.decode("utf-8", "replace")[:MAX_LOG]
        # Ruta del temporal fuera del log: al usuario no le dice nada
        log = log.replace(str(tmp), "")
        return {"formato": fmt, "log": log}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


@router.post("/limpiar")
def api_limpiar(archivo: UploadFile = File(...)):
    tmp, fmt = _recibir(archivo)
    try:
        ext, _, mime = FORMATOS[fmt]
        salida = tmp / f"out.{ext}"
        comun = ["-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1", "-c", "copy"]
        comun += ["-fflags", "+bitexact", "-flags:v", "+bitexact", "-flags:a", "+bitexact"]
        extra = ["-id3v2_version", "0", "-write_id3v1", "0"] if ext == "mp3" else []
        # MP3: solo audio (la carátula iría en ID3v2). Resto: todas las pistas salvo datos (GPS de GoPro/DJI…)
        mapa = ["-map", "0:a"] if ext == "mp3" else ["-map", "0", "-dn"]
        r = _correr([*_entrada(tmp, fmt), *mapa, *comun, *extra, "-y", str(salida)])
        omitidas = False
        if r.returncode != 0:
            # Reintento conservador: solo vídeo y audio principales
            r = _correr([*_entrada(tmp, fmt), "-map", "0:v?", "-map", "0:a?", *comun, *extra, "-y", str(salida)])
            omitidas = True
        if r.returncode != 0 or not salida.is_file():
            ultima = [x for x in r.stderr.decode("utf-8", "replace").replace(str(tmp), "").splitlines() if x.strip()]
            raise HTTPException(
                status_code=422, detail=f"ffmpeg no pudo procesar el archivo: {(ultima or [''])[-1][:160]}"
            )
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return FileResponse(
        salida,
        media_type=mime,
        headers={"X-Sinrastro-Omitidas": "1" if omitidas else "0", "Cache-Control": "no-store"},
        background=BackgroundTask(shutil.rmtree, tmp, ignore_errors=True),
    )

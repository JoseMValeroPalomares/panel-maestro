"""Convertidor en el servidor (app/convertir.py): imágenes con Pillow (SVG con rsvg-convert), audio y vídeo con
ffmpeg, y varias imágenes → un PDF. Las tablas, el Markdown y el PDF → imágenes se prueban en
tests/js/convertir.test.mjs."""

import io
import shutil
import tempfile
from pathlib import Path

import pytest
from PIL import Image

from app import convertir

FIX = Path(__file__).parent / "fixtures" / "sinrastro"
hay_ffmpeg = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="sin ffmpeg en el equipo")


def _png(w=40, h=30, modo="RGBA", color=(200, 30, 30, 128)):
    buf = io.BytesIO()
    Image.new(modo, (w, h), color).save(buf, "PNG")
    return buf.getvalue()


def _subir(nombre, datos, **campos):
    return {
        "files": {"archivo": (nombre, datos, "application/octet-stream")},
        "data": {k: str(v) for k, v in campos.items()},
    }


def test_formatos(client):
    d = client.get("/api/convertir/formatos").json()
    assert {"png", "jpg", "webp", "pdf", "ico"} <= set(d["imagen"])
    assert d["max_imagen"] > 0


def test_tipo_por_la_firma():
    assert convertir.tipo((FIX / "audio.mp3").read_bytes()[:512], "a.png") == ("audio", "mp3")
    assert convertir.tipo((FIX / "video.mp4").read_bytes()[:512], "v.jpg") == ("video", "mp4")
    assert convertir.tipo(b"\x00\x00\x00\x18ftypheic" + bytes(20), "f.jpg")[0] == "heic"
    assert convertir.tipo(b'<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>', "x")[0] == "svg"
    assert convertir.tipo(_png()[:512], "x.mp3")[0] == "imagen"


@pytest.mark.parametrize("destino", ["jpg", "webp", "gif", "bmp", "tiff", "ico", "pdf", "png"])
def test_imagen_a_cada_formato(client, destino):
    r = client.post("/api/convertir/archivo", **_subir("foto.png", _png(), a=destino, calidad=80))
    assert r.status_code == 200, r.text
    assert f'filename="foto.{destino}"' in r.headers["content-disposition"]
    assert r.headers["content-type"] == convertir.IMAGEN[destino][2]
    if destino == "pdf":
        assert r.content.startswith(b"%PDF")
    else:
        img = Image.open(io.BytesIO(r.content))
        assert img.format == convertir.IMAGEN[destino][1]
        if destino == "jpg":
            assert img.mode == "RGB" and img.getpixel((5, 5))[0] > 200  # alfa sobre blanco


def test_imagen_reduce_gira_y_no_lleva_metadatos(client):
    buf = io.BytesIO()
    img = Image.new("RGB", (400, 200), (10, 120, 200))
    exif = img.getexif()
    exif[0x0112] = 6  # girada 90°
    exif[0x013B] = "Ana Pérez"  # Artist
    img.save(buf, "JPEG", exif=exif)
    r = client.post("/api/convertir/archivo", **_subir("f.jpg", buf.getvalue(), a="jpg", lado=100))
    assert r.status_code == 200, r.text
    out = Image.open(io.BytesIO(r.content))
    assert out.size == (50, 100)  # girada y con el lado mayor a 100
    assert not out.getexif() and b"Ana" not in r.content


def test_gif_animado_a_webp_animado(client):
    cuadros = [Image.new("RGB", (20, 20), (i * 60, 0, 0)) for i in range(4)]
    buf = io.BytesIO()
    cuadros[0].save(buf, "GIF", save_all=True, append_images=cuadros[1:], duration=100, loop=0)
    r = client.post("/api/convertir/archivo", **_subir("a.gif", buf.getvalue(), a="webp"))
    assert r.status_code == 200, r.text
    assert Image.open(io.BytesIO(r.content)).n_frames == 4


@pytest.mark.skipif(not shutil.which("rsvg-convert"), reason="sin rsvg-convert")
def test_svg_a_png(client):
    svg = b'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="red"/></svg>'
    r = client.post("/api/convertir/archivo", **_subir("logo.svg", svg, a="png", lado=200))
    assert r.status_code == 200, r.text
    assert Image.open(io.BytesIO(r.content)).size == (200, 100)


def test_rechaza_lo_que_no_es_imagen_ni_media(client):
    # Un PostScript nunca llega a Ghostscript: Pillow solo abre mapas de bits
    r = client.post(
        "/api/convertir/archivo", **_subir("x.eps", b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n", a="png")
    )
    assert r.status_code == 415
    r = client.post("/api/convertir/archivo", **_subir("x.png", _png(), a="mp3"))
    assert r.status_code == 400
    r = client.post("/api/convertir/archivo", **_subir("x.png", _png(), a="png", calidad=0))
    assert r.status_code == 400
    r = client.post("/api/convertir/archivo", **_subir("x.png", b"", a="png"))
    assert r.status_code in (400, 415)


def test_demasiados_pixeles(client, monkeypatch):
    monkeypatch.setattr(convertir, "MAX_PIXELES", 100)
    r = client.post("/api/convertir/archivo", **_subir("x.png", _png(20, 20), a="jpg"))
    assert r.status_code == 413


def test_varias_imagenes_a_un_pdf(client):
    files = [("archivos", (f"p{i}.png", _png(30 + i, 20, "RGB", (i * 50, 0, 0)), "image/png")) for i in range(3)]
    r = client.post("/api/convertir/pdf", files=files, data={"nombre": "Escaneo.png", "calidad": "80"})
    assert r.status_code == 200, r.text
    assert r.content.startswith(b"%PDF")
    assert b"/Count 3" in r.content
    assert 'filename="Escaneo.pdf"' in r.headers["content-disposition"]


@hay_ffmpeg
def test_audio_y_video(client):
    r = client.post("/api/convertir/archivo", **_subir("canción.mp3", (FIX / "audio.mp3").read_bytes(), a="ogg"))
    assert r.status_code == 200, r.text
    assert r.content[:4] == b"OggS" and b"Ana P" not in r.content
    r = client.post("/api/convertir/archivo", **_subir("v.mp4", (FIX / "video.mp4").read_bytes(), a="webm", calidad=50))
    assert r.status_code == 200, r.text
    assert r.content[:4] == b"\x1a\x45\xdf\xa3"
    r = client.post("/api/convertir/archivo", **_subir("v.mp4", (FIX / "video.mp4").read_bytes(), a="gif"))
    assert r.status_code == 200, r.text
    assert r.content[:6] == b"GIF89a"
    r = client.post("/api/convertir/archivo", **_subir("v.mp4", (FIX / "video.mp4").read_bytes(), a="mp3"))
    assert r.status_code == 200, r.text
    # De audio no sale vídeo
    r = client.post("/api/convertir/archivo", **_subir("a.mp3", (FIX / "audio.mp3").read_bytes(), a="mp4"))
    assert r.status_code == 400


def test_no_deja_temporales(client):
    antes = set(Path(tempfile.gettempdir()).glob("convertir-*"))
    client.post("/api/convertir/archivo", **_subir("x.png", _png(), a="webp"))
    client.post("/api/convertir/archivo", **_subir("x.eps", b"%!PS", a="png"))
    assert set(Path(tempfile.gettempdir()).glob("convertir-*")) == antes

"""SinRastro en el servidor (app/sinrastro.py): audio y vídeo con el ffmpeg del equipo. Lo demás se prueba en
tests/js/sinrastro.test.mjs."""

import shutil
import subprocess
from pathlib import Path

import pytest

from app import sinrastro

FIX = Path(__file__).parent / "fixtures" / "sinrastro"
hay_ffmpeg = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="sin ffmpeg en el equipo")


def _subir(client, ruta, nombre=None, contenido=None):
    datos = contenido if contenido is not None else (FIX / ruta).read_bytes()
    return {"archivo": (nombre or ruta, datos, "application/octet-stream")}


def test_detectar_por_la_firma_y_no_por_el_nombre():
    mp3 = (FIX / "audio.mp3").read_bytes()[:64]
    mp4 = (FIX / "video.mp4").read_bytes()[:64]
    assert sinrastro.detectar(mp3, "x.mp4") == "mp3"
    assert sinrastro.detectar(mp4, "x.mp3") == "mp4"
    assert sinrastro.detectar(mp4, "clip.mov") == "mov"  # misma familia: el nombre desempata
    assert sinrastro.detectar(b"OggS" + bytes(60), "voz.opus") == "opus"
    assert sinrastro.detectar(b"#EXTM3U\n#EXT-X-VERSION:3\nfile:///etc/passwd\n", "lista.mp4") is None
    assert sinrastro.detectar(b"ffconcat version 1.0\nfile /etc/passwd\n", "a.mp3") is None


@hay_ffmpeg
def test_sondear_y_limpiar_audio(client):
    r = client.post("/api/sinrastro/sondear", files=_subir(client, "audio.mp3"))
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["formato"] == "mp3" and "Ana Pérez" in d["log"] and "sinrastro-" not in d["log"]
    r = client.post("/api/sinrastro/limpiar", files=_subir(client, "audio.mp3"))
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("audio/mpeg")
    assert r.headers["x-sinrastro-omitidas"] == "0"
    limpio = r.content
    assert len(limpio) > 1000 and limpio[:3] != b"ID3"
    log = client.post("/api/sinrastro/sondear", files=_subir(client, "x.mp3", contenido=limpio)).json()["log"]
    for dato in ("Ana Pérez", "Grabado en casa", "Notas de voz", "Lavf"):
        assert dato not in log


@hay_ffmpeg
def test_limpiar_video_quita_gps_y_conserva_las_pistas(client, tmp_path):
    r = client.post("/api/sinrastro/limpiar", files=_subir(client, "video.mp4"))
    assert r.status_code == 200, r.text
    out = tmp_path / "limpio.mp4"
    out.write_bytes(r.content)
    log = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(out)], capture_output=True, text=True).stderr
    for dato in ("Ana Pérez", "+40.4168", "Grabado en casa", "2024-05-17"):
        assert dato not in log
    assert "Video: h264" in log and "Audio: aac" in log


def test_rechaza_lo_que_no_es_audio_ni_video(client):
    r = client.post("/api/sinrastro/sondear", files=_subir(client, "notas.txt"))
    assert r.status_code == 415
    hls = b"#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nfile:///etc/passwd\n#EXT-X-ENDLIST\n"
    assert client.post("/api/sinrastro/limpiar", files=_subir(client, "x.mp4", contenido=hls)).status_code == 415
    assert client.post("/api/sinrastro/sondear", files=_subir(client, "v.mp3", contenido=b"")).status_code == 415


def test_no_deja_temporales(client, monkeypatch, tmp_path):
    monkeypatch.setattr(sinrastro.tempfile, "tempdir", str(tmp_path))
    client.post("/api/sinrastro/sondear", files=_subir(client, "notas.txt"))
    if shutil.which("ffmpeg"):
        client.post("/api/sinrastro/sondear", files=_subir(client, "audio.mp3"))
        client.post("/api/sinrastro/limpiar", files=_subir(client, "audio.mp3"))
        client.post("/api/sinrastro/limpiar", files=_subir(client, "x.mp3", contenido=b"ID3" + bytes(200)))
    assert list(tmp_path.iterdir()) == []

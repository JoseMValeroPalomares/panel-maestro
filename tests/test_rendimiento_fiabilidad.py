"""Regresiones de la ronda de rendimiento y fiabilidad (2026-12-22): service worker, fechas del front, importaciones."""

import json
import re
from pathlib import Path

import pytest

from core import pwa
from core.templating import asset

ROOT = Path(__file__).resolve().parent.parent
LAYOUT = (ROOT / "templates" / "_layout.html").read_text(encoding="utf-8")


def _precarga(client) -> list[str]:
    js = client.get("/sw.js").text
    return json.loads(re.search(r"const PRECACHE = (\[.*?\]);", js, re.S).group(1))


# ── Service worker ──


def test_toda_la_precarga_existe(client):
    """cache.addAll es todo o nada: un solo 404 y el service worker no se instala ni se actualiza."""
    for url in _precarga(client):
        assert client.get(url).status_code == 200, url


def test_la_precarga_usa_la_misma_url_que_las_paginas(client):
    """Las páginas piden «?v=<hash>»: sin él en la precarga, la caché no acertaba nunca."""
    urls = set(_precarga(client))
    for ruta in re.findall(r"asset\('([^']+)'\)", LAYOUT):
        assert asset(ruta) in urls, ruta


def test_la_pagina_sin_conexion_encuentra_su_estilo(client):
    """offline.html es estática: pide sus recursos sin versión, así que también van sin ella."""
    urls = set(_precarga(client))
    html = (ROOT / "static" / "offline.html").read_text(encoding="utf-8")
    for ruta in re.findall(r'(?:href|src)="(/static/[^"#]+)', html):
        assert ruta in urls, ruta


def test_un_recurso_que_falta_no_entra_en_la_precarga(monkeypatch):
    monkeypatch.setattr(pwa, "PRECACHE", [*pwa.PRECACHE, "/static/js/ya-no-existe.js"])
    assert not [u for u in pwa.precarga() if "ya-no-existe" in u]


def test_la_version_del_sw_cambia_con_su_contenido(client, monkeypatch):
    antes = pwa._sw_version(pwa.precarga())
    assert antes == pwa._sw_version(pwa.precarga())
    assert antes != pwa._sw_version([*pwa.precarga(), "/static/js/otro.js?v=1"])


# ── Front: «hoy» es el día local, no el de UTC ──


@pytest.mark.parametrize("carpeta", ["static/js", "comidas/static/js"])
def test_ninguna_fecha_del_dia_sale_de_utc(carpeta):
    """toISOString() es UTC: de 0:00 a 1:00 (2:00 en verano) da el día anterior."""
    malas = [
        f"{f.name}:{n}"
        for f in sorted((ROOT / carpeta).glob("*.js"))
        for n, linea in enumerate(f.read_text(encoding="utf-8").splitlines(), 1)
        if re.search(r"toISOString\(\)\.(slice|split|substring)", linea)
    ]
    assert not malas


# ── Servidor ──


def test_nota_cambiada_mientras_se_lee_se_vuelve_a_indexar(tmp_path, monkeypatch):
    """La fecha guardada es la de antes de leer: si el archivo cambia a mitad, la próxima vez se ve distinto."""
    import os

    from app import indexer

    nota = tmp_path / "a-medias.md"
    nota.write_text("---\ntitle: A medias\n---\nviejo\n", encoding="utf-8")
    os.utime(nota, (1000, 1000))
    cargar = indexer.frontmatter.load

    def cargar_y_cambiar(f):
        post = cargar(f)
        nota.write_text("---\ntitle: A medias\n---\nnuevo\n", encoding="utf-8")
        return post

    monkeypatch.setattr(indexer.frontmatter, "load", cargar_y_cambiar)
    leida = indexer._read_note(str(nota), "a-medias")
    assert leida["content"].strip() == "viejo"
    assert leida["last_modified"] != os.path.getmtime(nota)


@pytest.mark.parametrize(
    ("modulo", "funcion", "ruta", "clave"),
    [
        ("app.bulk", "_importar_notas", "/api/bulk/notes/import", "notes"),
        ("comidas.bulk", "_importar_ingredientes", "/comidas/api/bulk/ingredients/import", "ingredients"),
        ("comidas.bulk", "_importar_platos", "/comidas/api/bulk/meals/import", "meals"),
    ],
)
def test_las_importaciones_no_ocupan_el_bucle_de_eventos(client, monkeypatch, modulo, funcion, ruta, clave):
    """Escriben en disco y en la BD: en el bucle, una importación grande dejaba el panel sin contestar a nadie."""
    import asyncio
    import importlib

    m = importlib.import_module(modulo)
    real, en_bucle = getattr(m, funcion), []

    def espia(*a):
        try:
            asyncio.get_running_loop()
            en_bucle.append(True)
        except RuntimeError:
            en_bucle.append(False)
        return real(*a)

    monkeypatch.setattr(m, funcion, espia)
    datos = json.dumps({clave: [{"title": "Prueba", "nombre": "Prueba"}]}).encode()
    r = client.post(ruta, files={"file": ("x.json", datos, "application/json")}, data={"dry_run": "true"})
    assert r.status_code == 200, r.text
    assert en_bucle == [False]

"""Portada, temario, agenda y calificaciones de Universidad con asignaturas de prueba."""

import os
from pathlib import Path

import pytest
from playwright.sync_api import expect

from tests.e2e.test_tema import CONTRAST


@pytest.fixture()
def curso(api):
    for clave in ("uni-pestana-portada", "uni-pestana-asignatura"):
        api.put(f"/api/prefs/{clave}", json={"value": None})
    rutas = []

    def crear(ruta, **datos):
        r = api.post("/api/" + ruta, json=datos)
        r.raise_for_status()
        ident = r.json()["id"]
        rutas.append(("/api/uni/temas" if ruta.endswith("/temas") else "/api/" + ruta) + f"/{ident}")
        return ident

    materias = [
        ("IGV", "Informática gráfica"),
        ("BDV", "Bases de datos"),
        ("FPV", "Fundamentos de programación"),
        ("GPV", "Gestión del conocimiento y proyectos"),
    ]
    ids = [crear("uni/asignaturas", codigo=c, nombre=n) for c, n in materias]
    aid = ids[0]
    ruta = f"uni/asignaturas/{aid}/temas"
    tema = crear(ruta, titulo="Transformaciones geométricas")
    crear(ruta, titulo="Iluminación")
    visto = crear(ruta, titulo="Representación de curvas")
    crear(ruta, titulo="Laboratorio", grupo="practicas")
    api.patch(f"/api/uni/temas/{visto}", json={"estado": "repasado"}).raise_for_status()
    crear("uni/ejercicios", asignatura_id=aid, titulo="Rotar el cubo", temas=[tema], dificultad=2)
    for i, ident in enumerate(ids):
        crear(
            "items",
            text="Práctica de laboratorio " + str(i),
            type="tarea",
            asignatura_id=ident,
            uni_tipo="entrega",
            due_date="2030-03-15",
            nota=7.5,
            peso=25,
        )
        crear(
            "calendar/events",
            title="Examen parcial " + str(i),
            start="2030-03-19T12:00",
            asignatura_id=ident,
            kind="examen",
            peso=30,
        )
    yield aid, tema
    for ruta in reversed(rutas):
        api.delete(ruta).raise_for_status()


def _revisar(page, nombre):
    # Durante la transición de color bajo el puntero Chromium devuelve Oklab. Medimos el color final en sRGB.
    page.evaluate("""async () => {
        await document.fonts.ready;
        await new Promise(requestAnimationFrame);
        const cambios = document.getAnimations().filter(a => a instanceof CSSTransition);
        await Promise.allSettled(cambios.map(a => a.finished));
    }""")
    assert page.locator(".page-body, .uni-columna, .uni-ts, .uni-resumen, dialog[open] form").evaluate_all(
        "els => els.filter(e => e.clientWidth).every(e => e.scrollWidth <= e.clientWidth + 1)"
    )
    assert not page.evaluate(CONTRAST)["bad"]
    if fotos := os.environ.get("BOARD_SHOTS"):
        page.screenshot(path=Path(fotos) / f"uni-{nombre}-{page.viewport_size['width']}.png")


@pytest.mark.parametrize("ancho,tema", [(1280, "mocha"), (768, "light"), (375, "latte")])
def test_universidad_vistas(page, server, curso, ancho, tema):
    aid, tid = curso
    page.set_default_timeout(7000)
    page.set_viewport_size({"width": ancho, "height": 960})
    page.emulate_media(reduced_motion="reduce")
    page.add_init_script(f"localStorage.setItem('theme', '{tema}')")
    page.goto(server + "/universidad")
    enlace = page.locator(f'[data-goto-asig="{aid}"]')
    expect(enlace).to_contain_text("Media 7,5")
    expect(page.locator("#uni-tab-entregas")).to_have_attribute("aria-selected", "true")
    cols = page.locator(".uni-columnas > section").evaluate_all("els => els.map(e => e.offsetLeft)")
    assert len(set(cols)) == {1280: 4, 768: 2, 375: 1}[ancho]
    _revisar(page, "portada")
    page.locator(f'[data-new-entrega="{aid}"]').click()
    expect(page.locator(".uni-dialog [name=asig]")).to_have_value(str(aid))
    _revisar(page, "alta")
    page.keyboard.press("Escape")
    enlace.click()
    expect(page.locator(".uni-bloque:not(.is-repasado) .uni-ts")).to_have_count(2)
    expect(page.locator(".is-repasado .uni-ts")).to_have_count(1)
    expect(page.locator(".uni-lateral")).to_contain_text("1 de 3")
    if ancho >= 768:
        assert page.locator(".page-title h1").evaluate("e => e.scrollWidth <= e.clientWidth + 1")
        assert page.locator(".page-title").evaluate(
            """e => e.getBoundingClientRect().right <= document.querySelector('#uniBack').getBoundingClientRect().left"""
        )
    _revisar(page, "temas")
    page.locator(f'[data-estado-btn="{tid}"]').click()
    expect(page.locator(f'.uni-ts[data-id="{tid}"]')).to_have_attribute("data-estado", "estudiando")
    page.click('#uniEstado [data-estado="estudiando"]')
    expect(page.locator(".uni-ts")).to_have_count(1)
    page.click('#uniEstado [data-estado=""]')
    page.click("#uni-tab-practicas")
    expect(page.locator(".uni-ts")).to_contain_text("Laboratorio")
    page.click("#uniAltaTema")
    expect(page.locator(".uni-dialog [name=grupo]")).to_have_value("practicas")
    page.keyboard.press("Escape")
    page.click("#uni-tab-ejercicios")
    expect(page.locator(".uni-ej")).to_contain_text("Rotar el cubo")
    page.click("#uni-tab-entregas")
    expect(page.locator(".uni-agenda li")).to_have_count(2)
    expect(page.locator(".uni-lateral")).to_contain_text("25 % evaluado")
    _revisar(page, "entregas")
    page.click('[data-new-entrega][data-tipo="examen"]')
    expect(page.locator('.uni-dialog [value="examen"]')).to_be_checked()
    page.keyboard.press("Escape")
    page.locator(".uni-agenda button").first.click()
    expect(page.locator(".uni-dialog [name=nota]")).to_have_value("7.5")
    page.locator(".uni-dialog [name=nota]").fill("0")
    page.click(".uni-dialog [type=submit]")
    expect(page.locator(".uni-lateral")).to_contain_text("Media 0 · 25 %")
    page.click("[data-ent-done]")
    expect(page.locator("[data-ent-done]")).to_have_attribute("aria-checked", "true")
    page.click("#uniBack")
    page.fill("#uniSearchMobile" if ancho < 768 else "#uniSearch", "Práctica de laboratorio 2")
    expect(page.locator(".uni-columnas .uni-ent-edit")).to_have_count(1)
    expect(page.locator(".uni-columna")).to_contain_text("0 de 2 completados")
    page.click("#uni-tab-asignaturas")
    page.reload()
    expect(page.locator("#uni-tab-asignaturas")).to_have_attribute("aria-selected", "true")

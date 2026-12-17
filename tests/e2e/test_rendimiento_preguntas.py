"""Tanda 6 · Rendimiento: las dos preguntas de 30 s se contestan con un toque y rellenan el día."""

import random
from datetime import date, timedelta

from playwright.sync_api import expect


def test_contestar_las_dos_preguntas(page, server, api):
    f = (date.today() - timedelta(days=random.randint(100, 3000))).isoformat()  # un día sin registro
    for ancho in (375, 1280):
        page.set_viewport_size({"width": ancho, "height": 860})
        page.goto(f"{server}/rendimiento?pregunta=manana&fecha={f}")
        expect(page.locator(".rd-q[data-momento=manana]")).to_be_visible()
        expect(page.locator(".rd-q[data-momento=noche]")).to_be_visible()  # un día pasado: las dos
    page.locator(".rd-q[data-momento=manana] .choice-chip", has_text="Bien").click()
    expect(page.locator(".rd-q[data-momento=manana] .rd-q-ok")).to_be_visible()
    page.locator(".rd-q[data-momento=noche] .rd-q-fila").first.locator(".choice-chip").nth(1).click()
    expect(page.locator(".rd-q[data-momento=noche] .rd-q-ok")).to_be_visible()
    expect(page.locator("#rdSub")).not_to_contain_text("sin registrar")
    dia = api.get("/api/rendimiento/dia", params={"fecha": f}).json()["registro"]
    assert (dia["calidad_sueno"], dia["energia"]) == (4, 2)

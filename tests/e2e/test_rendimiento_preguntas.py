"""Rendimiento: la pregunta de la noche se contesta con un toque; la de la mañana (el sueño) abre «Registrar»."""

import random
from datetime import date, timedelta

from playwright.sync_api import expect


def test_pregunta_de_la_noche_y_registrar_desde_la_manana(page, server, api):
    f = (date.today() - timedelta(days=random.randint(100, 3000))).isoformat()  # un día sin registro
    for ancho in (375, 1280):
        page.set_viewport_size({"width": ancho, "height": 860})
        page.goto(f"{server}/rendimiento?pregunta=noche&fecha={f}")
        expect(page.locator(".rd-q[data-momento=noche]")).to_be_visible()
        expect(page.locator(".rd-q[data-momento=manana]")).to_have_count(0)  # «¿Qué tal has dormido?» ya no está
    page.locator(".rd-q[data-momento=noche] .rd-q-fila").first.locator(".choice-chip").nth(1).click()
    expect(page.locator(".rd-q[data-momento=noche] .rd-q-ok")).to_be_visible()
    expect(page.locator("#rdSub")).not_to_contain_text("sin registrar")
    assert api.get("/api/rendimiento/dia", params={"fecha": f}).json()["registro"]["energia"] == 2

    # La notificación de la mañana lleva a «Registrar», donde se apunta el sueño
    page.goto(f"{server}/rendimiento?pregunta=manana&fecha={f}")
    dlg = page.locator("dialog.rd-dialog")
    expect(dlg).to_be_visible()
    expect(dlg.get_by_text("Calidad del sueño")).to_be_visible()
    expect(dlg.get_by_text("Palacio de la memoria")).to_be_visible()

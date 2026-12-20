"""Economía con datos en las cuatro columnas, la vista de tableta y la lista del móvil."""

import os
from pathlib import Path

import pytest
from playwright.sync_api import expect

from tests.e2e.test_tema import CONTRAST


@pytest.fixture()
def economia(api):
    api.put("/api/prefs/economia.vista", json={"value": "columnas"})
    rutas = []

    def crear(recurso, **datos):
        ruta = f"/api/finance/{recurso}"
        respuesta = api.post(ruta, json=datos)
        respuesta.raise_for_status()
        rutas.append(f"{ruta}/{respuesta.json()['id']}")

    crear("accounts", nombre="Cuenta de estudio", saldo_inicial=345.50)
    crear("accounts", nombre="Efectivo", tipo="efectivo", saldo_inicial=25)
    crear("debts", persona="Bea", direccion="me-deben", concepto="Excursión", importe=80)
    crear("debts", persona="Pablo", direccion="debo", importe=25)
    crear("wishes", nombre="Auriculares", prioridad="alta", precio=49.95, url="https://example.org")
    crear("recurring", concepto="Abono de transporte", importe=15, activo=False)
    crear("movements", fecha="2030-09-10", concepto="Matrícula", importe=1234.56, categoria="Universidad")
    crear("movements", fecha="2030-09-12", concepto="Autobús", importe=10, categoria="Transporte")
    yield
    for ruta in reversed(rutas):
        api.delete(ruta).raise_for_status()


@pytest.mark.parametrize("ancho,tema", [(375, "latte"), (768, "light"), (1280, "mocha")])
def test_paneles_economia(page, server, economia, ancho, tema):
    page.set_viewport_size({"width": ancho, "height": 1024})
    page.emulate_media(reduced_motion="reduce")
    page.add_init_script(f"localStorage.setItem('theme', '{tema}')")
    page.goto(server + "/economia?mes=2030-09")
    expect(page.locator("#ecSub")).to_contain_text("Balance")
    expect(page.locator("#ecDebts .ec-total")).to_contain_text("+55,00")
    page.wait_for_selector("#ecFacList .skeleton", state="detached")
    page.evaluate("document.fonts.ready")
    paneles = page.locator(".ec-grid [data-panel]")
    cajas = paneles.evaluate_all("els => els.map(el => el.getBoundingClientRect().toJSON())")
    dinero, mes, deseos, fijos, deudas, facturas, movimientos = cajas
    assert mes["x"] == deseos["x"] and mes["bottom"] < deseos["y"]
    if ancho == 375:
        assert all(a["bottom"] < b["y"] for a, b in zip(cajas, cajas[1:], strict=False))
    else:
        assert dinero["y"] == mes["y"] and dinero["right"] < mes["x"]
        assert fijos["y"] == deudas["y"] and fijos["right"] < deudas["x"]
        assert facturas["y"] == movimientos["y"] > deudas["bottom"]
        assert facturas["width"] == movimientos["width"]
        if ancho == 1280:
            assert dinero["y"] == fijos["y"] and mes["right"] < fijos["x"]
            assert dinero["bottom"] == deseos["bottom"] == fijos["bottom"] == deudas["bottom"]
            assert facturas["right"] == mes["right"] and movimientos["x"] == fijos["x"]
        else:
            assert fijos["y"] > deseos["bottom"]
    assert page.locator(".page-body, [data-panel]").evaluate_all(
        "els => els.every(e => e.scrollWidth <= e.clientWidth)"
    )
    assert not page.evaluate(CONTRAST)["bad"]
    if carpeta := os.environ.get("BOARD_SHOTS"):
        page.screenshot(path=Path(carpeta) / f"economia-{ancho}.png")

    page.click('.ec-bars [data-cat="Universidad"]')
    expect(page.locator("[data-edit-mov]")).to_have_count(1)
    expect(page.locator("[data-edit-mov]")).to_contain_text("Matrícula")
    page.click('#ecCats [data-filter-cat=""]')
    page.fill("#ecQ", "Autobús")
    expect(page.locator("[data-edit-mov]")).to_have_count(1)
    expect(page.locator("[data-edit-mov]")).to_contain_text("Autobús")
    expect(page.locator("#ecExport")).to_have_attribute("download", "economia-2030-09.csv")

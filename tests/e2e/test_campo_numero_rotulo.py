"""Pulsar el rótulo de un campo numérico enfoca el campo; no pulsa su botón «−» (campos.js los mete en el <label>)."""

from playwright.sync_api import expect


def test_el_rotulo_enfoca_y_no_resta(page, server):
    page.goto(f"{server}/comidas/?vista=objetivos")
    page.wait_for_load_state("networkidle")
    page.fill("#pEdad", "30")
    page.locator("#pEdad").blur()
    page.locator("#profileForm label", has_text="Edad").locator(".field-label").click()
    expect(page.locator("#pEdad")).to_have_value("30")
    expect(page.locator("#pEdad")).to_be_focused()
    expect(page.get_by_role("spinbutton", name="Edad")).to_have_count(1)

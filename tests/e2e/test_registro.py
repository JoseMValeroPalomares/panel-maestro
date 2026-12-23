"""Rendimiento → Registro: el mes de las rutinas, de partida; se marcan pasos y no quedan los paneles quitados."""

from playwright.sync_api import expect


def test_registro_del_mes(page, server, api):
    r = api.post(
        "/api/items",
        json={"text": "Rutina e2e del registro", "type": "rutina", "repeat": {"freq": "daily"}},
    )
    rid = r.json()["id"]
    paso = api.post("/api/items", json={"text": "Paso e2e del registro", "parent_id": rid}).json()["id"]
    try:
        for ancho in (375, 1280):
            page.set_viewport_size({"width": ancho, "height": 900})
            page.goto(f"{server}/rendimiento")
            expect(page.locator("#rdTab-registro")).to_have_attribute("aria-selected", "true")
            box = page.locator("#rdRegistro")
            expect(box.locator(".rt-hero-h")).to_be_visible()
            expect(box.get_by_role("heading", name="Hábitos", exact=True)).to_be_visible()
            for quitado in ("Estudiar", "Registro del día", "Problemas", "Nivel n-back", "Dígitos hacia atrás"):
                expect(box.get_by_role("heading", name=quitado, exact=True)).to_have_count(0)
            assert box.locator(".rd-charts.rd-small").first.locator("#rtcSueno, #rtcEnergia, #rtcPal").count() == 3
        chk = box.locator(f'[data-rt-check="{paso}"]')
        expect(chk).to_have_attribute("aria-checked", "false")
        chk.click()
        expect(box.locator(f'[data-rt-check="{paso}"]')).to_have_attribute("aria-checked", "true")
        hab = next(h for h in api.get("/api/registro/resumen").json()["habitos"] if h["id"] == paso)
        assert hab["hechas"] == 1
    finally:
        api.delete(f"/api/items/{rid}")

"""Ventana de un día del calendario: se abre al pulsar el día, filtra con contador y crea con el formulario único."""

from datetime import date, timedelta

from playwright.sync_api import expect

DIA = (date.today() + timedelta(days=9)).isoformat()


def _abrir(page, server):
    page.goto(f"{server}/calendario?vista=week&dia={DIA}")
    page.locator(f'.cal-dayhead[data-goto="{DIA}"]').click()
    dlg = page.locator("dialog.cal-dia[open]")
    expect(dlg).to_be_visible()
    return dlg


def test_ver_filtrar_y_crear(page, server, api):
    api.post("/api/calendar/events", json={"title": "Cena E2E día", "start": f"{DIA}T21:00", "end": f"{DIA}T22:00"})
    api.post("/api/items", json={"text": "Tarea E2E día", "type": "tarea", "due_date": DIA})
    dlg = _abrir(page, server)
    expect(dlg.locator(".cal-dia-titulo", has_text="Cena E2E día")).to_be_visible()
    expect(dlg.locator(".cal-dia-titulo", has_text="Tarea E2E día")).to_be_visible()
    # quitar «Eventos» lo oculta y se recuerda al volver a abrir
    dlg.locator("[data-cd-filtro=eventos]").click()
    expect(dlg.locator(".cal-dia-titulo", has_text="Cena E2E día")).to_have_count(0)
    expect(dlg.locator(".cal-dia-ocultas")).to_contain_text("oculta")
    page.keyboard.press("Escape")
    dlg = _abrir(page, server)
    expect(dlg.locator("[data-cd-filtro=eventos]")).to_have_attribute("aria-pressed", "false")
    dlg.locator("[data-cd-todo]").first.click()
    expect(dlg.locator(".cal-dia-titulo", has_text="Cena E2E día")).to_be_visible()
    # crear: «Añadir a este día» abre el formulario único; el tipo y la hora salen del título
    dlg.locator("[data-cd-nuevo]").click()
    form = page.locator("dialog.cal-form[open]")
    form.locator("#calEdTitle").fill("Examen final E2E 9:00 2h")
    expect(form.locator("input[name=kind][value=examen]")).to_be_checked()
    expect(form.locator("[data-hint]")).to_contain_text("09:00–11:00")
    form.locator("#calEdTitle").press("Enter")
    expect(form).to_have_count(0)
    expect(dlg.locator(".cal-dia-titulo", has_text="Examen final E2E")).to_be_visible()
    ev = next(
        e
        for e in api.get(f"/api/calendar/entries?start={DIA}&end={DIA}").json()["entries"]
        if "Examen final E2E" in e["title"]
    )
    assert (ev["title"], ev["type"], ev["start"], ev["end"]) == (
        "Examen final E2E",
        "examen",
        f"{DIA}T09:00",
        f"{DIA}T11:00",
    )
    # el tipo elegido manda: una tarea de todo el día (sin hora)
    page.keyboard.press("n")
    form = page.locator("dialog.cal-form[open]")
    form.locator("label.cal-form-tipo[data-type=tarea]").click()
    form.locator("[name=all_day]").check()
    form.locator("#calEdTitle").fill("Repasar apuntes E2E")
    form.locator("[data-guardar]").click()
    expect(dlg.locator(".cal-dia-titulo", has_text="Repasar apuntes E2E")).to_be_visible()
    it = next(i for i in api.get("/api/items").json()["items"] if i["text"] == "Repasar apuntes E2E")
    assert it["due_date"] == DIA and not it["due_time"]


def test_mes_y_movil_abren_la_ventana(page, server):
    page.set_viewport_size({"width": 390, "height": 800})
    page.goto(f"{server}/calendario?vista=month&dia={DIA}")
    page.locator(f'[data-goto="{DIA}"]').first.click()
    dlg = page.locator("dialog.cal-dia[open]")
    expect(dlg).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth") <= 390
    # «En la rejilla» lleva a la vista de ese día
    dlg.locator("[data-cd-rejilla]").click()
    expect(page).to_have_url(f"{server}/calendario?vista=day&dia={DIA}")
    assert page.locator("#calRoutines").count() == 0 and page.locator("#calUnscheduled").count() == 0

"""Sonidos (sonido.js), efectos (efectos.js), ambiente y concentración: suenan y se ven cuando toca, y solo entonces."""

import pytest

# Apunta lo que suena y cuántos lienzos de partículas se abren
ESPIA = """(() => { window.__s = []; window.__lienzos = 0; const play = Sonido.play;
  Sonido.play = (n, o) => { window.__s.push(n); return play(n, o); };
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.className === 'fx-lienzo') window.__lienzos++; })))
    .observe(document.body, { childList: true }); })()"""


def _abrir(page, server, ruta, reduce=False):
    page.emulate_media(reduced_motion="reduce" if reduce else "no-preference")
    page.goto(server + ruta)
    page.wait_for_load_state("networkidle")
    page.evaluate(ESPIA)


@pytest.fixture
def tarea(api):
    ids = []

    def crear(texto, **mas):
        r = api.post("/api/items", json={"text": texto, "type": "tarea", **mas})
        assert r.status_code == 200, r.text
        ids.append(r.json()["id"])
        return ids[-1]

    yield crear
    for i in ids:
        api.delete(f"/api/items/{i}")


@pytest.fixture
def sin_contador(api):
    api.post("/api/contador/quitar")
    yield
    api.post("/api/contador/quitar")


def test_todos_los_efectos_se_oyen_y_ninguno_satura(page, server):
    page.goto(f"{server}/tareas")
    picos = page.evaluate("""async () => { const out = [];
      for (const timbre of Object.keys(Sonido.TIMBRES)) for (const nombre of Object.keys(Sonido.EFECTOS)) {
        const ctx = new OfflineAudioContext(2, 24000 * 2.5, 24000);
        const dura = Sonido.componer(ctx, ctx.destination, nombre, { timbre, tono: 16, t0: 0 });
        const d = (await ctx.startRendering()).getChannelData(0);
        out.push([timbre, nombre, d.reduce((m, v) => Math.max(m, Math.abs(v)), 0), dura]);
      } return out; }""")
    assert len(picos) >= 60
    for timbre, nombre, pico, dura in picos:
        assert 0.005 < pico < 0.45, (timbre, nombre, pico)
        assert dura < 2.4, (timbre, nombre, dura)


def test_completar_suena_una_vez_sube_y_suelta_chispas(page, server, tarea):
    a, b = tarea("Suena uno"), tarea("Suena dos")
    _abrir(page, server, "/tareas")
    page.locator(f'.il-item[data-id="{a}"] .card-check').first.click()
    page.wait_for_timeout(300)
    assert page.evaluate("__s.filter((n) => n === 'hecho').length") == 1
    assert page.evaluate("__lienzos") == 1 and page.evaluate("Sonido.racha") == 0
    page.locator(f'.il-item[data-id="{b}"] .card-check').first.click()
    page.wait_for_function("Sonido.racha === 1")
    page.locator(".fx-lienzo").wait_for(state="detached")  # en reposo no queda nada


def test_reducir_movimiento_y_apagados(page, server, tarea):
    a, b = tarea("Quieta uno"), tarea("Quieta dos")
    _abrir(page, server, "/tareas", reduce=True)
    page.locator(f'.il-item[data-id="{a}"] .card-check').first.click()
    page.wait_for_function("__s.includes('hecho')")
    assert page.evaluate("__lienzos") == 0
    # Apagados en Ajustes: ni un oscilador, y se recuerda al volver
    page.evaluate("openModal('moreSheet')")
    page.locator("#soundSwitch").uncheck()
    page.locator("#fxSwitch").uncheck()
    assert page.locator("#soundMore").is_hidden()
    _abrir(page, server, "/tareas")
    page.evaluate(
        "() => { window.__osc = 0; const s = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...x) { window.__osc++; return s.apply(this, x); }; }"
    )
    page.locator(f'.il-item[data-id="{b}"] .card-check').first.click()
    page.wait_for_timeout(400)
    assert page.evaluate("[__osc, __lienzos]") == [0, 0]
    page.evaluate("localStorage.removeItem('panel.sonido'); localStorage.removeItem('panel.efectos')")


def test_ajustes_del_sonido(page, server):
    _abrir(page, server, "/tareas")
    page.evaluate("openModal('moreSheet')")
    page.locator('[data-timbre="madera"]').click()
    page.locator("[data-sonido-vol]").fill("80")
    page.locator("[data-sonido-detalles]").uncheck()
    page.reload()
    assert page.evaluate("Sonido.config()") == {"volumen": 80, "timbre": "madera", "detalles": False}
    page.evaluate("localStorage.removeItem('panel.sonido.cfg')")


def test_llegar_al_cien_se_celebra_y_cargarlo_hecho_no(page, server, api, tarea):
    p = api.post("/api/proyectos", json={"nombre": "Fiesta"}).json()
    a, b = tarea("Fiesta uno", proyecto_id=p["id"]), tarea("Fiesta dos", proyecto_id=p["id"])
    api.patch(f"/api/items/{a}", json={"done": True})
    _abrir(page, server, f"/proyectos/{p['slug']}")
    page.wait_for_timeout(400)
    assert "logro" not in page.evaluate("__s")
    page.evaluate("document.body.click()")
    page.evaluate(f"Items.setDone({b}, true)")
    page.wait_for_function("__s.includes('logro')", timeout=8000)
    _abrir(page, server, f"/proyectos/{p['slug']}")
    page.mouse.click(700, 5)
    page.wait_for_timeout(700)
    assert "logro" not in page.evaluate("__s")
    api.delete(f"/api/proyectos/{p['id']}")


def test_el_aviso_con_deshacer_espera_con_el_raton_encima(page, server):
    _abrir(page, server, "/tareas")
    page.evaluate("() => { toast('Borrada', { action: { label: 'Deshacer', onClick() {} } }); }")
    aviso = page.locator(".toast")
    aviso.hover()
    page.wait_for_timeout(6600)  # más de lo que dura
    assert aviso.count() == 1
    page.mouse.move(5, 5)
    aviso.wait_for(state="detached", timeout=8000)


def test_capturar_vuela_a_su_seccion(page, server, api):
    _abrir(page, server, "/hoy")
    page.keyboard.press("c")
    page.locator("#captureModal [data-capture-text]").fill("Vuela al inbox")
    page.keyboard.press("Enter")
    page.locator(".fx-bola").wait_for(state="attached")
    page.locator(".fx-bola").wait_for(state="detached")
    assert "crear" in page.evaluate("__s")
    for it in api.get("/api/items").json()["items"]:
        if it["text"] == "Vuela al inbox":
            api.delete(f"/api/items/{it['id']}")


def test_concentracion(page, server, api, tarea, sin_contador):
    t = tarea("Estudiar a fondo")
    paso = tarea("Leer el tema", parent_id=t)
    api.post("/api/contador/empezar", json={"item_id": t, "pomodoro": {"trabajo": 25, "descanso": 5}})
    _abrir(page, server, "/tareas")
    page.locator('[data-run="foco"]').click()
    foco = page.locator("#focoModal")
    foco.wait_for()
    assert page.locator("#focoTitulo").inner_text() == "Estudiar a fondo"
    assert page.locator("[data-foco-esfera]").is_visible()
    page.locator('[data-amb="olas"]').click()
    page.wait_for_function("Ambiente.suena")
    # En pausa calla, y al seguir vuelve
    page.locator('[data-foco="alternar"]').click()
    page.wait_for_function("!Ambiente.suena && focoModal.dataset.fase === 'pausa'")
    page.locator('[data-foco="alternar"]').click()
    page.wait_for_function("Ambiente.suena")
    page.locator(f'[data-paso="{paso}"]').check()
    page.locator(".foco-paso.is-done").wait_for()
    # Quitar el pomodoro deja el reloj a secas; completar cierra la vista
    page.locator('[data-foco="pomodoro"]').click()
    page.locator("[data-foco-reloj]").wait_for()
    page.locator('[data-foco="completar"]').click()
    foco.wait_for(state="hidden")
    page.wait_for_function("!Ambiente.suena")
    assert "hecho" in page.evaluate("__s")
    page.evaluate("Ambiente.elegir('')")


def test_flashcards_giran_y_cuentan(page, server, api):
    api.post(
        "/api/notes/fx-uno",
        json={"title": "Fx uno", "category": "FX", "content": "¿Dos y dos? >> Cuatro\n¿Tres y tres? >> Seis"},
    )
    _abrir(page, server, "/?flashcards=1")
    page.locator("#fcRevealBtn").wait_for()
    total = page.evaluate("fcQueue.length")
    for i in range(total):
        page.locator("#fcRevealBtn").click()
        page.locator(f'.fc-grade[data-q="{0 if i == 0 else 4}"]').click()
        page.wait_for_function(f"fcIndex === {i + 1}")
    page.locator("#fcCardArea", has_text=f"{total - 1} de {total} bien o fácil").wait_for()
    page.wait_for_function("!document.querySelector('.fc-copia')")
    sonidos = page.evaluate("__s")
    assert {"voltear", "fallo", "acierto"} <= set(sonidos)
    api.delete("/api/notes/fx-uno")

"""Escribir en el cuaderno de un proyecto no mueve la página: solo baja lo justo si el cursor se sale por abajo."""

import pytest

LINEAS = 120
# Pone el cursor al final de la línea n, a la altura `frac` de la ventana, y apunta cada posición del texto en pantalla
PREPARAR = """async ([n, frac]) => {
  const el = document.querySelector('.cuad'), ta = el.querySelector('.cuad-texto');
  const sc = el.classList.contains('is-completo') ? el : document.querySelector('.page-body');
  const pos = ta.value.split('\\n').slice(0, n + 1).join('\\n').length;
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(pos, pos);
  sc.scrollTop += ta.getBoundingClientRect().top + n * parseFloat(getComputedStyle(ta).lineHeight) - innerHeight * frac;
  await new Promise((r) => setTimeout(r, 150));
  window.__tops = new Set();
  const mirar = () => { window.__tops.add(Math.round(ta.getBoundingClientRect().top)); requestAnimationFrame(mirar); };
  mirar();
}"""


@pytest.fixture()
def cuaderno(page, server, api, request):
    p = api.post("/api/proyectos", json={"nombre": f"Quieto {request.node.name}"[:60]}).json()
    url = f"/api/cuadernos/proyecto/{p['id']}"
    texto = "\n".join(f"- línea {i} del cuaderno" for i in range(LINEAS))
    api.put(url, json={"contenido": texto, "base_version": api.get(url).json()["version"]}).raise_for_status()
    api.put("/api/prefs/cuaderno.modo", json={"value": {f"proyecto-{p['id']}": "escribir"}}).raise_for_status()

    def abrir(ancho=1280, alto=800):
        page.set_viewport_size({"width": ancho, "height": alto})
        page.goto(f"{server}/proyectos/{p['slug']}?pestana=cuaderno")
        page.locator(".cuad-texto").wait_for()
        page.locator(".cuad-estado", has_text="Guardado").wait_for()

    return abrir


@pytest.mark.parametrize(
    ("ancho", "alto", "completo"), [(1280, 800, False), (1280, 800, True), (800, 700, False), (375, 740, False)]
)
def test_escribir_en_medio_no_mueve_nada(page, cuaderno, ancho, alto, completo):
    cuaderno(ancho, alto)
    if completo:
        page.click("[data-completo]")
        page.wait_for_timeout(300)
    page.evaluate(PREPARAR, [60, 0.5])
    page.keyboard.type("algo\nuna línea más\n", delay=15)
    page.keyboard.press("Control+b")
    page.locator(".cuad-estado", has_text="Sin guardar").wait_for()
    page.locator(".cuad-estado", has_text="Guardado").wait_for()  # tampoco al cambiar el aviso de guardado
    assert len(page.evaluate("[...window.__tops]")) == 1


def test_lista_al_borde_baja_lo_justo(page, cuaderno):
    cuaderno()
    page.evaluate(PREPARAR, [LINEAS - 1, 0.9])
    for _ in range(4):
        page.keyboard.type("x")
        page.keyboard.press("Enter")
    page.wait_for_timeout(100)
    tops = page.evaluate("[...window.__tops]")
    assert tops == sorted(tops, reverse=True), "solo baja, sin saltos de ida y vuelta"
    assert max(tops) - min(tops) < 200
    # la última línea (donde está el cursor) queda a la vista
    assert page.evaluate(
        "() => document.querySelector('.cuad-texto').getBoundingClientRect().bottom - 20 - 29 < innerHeight"
    )
    assert page.locator(".cuad-texto").input_value().endswith("x\n- x\n- x\n- x\n- ")

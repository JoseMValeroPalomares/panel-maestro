"""Menú lateral: Hoy se abre con el logo y Buscar con Ctrl+K; ninguno ocupa hueco en la barra. Sistema empieza plegado."""

import re


def test_menu_lateral_sin_hoy_ni_buscar(client):
    html = client.get("/tareas").text
    sidebar = html[html.index('id="appSidebar"') : html.index("</aside>")]
    assert 'class="sidebar-brand" href="/hoy"' in sidebar
    assert not re.search(r'class="nav-item" href="/hoy"', sidebar)
    assert "/buscar" not in sidebar
    assert "data-open-capture" not in sidebar and 'class="fab"' not in html
    assert 'data-nav-group="sistema" data-nav-folded' in sidebar
    # Hoy sigue en «Más» y en la barra del móvil; Buscar no (Más ya tiene su botón)
    more = html[html.index('id="moreSheet"') :]
    assert 'href="/hoy"' in more and 'href="/buscar"' not in more
    assert client.get("/buscar").status_code == 200  # la página sigue para «ver todos los resultados»


def test_hoy_marca_el_logo(client):
    html = client.get("/hoy").text
    assert re.search(r'class="sidebar-brand"[^>]*aria-current="page"', html)

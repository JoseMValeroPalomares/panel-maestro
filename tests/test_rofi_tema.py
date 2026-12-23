"""Los menús de rofi del Panel no pueden depender de un tema que solo está en un equipo (scripts/desktop/rofi/)."""

import re
from pathlib import Path

import pytest

ROFI = Path(__file__).resolve().parent.parent / "scripts" / "desktop" / "rofi"
TEMA = (ROFI / "tema.rasi").read_text(encoding="utf-8")


@pytest.mark.parametrize("menu", sorted(p.name for p in ROFI.glob("panel-*.rasi")))
def test_lo_de_fuera_es_opcional_y_la_copia_lo_cubre(menu):
    texto = (ROFI / menu).read_text(encoding="utf-8")
    for t in (texto, TEMA):  # «@import» de algo de ~ falla donde no exista; «?import», no
        assert not re.search(r'^@(import|theme)\s+"~', t, re.M)
    # la copia va antes: el tema del equipo, si lo hay, manda sobre ella
    assert texto.index('@import "tema.rasi"') < texto.index('?import "~/.config/rofi/themes/Panel.rasi"')
    usadas = set(re.findall(r":[^;\"]*@([\w-]+)", texto + TEMA)) - {"import", "theme"}
    globales = "".join(re.findall(r"^\* \{(.*?)^\}", TEMA, re.M | re.S))
    assert usadas and usadas <= set(re.findall(r"^\s+([\w-]+):", globales, re.M))

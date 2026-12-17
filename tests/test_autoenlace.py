"""Enlaces sugeridos (app/autoenlace.py): propone lo que viene a cuento, calla lo demás y nunca toca nada solo."""

import os
from pathlib import Path

import pytest

from app import autoenlace
from app.notes_core import note_path

FISICA = "El campo electromagnético, los fotones, el espín, la simetría gauge y la interacción cuántica de partículas. "
COCINA = "Receta de sartén con aceite, cebolla, ajo y sal; se sofríe a fuego lento y se sirve caliente en plato. "


def nota(client, nid, titulo, contenido, cat):
    r = client.post(f"/api/notes/{nid}", json={"title": titulo, "category": cat, "content": contenido})
    assert r.status_code == 200, r.text


@pytest.fixture
def notas(client):
    nota(client, "ae-bosones", "Bosones gluónicos", FISICA * 3 + "Median la fuerza fuerte.", "AE Física - Cuántica")
    nota(
        client,
        "ae-quarks",
        "Quarks",
        FISICA * 3 + "Un bosón gluónico los une. Otro bosón gluónico.",
        "AE Física - Cuántica",
    )
    nota(
        client, "ae-sofrito", "Sofrito", COCINA * 3 + "Como los bosones gluónicos, une. Y un quark de sal.", "AE Cocina"
    )
    nota(client, "ae-vacia", "Axiones", "# Axiones\n\n", "AE Física - Cuántica")
    nota(
        client,
        "ae-marcas",
        "Marcas",
        "# Quarks\n\n- [ ] repasar quarks\n\n`quarks` $quarks$\n\n| quarks |\n|---|\n\n¿Quarks? >> Sí\n\n## Ver también\nquarks",
        "AE Física - Cuántica",
    )
    yield
    for n in ("ae-bosones", "ae-quarks", "ae-sofrito", "ae-vacia", "ae-marcas"):
        client.delete(f"/api/notes/{n}")


def sug(client, nid):
    return {x["target"]: x for x in client.get(f"/api/notes/{nid}/enlaces-sugeridos").json()["sugerencias"]}


def test_recomienda_lo_del_tema_y_no_lo_ajeno(client, notas):
    q = sug(client, "ae-quarks")["ae-bosones"]
    assert q["recomendada"] and q["mencion"] == "bosón gluónico" and q["veces"] == 2
    s = sug(client, "ae-sofrito")
    assert s["ae-bosones"]["recomendada"] is False and s["ae-quarks"]["recomendada"] is False
    todas = {n["id"]: n for n in client.get("/api/enlaces/sugeridos").json()["notas"]}
    assert "ae-quarks" in todas and "ae-sofrito" not in todas
    entr = client.get("/api/notes/ae-bosones/enlaces-sugeridos").json()["entrantes"]
    assert entr[0]["id"] == "ae-quarks" and entr[0]["recomendada"]


def test_no_mira_titulos_codigo_tablas_casillas_ni_flashcards(client, notas):
    assert "ae-quarks" not in sug(client, "ae-marcas")


def test_una_nota_vacia_no_se_recomienda(client, notas):
    nota(client, "ae-quarks", "Quarks", FISICA * 3 + "Y los axiones.", "AE Física - Cuántica")
    assert sug(client, "ae-quarks")["ae-vacia"]["recomendada"] is False


def test_aplicar_y_deshacer(client, notas):
    path = note_path("ae-quarks")
    os.utime(path, (1_700_000_000, 1_700_000_000))
    antes = Path(path).read_text(encoding="utf-8")
    r = client.post("/api/enlaces/aplicar", json={"pares": [{"note_id": "ae-quarks", "target": "ae-bosones"}]}).json()
    assert r["enlaces"] == 1 and r["notas"] == ["ae-quarks"]
    texto = client.get("/api/notes/ae-quarks").json()["content"]
    assert texto.count("[[") == 1 and "Un [[bosón gluónico]] los une. Otro bosón" in texto  # solo la primera
    assert os.path.getmtime(path) == 1_700_000_000  # no sube en «Seguir escribiendo»
    assert "ae-bosones" not in sug(client, "ae-quarks")  # ya está enlazada
    assert "ae-quarks" in {b["id"] for b in client.get("/api/notes/ae-bosones/backlinks").json()["backlinks"]}
    # otra vez: ya no hay nada que enlazar
    repe = client.post("/api/enlaces/aplicar", json={"pares": [{"note_id": "ae-quarks", "target": "ae-bosones"}]})
    assert repe.status_code == 409
    d = client.post("/api/enlaces/deshacer", json={"token": r["token"]}).json()
    assert d["notas"] == ["ae-quarks"] and Path(path).read_text(encoding="utf-8") == antes
    assert client.post("/api/enlaces/deshacer", json={"token": r["token"]}).status_code == 404


def test_deshacer_no_pisa_lo_editado_despues(client, notas):
    r = client.post("/api/enlaces/aplicar", json={"pares": [{"note_id": "ae-quarks", "target": "ae-bosones"}]}).json()
    nota(client, "ae-quarks", "Quarks", "Reescrita.", "AE Física - Cuántica")
    d = client.post("/api/enlaces/deshacer", json={"token": r["token"]}).json()
    assert d["cambiadas"] == ["ae-quarks"]
    assert client.get("/api/notes/ae-quarks").json()["content"].strip() == "Reescrita."


def test_descartar_y_volver(client, notas):
    par = {"note_id": "ae-quarks", "target": "ae-bosones"}
    assert client.post("/api/enlaces/descartar", json=par).status_code == 200
    assert "ae-bosones" not in sug(client, "ae-quarks") and "ae-bosones" in sug(client, "ae-sofrito")
    client.post("/api/enlaces/descartar", json={"target": "ae-bosones"})
    assert "ae-bosones" not in sug(client, "ae-sofrito")
    assert {"id": "ae-bosones", "title": "Bosones gluónicos"} in client.get("/api/enlaces/sugeridos").json()["ocultas"]
    assert autoenlace.DESCARTES not in client.get("/api/prefs").text
    client.post("/api/enlaces/descartar", json={"target": "ae-bosones", "quitar": True})
    client.post("/api/enlaces/descartar", json={**par, "quitar": True})
    assert "ae-bosones" in sug(client, "ae-quarks")


def test_enlace_con_texto_si_la_mencion_no_basta():
    busca = lambda t: {"quarks": "q"}.get(t.lower())  # noqa: E731
    assert autoenlace.texto_enlace("quarks", "q", "Quarks", busca) == "[[quarks]]"
    assert autoenlace.texto_enlace("partícula\nrara", "q", "Quarks", busca) == "[[Quarks|partícula rara]]"
    assert autoenlace.texto_enlace("x", "q", "Con [corchetes]", busca) == "[[q|x]]"

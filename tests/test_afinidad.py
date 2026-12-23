"""Conexiones ocultas (app/afinidad.py): parejas que hablan de lo mismo sin enlazarse, por qué, y enlazarlas o no."""

from pathlib import Path

import pytest

from app import afinidad, prefs
from app.autoenlace import Nota
from app.enlaces import PALABRA_RE, plegar, raiz
from app.notes_core import note_path

OLAS = "La marejada levanta crestas y valles; el oleaje rompe en la escollera y la espuma cubre el malecón. "
BARCO = "El patrón mira la marejada y el oleaje desde el malecón: las crestas golpean la escollera con espuma. "
PAN = "La levadura fermenta la masa; el horno dora la corteza y la miga queda esponjosa en la hogaza. "


def nota(client, nid, titulo, contenido, cat, **mas):
    r = client.post(f"/api/notes/{nid}", json={"title": titulo, "category": cat, "content": contenido, **mas})
    assert r.status_code == 200, r.text


@pytest.fixture
def notas(client):
    nota(client, "af-olas", "Olas af", OLAS, "AF Mar")
    nota(client, "af-barco", "Barcos af", BARCO, "AF Viajes")
    nota(client, "af-pan", "Hogazas af", PAN, "AF Cocina")
    nota(client, "af-vacia", "Vacía af", "# Marejada, oleaje, malecón, crestas y escollera\n", "AF Mar")
    yield
    for n in ("af-olas", "af-barco", "af-pan", "af-vacia"):
        client.delete(f"/api/notes/{n}")
    prefs.put(afinidad.DESCARTES, [], private=True)


def parejas(client):
    r = client.get("/api/graph/ocultas")
    assert r.status_code == 200, r.text
    return {frozenset((p["a"], p["b"])): p for p in r.json()["parejas"]}


MAR = frozenset(("af-olas", "af-barco"))


def test_propone_lo_parecido_con_sus_motivos(client, notas):
    todas = parejas(client)
    p = todas[MAR]
    assert p["otra_area"] and p["suelta"] and p["nivel"] == "alto"
    assert len(p["motivos"]) == 4
    # Palabras enteras, con sus tildes: ni raíces ni formas plegadas
    assert set(p["motivos"]) <= {"marejada", "crestas", "oleaje", "escollera", "espuma", "malecón"}
    assert not any("af-pan" in k or "af-vacia" in k for k in todas)


def test_no_propone_lo_enlazado_ni_lo_cifrado(client, notas):
    nota(client, "af-barco", "Barcos af", BARCO + "\n\n[[Olas af]]", "AF Viajes")
    assert MAR not in parejas(client)
    nota(client, "af-barco", "Barcos af", BARCO, "AF Viajes", encrypted=True)
    assert MAR not in parejas(client)


def test_formulas_webs_y_codigo_no_cuentan(client, notas):
    ruido = "$$varepsilon hbar partial quad$$ `lambda sigma` https://ejemplo.org/varepsilon/hbar/partial/quad "
    nota(client, "af-olas", "Olas af", ruido + "Nada que ver.", "AF Mar")
    nota(client, "af-barco", "Barcos af", ruido + "Otra cosa.", "AF Viajes")
    assert MAR not in parejas(client)


def test_enlazar_escribe_en_ver_tambien_y_se_deshace(client, notas):
    antes = Path(note_path("af-olas")).read_text(encoding="utf-8")
    r = client.post("/api/graph/ocultas/enlazar", json={"a": "af-olas", "b": "af-barco"})
    assert r.status_code == 200 and r.json()["nota"] == "af-olas"
    texto = client.get("/api/notes/af-olas").json()["content"]
    assert texto.endswith("## Ver también\n\n[[Barcos af]]")
    assert Path(note_path("af-olas")).read_text(encoding="utf-8").count("[[Barcos af]]") == 1
    unidas = {frozenset((e["from"], e["to"])) for e in client.get("/api/graph").json()["edges"] if e["type"] == "auto"}
    assert MAR in unidas and MAR not in parejas(client)
    assert client.get("/api/notes/af-olas/versions").json()["versions"]
    # Otra vez, o al revés: ya lo están
    assert client.post("/api/graph/ocultas/enlazar", json={"a": "af-barco", "b": "af-olas"}).status_code == 409
    assert client.post("/api/enlaces/deshacer", json={"token": r.json()["token"]}).status_code == 200
    assert Path(note_path("af-olas")).read_text(encoding="utf-8") == antes
    assert MAR in parejas(client)


def test_enlazar_usa_la_mencion_aunque_este_en_la_otra(client, notas):
    nota(client, "af-barco", "Barcos af", BARCO + "Mira las olas af de cerca.", "AF Viajes")
    r = client.post("/api/graph/ocultas/enlazar", json={"a": "af-olas", "b": "af-barco"}).json()
    assert r["nota"] == "af-barco"
    texto = client.get("/api/notes/af-barco").json()["content"]
    assert "[[olas af]] de cerca" in texto and "Ver también" not in texto


def test_enlazar_no_toca_lo_que_no_debe(client, notas):
    nota(client, "af-barco", "Barcos af", BARCO, "AF Viajes", encrypted=True)
    assert client.post("/api/graph/ocultas/enlazar", json={"a": "af-olas", "b": "af-barco"}).status_code == 409
    assert client.post("/api/graph/ocultas/enlazar", json={"a": "af-olas", "b": "af-noexiste"}).status_code == 409
    assert client.post("/api/graph/ocultas/enlazar", json={"a": "af-olas", "b": "af-olas"}).status_code == 422
    assert "[[" not in client.get("/api/notes/af-olas").json()["content"]


def test_descartar_y_recuperar(client, notas):
    url = "/api/graph/ocultas/descartar"
    assert client.post(url, json={"a": "af-olas", "b": "af-barco"}).status_code == 200
    d = client.get("/api/graph/ocultas").json()
    assert MAR not in {frozenset((p["a"], p["b"])) for p in d["parejas"]}
    assert {"a": "af-barco", "b": "af-olas"} in d["descartadas"]
    assert afinidad.DESCARTES not in client.get("/api/prefs").json()["prefs"]
    client.post(url, json={"a": "af-barco", "b": "af-olas", "quitar": True})  # el orden da igual
    assert MAR in parejas(client)


def test_como_mucho_tres_por_nota(client, notas, monkeypatch):
    extra = [f"af-x{i}" for i in range(5)]
    for i in extra:
        nota(client, i, f"Equis {i}", "Texto propio.", "AF Mar")
    monkeypatch.setattr(
        afinidad, "parecidas", lambda conn: [(0.5 - k / 10, "af-pan", i, ["a"]) for k, i in enumerate(extra)]
    )
    try:
        assert set(parejas(client)) == {frozenset(("af-pan", i)) for i in extra[:3]}  # las tres mejores
    finally:
        for i in extra:
            client.delete(f"/api/notes/{i}")


def test_lo_que_sale_en_todas_no_distingue_a_ninguna():
    def hecha(i):
        palabras = [(m.start(), m.end(), raiz(plegar(m.group()))) for m in PALABRA_RE.finditer(OLAS)]
        return Nota(f"n{i}", f"Nota {i}", "X", OLAS, ["x"], False, palabras)

    assert afinidad.parecidos([hecha(i) for i in range(12)]) == []
    assert len(afinidad.parecidos([hecha(i) for i in range(2)])) == 1


@pytest.mark.parametrize(
    "texto,sale",
    [
        ("Hola.", "Hola.\n\n## Ver también\n\n[[Z]]\n"),
        ("", "## Ver también\n\n[[Z]]\n"),
        ("H\n\n## Ver también\n\n[[A]] · [[B]]\n\n## Flashcards\n\n¿a? >> b", None),
        ("H\n\n## Ver también\n- [[A]]\n- [[B]]  \n", "H\n\n## Ver también\n- [[A]]\n- [[B]]\n- [[Z]]  \n"),
        ("H\n\n## Ver también\n\n## Fin\n\nx", "H\n\n## Ver también\n\n[[Z]]\n\n## Fin\n\nx\n"),
        ("```\n## Ver también\n[[A]]\n```", "```\n## Ver también\n[[A]]\n```\n\n## Ver también\n\n[[Z]]\n"),
    ],
)
def test_ver_tambien(texto, sale):
    sale = sale or texto.replace("[[B]]", "[[B]] · [[Z]]")
    assert afinidad.en_ver_tambien(texto, "[[Z]]") == sale

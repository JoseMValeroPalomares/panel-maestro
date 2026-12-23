"""«Explorar» el grafo (app/explorar.py): caminos, puentes, temas, por escribir y el apunte de cada día."""

from datetime import date

import pytest

from app import explorar, prefs


def red(*parejas: str, sueltas: str = "") -> explorar.Grafo:
    g: explorar.Grafo = {i: set() for i in "".join(parejas) + sueltas}
    for a, b in parejas:
        g[a].add(b)
        g[b].add(a)
    return g


DOS_GRUPOS = red("ab", "ac", "ad", "bc", "bd", "cd", "de", "ef", "eg", "eh", "fg", "fh", "gh", sueltas="z")


def test_camino():
    assert explorar.camino(DOS_GRUPOS, "a", "h") == ["a", "d", "e", "h"]
    assert explorar.camino(DOS_GRUPOS, "a", "a") == ["a"]
    assert explorar.camino(DOS_GRUPOS, "a", "z") == [] == explorar.camino(DOS_GRUPOS, "a", "no-esta")


def test_puentes_y_media_de_pasos():
    parte, media = explorar.puentes(red("ab", "bc"))
    assert parte.get("a", 0) == 0 and parte["b"] == pytest.approx(1 / 3)  # de las 3 parejas, solo a–c pasa por b
    assert media == pytest.approx(4 / 3)
    parte, _ = explorar.puentes(DOS_GRUPOS)
    assert sorted(parte, key=parte.get)[-2:] in (["d", "e"], ["e", "d"])
    assert explorar.puentes(red(sueltas="ab")) == ({}, 0.0)


def test_temas_separa_los_grupos_y_no_depende_del_orden():
    assert explorar.temas(DOS_GRUPOS) == [list("abcd"), list("efgh")]
    assert explorar.temas(dict(reversed(DOS_GRUPOS.items()))) == [list("abcd"), list("efgh")]
    assert explorar.temas(red(sueltas="ab")) == [] == explorar.temas({})


def test_analizar():
    notas = {i: {"title": i, "area": "Mar" if i in "abcd" else "Pan", "status": "consolidado"} for i in DOS_GRUPOS}
    notas["a"]["area"] = "Aire"  # sus 3 enlaces van a Mar, pero son pocos para dudar
    notas["d"].update(area="Pan", status="por-escribir")
    r = explorar.analizar(notas, DOS_GRUPOS, {"d": {"a", "b"}, "a": {"b"}})
    assert r["resumen"] == {"notas": 9, "parejas": 13, "sueltas": 1, "pasos": 1.9}
    assert [t["notas"] for t in r["temas"]] == [list("abcd"), list("efgh")]
    assert {(x["a"], x["b"]): len(x["parejas"]) for x in r["areas"]} == {
        ("Aire", "Mar"): 2,
        ("Aire", "Pan"): 1,
        ("Mar", "Pan"): 2,
    }
    assert r["escribir"] == [{"id": "d", "citan": ["a", "b"]}]
    assert r["otra_categoria"] == []
    notas["e"]["area"] = "Aire"
    assert r["centrales"][0]["enlaces"] == 4
    otra = explorar.analizar(notas, DOS_GRUPOS, {})["otra_categoria"]
    assert otra == [{"id": "e", "area": "Aire", "otra": "Pan", "n": 4, "total": 4}]


def test_frase():
    busca = lambda crudo: "olas" if crudo.split("|")[0] == "Olas" else None  # noqa: E731
    f = lambda t: explorar.frase(t, "olas", busca)  # noqa: E731
    assert f("# Título\n\n- El **viento** hace [[Olas|las olas]] en el [[Mar]].\n") == [
        "El viento hace ",
        "las olas",
        " en el Mar.",
    ]
    assert f("| Causa | [[Olas]] |\n\n## Ver también\n\n- [[Olas]]\n") is None
    assert f("`[[Olas]]` y nada más") is None
    larga = f("palabra " * 60 + "[[Olas]]" + " palabra" * 60)
    assert larga[0].startswith("…") and larga[2].endswith("…") and len("".join(larga)) < 200


@pytest.fixture
def notas(client):
    def nota(nid, titulo, contenido, cat="EX Mar", **mas):
        r = client.post(f"/api/notes/{nid}", json={"title": titulo, "category": cat, "content": contenido, **mas})
        assert r.status_code == 200, r.text

    nota("ex-uno", "Uno ex", "Empieza en [[Dos ex]] y sigue.")
    nota("ex-dos", "Dos ex", "Nada que enlazar aquí.", "EX Tierra")
    nota("ex-tres", "Tres ex", "## Ver también\n\n- [[Dos ex]]\n- [[Cuatro ex]]\n", "EX Tierra")
    nota("ex-cuatro", "Cuatro ex", "Por hacer.", status="por-escribir")
    nota("ex-sola", "Sola ex", "Sin nadie.")
    nota("ex-indice", "Índice ex", "[[Uno ex]] [[Sola ex]]", status="indice")
    yield
    for n in ("uno", "dos", "tres", "cuatro", "sola", "indice"):
        client.delete(f"/api/notes/ex-{n}")
    prefs.put(explorar.HISTORIA, [], private=True)


def test_viaje(client, notas):
    r = client.get("/api/graph/viaje?a=ex-uno&b=ex-cuatro").json()
    assert [p["id"] for p in r["pasos"]] == ["ex-uno", "ex-dos", "ex-tres", "ex-cuatro"]
    assert r["pasos"][0]["en"] == "ex-uno"
    assert r["pasos"][0]["frase"] == ["Empieza en ", "Dos ex", " y sigue."]
    assert r["pasos"][1]["en"] == "ex-tres" and r["pasos"][1]["frase"] is None  # la enlaza la otra, en «Ver también»
    assert "en" not in r["pasos"][-1]
    # Los índices no hacen de atajo
    assert client.get("/api/graph/viaje?a=ex-uno&b=ex-sola").json()["pasos"] == []
    assert client.get("/api/graph/viaje?a=ex-uno&b=ex-indice").status_code == 404
    assert client.get("/api/graph/viaje?a=ex-uno&b=../../etc").status_code in (400, 404, 422)


def test_viaje_al_azar(client, notas):
    for _ in range(5):
        r = client.get("/api/graph/viaje").json()
        assert len(r["pasos"]) >= 2 and (r["pasos"][0]["id"], r["pasos"][-1]["id"]) == (r["a"], r["b"])


def test_viaje_al_azar_sin_enlaces():
    with pytest.raises(explorar.HTTPException) as e:
        explorar._al_azar({}, red(sueltas="ab"))
    assert e.value.status_code == 409


def test_cifrada_no_ensena_su_texto(client, notas):
    from app.database import get_db

    with get_db() as conn:
        conn.execute("UPDATE notes SET encrypted = 1 WHERE id = 'ex-uno'")
    paso = client.get("/api/graph/viaje?a=ex-uno&b=ex-dos").json()["pasos"][0]
    assert paso["frase"] is None and paso["en"] == "ex-uno"


def test_explorar_y_su_cache(client, notas):
    antes = client.get("/api/graph/explorar").json()
    assert {"id": "ex-cuatro", "citan": ["ex-tres"]} in antes["escribir"]
    assert not any("ex-indice" in t["notas"] for t in antes["temas"])
    client.post(
        "/api/notes/ex-sola", json={"title": "Sola ex", "category": "EX Mar", "content": "Ya no: [[Cuatro ex]]."}
    )
    ahora = client.get("/api/graph/explorar").json()
    assert ahora["resumen"]["parejas"] == antes["resumen"]["parejas"] + 1
    assert {"id": "ex-cuatro", "citan": ["ex-sola", "ex-tres"]} in ahora["escribir"]


def test_historia_un_apunte_por_dia(client, notas):
    prefs.put(explorar.HISTORIA, [["2026-01-01", 1, 0, 1], [date.today().isoformat(), 0, 0, 0]], private=True)
    h = client.get("/api/graph/explorar").json()["historia"]
    assert [d[0] for d in h] == ["2026-01-01", date.today().isoformat()] and h[1][1] > 0
    assert explorar.apuntar_dia() == h
    assert explorar.HISTORIA not in client.get("/api/prefs").text
    # Los días más viejos se van antes de pasar del tamaño que admite una preferencia
    prefs.put(explorar.HISTORIA, [["2026-01-01", 9999, 99999, 9999]] * explorar.MAX_HISTORIA, private=True)
    assert len(explorar.apuntar_dia()) == explorar.MAX_HISTORIA

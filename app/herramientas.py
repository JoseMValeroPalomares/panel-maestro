"""Herramientas (página `/herramientas`, front `static/js/herramientas.js`): portada de tarjetas y una página por
herramienta en `/herramientas/<slug>` (y `/herramientas/<slug>/<id>` para abrir una hoja o una gráfica).

Cada herramienta es una entrada de HERRAMIENTAS; su front es un módulo que se monta en `#hrRoot`
(`Herramientas.registrar(slug, {montar})`). Lo que necesita el servidor vive en su propio módulo: hojas
(`app/hojas.py`), gráficas (`app/graficas.py`), convertidor (`app/convertir.py`) y SinRastro (`app/sinrastro.py`,
solo audio y vídeo: lo demás se limpia en el navegador).

    GET /api/herramientas      las herramientas con su resumen (cuántas hojas, gráficas…)
"""

from fastapi import APIRouter

from app.database import get_db
from core import config

router = APIRouter(prefix="/api/herramientas")

HERRAMIENTAS = [
    {
        "slug": "hojas",
        "nombre": "Hojas de cálculo",
        "icono": "sheet",
        "color": "var(--tile-tareas)",
        "texto": "Tablas con fórmulas, casillas y columnas con tipo. Las de un proyecto se enlazan con sus tareas.",
        "scripts": ["hoja-motor.js", "hoja-xlsx.js", "hoja-vinculos.js", "hoja.js", "hojas.js"],
        "css": ["hojas.css", "hoja-vinculos.css"],
    },
    {
        "slug": "graficas",
        "nombre": "Gráficas",
        "icono": "chart-spline",
        "color": "var(--tile-universidad)",
        "texto": "Escribe funciones y se dibujan al momento: deslizadores, puntos de corte, tablas y más.",
        "scripts": ["grafica-motor.js", "grafica.js"],
        "css": ["grafica.css"],
    },
    {
        "slug": "convertir",
        "nombre": "Convertidor",
        "icono": "arrow-right-left",
        "color": "var(--tile-inbox)",
        "texto": "Pasa imágenes, audio, vídeo, PDF y tablas de un formato a otro sin que salgan del equipo.",
        "scripts": ["hoja-motor.js", "hoja-xlsx.js", "convertir.js"],
        "css": ["convertir.css"],
    },
    {
        "slug": "sinrastro",
        "nombre": "SinRastro",
        "icono": "shield-off",
        "color": "var(--tile-notas)",
        "texto": "Quita metadatos y rastro de IA (prompts, C2PA, GPS, autor) de fotos, PDF, Office, audio y vídeo.",
        "scripts": ["sinrastro.js"],
        "css": ["sinrastro.css"],
    },
]


def resumen() -> list[dict]:
    with get_db() as conn:
        n_hojas = conn.execute("SELECT COUNT(*) FROM hojas").fetchone()[0]
        n_proy = conn.execute("SELECT COUNT(*) FROM hojas WHERE proyecto_id IS NOT NULL").fetchone()[0]
        n_graf = conn.execute("SELECT COUNT(*) FROM graficas").fetchone()[0]
    extra = {
        "hojas": {"cuenta": n_hojas, "detalle": f"{n_proy} de proyectos" if n_proy else ""},
        "graficas": {"cuenta": n_graf, "detalle": ""},
    }
    return [
        {**{k: v for k, v in h.items() if k not in ("scripts", "css")}, **extra.get(h["slug"], {})}
        for h in HERRAMIENTAS
    ]


def recursos(h: dict) -> dict:
    """Los JS y CSS de una herramienta que ya existen (una a medio hacer no pide archivos que aún no están)."""
    raiz = config.PROJECT_ROOT / "static"
    return {
        "scripts": [f"/static/js/{f}" for f in h.get("scripts", []) if (raiz / "js" / f).is_file()],
        "css": [f"/static/css/{f}" for f in h.get("css", []) if (raiz / "css" / f).is_file()],
    }


def recientes(n: int = 8) -> list[dict]:
    """Lo último que se tocó (hojas y gráficas), para la portada."""
    with get_db() as conn:
        rows = conn.execute(
            "SELECT 'hojas' AS tipo, h.id, h.nombre, h.cambiada, p.nombre AS proyecto FROM hojas h"
            " LEFT JOIN proyectos p ON p.id = h.proyecto_id"
            " UNION ALL SELECT 'graficas', id, nombre, cambiada, NULL FROM graficas"
            " ORDER BY cambiada DESC LIMIT ?",
            (n,),
        ).fetchall()
    return [dict(r) for r in rows]


@router.get("")
def api_herramientas():
    return {"herramientas": resumen(), "recientes": recientes()}

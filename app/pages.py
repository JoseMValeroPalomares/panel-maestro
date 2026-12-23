"""Las páginas HTML del panel (Cerebro): cada ruta pinta su plantilla con el layout común."""

from fastapi import APIRouter, HTTPException, Request

from app import dotfiles, proyecto
from core import config
from core.templating import render

router = APIRouter()


@router.get("/")
def read_root(request: Request):
    return render(request, "index.html", "notas", "Notas")


@router.get("/graph")
def read_graph(request: Request):
    return render(request, "graph.html", "grafo", "Grafo")


@router.get("/vault")
def read_vault(request: Request):
    return render(request, "vault.html", "baul", "Baúl")


@router.get("/inbox")
def read_inbox(request: Request):
    return render(request, "inbox.html", "inbox", "Inbox")


@router.get("/ruta/{ruta_id}")
def read_ruta_page(request: Request, ruta_id: int):
    """El lienzo de una hoja de ruta del Baúl a pantalla completa (tanda 6): el mismo tablero del Inbox, sin la lista."""
    from app.database import get_db

    with get_db() as conn:
        r = conn.execute("SELECT id, titulo, board_id FROM rutas WHERE id=?", (ruta_id,)).fetchone()
        if r and r["board_id"] and not conn.execute("SELECT 1 FROM boards WHERE id=?", (r["board_id"],)).fetchone():
            r = {**dict(r), "board_id": None}  # su tablero se borró: la página lo vuelve a dibujar
    if not r:
        raise HTTPException(status_code=404, detail="Esa hoja de ruta ya no existe")
    return render(request, "inbox.html", "baul", r["titulo"], ruta=dict(r))


@router.get("/tareas")
def read_tasks_page(request: Request):
    return render(request, "tareas.html", "tareas", "Tareas")


@router.get("/universidad")
def read_university_page(request: Request):
    return render(request, "universidad.html", "universidad", "Universidad")


@router.get("/herramientas")
def read_tools_page(request: Request):
    return render(request, "herramientas.html", "herramientas", "Herramientas")


@router.get("/herramientas/{herramienta}")
@router.get("/herramientas/{herramienta}/{elemento}")
def read_tool_page(request: Request, herramienta: str, elemento: int | None = None):
    from app.herramientas import HERRAMIENTAS, recursos

    h = next((h for h in HERRAMIENTAS if h["slug"] == herramienta), None)
    if h is None:
        raise HTTPException(status_code=404, detail="Esa herramienta no existe")
    return render(
        request, "herramientas.html", "herramientas", h["nombre"], herramienta=h, elemento=elemento, **recursos(h)
    )


@router.get("/proyectos")
def read_projects_page(request: Request):
    return render(request, "proyectos.html", "proyectos", "Proyectos")


@router.get("/proyectos/{slug}")
def read_project_page(request: Request, slug: str):
    return render(request, "proyectos.html", "proyectos", "Proyectos")


# Guías de docs/ que el propio panel enlaza (V-5: «Cifrar» sin HTTPS). Lista cerrada: nada de rutas libres a disco.
AYUDA = {
    "https": ("HTTPS.md", "Servir el panel por HTTPS"),
    "fuera-de-casa": ("fuera-de-casa.md", "El panel desde fuera de casa"),
    "movil": ("movil.md", "El panel en el móvil"),
}


@router.get("/ayuda/{nombre}")
def read_help_page(request: Request, nombre: str):
    if nombre not in AYUDA:
        raise HTTPException(status_code=404, detail="No hay esa guía")
    archivo, titulo = AYUDA[nombre]
    texto = (config.PROJECT_ROOT / "docs" / archivo).read_text(encoding="utf-8")
    # Enlaces entre guías: «HTTPS.md» → /ayuda/https (ayuda.js); el resto de docs/ no se sirve
    guias = {a: f"/ayuda/{k}" for k, (a, _) in AYUDA.items()}
    return render(request, "ayuda.html", "", titulo, doc=texto, guias=guias)


@router.get("/hoy")
def read_today_page(request: Request):
    return render(request, "hoy.html", "hoy", "Hoy")


@router.get("/compartir")
def read_share_page(request: Request):
    """Destino de «Compartir» de la PWA (share_target): la página abre la captura rellena con ?title=&text=&url=."""
    return render(request, "compartir.html", "", "Compartir")


@router.get("/revision")
def read_week_review_page(request: Request):
    return render(request, "revision.html", "revision", "Revisión semanal")


@router.get("/rutinas")
def read_routines_page(request: Request):
    return render(request, "rutinas.html", "rutinas", "Rutinas")


@router.get("/economia")
def read_finance_page(request: Request):
    return render(request, "economia.html", "economia", "Economía")


@router.get("/rendimiento")
def read_performance_page(request: Request):
    return render(request, "rendimiento.html", "rendimiento", "Rendimiento")


@router.get("/calendario")
def read_calendar_page(request: Request):
    return render(request, "calendario.html", "calendario", "Calendario")


@router.get("/papelera")
def read_trash_page(request: Request):
    return render(request, "papelera.html", "papelera", "Papelera")


@router.get("/buscar")
def read_search_page(request: Request):
    return render(request, "buscar.html", "buscar", "Buscar")


@router.get("/repaso")
def read_review_page(request: Request):
    return render(request, "repaso.html", "repaso", "Repaso")


@router.get("/gestion")
def read_gestion(request: Request):
    return render(request, "gestion.html", "gestion", "Gestión")


@router.get("/backups")
def read_backups_page(request: Request):
    return render(
        request,
        "backups.html",
        "backups",
        "Copias de seguridad",
        show_dotfiles=dotfiles.is_available(),
        show_project=proyecto.is_available(),
    )

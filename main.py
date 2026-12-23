"""
Punto de entrada UNICO para las tres apps del panel personal.

- Cerebro Digital (PKM)               -> raiz "/"
- Panel ESP32 (Estudio/Spotify/Reloj) -> "/estudio"
- Comidas (macros/recetas/compra)     -> "/comidas"

Arranque (desde la raiz del proyecto):
    uvicorn main:app --host 0.0.0.0 --port 8000

IMPORTANTE - por que existe este archivo y no basta con app.mount():
Starlette/FastAPI NO propagan los eventos de arranque (lifespan) a las
sub-aplicaciones montadas con app.mount(). Cada una de las tres apps
(cerebro, estudio, comidas) define su propio `lifespan` para inicializar
su base de datos o sus tareas de fondo, pero si solo hacemos mount(),
esos lifespan de "estudio" y "comidas" NUNCA se ejecutan: por eso
aparecia "no such table: plans/recipes/..." (comidas.database.init_db()
no llegaba a correr) y el puente Spotify/iCloud de "estudio" tampoco
arrancaba en silencio.

La solucion es "componer" los tres lifespan en uno solo, y asignarlo
manualmente al router de la app raiz DESPUES del mount.
"""

import contextlib
import os

# S-6: lo que cree el panel (BDs, copias, logs, subidas, notas nuevas) solo lo lee este usuario: 600 / 700.
# Va antes de cualquier import del proyecto, que ya crea carpetas (logs) al cargarse.
os.umask(0o077)

from starlette.middleware.gzip import GZipMiddleware  # noqa: E402

from core.logging_config import setup_logging  # noqa: E402

setup_logging()

from app import datos_compartidos  # noqa: E402
from app.main import app as cerebro_app  # noqa: E402
from comidas.main import app as comidas_app  # noqa: E402  # macros / recetas / lista de la compra
from core import db  # noqa: E402
from core.auth import AuthMiddleware  # noqa: E402
from core.auth import router as auth_router  # noqa: E402
from core.errors import HttpsRedirectMiddleware, SecurityHeadersMiddleware, install_error_handlers  # noqa: E402
from core.pwa import router as pwa_router  # noqa: E402
from estudio.main import app as estudio_app  # noqa: E402  # migracion de server.py (aiohttp -> FastAPI)

app = cerebro_app

# Login/logout/healthz antes de los mounts para que no los tape ningun StaticFiles.
app.include_router(auth_router)
app.include_router(pwa_router)

for _sub in (cerebro_app, estudio_app, comidas_app):
    install_error_handlers(_sub)

# El ultimo middleware añadido es el mas externo: las cabeceras de seguridad
# envuelven tambien las respuestas 401/redirect del middleware de auth.
# CSP: todo el JS/CSS se sirve desde el propio panel (static/vendor) y no hay JS en línea: los botones usan
# data-call (ui.js) en lugar de onclick. Las simulaciones de las notas, que sí lo necesitan, corren en /sim con su
# propia CSP y sandbox (core/pwa.py). style-src mantiene 'unsafe-inline' por los atributos style del HTML.
# img-src admite https/http por las miniaturas del Baúl y las fotos de platos;
# connect-src admite ws: para el WebSocket directo del navegador al ESP32.
CSP = "; ".join(
    [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https: http:",
        "font-src 'self' data:",
        "connect-src 'self' ws: wss:",
        "frame-src 'self' blob: data:",
        "worker-src 'self'",
        "manifest-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
    ]
)

# Comprime HTML, JS, CSS y JSON (no imágenes, fuentes ni zip: ya lo van). Nivel 6: el 9 (por defecto) tarda hasta el
# doble para quitar un par de KB
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)
app.add_middleware(AuthMiddleware)
# Antes del login: por http de la tailnet se manda a https sin enseñar nada (docs/HTTPS.md)
app.add_middleware(HttpsRedirectMiddleware)
app.add_middleware(SecurityHeadersMiddleware, csp=CSP)

app.mount("/estudio", estudio_app)
app.mount("/comidas", comidas_app)

# Guardamos el lifespan original del cerebro digital (init_db + sync_notes)
# para no perderlo al reemplazarlo por el combinado.
_cerebro_lifespan = app.router.lifespan_context


@contextlib.asynccontextmanager
async def combined_lifespan(app):
    # P-12: guardas de la carpeta de datos ANTES de abrir ninguna BD (solo lectura, cierre sucio, otro panel con los
    # mismos datos; docs/windows.md §3). Si se niegan, ArranqueDenegado: uvicorn no arranca (sale con 3) y no se escribe
    # nada en los datos
    datos_compartidos.al_arrancar()
    async with contextlib.AsyncExitStack() as stack:
        # Lo primero que entra es lo último que sale: checkpoint de las BDs y cerrojo «cerrado» tras parar todo lo demás
        stack.callback(datos_compartidos.al_cerrar)
        anclas: list = []
        stack.callback(db.soltar, anclas)  # justo antes de ese checkpoint, con todo lo demás ya parado
        # Cada uno de estos "entra" en el lifespan de su app, ejecutando
        # todo el codigo antes del "yield" de esa app (init_db, tareas
        # de fondo, etc.) y dejando pendiente el codigo de cierre hasta
        # que el proceso completo se apague.
        await stack.enter_async_context(_cerebro_lifespan(app))
        await stack.enter_async_context(estudio_app.router.lifespan_context(estudio_app))
        await stack.enter_async_context(comidas_app.router.lifespan_context(comidas_app))
        anclas += db.anclar(datos_compartidos.bases())  # con las migraciones hechas y el WAL activado
        yield


app.router.lifespan_context = combined_lifespan

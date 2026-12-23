# Panel Maestro

Un panel personal que reúne en un solo programa tus **notas, tareas, rutinas, calendario, comidas y dinero**. Se instala en
tu propio equipo, funciona sin nube ni cuentas externas y lo usas desde el navegador, también en el móvil.

![Página Hoy: agenda, rutinas, tareas, comida del día y dinero](docs/img/hoy.png)

## Qué incluye

| Sección | Para qué sirve |
|---|---|
| **Hoy** | El resumen del día: lo siguiente que toca, agenda, rutinas, tareas, comida y gasto. |
| **Calendario** | Vistas de día, semana, mes y agenda. Se puede sincronizar con iCloud. |
| **Rutinas** | Horario de día o semana con huecos libres, duración, casillas independientes por fecha y progreso. Abre un día para editar sus pasos y las tareas vinculadas. |
| **Tareas e Inbox** | Tareas tiene lista, cuadrícula y grafo 3D. Puedes capturar al pie, editar el detalle y completar subtareas. En los tableros del Inbox puedes añadir listas con casillas, indicadores de progreso, conceptos y hexágonos desde Plantilla o con <kbd>/</kbd>. |
| **Universidad** | Entregas y exámenes por asignatura, agenda y media ponderada. Los temas en curso y los repasados se muestran por separado, con acceso a documentos, ejercicios y apuntes. También tienes horario, tareas y cuaderno ([docs/contextos.md](docs/contextos.md)). |
| **Proyectos** | Tarjetas con progreso, tareas en varias vistas, versiones, ideas, esquemas y Git de solo lectura. El cuaderno permite traer la bitácora anterior y conservar la nota original. |
| **Notas** | Archivos Markdown con LaTeX, código, enlaces entre notas, flashcards y repaso. |
| **Grafo** | Las notas y sus enlaces en Normal, Galaxia y Cerebro. Galaxia y Cerebro agrupan las notas por categoría (zonas de la espiral y lóbulos) y se mueven como la Normal: arrastra para desplazarte, rueda o dos dedos para acercarte, y Mayús + arrastrar o el botón de girar para rotar. La lista y la edición de enlaces se comparten. «Descubrir» propone notas que hablan de lo mismo y no están enlazadas, dice qué palabras comparten y las enlaza con un clic. Las posiciones se fijan y guardan en Normal. «Explorar» recorre el camino entre dos notas (o dos al azar), ilumina temas, notas puente y las más conectadas, y dice qué notas por escribir hacen más falta. |
| **Baúl** | Enlaces y vídeos guardados, con su miniatura y por categorías. Cada canal de YouTube se convierte en una hoja de ruta: sus vídeos en ramas, en orden y con lo que llevas visto ([docs/hojas-de-ruta.md](docs/hojas-de-ruta.md)). |
| **Comidas** | Ingredientes y platos con macros, generador del menú semanal y lista de la compra. |
| **Economía** | Cuentas, presupuesto mensual, compras pendientes, gastos fijos y deudas. Debajo tienes las facturas y los movimientos. Con «Colocar» puedes reorganizar los siete paneles. |
| **Rendimiento** | Registro del día en dos minutos, semáforos, reglas, exámenes y auditoría con IA gratuita ([docs/rendimiento.md](docs/rendimiento.md)). |
| **Copias** | Copias de seguridad automáticas cada noche, que se restauran desde la propia web. |

## Capturas

| | |
|---|---|
| ![Calendario semanal](docs/img/calendario.png) | ![Rutinas del día en bloques](docs/img/rutinas.png) |
| **Calendario** | **Rutinas** |
| ![Lista de tareas con prioridades y fechas](docs/img/tareas.png) | ![Tareas en cuadrícula, con sus pasos a la vista](docs/img/tareas-cuadricula.png) |
| **Tareas en lista** | **Tareas en cuadrícula** |
| ![Inbox con un tablero de proyecto](docs/img/inbox.png) | ![Baúl de enlaces por categorías](docs/img/baul.png) |
| **Inbox y tableros** | **Baúl** |
| ![Editor de notas con vista previa](docs/img/notas.png) | ![Grafo de notas conectadas](docs/img/grafo.png) |
| **Notas** | **Grafo** |
| ![Plan semanal de comidas con calorías](docs/img/comidas.png) | ![Economía con saldos y gastos del mes](docs/img/economia.png) |
| **Comidas** | **Economía** |
| ![Copias de seguridad](docs/img/copias.png) | |
| **Copias** | |

Y en el móvil, donde todo se maneja con el pulgar:

| | | |
|---|---|---|
| ![Hoy en el móvil](docs/img/movil-hoy.png) | ![Tareas en el móvil](docs/img/movil-tareas.png) | ![Comidas en el móvil](docs/img/movil-comidas.png) |

Las capturas usan datos inventados.

## Instalación en Linux

Necesitas Linux, `git` y Python 3.12 o superior. No hace falta Node ni base de datos: todo viene incluido.
¿Usas Windows? Ve a [Instalación en Windows](#instalación-en-windows).

```bash
git clone https://github.com/JoseMValeroPalomares/panel-maestro.git
cd panel-maestro
./install.sh
./start.sh
```

El instalador prepara todo y te pide una contraseña. Después abre <http://localhost:8000> y entra con ella.

El panel empieza vacío. **Para verlo con datos de ejemplo** antes de meter los tuyos:

```bash
venv/bin/python -m scripts.demo
```

Abre <http://127.0.0.1:8900>. Es una copia temporal: al pulsar `Ctrl+C` se borra y no toca tus datos.

### Que arranque solo con el equipo

```bash
./install.sh --service
```

Instala el servicio de usuario de systemd desde la plantilla `scripts/systemd/panel-maestro.service` (con sus
protecciones, ver [docs/servicio.md](docs/servicio.md)). Se gestiona con `systemctl --user restart panel-maestro`.

### Usarlo desde el móvil

El panel escucha en toda tu red local. Con el móvil en la misma wifi, abre `http://<IP-de-tu-equipo>:8000`.
Para que solo sea accesible desde tu equipo, pon `PANEL_HOST=127.0.0.1` en `.env` (o `HOST=127.0.0.1 ./start.sh`).

Por HTTP la contraseña viaja en claro por la wifi y no se pueden cifrar notas: mejor HTTPS, con Tailscale (también
desde fuera de casa, sin abrir puertos) o con mkcert. Ver [docs/HTTPS.md](docs/HTTPS.md) y
[docs/fuera-de-casa.md](docs/fuera-de-casa.md). No lo expongas directamente a internet.

### Actualizar

```bash
git pull
./install.sh
```

Y reinícialo. La base de datos se actualiza sola al arrancar, pero conviene pulsar antes **Hacer copia ahora** en Copias.

Si prefieres que el panel de diario ejecute una versión concreta y ya probada (con copia previa de las bases de datos y
vuelta atrás en un paso), usa los despliegues: `scripts/desplegar.sh --comprobar`, `scripts/desplegar.sh` y, si algo va
mal, `scripts/desplegar.sh --volver` ([docs/despliegue.md](docs/despliegue.md)).

## Instalación en Windows

Funciona en Windows 11 con la web completa. Lo que es propio del escritorio Linux (captura con un atajo, avisos del
sistema, Waybar) no está. El instalador lo prepara todo: Python si no lo tienes, arranque automático al iniciar sesión
y accesos directos. No hace falta `git`.

### 1. Prepara Windows (una vez)

El instalador **se niega** si el inicio rápido o la hibernación de Windows están activos: con ellos, Windows puede dejar
la carpeta de datos a medio escribir al apagar. Clic derecho en Inicio → **Terminal (Administrador)** y ejecuta:

```powershell
powercfg /h off
reg add "HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Power" /v HiberbootEnabled /t REG_DWORD /d 0 /f
```

La primera línea quita la hibernación y, con ella, el inicio rápido; la segunda lo asegura. Si en el mismo equipo
arrancas también Linux, pon además el reloj en UTC para que no vaya una hora mal al cambiar de sistema:

```powershell
reg add "HKLM\SYSTEM\CurrentControlSet\Control\TimeZoneInformation" /v RealTimeIsUniversal /t REG_DWORD /d 1 /f
```

### 2. Elige la carpeta de datos

Crea una carpeta vacía para tus datos, **fuera de OneDrive**, por ejemplo `D:\panel-maestro` (o `C:\panel-maestro`
si solo tienes un disco). Ahí irán tus notas y bases de datos; el programa se instala aparte.

Si ya usas el panel en Linux con arranque dual, no crees nada: mueve los datos a la partición compartida desde Linux
como explica [docs/windows.md §6](docs/windows.md#6-mover-los-datos-de-linux-a-la-partición-fase-3) y los dos
sistemas usarán la misma carpeta.

### 3. Descarga el código

En esta página, **Code → Download ZIP** (o [este enlace](https://github.com/JoseMValeroPalomares/panel-maestro/archive/refs/heads/main.zip)).
Clic derecho en el zip → **Extraer todo**. La carpeta extraída solo sirve para instalar: el panel se copia a
`%LOCALAPPDATA%\PanelMaestro` y después puedes borrarla.

### 4. Instala

**Si empiezas de cero**, abre la carpeta extraída, escribe `cmd` en la barra de direcciones del Explorador, pulsa
Intro y ejecuta (con la carpeta del paso 2):

```bat
instalar.cmd -Datos D:\panel-maestro -Nueva
```

`-Nueva` confirma que la carpeta está vacía a propósito; sin él, el instalador se niega, para no crear un panel vacío
por una letra de unidad equivocada.

**Si ya tienes los datos** del panel en una unidad (`X:\panel-maestro`, movidos desde Linux), basta con **doble clic en
`instalar.cmd`**: encuentra la carpeta solo. Si al lado dejaste una copia del `.env` de Linux llamada `linux.env`, copia
de ella la contraseña y las credenciales; **bórrala después**, porque lleva tus secretos en claro.

Si Windows avisa de que el archivo viene de Internet («Windows protegió tu PC»), pulsa **Más información → Ejecutar de
todas formas**: el instalador no está firmado. Ejecútalo con doble clic o desde una consola abierta desde Inicio, no
desde la terminal integrada de una app de la Tienda: ahí Windows desvía las carpetas y el arranque automático no
encuentra la instalación.

El instalador:

1. Comprueba Windows (inicio rápido, hibernación, OneDrive) y, si falta algo, te dice el comando.
2. Instala Python 3.14 con `winget` si no tienes 3.12, 3.13 o 3.14, y prepara su entorno.
3. Copia el programa a `%LOCALAPPDATA%\PanelMaestro`, con su `.env`, sus copias de seguridad y sus logs.
4. Te pide la contraseña del panel (salvo que venga de `linux.env`).
5. Pide permiso de administrador **una sola vez**, para que Microsoft Defender no analice la carpeta de datos mientras
   el panel escribe en ella.
6. Crea una tarea que arranca el panel al iniciar sesión y los accesos directos **Panel Maestro** y **Actualizar Panel
   Maestro**, en el escritorio y en Inicio.
7. Arranca el panel y abre <http://127.0.0.1:8000>.

### Uso diario

- El panel arranca solo al iniciar sesión: ábrelo con el acceso directo **Panel Maestro**. Solo escucha en el propio
  equipo (`127.0.0.1`).
- **Actualizar**: doble clic en **Actualizar Panel Maestro**. Descarga la última versión de GitHub, para el panel
  cerrando bien los datos, la instala y lo vuelve a abrir. Respeta tus datos, el `.env` y las copias, y no vuelve a
  pedir administrador.
- **Comprobar o parar**, en PowerShell:

  ```powershell
  & "$env:LOCALAPPDATA\PanelMaestro\app\start.ps1" -Estado   # estado de los datos y de las bases de datos
  & "$env:LOCALAPPDATA\PanelMaestro\app\start.ps1" -Parar    # para el panel y deja los datos cerrados
  ```

- **Desinstalar** quita la tarea, los accesos directos y la exclusión del antivirus, y pregunta antes de borrar
  `%LOCALAPPDATA%\PanelMaestro` (programa, `.env`, logs y las copias de Windows). **Nunca** toca la carpeta de datos:

  ```powershell
  powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\PanelMaestro\app\install.ps1" -Desinstalar
  ```

| Problema en Windows | Solución |
|---|---|
| Se niega por el inicio rápido o la hibernación | Repite el paso 1 y reinicia |
| `no tiene datos del panel (falta data\brain.db)` | Comprueba la letra de la unidad, o añade `-Nueva` si empiezas de cero |
| `Hay datos del panel en varias unidades` | Indica cuál: `instalar.cmd -Datos D:\panel-maestro` |
| El panel no responde | Mira `%LOCALAPPDATA%\PanelMaestro\logs\panel.log` |

La guía completa, con los riesgos de compartir datos entre Linux y Windows y cómo los evita el panel, está en
[docs/windows.md](docs/windows.md).

## Tus datos

Todo se queda en tu equipo, en estas carpetas, y ninguna se sube a git porque están en `.gitignore`:

| Qué | Dónde |
|---|---|
| Notas (archivos `.md` normales) | `data/notes/` |
| Tareas, calendario, rutinas, economía y baúl | `data/brain.db` |
| Comidas | `comidas/data/comidas.db` |
| Imágenes subidas | `static/uploads/` |
| Copias de seguridad | `backups/` |
| Contraseña y credenciales | `.env` |

En Windows, los datos están en la carpeta que elegiste al instalar (`data\`, `comidas\` y `uploads\`), y el `.env`, las
copias y los logs, en `%LOCALAPPDATA%\PanelMaestro`.

Cada noche, a las 03:30, se hace una copia completa en `backups/`. Guarda esa carpeta también fuera del equipo: si se
estropea el disco, se pierde con él. `PANEL_BACKUP_MIRROR` deja una segunda copia, comprobada, en otra unidad o en una
carpeta de Syncthing o rclone ([docs/copias.md](docs/copias.md)). Para mover el panel a otro equipo, o recuperarlo desde
cero, sigue [docs/recuperacion.md](docs/recuperacion.md).

## Trucos

- **Captura con prefijos**, en cualquier caja de captura: `t: llamar al banco` (tarea), `i: app de recetas` (idea),
  `r: gimnasio lunes y jueves a las 19` (rutina), `e: dentista mañana 17:00` (evento), `g: 4,50 café` (gasto).
- **`Ctrl+K`** abre la paleta para saltar a cualquier sitio y **`?`** enseña los atajos de la página en la que estás.
- En la paleta, **`Ctrl+Intro`** abre la búsqueda completa con el mismo texto. En móvil toca «Ver todos los resultados».
  En Buscar, **`↓` y `↑`** recorren la lista, **`Intro`** abre el resultado y **`Esc`** vuelve al campo de búsqueda.
- En **Filtros** puedes guardar un área o estado de notas sin escribir una consulta. «Quitar filtros» conserva el texto.
- **Sonidos** cortos al completar, al recibir un aviso o si algo falla: apagados de serie, se encienden en Ajustes.
- Los **temas de color** se cambian en los ajustes del panel: Catppuccin, Nord, Dracula, Gruvbox, Tokyo Night, Rosé Pine, Kanagawa, Everforest, Solarized, Papel, Alto contraste y más.

## Extras opcionales

El panel funciona completo sin nada de esto.

| Extra | Qué añade | Cómo se activa |
|---|---|---|
| **Calendario de iCloud** | Sincronización en las dos direcciones | Rellena `ICLOUD_USERNAME` e `ICLOUD_APP_PASSWORD` en `.env`, con una [contraseña de aplicación](https://account.apple.com) |
| **Extensión de Firefox** | Guardar páginas y tareas desde el navegador | [EXTENSION PANEL/README.md](EXTENSION%20PANEL/README.md) |
| **Reloj ESP32** | Pantalla de escritorio con reloj, música, calendario, pomodoro y repaso | [esp32_deskclock/README.md](esp32_deskclock/README.md) y `ESP32_HOST=auto` en `.env`: el panel la encuentra sola ([docs/red.md](docs/red.md)) |
| **Escritorio Linux** | Captura con un atajo (con `@asignatura` y `#proyecto`), centro de mando en rofi, avisos con botones, agenda en la Waybar y calendario `.ics` por enlace | [docs/escritorio.md](docs/escritorio.md) |
| **Abrir carpetas** | Botones «Abrir carpeta» de Universidad y Proyectos (esquema `panelmaestro://`) | `scripts/desktop/abrir/instalar.sh` en el equipo con las carpetas ([docs/contextos.md](docs/contextos.md#abrir-carpetas)) |
| **Dotfiles** | Subir tu configuración a GitHub desde Copias | [docs/dotfiles.md](docs/dotfiles.md) |
| **IA de Rendimiento** | Auditoría diaria y semanal con modelos gratuitos y respaldo automático | Una clave en `.env` ([docs/rendimiento.md](docs/rendimiento.md)) |

Después de cambiar `.env`, reinicia el panel. Todas las opciones están explicadas en [.env.example](.env.example).

## Si algo falla

| Problema | Solución |
|---|---|
| `No he podido crear el entorno` | En Debian y Ubuntu: `sudo apt install python3-venv` |
| `Hace falta Python 3.12 o superior` | Instala una versión nueva, o indica cuál usar: `PYTHON=python3.13 ./install.sh` |
| El puerto 8000 está ocupado | `PORT=9000 ./start.sh` |
| He olvidado la contraseña | `venv/bin/python -m scripts.set_password` y reinicia |
| No abre desde el móvil | Revisa que estén en la misma red y que el cortafuegos permita el puerto 8000 |
| El reloj ESP32 no conecta | Ajustes → «Red y dispositivos» → Redetectar, o `venv/bin/python -m scripts.red --redetectar` ([docs/red.md](docs/red.md)) |
| Algo no funciona como debería | Mira `logs/panel.log` |

## Desarrollo

```bash
venv/bin/python -m pip install -r requirements-dev.txt && npm install   # herramientas de tests y lint
scripts/instalar_ganchos.sh                   # antes de cada commit: ruff, mypy, eslint y unitarios (~30 s)
venv/bin/ruff check . && venv/bin/ruff format .   # lint y formato (configuración en pyproject.toml)
venv/bin/mypy && npx eslint .                 # tipos (de momento solo core/) y errores del JavaScript
venv/bin/python -m pytest --ignore=tests/e2e --cov --cov-report=term   # unitarios con cobertura
venv/bin/python -m pytest tests/e2e           # navegador con datos temporales
npm test                                      # lógica pura del JavaScript con node --test (sin navegador)
scripts/revisar_dependencias.sh               # una vez al mes: vulnerabilidades y versiones nuevas (solo informa)
venv/bin/uvicorn main:app --reload            # con recarga automática
venv/bin/python -m scripts.demo --capturas    # rehace las capturas de este README
```

Los tests de navegador necesitan Chromium: `venv/bin/playwright install chromium`; sin él, se saltan. En GitHub, cada
subida pasa lint, unitarios y e2e (`.github/workflows/tests.yml`). Las pruebas de interacción y de temas
se ejecutan en paralelo con datos independientes. `git commit --no-verify` salta el gancho.

Está hecho con FastAPI, SQLite y JavaScript sin frameworks ni CDNs. La arquitectura se explica en [CLAUDE.md](CLAUDE.md) y el
sistema de diseño, en [DESIGN.md](DESIGN.md).

## Licencia

[MIT](LICENSE): puedes usarlo, modificarlo y compartirlo, conservando el aviso de copyright.

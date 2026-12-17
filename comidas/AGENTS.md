# Comidas

- Añade rutas al router de su área. En `main.py` conserva `rapido` antes de las rutas con id,
  `plan_texto` antes de `plan` y el montaje de archivos estáticos en último lugar.
- Importa modelos y utilidades desde `comidas.core` y la heurística desde `comidas.generador`.
  Evita depender de las reexportaciones de `comidas.main`. Las constantes de franjas se actualizan
  en el sitio con `_sync_franjas()`. No las reasignes.
- La BD propia se inicializa en `database.py` y las migraciones versionadas van en `migrations.py`.
  Usa las fixtures temporales de pytest para probar los cambios. Los scripts de siembra y edición
  masiva operan sobre la BD configurada.
- Respeta la ración de cada celda de `weekly_plan`. Con `gramos_racion` nulo se usa la del catálogo.
  En «Escribir la semana» comprueba el paso de martes a lunes, los adicionales y los platos solo
  con nombre. Estos últimos se muestran sin gramos y son el último recurso del generador.
- Consulta [los detalles de planificación y cocina](CLAUDE.md). Para el front aplica también
  [la guía de interfaz](../static/js/AGENTS.md).

# Sonido, efectos y concentración

Todo se calcula en el navegador: no hay ni un archivo de audio. Los ajustes están en **Ajustes → Sonidos** y son de cada
dispositivo.

## Sonidos

- **Importantes**: completar y desmarcar, crear, borrar, recuperar, avisos, errores, contador (empezar, pausa y las
  campanas del pomodoro), flashcards (girar, sabida, no sabida) y el acorde de «todo hecho».
- **Detalles** (se apagan aparte): abrir y cerrar ventanas y menús, botones de grupo, interruptores, coger y soltar al
  arrastrar, copiar.
- **Racha**: si completas varias cosas seguidas (menos de 9 s entre una y otra), cada una suena un grado más arriba.
- **Timbre**: Cristal, Madera o Retro. **Volumen** propio, aparte del del sistema.
- El sonido sale del lado de la pantalla donde está lo que has tocado. En Android, un toque de vibración lo acompaña.
- La campana del pomodoro suena también con el panel en segundo plano, en una sola pestaña. Con la pestaña oculta mucho
  rato, el navegador puede retrasarla hasta un minuto (con un ambiente sonando, no).

## Efectos

- **Chispas** al completar algo; **confeti** cuando un anillo o una barra de avance llega al 100 % por algo que acabas de
  hacer (el día, una rutina, un proyecto, una versión). Cargar una página que ya estaba al 100 % no celebra nada.
- **Lo capturado vuela** a su sección del menú, así se ve dónde ha ido a parar.
- Las **barras** crecen desde lo que valían y las **cifras** ruedan cuando cambian.
- El aviso con **«Deshacer»** enseña cuánto queda para pulsarlo y se para con el ratón o el foco encima.
- Con «reducir movimiento» en el sistema no hay partículas ni vuelos.

## Concentración

Con el contador en marcha, botón **Concentración** (barra del contador, Hoy) o **Ctrl+K → Concentración**: el reloj a
pantalla completa, el título y sus subtareas para ir marcándolas. **Espacio** pausa y sigue; **Esc** sale (el contador
sigue). La pantalla no se apaga mientras está abierta (requiere https o localhost).

**Ambiente**: Lluvia, Olas, Hoguera, Noche o Ruido, con su volumen. Suena mientras el contador está en marcha, en cualquier
página, y calla en la pausa y en el descanso. Con varias pestañas, solo en una.

## Para quien toque el código

| Archivo | Qué es |
|---|---|
| `static/js/sonido.js` | `Sonido.play(nombre)`. Un sonido nuevo = una línea en `EFECTOS` (y en `DETALLES` si es menor) |
| `static/js/efectos.js` | `Fx.hecho/logro/chispas/confeti/volar`; un único observador para barras y cifras |
| `static/js/ambiente.js` | `Ambiente.generar` es una función pura (probada en `tests/js/ambiente.test.mjs`) |
| `static/js/concentracion.js` | La vista; usa la esfera común (`esfera.js`) |

- **Completar algo** en una página nueva: `Fx.hecho(casilla)`, no `Sonido.play('hecho')`. Solo cuenta una vez por gesto.
- **Una barra nueva**: añade su selector a `BARRAS` en `efectos.js` (y a `AVANCE` si llenarla es un logro; el presupuesto
  y las calorías no lo son). El valor se lee del `width`/`height` en % del estilo.
- **Una cifra nueva**: `data-cifra="clave-única"` y ya rueda al cambiar.
- Del contador, `timer:estado` se emite siempre; `timer:changed` no llega cuando se cierra.

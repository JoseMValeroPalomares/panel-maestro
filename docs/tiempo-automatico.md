# Tiempo automático

Lo que haces en el panel y en el navegador cuenta solo para el paso de rutina que toca, sin pulsar nada. Al llegar a
la duración del paso se marca hecho; lo que sigas haciendo sigue contando (es tiempo extra) y todo llega a
Rendimiento → Registro, a Revisión y al tiempo de cada tarea. Marcar a mano y el contador de siempre siguen igual.

Servidor: `app/tiempo_auto.py` (migración 38: `sesiones.origen`). Panel: `static/js/tiempo-auto.js`. Extensión 2.13:
`background.js`, `lib/tiempo.js`, `youtube.js` y `pregunta.js`. Ajustes → «Tiempo automático».

## Qué cuenta

| Dónde | Qué haces | Cuenta para |
|---|---|---|
| Panel · Universidad | Leer un PDF en el lector (moverte, pasar páginas) | Estudio, de la asignatura del archivo |
| Panel · Universidad | Escribir en el cuaderno o los ejercicios de una asignatura | Estudio, de esa asignatura |
| Panel · Notas | Escribir o editar una nota | Escribir notas |
| Panel · Notas | Leer una nota en modo lectura | Releer notas |
| Panel · Notas | «Recordar sin mirar» | Releer notas |
| Panel · Notas | Repasar flashcards (y al acabar las pendientes, el paso queda hecho) | Flashcards |
| Navegador | chess.com, lichess.org, chess24, chessable, chesstempo | Ajedrez |
| Navegador | Un vídeo o una web cuyo título habla de ajedrez (GothamChess, «Siciliana», Magnus Carlsen…) | Ajedrez |
| Navegador | Un vídeo que nombra una asignatura (por su nombre o un alias) | Estudio, de esa asignatura |
| Navegador | Un vídeo de un canal del Baúl sin otra pista | El que elijas (por defecto, Escribir notas) |
| Navegador | La web de tu universidad (añádela en Ajustes con «Preguntar») | Estudio, si dices que sí |
| Navegador | La página de un curso que está en los enlaces de una asignatura (Universidad → editar → Enlaces: «Platea https://…/course/view.php?id=…») | Estudio de esa asignatura, si dices que sí |
| Navegador | ankiweb.net · Kindle en la web | Flashcards · Lectura |
| Contador | El contador sobre un paso: al llegar a su duración se marca (y sigue contando) | Ese paso |
| Proyectos | Un paso que nombra un proyecto («Resolver un problema del proyecto «Problemas»», «Lectura» y el proyecto «Lecturas»): el contador sobre sus tareas cuenta y completar una lo marca | Ese paso |

Qué paso es de qué se lee de su título, como en el Registro (`registro.CLASES`): «Bloque de estudio…» = Estudio,
cualquier paso que nombre el ajedrez = Ajedrez, «Escribir notas…», «Releer notas…», «Repaso de flashcards», «Lectura».

## A qué paso va

Con varios pasos de la misma clase (los dos bloques de estudio, la activación con ajedrez y la partida de la tarde):
el de la rutina en curso (la última que ya ha empezado); si ya está hecho, el que quedó pendiente de una rutina
anterior; si no queda ninguno, el mismo (tiempo extra). Antes de que empiece ninguna, la próxima. En Ajustes se puede
fijar uno. Sin ningún paso que encaje, el rato se guarda igual (suelto, «Ajedrez») y cuenta en Rendimiento.

## Cómo se mide

- Cada cliente manda un **pulso** por minuto mientras la actividad está viva: pestaña a la vista y alguien tocando
  (margen sin tocar nada: PDF 10 min, escribir 3, leer o recordar 4–5) o un vídeo reproduciéndose a la vista. En el
  navegador, además, Firefox delante y el equipo sin inactividad (3 min; 5 en las webs que preguntan).
- Cada pulso cubre como mucho el último minuto. Los pulsos seguidos alargan el mismo rato.
- **Nada cuenta dos veces**: con el contador en marcha cuenta el contador; dos actividades a la vez (un vídeo de
  fondo y un PDF) no se solapan.
- Se guardan como sesiones ya cerradas del contador (`sesiones.origen` = «fuente:clase»), por paso, asignatura y día.

## La pregunta de la universidad

Una web en modo «Preguntar» (o una página que nombra una asignatura) no cuenta hasta que dices que sí. La pregunta
sale dentro de la página si la extensión tiene permiso para esa web (Opciones → «Permitir en esas webs»), en el popup
y con «?» en la insignia. «Sí» cuenta también el minuto anterior y vale mientras sigas en esa pestaña y esa web (sin
parar más de 30 minutos). «No volver a preguntar en esta web» la guarda en el panel como «Siempre» o «Nunca».

Para saber la asignatura de una página del campus virtual vale su nombre (o un alias) en el título o, mejor, el
enlace de su curso en la asignatura: la misma web y ruta y, si el enlace lleva `?id=`, el mismo id
(`tiempo_auto.misma_pagina` = `Tiempo.mismaPagina` de la extensión). La pregunta dice entonces «como estudio de GP».

## Privacidad

La extensión decide en el propio Firefox (`lib/tiempo.js`) con las reglas que le da el panel: solo manda al panel lo
que cuenta (clase, título de esa página o vídeo). Las demás pestañas no salen de Firefox. Necesita el permiso
«tabs» (ver la pestaña activa), que se ofrece en las opciones al actualizar a la 2.13.

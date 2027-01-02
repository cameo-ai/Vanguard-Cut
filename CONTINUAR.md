# Dónde continuar (al 2 de enero de 2027)

## Punto de partida
- Repositorio (privado): https://github.com/cameo-ai/Vanguard-Cut
- Rama de trabajo: `feat/preserve-foundation-phase-01`. **No partir de `main`**: está atrasada.
- PC del usuario: Windows, PowerShell, `C:\Users\Fer\Documents\Vanguard-Cut`.

## Cómo trabajar con el usuario
- Responder en español.
- Incluir siempre `npm run desktop` en los comandos.
- **Al terminar cada trabajo, actualizar este archivo y subirlo**: el usuario alterna entre varias IA.
- Si no se puede leer o subir al repositorio, decirlo antes de programar, para no repetir trabajo sobre código viejo.
- Cada video, audio, foto y texto debe tener su propia fila en la línea de tiempo, sin montarse.
- Pruebas: `npm test` (282 pasaban).

## Hecho el 1-2 de enero de 2027
- Audio importado en su pista y una fila por archivo, foto y texto.
- Vista general sobre la línea de tiempo: `www/timeline-overview.js`.
- Stickers con fila propia, mover y cambiar duración (también los 12 emojis del panel).
- Textos, stickers e imágenes/carátulas se guardan por proyecto en el equipo y vuelven al reabrir. Textos y stickers en `localStorage` (`vc-layers:<nombre>:<proyecto>`), archivos de imagen en IndexedDB (`vanguard-cut-images`). Cada módulo registra `{name, get, set}` en `window.vanguardLayerStores`; para guardar algo nuevo, registrar otro igual.
- Límite: van ligados a este equipo y al id del proyecto.
- Vídeos y audios: al importarlos se guarda una copia en IndexedDB (`vanguard-cut-media`) y vuelven solos al recuperar o abrir el proyecto (`www/src/platform/media-autosave.mjs`, `www/src/core/media-restore.mjs`). Las copias sin usar se borran a los 30 días. Lo importado antes de este cambio no tiene copia. Probado en Electron sobre Linux, no en Windows ni con videos grandes.
- "Guardar proyecto" genera un solo `.vcut` con todo: proyecto, textos, stickers, subtítulos, imágenes, fundidos, transición elegida, videos y audios. Se abre en otro equipo con "Abrir" (`www/src/core/project-package.mjs`, `www/src/platform/project-package.mjs`). Los `.vcut` antiguos (solo JSON) siguen abriendo. Al guardar ya no se sigue escribiendo solo sobre ese archivo: hay que volver a pulsar Guardar. En Android se guarda como antes. No incluye los favoritos de transiciones. Probado en Electron sobre Linux con videos cortos, entre dos perfiles.
- Cada subtítulo tiene su propia fila en la línea de tiempo; los de la pista 2 van debajo.
- Arreglado: escribir texto, ajustar brillo o cambiar el nombre ya no deshace el recorte del primer clip; solo lo cambian los controles de recorte (`markLegacyDirty`).

- La imagen puesta al final ya se reproduce en la vista previa: el reloj usa `minimumEndFrame` = `window.vanguardExtraEnd()` (`www/src/core/timeline-playback-controller.mjs`, `www/src/platform/timeline-preview.mjs`). Probado en Electron sobre Linux. El total mostrado se actualiza al reproducir o mover el cursor.

- Subtítulos que coinciden en el tiempo ya no se montan: se apilan en la vista previa y en el dibujo del video (`www/src/core/caption-stack.mjs`). El primero de la pista 1 no se mueve. Probado en Electron sobre Linux, no en un archivo exportado.

- Cada corte puede tener su propia transición: seleccionar el clip que entra y usar «Este corte» sobre la línea de tiempo (`www/transitions.js`, `localStorage` `vc-cut-transitions`, por id de clip; se guarda en el `.vcut`). La lista general sigue valiendo para los cortes sin elección propia. Vista previa probada en Electron sobre Linux; en algunas corridas el WebGL por software perdió el contexto. No probado: exportación ni guardar/abrir `.vcut` con esta opción.

- Croma verde por clip (panel «Croma» a la derecha): color, tomar color con un clic, tolerancia, suavizado, detrás negro/otra pista, color o imagen, aplicar a todos (`www/src/core/chroma-key.mjs`, `www/src/platform/chroma-panel.mjs`, `localStorage` `vc-clip-chroma`, se incluye en `.vcut`). Probado en Electron sobre Linux con un video verde sintético, vista previa y un fotograma exportado. No probado: material real, videos grandes, guardar/abrir `.vcut` con croma. Al dividir un clip, la mitad nueva hereda el croma (probado en Electron).
- Quitar el fondo sin tela verde (IA con Transformers.js): propuesto, no hecho.

- Marcas de ritmo: «♪ Marcar ritmo» sobre la línea de tiempo analiza las pistas de audio y pone rombos amarillos; tocar uno lleva el cursor (`www/src/core/beats.mjs`, `www/src/platform/beat-markers.mjs`, `localStorage` `vc-beats` por archivo, se incluye en `.vcut`). Probado en Electron con un sonido sintético de golpes regulares, no con música real.

## Ramas duplicadas (no fusionar)
- `vista-general`: otra versión de la vista general hecha sobre código antiguo (`www/overview.js`).
- `feat/vista-general`: ya incluida en la rama de trabajo.
El usuario aprobó borrar `vista-general`, pero el borrado desde la nube falló; hay que hacerlo en GitHub (página de ramas).

## Por comprobar
- Todo lo anterior en el PC del usuario (probado en un navegador).
- Archivo exportado: audio en A2, transiciones, subtítulos, stickers, textos, imágenes y fundidos.
- En la prueba de navegador aparece `Timed out waiting for video loadedmetadata`; no se investigó la causa.

## Pendiente

### Pedido por el usuario el 2 de enero, en este orden
A. (HECHO) Cada subtítulo en su propia fila de la línea de tiempo, aunque no se monten (`timeline()` en `www/captions-stickers.js`).
B. (HECHO) Al insertar la carátula o una imagen a pantalla completa, desplazar también la música, los textos y los stickers (y los subtítulos), no solo los videos. Ver `place()`/`reflow` en `www/extras.mjs`, `window.vanguardShiftCaptions` y `window.vanguardReserved`.

Quien haga uno, que lo marque aquí como hecho.

### Resto
1. Probar guardar/abrir el `.vcut` completo en Windows con videos grandes.
2. (HECHO) Subtítulos montados. Pendiente: abrir un `.vcut` con doble clic en Windows: requiere instalador (electron-builder, `fileAssociations`) y leer el archivo recibido en `electron/main.js`.
3. Carátula/imágenes: al insertar, borrar, estirar el final o pasar a pequeña ya desplazan música, textos, stickers y subtítulos (`ripple` en `www/extras.mjs`, `www/src/core/ripple.mjs`). Mover la imagen arrastrándola o recortar su inicio **no** arrastra lo demás. Lo que empezó antes del punto de inserción (p. ej. música de fondo) no se corta ni se mueve.
4. (HECHO) Imagen al final en la vista previa.
5. (HECHO) Transición distinta por corte.
6. (HECHO) Marcas al ritmo de la música.

## Ideas propuestas, no pedidas aún
Bajar la música cuando hay voz, marcadores, normalizar audio, voz en off, fotogramas clave, aislar la voz.

## Archivos clave
- `www/src/platform/timeline-workspace.mjs`: línea de tiempo.
- `www/src/core/timeline-rows.mjs`: filas por archivo.
- `www/src/core/layer-persistence.mjs` y `www/src/platform/layer-autosave.mjs`: guardado de capas.
- `www/src/platform/timeline-media-import.mjs`: importación.
- `www/timeline-export.js`: exportación.
- `www/extras.mjs` (imágenes, favoritos, fundidos), `www/texts.js` (textos), `www/captions-stickers.js` (subtítulos y stickers), `www/timeline-overview.js`.

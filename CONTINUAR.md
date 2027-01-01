# Dónde continuar (al 1 de enero de 2027)

## Punto de partida
- Repositorio: https://github.com/cameo-ai/Vanguard-Cut
- Rama de trabajo: `feat/preserve-foundation-phase-01`. **No partir de `main`**: está atrasada (28-12-2026).
- Lo último: parches 0037 (audio importado en A2) y 0038 (una fila por archivo y por texto). Confirmar con `git log -3` que están subidos.
- PC del usuario: Windows, PowerShell, `C:\Users\Fer\Documents\Vanguard-Cut`.

## Cómo trabajar con el usuario
- Responder en español.
- Incluir siempre `npm run desktop` en los comandos.
- Cada video, audio, foto y texto debe tener su propia fila en la línea de tiempo, sin montarse.
- Pruebas: `npm test` (259 pasaban).

## Por comprobar
- Las filas nuevas en el PC del usuario (solo probadas en un navegador).
- Archivo exportado: audio en A2, transiciones, subtítulos, stickers, textos, imágenes y fundidos.
- En la prueba de navegador apareció `Timed out waiting for video loadedmetadata`; no se investigó la causa.

## Pendiente
1. Guardar textos, carátula e imágenes en el proyecto (hoy se pierden al cerrar).
2. Stickers sin línea de tiempo. Los subtítulos comparten una fila.
3. Carátula e imágenes no desplazan la música; las imágenes tampoco los subtítulos.
4. La imagen puesta al final no se reproduce (la vista previa para al acabar el video).
5. La misma transición se aplica a todos los cortes.

## Ideas propuestas, no pedidas aún
Bajar la música cuando hay voz, marcadores, normalizar audio, voz en off, fotogramas clave, aislar la voz.

## Archivos clave
- `www/src/platform/timeline-workspace.mjs`: línea de tiempo.
- `www/src/core/timeline-rows.mjs`: filas por archivo.
- `www/src/platform/timeline-media-import.mjs`: importación.
- `www/timeline-export.js`: exportación.
- `www/extras.mjs` (imágenes, favoritos, fundidos), `www/texts.js` (textos), `www/captions-stickers.js`.

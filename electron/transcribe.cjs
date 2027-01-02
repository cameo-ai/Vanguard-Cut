const path = require('node:path');

let recognizer;

// Speech recognition runs locally; only the model files are downloaded, once.
async function transcribe({ samples, language }, { userDataPath }) {
  if (!(samples instanceof Float32Array) || !samples.length || samples.length > 16000 * 60 * 30) {
    throw new TypeError('Se necesita audio de 30 minutos como máximo.');
  }
  if (!['spanish', 'portuguese', 'english'].includes(language)) throw new TypeError('Idioma no admitido.');
  if (!recognizer) {
    const { pipeline, env } = await import('@huggingface/transformers');
    env.cacheDir = path.join(userDataPath, 'models');
    recognizer = pipeline('automatic-speech-recognition', 'onnx-community/whisper-base_timestamped', { dtype: 'q8' });
    recognizer.catch(() => { recognizer = undefined; });
  }
  const run = await recognizer;
  const result = await run(samples, { language, task: 'transcribe', return_timestamps: 'word', chunk_length_s: 30, stride_length_s: 5 });
  return (result.chunks || []).map(chunk => ({ start: chunk.timestamp[0], end: chunk.timestamp[1] ?? samples.length / 16000, text: chunk.text.trim() }));
}

module.exports = { transcribe };

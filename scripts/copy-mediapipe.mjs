import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wasmSource = path.join(projectRoot, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmDestination = path.join(projectRoot, 'public', 'mediapipe', 'wasm');
const modelSource = path.join(projectRoot, 'assets', 'mediapipe', 'selfie_segmenter.tflite');
const modelDestination = path.join(projectRoot, 'public', 'mediapipe', 'selfie_segmenter.tflite');
const requiredWasmFiles = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_module_internal.js',
  'vision_wasm_module_internal.wasm',
  'vision_wasm_nosimd_internal.js',
  'vision_wasm_nosimd_internal.wasm',
];

if (!existsSync(wasmSource)) {
  throw new Error(
    `MediaPipe WASM assets were not found at ${wasmSource}. Install project dependencies before building.`,
  );
}

const missingWasmFiles = requiredWasmFiles.filter(
  (fileName) => !existsSync(path.join(wasmSource, fileName)),
);
if (missingWasmFiles.length > 0) {
  throw new Error(
    `MediaPipe package is missing required WASM files: ${missingWasmFiles.join(', ')}. ` +
      `Check the installed @mediapipe/tasks-vision version at ${wasmSource}.`,
  );
}

if (!existsSync(modelSource)) {
  throw new Error(
    `The committed selfie segmenter model is missing at ${modelSource}. Restore this asset before building.`,
  );
}

mkdirSync(path.dirname(wasmDestination), { recursive: true });
rmSync(wasmDestination, { recursive: true, force: true });
mkdirSync(wasmDestination, { recursive: true });
for (const fileName of readdirSync(wasmSource)) {
  copyFileSync(path.join(wasmSource, fileName), path.join(wasmDestination, fileName));
}
copyFileSync(modelSource, modelDestination);

console.log(
  `Copied ${requiredWasmFiles.length} MediaPipe WASM files and the selfie segmenter model to public/mediapipe.`,
);

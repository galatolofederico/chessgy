import { statSync } from 'node:fs';
import { defineConfig } from 'vite';

// Size of the engine's wasm, so the loading bar knows the total even when the
// server compresses it and sends no usable Content-Length.
const WASM_SIZE = statSync('public/engine/stockfish-19-lite-single.wasm').size;

// Relative base so the build works from any GitHub Pages sub-path.
export default defineConfig({
  base: './',
  define: { __WASM_SIZE__: WASM_SIZE },
});

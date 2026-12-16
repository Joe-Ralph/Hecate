import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@hecate/core': path.resolve(import.meta.dirname, '../../packages/core/src'),
      '@hecate/storage': path.resolve(import.meta.dirname, '../../packages/storage/src'),
      '@hecate/ai': path.resolve(import.meta.dirname, '../../packages/ai/src'),
      '@hecate/ui': path.resolve(import.meta.dirname, '../../packages/ui/src'),
      // The model library asks for the WebGPU build of the runtime, which drags a
      // 27 MB WebAssembly file into the bundle. The app runs the model on plain
      // CPU, so the small CPU-only build is substituted (see src/ai/embedder.worker.ts).
      'onnxruntime-web/webgpu': path.resolve(import.meta.dirname, 'node_modules/onnxruntime-web/dist/ort.wasm.min.mjs'),
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, 'index.html'),
        // Desktop-only quick-capture window
        quickCapture: path.resolve(import.meta.dirname, 'quick-capture.html'),
      },
    },
  },
  worker: {
    // The on-device model worker imports its library as ES modules
    format: 'es',
  },
  server: {
    port: 5173,
  },
});

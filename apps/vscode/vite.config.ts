import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('./webview', import.meta.url)),
  base: './',
  plugins: [tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom', 'zustand', 'zod'] },
  esbuild: { jsx: 'automatic' },
  build: {
    outDir: '../dist/webview',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rollupOptions: { output: { entryFileNames: 'assets/reader.js', assetFileNames: ({names}) => names.some(name => name.endsWith('.css')) ? 'assets/reader.css' : 'assets/[name][extname]' } },
  },
});

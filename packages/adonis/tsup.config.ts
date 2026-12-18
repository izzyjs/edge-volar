import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['./index.ts', './src/index_views.ts', './src/edge_lsp.ts'],
  outDir: './build',
  clean: true,
  format: 'esm',
  dts: true,
  sourcemap: true,
  target: 'esnext',
})

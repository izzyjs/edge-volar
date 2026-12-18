import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['./index.ts', './src/views_codegen.ts', './src/types.ts'],
  outDir: './build',
  clean: true,
  format: 'esm',
  dts: true,
  sourcemap: true,
  target: 'esnext',
})

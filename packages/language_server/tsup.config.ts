import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['./index.ts', './bin/server.ts'],
  outDir: './build',
  clean: true,
  format: 'esm',
  dts: { entry: './index.ts' },
  sourcemap: true,
  target: 'esnext',
})

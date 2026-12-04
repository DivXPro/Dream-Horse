import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { 'card-box': 'src/index.ts', 'card-box-v1.1': 'src/card-box-v1.1.ts' },
  format: ['esm'],
  platform: 'browser',
  outExtension: () => ({ js: '.mjs' }),
  loader: { '.webp': 'dataurl' },
  splitting: false,
  clean: true,
  minify: true,
  metafile: true,
})

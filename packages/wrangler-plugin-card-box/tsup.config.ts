import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { 'card-box': 'src/index.ts' },
  format: ['esm'],
  platform: 'browser',
  outExtension: () => ({ js: '.mjs' }),
  loader: { '.webp': 'dataurl' },
  splitting: false,
  clean: true,
  minify: true,
  metafile: true,
})

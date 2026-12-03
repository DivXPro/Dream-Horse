import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { phone: 'src/index.ts' },
  format: ['esm'],
  platform: 'browser',
  outExtension: () => ({ js: '.mjs' }),
  clean: true,
  minify: true,
  metafile: true,
})

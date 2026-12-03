import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { gsap: 'src/gsap.ts' },
  format: ['esm'],
  platform: 'browser',
  outExtension: () => ({ js: '.mjs' }),
  noExternal: ['gsap'],
  clean: true,
  minify: true,
  metafile: true,
})

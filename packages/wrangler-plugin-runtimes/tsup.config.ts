import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { gsap: 'src/gsap.ts', three: 'src/three.ts' },
  format: ['esm'],
  platform: 'browser',
  outExtension: () => ({ js: '.mjs' }),
  noExternal: ['gsap', 'three'],
  splitting: false,
  clean: true,
  minify: true,
  metafile: true,
})

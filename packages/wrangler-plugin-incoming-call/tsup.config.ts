import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { plugin: 'src/index.ts' },
  format: ['esm'],
  platform: 'browser',
  outExtension: () => ({ js: '.mjs' }),
  noExternal: ['@dreamloom/wrangler-plugin-sdk'],
  clean: true,
  minify: true,
  metafile: true,
})

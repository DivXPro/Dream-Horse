import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { phone: 'src/index.ts', 'phone-v1.1': 'src/phone-v1.1.ts', 'phone-v1.2': 'src/phone-v1.2.ts' },
  format: ['esm'],
  platform: 'browser',
  outExtension: () => ({ js: '.mjs' }),
  splitting: false,
  clean: true,
  minify: true,
  metafile: true,
})

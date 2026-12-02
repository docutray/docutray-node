import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

const { version } = JSON.parse(readFileSync('./package.json', 'utf8')) as { version: string };

export default defineConfig({
  entry: { index: 'src/index.ts', split: 'src/split/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  // `docutray/split` uses import.meta.url, which the CJS build needs shimmed.
  shims: true,
  // Optional peer dependencies of `docutray/split`, loaded at runtime.
  external: ['pdf-lib', 'pdfjs-dist', '@napi-rs/canvas'],
  // Keeps VERSION (and the User-Agent) in sync with package.json
  define: { __SDK_VERSION__: JSON.stringify(version) },
});

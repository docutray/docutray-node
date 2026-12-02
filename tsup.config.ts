import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

const { version } = JSON.parse(readFileSync('./package.json', 'utf8')) as { version: string };

export default defineConfig({
  entry: { index: 'src/index.ts', split: 'src/split/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  // `docutray/split` resolves pdfjs-dist from its own file: __filename in CJS,
  // and in ESM the shim derives it from import.meta.url.
  shims: true,
  // Shared chunks in CJS too: otherwise docutray/split bundles its own copy of
  // DocuTrayError and `instanceof` against the one from 'docutray' fails.
  splitting: true,
  // Optional peer dependencies of `docutray/split`, loaded at runtime.
  external: ['pdf-lib', 'pdfjs-dist', '@napi-rs/canvas'],
  // Keeps VERSION (and the User-Agent) in sync with package.json
  define: { __SDK_VERSION__: JSON.stringify(version) },
});

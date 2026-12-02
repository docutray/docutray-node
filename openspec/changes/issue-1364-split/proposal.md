## Why

The DocuTray API ships split (`POST /api/split-async`, `GET /api/split-async/status/{id}`, docutray/docutray#1360 and #1362): it finds where each document of a multi-document file starts and ends, with its type among the caller's candidates and, in beta, its regions on each page. Split does not extract data: the caller crops each segment and converts it. The SDK exposes neither the endpoints nor the crop, so every consumer re-implements the polling, the types and the crop logic of the guide (docutray/docutray#1364).

## What Changes

- New `Split` resource on the client (`client.split`): `create()` (file, URL or base64; 1 to 20 candidate codes without `otro`; optional `documentMetadata`) returning `SplitEnqueued` plus `wait()`; `getStatus(splitId)`; `wait(splitId, pollOptions)`; `withRawResponse`. Candidates are checked before sending.
- Split types mirroring the API contract (`SplitStatus`, `SplitSegment`, `SplitRegion`, `SplitBox`, …), guards `isSplitComplete/Success/Failed`, `SplitWebhookPayload` and the `SPLIT_*` webhook events.
- New entry point `docutray/split` with `cropSegment(file, segment, options)`, `expandBox()` and `segmentPieces()`, following the guide's crop rules: page ranges copied without rendering, regions cropped with a 2 % margin per side after rendering at 200 dpi, owner-encrypted PDFs rendered, TIFF regions returned whole with a warning.
- `pdf-lib` (`^1.17.1`) and `pdfjs-dist` (`*`) become **optional** peer dependencies. pdfjs-dist is declared with `*` (a `^5.4` optional peer made npm refuse to install the SDK next to a direct pdfjs-dist 4) so Yarn PnP and pnpm still resolve it, and its version (5.x) is checked at runtime. Both are used only by `docutray/split`; the canvas is the `@napi-rs/canvas` that pdf.js loads, resolved from its folder, so two copies never mix. The core keeps zero runtime dependencies.

## Capabilities

### New Capabilities

- `split-resource`: the split endpoints, their types and the crop helper.

### Modified Capabilities

None (the client gains a `split` property; existing resources are unchanged).

## Impact

- **Code**: `src/resources/split.ts`, `src/types/split.ts`, `src/types/webhook.ts`, `src/split/index.ts`, exports in `src/index.ts`, `src/types/index.ts`, `src/resources/index.ts`, `src/client.ts`.
- **Build**: second tsup entry (`split`), `shims: true` for `import.meta.url` in CJS, `exports["./split"]` and `typesVersions` for node10 resolution.
- **Tests**: `tests/resources/split.test.ts` (MSW), `tests/split/crop.test.ts` (real pdf-lib / pdf.js, owner-encrypted AES-128 fixture, EXIF fixture), `tests/split/missing-deps.test.ts`.
- **Docs**: README, CHANGELOG, `examples/split.ts`.
- **Compatibility**: additive.

## 1. Types and resource

- [x] 1.1 `src/types/split.ts`: `SplitStatusType`, `SplitBox`, `SplitRegion`, `SplitSegment`, `SplitEnqueued`, `SplitStatus`, `SplitParams` and the guards.
- [x] 1.2 `src/types/webhook.ts`: `SplitWebhookPayload` and `SPLIT_*` in `WebhookEventType`.
- [x] 1.3 `src/resources/split.ts`: `create()`, `getStatus()`, `wait()`, `withRawResponse`, candidate checks; `client.split`.
- [x] 1.4 Re-export from `src/types/index.ts`, `src/resources/index.ts` and `src/index.ts`.

## 2. Crop helper

- [x] 2.1 `src/split/index.ts`: `expandBox()`, `segmentPieces()`, `cropSegment()` with content-type detection, page copy, rendering, region crop, encrypted PDFs and TIFF fallback.
- [x] 2.2 Optional dependencies loaded lazily, with a `DocuTrayError` naming what to install; pdfjs-dist 5 checked at runtime; canvas resolved from pdfjs-dist.
- [x] 2.3 tsup entry, `exports["./split"]`, `typesVersions`; attw green for both entry points.

## 3. Tests and docs

- [x] 3.1 Resource tests (multipart, URL, base64, candidate checks, 403, polling, timeout, raw responses).
- [x] 3.2 Crop tests with real PDFs and images, owner-encrypted fixture, rotation and EXIF.
- [x] 3.3 Missing-dependency test.
- [x] 3.4 README, CHANGELOG, `examples/split.ts`.

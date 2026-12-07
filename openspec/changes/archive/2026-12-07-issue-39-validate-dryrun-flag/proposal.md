## Why

`POST /api/document-types/{id}/validate` now takes an explicit `dryRun` query parameter (docutray/docutray#1438, PR docutray/docutray#1443). With `dryRun=true` the body must be exactly the `{ data, dslRules }` envelope; with `dryRun=false` the body is always the document and the stored rules run. Without the flag the API still detects a dry-run by the body's shape, but that path is deprecated (`Deprecation` and `Link` response headers).

Versions up to 0.4.0 send no flag, so every call relies on the deprecated detection, and a document whose root keys are exactly `data` and `dslRules` cannot be validated with the stored rules: the API reads it as a dry-run (docutray/docutray-node#39).

## What Changes

- `validate()` and `withRawResponse.validate()` always send `dryRun`: `true` when `params.dslRules` is given (including `null` and `''`, which test without DSL rules), `false` otherwise.
- The SDK-computed `dryRun` replaces any `dryRun` passed in `options.query`, since it must match the body it builds (the API also rejects a repeated `dryRun` with `400`). `referenceDate` keeps its behavior and both query parameters combine with the rest of `options.query`.
- The body is unchanged: the `{ data, dslRules }` envelope with `dslRules`, the data itself without it. A document shaped like `{ data, dslRules }` is now validated as a document.
- The documented limitation about such documents is removed from the README and JSDoc.

Reference: the Python SDK has no equivalent yet; the API contract (docutray/docutray `ca8da3fe`) is the source of truth.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `document-types-resource`: `validate()` sends the `dryRun` query parameter.

## Impact

- **Code** (resource layer of the 3-layer architecture): `src/resources/document-types.ts`; JSDoc in `src/types/document-type.ts`.
- **Tests**: `tests/resources/validation.test.ts`.
- **Docs**: README, CHANGELOG (Unreleased), `examples/document-types.ts`.
- **Compatibility**: API deployments that predate docutray/docutray#1443 ignore the unknown query parameter and keep detecting the dry-run by shape, so calls with `dslRules` and ordinary documents behave as before; only the `{ data, dslRules }`-shaped document stays ambiguous there.

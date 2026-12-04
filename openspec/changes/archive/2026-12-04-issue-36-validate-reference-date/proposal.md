## Why

`POST /api/document-types/{id}/validate` accepts an optional `referenceDate` query parameter (docutray/docutray#1389): the UTC calendar day (`YYYY-MM-DD`) that `today` stands for in DSL rules. Without it, `today` is the current UTC date, so rules such as `field.issue_date dateBeforeOrEqual today` give different results depending on when they run. The response echoes the date used. The SDK exposes neither, so consumers cannot re-validate a historical document or write reproducible tests for date rules (docutray/docutray-node#36).

## What Changes

- `DocumentTypeValidateParams.referenceDate?: string`, sent by `validate()` and `withRawResponse.validate()` as the `referenceDate` query parameter, merged with `options.query`. It never goes in the body: the API reads it from the query so it cannot collide with a document such as `{ data, referenceDate }`.
- `ValidationResult.referenceDate?: string`, optional like `valid` and `issues` because deployments that predate the field do not send it.
- The body is unchanged (data alone, or the `{ data, dslRules }` dry-run envelope). `data` stays `unknown`, so root-level arrays keep working.
- No client-side format check: the API returns `400` (`BadRequestError`) for anything that is not a valid `YYYY-MM-DD` date, including an empty string.

Reference: the Python SDK has no equivalent yet; the API contract (docutray/docutray `e12e2b65`) is the source of truth.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `document-types-resource`: `validate()` sends `referenceDate` as a query parameter.
- `document-type-types`: `ValidationResult` gains `referenceDate`.

## Impact

- **Code** (resource and types layers of the 3-layer architecture): `src/types/document-type.ts`, `src/resources/document-types.ts`.
- **Tests**: `tests/resources/validation.test.ts`.
- **Docs**: README, CHANGELOG (Unreleased), `examples/document-types.ts`.
- **Compatibility**: additive.

## 1. Resource

- [x] 1.1 `src/resources/document-types.ts`: `validate()` and `withRawResponse.validate()` send `dryRun=true` when `dslRules` is given (including `null`/`''`) and `dryRun=false` otherwise, overriding `options.query.dryRun`; `referenceDate` unchanged; body unchanged.
- [x] 1.2 JSDoc of `validate()` and `DocumentTypeValidateParams`: document the flag and its precedence, remove the `{ data, dslRules }` limitation.

## 2. Tests and docs

- [x] 2.1 Tests: `dryRun=true` with `dslRules` (string, `null`, `''`), `dryRun=false` without; a `{ data, dslRules }`-shaped document sent as the body with `dryRun=false`; combined with `referenceDate`; precedence over `options.query`; raw response path.
- [x] 2.2 README, CHANGELOG (Unreleased, with the compatibility note), `examples/document-types.ts`.

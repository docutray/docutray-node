## 1. Types and resource

- [x] 1.1 `src/types/document-type.ts`: `DocumentTypeValidateParams.referenceDate?: string` and `ValidationResult.referenceDate?: string`, with JSDoc.
- [x] 1.2 `src/resources/document-types.ts`: `validate()` and `withRawResponse.validate()` send `referenceDate` as a query parameter merged with `options.query`; body unchanged.

## 2. Tests and docs

- [x] 2.1 Tests: query with and without `dslRules`, omitted, merged with `options.query`, raw response, root-array data, echoed `referenceDate`.
- [x] 2.2 README, CHANGELOG (Unreleased), `examples/document-types.ts`.

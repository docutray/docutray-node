## MODIFIED Requirements

### Requirement: DocumentTypes.validate()
`DocumentTypes.validate()` SHALL accept a document type `id` and POST to `/api/document-types/{id}/validate`, returning a `ValidationResult`. When `params.referenceDate` is given, `validate()` and `withRawResponse.validate()` SHALL send it as the `referenceDate` query parameter, merged with any `options.query`, and SHALL NOT add it to the request body. When it is omitted, the SDK SHALL NOT add one; a `referenceDate` in `options.query` is kept.

#### Scenario: Validating a document type
- **WHEN** `validate('dt-789', { total: 5 })` is called
- **THEN** it SHALL POST to `/api/document-types/dt-789/validate?dryRun=false` with the body `{ "total": 5 }` and return the validation result

#### Scenario: Validating with a reference date
- **WHEN** `validate('dt-789', { total: 5 }, { referenceDate: '2024-09-30' })` is called
- **THEN** it SHALL POST to `/api/document-types/dt-789/validate` with the query `referenceDate=2024-09-30` and `dryRun=false` and the body `{ "total": 5 }`

#### Scenario: Reference date with a dry-run
- **WHEN** `validate('dt-789', { total: 5 }, { dslRules: 'field.total greaterThan(0)', referenceDate: '2024-09-30' })` is called
- **THEN** the query SHALL carry `referenceDate=2024-09-30` and `dryRun=true` and the body SHALL be `{ "data": { "total": 5 }, "dslRules": "field.total greaterThan(0)" }`

#### Scenario: Reference date only in options.query
- **WHEN** `validate('dt-789', { total: 5 }, undefined, { query: { referenceDate: '2000-01-01' } })` is called
- **THEN** the query SHALL carry a single `referenceDate=2000-01-01` and `dryRun=false`

## ADDED Requirements

### Requirement: DocumentTypes.validate() dryRun flag
`validate()` and `withRawResponse.validate()` SHALL always send the `dryRun` query parameter: `true` when `params.dslRules` is given (including `null` and `''`), with the body `{ data, dslRules }`; `false` otherwise, with the data itself as the body. The SDK-computed `dryRun` SHALL replace any `dryRun` in `options.query`.

#### Scenario: Dry-run with temporary rules
- **WHEN** `validate('dt-789', { total: 5 }, { dslRules: 'field.total greaterThan(0)' })` is called
- **THEN** it SHALL POST to `/api/document-types/dt-789/validate?dryRun=true` with the body `{ "data": { "total": 5 }, "dslRules": "field.total greaterThan(0)" }`

#### Scenario: Dry-run without DSL rules
- **WHEN** `validate('dt-789', { total: 5 }, { dslRules: null })` or `validate('dt-789', { total: 5 }, { dslRules: '' })` is called
- **THEN** the query SHALL carry `dryRun=true` and the body SHALL be `{ "data": { "total": 5 }, "dslRules": null }` or `{ "data": { "total": 5 }, "dslRules": "" }`

#### Scenario: Document shaped like the dry-run envelope
- **WHEN** `validate('dt-789', { data: { total: 5 }, dslRules: 'x' })` is called without `params.dslRules`
- **THEN** the query SHALL carry `dryRun=false` and the body SHALL be `{ "data": { "total": 5 }, "dslRules": "x" }`, which the API validates as the document

#### Scenario: dryRun in options.query
- **WHEN** `validate('dt-789', { total: 5 }, undefined, { query: { dryRun: true, trace: 'abc' } })` is called
- **THEN** the query SHALL carry a single `dryRun=false` and `trace=abc`

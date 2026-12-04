## MODIFIED Requirements

### Requirement: DocumentTypes.validate()
`DocumentTypes.validate()` SHALL accept a document type `id` and POST to `/api/document-types/{id}/validate`, returning a `ValidationResult`. When `params.referenceDate` is given, `validate()` and `withRawResponse.validate()` SHALL send it as the `referenceDate` query parameter, merged with any `options.query`, and SHALL NOT add it to the request body. When it is omitted, no `referenceDate` query parameter SHALL be sent.

#### Scenario: Validating a document type
- **WHEN** `validate('dt-789')` is called
- **THEN** it SHALL POST to `/api/document-types/dt-789/validate` and return the validation result

#### Scenario: Validating with a reference date
- **WHEN** `validate('dt-789', { total: 5 }, { referenceDate: '2024-09-30' })` is called
- **THEN** it SHALL POST to `/api/document-types/dt-789/validate?referenceDate=2024-09-30` with the body `{ "total": 5 }`

#### Scenario: Reference date with a dry-run
- **WHEN** `validate('dt-789', { total: 5 }, { dslRules: 'field.total greaterThan(0)', referenceDate: '2024-09-30' })` is called
- **THEN** the query SHALL carry `referenceDate=2024-09-30` and the body SHALL be `{ "data": { "total": 5 }, "dslRules": "field.total greaterThan(0)" }`

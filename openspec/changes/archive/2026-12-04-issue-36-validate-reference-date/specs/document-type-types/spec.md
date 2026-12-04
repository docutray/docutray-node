## MODIFIED Requirements

### Requirement: ValidationResult interface
The SDK SHALL export a `ValidationResult` interface with properties: `errors` (ValidationErrorInfo), `warnings` (ValidationWarningInfo), and the optional `valid` (boolean), `issues` (ValidationIssue[]) and `referenceDate` (string, the `YYYY-MM-DD` UTC date that `today` stood for in the rules). The optional properties MUST stay optional because API deployments that predate them do not send them.

#### Scenario: Valid document type
- **WHEN** validation returns `{ "errors": { "count": 0, "messages": [] }, "warnings": { "count": 0, "messages": [] } }`
- **THEN** it SHALL be assignable to `ValidationResult` with zero errors and warnings

#### Scenario: Echoed reference date
- **WHEN** validation returns `{ "valid": true, "issues": [], "errors": { "count": 0, "messages": [] }, "warnings": { "count": 0, "messages": [] }, "referenceDate": "2024-09-30" }`
- **THEN** it SHALL be assignable to `ValidationResult` and `referenceDate` SHALL be `"2024-09-30"`

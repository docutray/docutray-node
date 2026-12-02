## ADDED Requirements

### Requirement: Split resource
The client SHALL expose `client.split` with `create(params)`, `getStatus(splitId)` and `wait(splitId, pollOptions)`. `create()` SHALL send the file as multipart (`image`, `document_type_code_options` as a JSON string, `document_metadata` as a JSON string) or as JSON (`image_url` or `image_base64`, with the arrays and objects as JSON values) to `POST /api/split-async`, and SHALL return the enqueue body plus a `wait()` method. `wait()` SHALL poll `GET /api/split-async/status/{id}` until the status is `SUCCESS` or `FAILED` and resolve with that status without throwing on `FAILED`.

#### Scenario: Invalid candidates are rejected locally
- **WHEN** `documentTypeCodeOptions` is empty, has more than 20 codes, or includes `otro`
- **THEN** `create()` SHALL reject with a `DocuTrayError` and send no request

#### Scenario: Waiting on a failed split
- **WHEN** the status endpoint answers `FAILED` with an `error`
- **THEN** `wait()` SHALL resolve with that status

### Requirement: Crop helper
`docutray/split` SHALL export `cropSegment(file, segment, options)` returning the segment as its own file (`content`, `contentType`, `extension`, `filename`, `method`, optional `warning`).

#### Scenario: Segment without partial regions
- **WHEN** `regions` is `null` or every region is a whole page
- **THEN** a PDF SHALL give a new PDF with the segment's pages copied without rendering, and an image SHALL be returned as-is

#### Scenario: Partial regions
- **WHEN** a segment has a region smaller than its page
- **THEN** each region SHALL be cropped from the page as displayed with a margin of 2 % of the page per side clamped to [0, 1], one region giving a PNG and several pieces a PDF with one page per piece

#### Scenario: Owner-encrypted PDF
- **WHEN** the PDF is encrypted with only an owner password
- **THEN** its pages SHALL be rendered instead of copied

#### Scenario: Missing optional dependencies
- **WHEN** `pdf-lib` or `pdfjs-dist` is not installed and a crop needs it
- **THEN** `cropSegment()` SHALL reject with a `DocuTrayError` that names the packages to install, and importing `docutray/split` SHALL still succeed

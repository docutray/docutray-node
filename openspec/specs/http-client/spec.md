# http-client Specification

## Purpose
TBD - created by archiving change issue-3-core-layer. Update Purpose after archive.
## Requirements
### Requirement: APIClient class
The SDK SHALL export an `APIClient` class that accepts `ClientOptions` (apiKey, baseURL, timeout, maxRetries, fetch) and performs HTTP requests against the DocuTray API.

#### Scenario: Creating client with API key
- **WHEN** an `APIClient` is created with `{ apiKey: 'dt_test_123' }`
- **THEN** it SHALL use the API key for Bearer token authentication in all requests

### Requirement: Bearer token authentication
`APIClient` SHALL include an `Authorization: Bearer <apiKey>` header on every request.

#### Scenario: Request includes auth header
- **WHEN** a request is made through the client
- **THEN** the request SHALL include the header `Authorization: Bearer <apiKey>`

### Requirement: User-Agent header
`APIClient` SHALL include a `User-Agent` header in the format `docutray-node/<VERSION>` on every request.

#### Scenario: Request includes user-agent
- **WHEN** a request is made through the client
- **THEN** the request SHALL include a `User-Agent` header matching `docutray-node/<VERSION>`

### Requirement: Request timeout via AbortController
`APIClient` SHALL abort requests that exceed the configured timeout using `AbortController`. The default timeout SHALL be 60 seconds, except in `convert.run()` and `identify.run()`, where it SHALL be 600 seconds. A timeout set in the client or in the call SHALL replace the default. When `fetch` reaches its own time limit first, the client SHALL also throw an `APITimeoutError`, whose message SHALL NOT state a time that did not elapse.

#### Scenario: Request times out
- **WHEN** a request takes longer than the configured timeout
- **THEN** the client SHALL abort the request and throw an `APITimeoutError`

#### Scenario: Default timeout of a synchronous conversion
- **WHEN** `convert.run()` is called and neither the client nor the call sets a timeout
- **THEN** the timeout SHALL be 600 seconds

#### Scenario: Explicit timeout
- **WHEN** the client or the call sets a timeout
- **THEN** `convert.run()` and `identify.run()` SHALL use it instead of 600 seconds

### Requirement: Retry on failure
`APIClient` SHALL retry failed requests according to the retry configuration (maxRetries, retryable status codes, connection errors). The default maxRetries SHALL be 2. Requests that start billable work follow the stricter rule in "Retry of billable requests".

#### Scenario: Retry on 500
- **WHEN** a request that does not start billable work receives a 500 response and retries remain
- **THEN** the client SHALL retry the request after the calculated delay

#### Scenario: No retry on 400
- **WHEN** a request receives a 400 response
- **THEN** the client SHALL NOT retry and SHALL throw a `BadRequestError`

### Requirement: Retry of billable requests
Requests that start billable work (`convert.run()`, `convert.runAsync()`, `identify.run()`, `identify.runAsync()`, `split.create()` and `steps.runAsync()`, with or without `withRawResponse`) SHALL be retried only when the server did not start the work: the connection was never established (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, `UND_ERR_CONNECT_TIMEOUT`, or `ENETUNREACH`, `EHOSTUNREACH` and `ETIMEDOUT` when the failed system call is `connect`; if several addresses were tried, all of them), or the status is 429 or 503. Any other failure, unknown errors included, SHALL NOT be retried, whatever `maxRetries` is, because sending the document again can be billed again. The status requests of `wait()` SHALL keep the general rule.

#### Scenario: Timeout or connection lost after sending
- **WHEN** a billable request times out, or its connection is lost after it was sent
- **THEN** the client SHALL send it only once, and the error message SHALL say that sending the document again can be billed again

#### Scenario: Response cut halfway
- **WHEN** the body of a response to a billable request is cut, and its status is not 429 or 503
- **THEN** the client SHALL NOT send the request again

#### Scenario: 429 or 503 cut halfway
- **WHEN** the body of a 429 or 503 is cut, and retries remain
- **THEN** the client SHALL retry the request, because the server did not start the work

#### Scenario: 500, 502 or 504
- **WHEN** a billable request receives a 500, 502 or 504
- **THEN** the client SHALL NOT send the request again
- **AND** for a 502 or 504, the error message SHALL say that sending the document again can be billed again, with the same `body` and error class

#### Scenario: Refused connection, 429 or 503
- **WHEN** a billable request cannot connect, or receives a 429 or 503, and retries remain
- **THEN** the client SHALL retry it after the calculated delay

### Requirement: Injectable fetch
`APIClient` SHALL accept a custom `fetch` function via `ClientOptions` for testing and edge runtime support. If not provided, it SHALL use `globalThis.fetch`.

#### Scenario: Custom fetch function
- **WHEN** a custom fetch function is provided in options
- **THEN** the client SHALL use that function instead of `globalThis.fetch`

### Requirement: Request methods
`APIClient` SHALL provide methods for HTTP verbs: `get()`, `post()`, `put()`, `patch()`, `delete()`. Each SHALL accept a path, optional body, and `RequestOptions`.

#### Scenario: GET request
- **WHEN** `client.get('/documents')` is called
- **THEN** a GET request SHALL be made to `{baseURL}/documents`

#### Scenario: POST with JSON body
- **WHEN** `client.post('/documents', { body: { name: 'test' } })` is called
- **THEN** a POST request SHALL be made with JSON-encoded body and `Content-Type: application/json`

### Requirement: Default base URL
`APIClient` SHALL use `https://app.docutray.com` as the default base URL.

#### Scenario: Default URL
- **WHEN** no baseURL is provided
- **THEN** requests SHALL be sent to `https://app.docutray.com`

### Requirement: Raw response access
`APIClient` SHALL support a `{ raw: true }` request option that returns a `RawResponse<T>` instead of the parsed body.

#### Scenario: Raw response requested
- **WHEN** a request is made with `{ raw: true }`
- **THEN** the client SHALL return a `RawResponse<T>` with `statusCode`, `headers`, and `parse()` method


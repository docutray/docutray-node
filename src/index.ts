// Client
export { DocuTray } from './client.js';
export { DocuTray as default } from './client.js';

// Version
export { VERSION } from './lib/version.js';

// Constants
export {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT,
  DEFAULT_SYNC_TIMEOUT,
  DEFAULT_MAX_RETRIES,
  RETRY_INITIAL_DELAY,
  RETRY_MAX_DELAY,
  RETRY_EXPONENTIAL_BASE,
  RETRY_JITTER_MIN,
  RETRY_JITTER_MAX,
  RETRYABLE_STATUS_CODES,
  BILLABLE_RETRYABLE_STATUS_CODES,
  POLL_INTERVAL,
  POLL_TIMEOUT,
} from './lib/constants.js';

// Utilities
export { readEnv, sleep, maskApiKey } from './lib/utils.js';

// File handling
export {
  detectContentType,
  prepareFileUpload,
  prepareUrlUpload,
  prepareBase64Upload,
} from './lib/files.js';
export type {
  FileUpload,
  UrlUploadBody,
  Base64UploadBody,
} from './lib/files.js';

// Types
export type {
  ClientOptions,
  RequestOptions,
  RetryConfig,
  FileInput,
  FileWithMetadata,
} from './core/types.js';

// Errors
export {
  DocuTrayError,
  APIConnectionError,
  APITimeoutError,
  APIError,
  BadRequestError,
  DSLValidationError,
  AuthenticationError,
  QuotaExceededError,
  PermissionDeniedError,
  NotFoundError,
  ConflictError,
  UnprocessableEntityError,
  RateLimitError,
  InternalServerError,
} from './core/error.js';

// Core
export { APIClient } from './core/api-client.js';
export { RawResponse } from './core/raw-response.js';
export { Page } from './core/pagination.js';
export type { PageResponse, PageOptions } from './core/pagination.js';
export { waitForCompletion } from './core/polling.js';
export type { PollOptions, WaitOptions } from './core/polling.js';
export { calculateRetryDelay, shouldRetry } from './core/retry.js';

// Resource base
export { APIResource } from './resource.js';

// Resources
export {
  Convert,
  Identify,
  Split,
  SPLIT_MAX_CANDIDATES,
  SPLIT_POLL_TIMEOUT,
  DocumentTypes,
  Steps,
  KnowledgeBases,
  KnowledgeBaseDocuments,
} from './resources/index.js';
export type {
  DocumentTypeCreateParams,
  DocumentTypeUpdateParams,
  DocumentTypeEnvelope,
  KnowledgeBaseCreateParams,
  KnowledgeBaseUpdateParams,
  KnowledgeBaseSearchParams,
  KnowledgeBaseListParams,
  KnowledgeBaseSyncParams,
  KnowledgeBaseEnvelope,
  KBDocumentCreateParams,
  KBDocumentUpdateParams,
  KBDocumentListParams,
} from './resources/index.js';

// Resource types
export type {
  Pagination,
  PaginatedResponse,
  ImageContentType,
  RateLimitInfo,
  QuotaExceededInfo,
  ErrorDetail,
  ConversionStatusType,
  ConversionResult,
  ConversionEnqueued,
  ConversionStatus,
  ConvertParams,
  FieldLocations,
  FieldLocation,
  FieldLocationBox,
  FieldLocationsPage,
  ValidationSeverity,
  ValidationIssueSource,
  ValidationIssue,
  ValidationOutcome,
  ValidationSystemFailure,
  ConversionValidation,
  ValidationSummary,
  DSLDiagnostic,
  WebhookEventType,
  ConversionWebhookPayload,
  IdentificationWebhookPayload,
  StepWebhookPayload,
  SplitWebhookPayload,
  SplitStatusType,
  SplitConfidenceLevel,
  SplitBox,
  SplitRegion,
  SplitSegmentDocumentType,
  SplitSegment,
  SplitEnqueued,
  SplitStatus,
  SplitParams,
  IdentificationStatusType,
  DocumentTypeMatch,
  IdentificationResult,
  IdentificationEnqueued,
  IdentificationStatus,
  IdentifyParams,
  DocumentType,
  ConversionMode,
  ConversionSpec,
  ConversionSpecColumn,
  ConversionSpecSheet,
  LegacyConversionSpec,
  MultiSheetConversionSpec,
  ValidationErrorInfo,
  ValidationWarningInfo,
  ValidationResult,
  DocumentTypeValidateParams,
  DocumentTypesListParams,
  StepExecutionStatusType,
  StepExecutionEnqueued,
  StepExecutionError,
  StepExecutionStatus,
  StepsRunParams,
  KnowledgeBase,
  KnowledgeBaseDocument,
  EmbeddingStatus,
  SearchResultItem,
  SearchResult,
  SyncResult,
} from './types/index.js';
export {
  isConversionComplete,
  isConversionSuccess,
  isConversionError,
  isIdentificationComplete,
  isIdentificationSuccess,
  isIdentificationError,
  isSplitComplete,
  isSplitSuccess,
  isSplitFailed,
  isValidationValid,
  hasValidationWarnings,
  isValidationOutcome,
  isValidationSystemFailure,
  isMultiSheetConversionSpec,
  isStepExecutionComplete,
  isStepExecutionSuccess,
  isStepExecutionError,
} from './types/index.js';

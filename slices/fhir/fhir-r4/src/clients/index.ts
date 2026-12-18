export {
  encodedFieldsOf,
  normalizedEncode,
  normalizedFieldsOf,
  SERVER_MANAGED_META_FIELDS,
  withoutServerManagedMeta,
} from './normalized-encode.ts'
export {
  diffJson,
  formatPath,
  formatSlot,
  type DiffSlot,
  type FieldDiff,
  type PathSegment,
} from './field-diff.ts'
export { trimTrailingSlashes } from './fhir-base-url.ts'
export { operationOutcomeTextOf } from './operation-outcome-text.ts'
export * as ResourceWrite from './resource-write.ts'
export {
  matchesIn,
  MatchWithoutResource,
  NEXT_RELATION,
  nextPageToken,
  CURSOR_PARAM,
  type PageLink,
  PageTokenRepeated,
  searchAllPages,
  searchEveryPage,
  type SearchPages,
  type SearchsetEntry,
  type SearchsetPage,
} from './search-pages.ts'
export {
  distinctByReference,
  type ListedWhere,
  searchAllOfType,
  type SearchableResource,
  type SearchableResourceType,
  searchByIdentifiers,
  type SearchFailure,
  type SearchPage,
  searchPageOfType,
  searchPagesOfType,
  type SearchParamsByType,
} from './search-by-type.ts'
export {
  BatchReadAnsweredAnotherResource,
  type BatchReadFailure,
  BatchReadRejected,
  readInBatch,
} from './read-in-batch.ts'
export {
  type BatchSearch,
  type BatchSearchFailure,
  BatchSearchRejected,
  type BatchSubmitFailure,
  searchInBatch,
} from './search-in-batch.ts'
export {
  FhirR4ResourcesHttpApiClient,
  type FhirR4ResourcesHttpApiClientShape,
} from './fhir-r4-resources-http-api-client.ts'
export * as BundleEntryStatus from './bundle-entry-status.ts'
export * as EntryOutcome from './persist-bundle/entry-outcome.ts'
export {
  BatchEntriesRejected,
  persistBatchBundle,
  persistBatchBundleOrFail,
  persistTransactionBundle,
} from './persist-bundle/persist-bundle.ts'
export { NO_RESPONSE_STATUS, NOT_SENT_STATUS, statusOk } from './bundle-entry-status.ts'
export {
  type Type as BatchEntryOutcome,
  groupByStatus,
  type StatusGroup,
  type Issue as WriteIssue,
} from './persist-bundle/entry-outcome.ts'
export {
  describeResource,
  persistResources,
  type ResourceWriteFailure,
  type ResourceWriteTarget,
  WRITE_CONCURRENCY,
} from './persist-resources.ts'
export { upsertResource, UnsupportedFhirResourceTypeError } from './upsert-resource.ts'
export * as MatchGrade from './match-grade.ts'
export * as IdentifierUnion from './identifier-union.ts'
export * as MatchQuery from './match-query.ts'
export * as ResourceMatch from './resource-match.ts'

export {
  encodedFieldsOf,
  hasValue,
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
  NextLinkWithoutCursor,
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
} from './search-by-type.ts'
export {
  BatchReadAnsweredAnotherResource,
  type BatchReadFailure,
  BatchReadRejected,
  type BatchSubmitFailure,
  readInBatch,
} from './read-in-batch.ts'
export {
  FhirR4ResourcesHttpApiClient,
  type FhirR4ResourcesHttpApiClientShape,
} from './fhir-r4-resources-http-api-client.ts'
export * as EntryOutcome from './persist-bundle/entry-outcome.ts'
export {
  BatchEntriesRejected,
  persistBatchBundle,
  persistBatchBundleOrFail,
  persistTransactionBundle,
} from './persist-bundle/persist-bundle.ts'
export {
  describeResource,
  persistResources,
  type ResourceWriteFailure,
  type ResourceWriteTarget,
  WRITE_CONCURRENCY,
} from './persist-resources.ts'
export { upsertResource, UnsupportedFhirResourceTypeError } from './upsert-resource.ts'
export { gradeCandidatesByIdentifier, gradeCandidates } from './grade-candidates.ts'
export { matchingPairsAmong, type MatchingPair } from './matching-pairs-among.ts'
export * as EvidenceOfDifferentEntities from './evidence-of-different-entities.ts'
export * as MatchBasis from './match-basis.ts'
export * as PatientOfQuery from './patient-of-query.ts'
export * as MatchGrade from './match-grade.ts'
export * as IdentifierUnion from './identifier-union.ts'
export * as MatchQuery from './match-query.ts'
export * as ResourceMatch from './resource-match.ts'

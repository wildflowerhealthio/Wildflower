/**
 * Testing: builders for the tests of a package that shows an import, built
 * as the import builds what they stand for. An incoming record of
 * file-set records, a record with matches with its matches graded, a plan
 * of file-set records as `planImport` suggests it, with its same-person
 * questions or with none, a plan holding entries a
 * test made, and a record review
 * counted as referenced by a given number of records.
 *
 * @packageDocumentation
 */
export {
  recordsWithMatchesOf,
  incomingRecordOfFileSetRecords,
  nameBasisGraded,
  reasonHoldingMatchesOf,
  PATIENT_MATCHED_TO_NONE,
  planHolding,
  recordWithMatches,
} from './import-plan.test-helpers.ts'
export { planAsSuggestedOf, planOf } from './resolve-plan.test-helpers.ts'
export { recordReviewWithReferrers } from './record-review.test-helpers.ts'

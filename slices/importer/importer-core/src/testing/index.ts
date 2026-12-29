/**
 * Testing: builders for the tests of a package that shows an import, built
 * as the import builds what they stand for. An incoming record of
 * file-set records, a record with matches with its matches graded, a plan
 * of file-set records as `planImport` suggests it, a plan holding entries a
 * test made, a merge into a server record taking no field or every one, and
 * a record review counted as referenced by a given number of records.
 *
 * @packageDocumentation
 */
export {
  recordsWithMatchesOf,
  incomingRecordOfFileSetRecords,
  mergeTakingEveryField,
  mergeTakingNoField,
  nameBasisGraded,
  reasonHoldingMatchesOf,
  PATIENT_MATCHED_TO_NONE,
  planHolding,
  recordWithMatches,
} from './import-plan.test-helpers.ts'
export { planOf } from './resolve-plan.test-helpers.ts'
export { recordReviewWithReferrers } from './record-review.test-helpers.ts'

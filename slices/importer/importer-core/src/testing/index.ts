/**
 * Testing: builders for the tests of a package that shows an import, built
 * as the import builds what they stand for. An incoming record of
 * file-set records, a record with candidates with its matches graded, a plan
 * of file-set records as `planImport` suggests it, and a record review
 * counted as referenced by a given number of records.
 *
 * @packageDocumentation
 */
export {
  incomingRecordOfFileSetRecords,
  PATIENT_MATCHED_TO_NONE,
  recordWithCandidatesGraded,
} from './import-plan.test-helpers.ts'
export { planOf } from './resolve-plan.test-helpers.ts'
export { recordReviewWithReferrers } from './record-review.test-helpers.ts'

/**
 * Testing: builders for the tests of a package that shows an import, built
 * as the import builds what they stand for. An incoming record of
 * file-set records, a plan of file-set records as `planImport` suggests it,
 * a file-set record of a wire, a merge into a server record taking no field or every one,
 * and a record review counted as referenced by a given number of records.
 *
 * @packageDocumentation
 */
export {
  detached,
  fileSetRecordOf,
  incomingRecordOfFileSetRecords,
  mergeTakingEveryField,
  mergeTakingNoField,
} from './import-plan.test-helpers.ts'
export { planOf } from './resolve-plan.test-helpers.ts'
export { recordReviewWithReferrers } from './record-review.test-helpers.ts'

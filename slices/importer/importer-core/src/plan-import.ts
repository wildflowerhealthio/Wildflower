/**
 * The import plan's stage work: an import's copies matched against the store
 * the caller names and suggested from what it holds.
 *
 * @packageDocumentation
 */
import type { ImportPlan } from '@wildflowerhealthio/importer-fundamentals'
import { Effect } from 'effect'

import type * as ImportedCopy from './pipeline/3-place/imported-copy.ts'
import * as ImportedRecord from './pipeline/4-group/imported-record.ts'
import { locateReferences } from './pipeline/4-group/locate-references.ts'
import type { FindStoredMatch } from './pipeline/5-match/find-stored-match.ts'
import { suggestPlan } from './pipeline/6-suggest/suggest-plan.ts'

/**
 * The import plan of `copies`: their records (`ImportedRecord.fromCopies`)
 * matched by `findMatch` and suggested from what it finds
 * ({@link suggestPlan}).
 *
 * @param copies - Every copy of every record of the import, in plan order
 * @param findMatch - `findStoredMatch` to match against the FHIR server, or
 *   `noStore` for an import with no store
 * @returns The plan; fails with whatever `findMatch` fails with
 */
const planImport = <E, R>(
  copies: readonly ImportedCopy.Type[],
  findMatch: FindStoredMatch<E, R>
): Effect.Effect<ImportPlan.Type, E, R> => {
  const records = ImportedRecord.fromCopies(copies)
  const recordReferences = locateReferences(records)
  return Effect.map(findMatch(records, recordReferences.external), (storedMatch) =>
    suggestPlan(records, recordReferences, storedMatch)
  )
}

export { planImport }

/**
 * Land references: where a reference to each record of an import plan
 * lands for its entry's choice, and each external reference on the server
 * record found for it.
 *
 * @packageDocumentation
 */
import { LogicalReference, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, HashMap, Option } from 'effect'

import {
  type ExternalReferenceExactMatches,
  type ImportPlan,
  OnePerRecord,
  type PlanEntry,
} from '../../domain/index.ts'
import type * as ReferenceTable from './reference-table.ts'
import * as ResolutionMemo from './resolution-memo.ts'

/**
 * The link of each external reference, by `LogicalReference.key`: the
 * literal of the one exact match of the record it names, the one resource
 * found exactly for it by identifier; absent when there are several or none.
 */
const externalLinksOf = (
  externalReferenceExactMatches: ExternalReferenceExactMatches.Type
): HashMap.HashMap<LogicalReference.Key, string> =>
  HashMap.fromIterable(
    Arr.filterMap(
      externalReferenceExactMatches,
      ([externalReference, resourcesFoundExactlyByIdentifier]) =>
        Option.map(
          onlyElement(resourcesFoundExactlyByIdentifier),
          (exactMatch) =>
            [LogicalReference.key(externalReference), literalReferenceOf(exactMatch)] as const
        )
    )
  )

/**
 * Where a reference to each record of a plan lands, as a reference table
 * read through `memo`'s record key index.
 *
 * @param memo - The resolution memo of the plan with other choices
 * @param plan - The plan, its choices made
 * @param entries - The plan's entries, one per record
 *
 * @remarks
 * Each record's target is its canonical one
 * (`ResolutionMemo.canonicalTargetOf`). It is where a reference names the record by:
 * - a logical reference naming it, alone of the import's records (the
 *   plan's record references' `named`);
 * - the literal Place wrote it under (its provisional literal), as a
 *   format's hooks and `meta.source` name it;
 * - the URL a source served it at, which an `Attachment.url` or a literal
 *   holds, for a record a source served (a `Binary`); a record not added
 *   keeps the source's URL.
 *
 * A record merged into another incoming one lands where that one does.
 *
 * An external reference (the plan's external reference exact matches) lands
 * on the one server record found for it by identifier.
 */
const landReferences = (
  memo: ResolutionMemo.Type,
  plan: ImportPlan.Type,
  entries: OnePerRecord.Type<PlanEntry.Type>
): ReferenceTable.Type => ({
  recordKeyIndex: memo.recordKeyIndex,
  targets: OnePerRecord.map(entries, (entry) =>
    ResolutionMemo.canonicalTargetOf(memo, plan, entry)
  ),
  externalLinks: externalLinksOf(plan.externalReferenceExactMatches),
})

export { landReferences }

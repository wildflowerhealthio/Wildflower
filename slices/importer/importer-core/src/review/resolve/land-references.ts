/**
 * Land references: where a reference to each record of an import plan
 * lands for its entry's choice, and each external reference on the server
 * record found for it.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { LogicalReference, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, Iterable, Option } from 'effect'

import { LogicalReferenceMap, OnePerRecord, type PlanEntry } from '../../domain/index.ts'
import type * as ReferenceTable from './reference-table.ts'
import * as ResolutionMemo from './resolution-memo.ts'

/**
 * The link of each external reference, by `LogicalReference.key`: the
 * literal of the certain match of the record it names
 * (`ResourceMatch.onlyCertainMatchAmong`), the server record a reference to
 * its target lands on; absent when it has none.
 */
const externalLinksOf = (
  externalReferenceTargetMatches: LogicalReferenceMap.Type<readonly ResourceMatch.Type[]>
): HashMap.HashMap<LogicalReference.Key, string> =>
  HashMap.fromIterable(
    Iterable.filterMap(
      LogicalReferenceMap.entries(externalReferenceTargetMatches),
      ([externalReference, matches]) =>
        Option.map(
          ResourceMatch.onlyCertainMatchAmong(matches),
          (certainMatch) =>
            [LogicalReference.key(externalReference), literalReferenceOf(certainMatch)] as const
        )
    )
  )

/**
 * Where a reference to each record of a plan lands, as a reference table
 * read through `memo`'s record key index.
 *
 * @param memo - The resolution memo of the plan with other choices
 * @param externalReferenceTargetMatches - The plan's external reference target matches
 * @param entries - The plan's entries, its choices made, one per record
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
 * An external reference (the plan's external reference target matches) lands on
 * its certain match: the only server record that carries its identifier.
 */
const landReferences = (
  memo: ResolutionMemo.Type,
  externalReferenceTargetMatches: LogicalReferenceMap.Type<readonly ResourceMatch.Type[]>,
  entries: OnePerRecord.Type<PlanEntry.Type>
): ReferenceTable.Type => ({
  recordKeyIndex: memo.recordKeyIndex,
  targets: OnePerRecord.map(entries, (entry) => ResolutionMemo.canonicalTargetOf(memo, entry)),
  externalLinks: externalLinksOf(externalReferenceTargetMatches),
})

export { landReferences }

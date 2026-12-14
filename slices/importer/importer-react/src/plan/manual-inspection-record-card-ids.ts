/**
 * What a Needs a decision card is known by: its DOM id, which the write bar
 * scrolls to, and its React key.
 *
 * @packageDocumentation
 */
import {
  type ImportPlan,
  type RecordKey,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Match, Option } from 'effect'

/**
 * The DOM id of the card of the entry at `index` in its plan's entries.
 * The index is the entry's for as long as the plan is up: a choice makes a
 * new plan of the same entries in the same order.
 */
const manualInspectionRecordCardDomId = (index: number): string => `import-plan-record-${index}`

/** The DOM id of the card of the record of `plan` under `key`; `None` when the plan holds no entry for it. */
const manualInspectionRecordCardDomIdOf = (
  plan: ImportPlan.Type,
  key: RecordKey.Type
): Option.Option<string> =>
  Option.map(
    Arr.findFirstIndex(plan.entries, (entry) => RecordKeyed.sameKey(entry, key)),
    manualInspectionRecordCardDomId
  )

/** `key` as text, one text per key: its kind, then what it keys by. */
const recordKeyText = (key: RecordKey.Type): string =>
  Match.value(key).pipe(
    Match.tagsExhaustive({
      ByIdentifier: ({ logicalReferenceKey }) => `identifier:${logicalReferenceKey}`,
      BySourceUrl: ({ sourceUrl }) => `source-url:${sourceUrl}`,
      ByImporterAssignedKey: ({ importerAssignedKey }) => `importer:${importerAssignedKey}`,
    })
  )

export { manualInspectionRecordCardDomId, manualInspectionRecordCardDomIdOf, recordKeyText }

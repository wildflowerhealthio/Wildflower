import { type RecordKey, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { Match } from 'effect'

import type { ChoiceChangeEvent } from '../use-import-machine.ts'

/**
 * Which records a choice change removes edits of: of the one record it
 * changes (`Record`), of the several it changes (`Records`), or of records
 * after them that update the same existing record, whose edits start from
 * what the changed records bring to it, and maybe of theirs too
 * (`RecordsAndLaterRecords`).
 */
type ChoiceChangeConfirmScope = 'Record' | 'Records' | 'RecordsAndLaterRecords'

/** The keys of the records `change` names: its keys, the one an existing record is picked for, or those combined into another incoming record. */
const keysOf = (change: ChoiceChangeEvent): readonly RecordKey.Type[] =>
  Match.valueTags(change, {
    ChoiceMade: ({ keys }) => keys,
    ChoicesReset: ({ keys }) => keys,
    ExistingRecordPicked: ({ key }) => [key],
    IncomingRecordsCombined: ({ otherConstituents }) => otherConstituents,
  })

/**
 * Which records `change` removes the edits of, `editsRemoved`: when every
 * edit removed is of a record it names, by how many it names; else some are
 * of records after them into the same existing record.
 */
const makeConfirmScope = ({
  change,
  editsRemoved,
}: {
  readonly change: ChoiceChangeEvent
  readonly editsRemoved: readonly RecordKey.Type[]
}): ChoiceChangeConfirmScope => {
  const changed = keysOf(change)
  const isOfChangedOnly = editsRemoved.every((removed) =>
    changed.some((key) => RecordKeyed.sameKey(key, removed))
  )
  if (!isOfChangedOnly) return 'RecordsAndLaterRecords'
  return changed.length === 1 ? 'Record' : 'Records'
}

export { makeConfirmScope }
export type { ChoiceChangeConfirmScope }

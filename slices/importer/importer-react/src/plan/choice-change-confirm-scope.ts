import { type RecordKey, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { Match } from 'effect'

import type { ChoiceChangeEvent } from '../use-import-machine.ts'

/**
 * Which records a choice change removes edits of: of the one record it
 * changes (`Record`), of the several it changes (`Records`), or of records
 * after them into the same record, or merged into one of them, whose edits start from
 * what the changed records bring to it, and maybe of theirs too
 * (`RecordsAndLaterRecords`).
 */
type ChoiceChangeConfirmScope = 'Record' | 'Records' | 'RecordsAndLaterRecords'

/** The keys of the records `change` names: its keys, or the one a record is picked for. */
const keysOf = (change: ChoiceChangeEvent): readonly RecordKey.Type[] =>
  Match.valueTags(change, {
    ChoiceMade: ({ keys }) => keys,
    ChoicesReset: ({ keys }) => keys,
    ExistingRecordPicked: ({ key }) => [key],
    IncomingRecordPicked: ({ key }) => [key],
  })

/**
 * Which records `change` removes the edits of, `editsRemoved`: when every
 * edit removed is of a record it names, by how many it names; else some are
 * of records merged with one of them.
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

/**
 * The existing-record picker of a list of rows or cards: the list holds
 * which of its records the picker is open for and shows the picker itself,
 * so a row or card takes neither the picker nor the plan the picker reads.
 *
 * @packageDocumentation
 */
import type { ImportPlan, RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, type DateTime, Equal, Option } from 'effect'
import { type ReactNode, useCallback, useState } from 'react'

import type { ImportActions } from '../use-import-machine.ts'
import { ExistingPicker } from './existing-picker.tsx'
import * as ExistingRecordQuery from './existing-record-query.ts'

/** What {@link useExistingRecordPicking} gives a list. */
interface ExistingRecordPicking {
  /** Open the picker for the record under `key`: the same function on every render. */
  readonly openPicker: (key: RecordKey.Type) => void
  /** The picker while it is open for a record of the plan, else `null`. The list renders it once, after its rows or cards. */
  readonly picker: ReactNode
}

/**
 * The existing-record picker of a list of rows or cards: which record it is
 * open for, a stable way to open it, and the picker itself.
 *
 * @remarks
 * The picker is open for at most one record. The list renders it, not the
 * record's row or card, so it stays until its dialog closes, by a pick or
 * not, though the pick folds the row away or sorts it off the shown page.
 * Picking a record merges the record into it (`pickExistingRecord`). The
 * `Dialog` puts focus back on what opened it.
 *
 * When a read again drops the record the picker is open for, the picker is
 * open for none from that render on, so a later read that brings the record
 * back does not open it.
 *
 * @param pickExistingRecord - The import's action
 * @param now - The instant a person's name in use is judged at
 * @param plan - The plan under review, which the picker shows a merge's differences in
 */
const useExistingRecordPicking = (
  pickExistingRecord: ImportActions['pickExistingRecord'],
  now: DateTime.DateTime,
  plan: ImportPlan.Type
): ExistingRecordPicking => {
  const [pickingFor, setPickingFor] = useState<Option.Option<RecordKey.Type>>(Option.none())
  const openPicker = useCallback((key: RecordKey.Type): void => {
    setPickingFor(Option.some(key))
  }, [])
  const pickingForEntry = Option.flatMap(pickingFor, (key) =>
    Arr.findFirst(plan.entries, (entry) => Equal.equals(entry.record.key, key))
  )
  if (Option.isSome(pickingFor) && Option.isNone(pickingForEntry)) setPickingFor(Option.none())
  const picker = pickingForEntry.pipe(
    Option.flatMap((entry) =>
      Option.map(ExistingRecordQuery.queriableResourceTypeOf(entry.record), (resourceType) => (
        <ExistingPicker
          key="existing-picker"
          now={now}
          plan={plan}
          entry={entry}
          resourceType={resourceType}
          onPick={(existing) => {
            pickExistingRecord(entry.record.key, existing)
          }}
          onClosed={() => {
            setPickingFor(Option.none())
          }}
        />
      ))
    ),
    Option.getOrNull
  )
  return { openPicker, picker }
}

export { useExistingRecordPicking }

/**
 * Which record of a list the existing-record picker is open for, held by
 * the list rather than by each row or card, so a row or card does not take
 * the plan the picker reads.
 *
 * @packageDocumentation
 */
import type { ImportPlan, PlanEntry, RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { type DateTime, Equal, Option } from 'effect'
import { type ReactNode, useCallback, useState } from 'react'

import type { ImportActions } from '../use-import-machine.ts'
import { ExistingPicker } from './existing-picker.tsx'
import * as ExistingRecordQuery from './existing-record-query.ts'
import { HeldWhileMounted } from './held-while-mounted.tsx'

/** What {@link useExistingRecordPicking} gives a list. */
interface ExistingRecordPicking {
  /** Open the picker for the record under `key`: the same function on every render. */
  readonly openPicker: (key: RecordKey.Type) => void
  /**
   * The picker for `entry`'s record while it is open for it, else `null`.
   * The row or card of `entry` renders it where the picker belongs.
   */
  readonly pickerFor: (entry: PlanEntry.Type) => ReactNode
}

/**
 * The existing-record picker of a list of rows or cards: which record it is
 * open for, a stable way to open it, and the picker itself for that record.
 *
 * @remarks
 * The picker is open for at most one record of the list, and only while
 * it is mounted in that record's row or card: once the dialog closes, by a
 * pick or not, or the row or card leaves the page while it is open (a pick
 * that folds the row away, a read again that drops the record), the picker
 * is open for none, so the row coming back does not open it. Picking a
 * record merges the record into it (`pickExistingRecord`). The `Dialog`
 * puts focus back on what opened it.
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
  const pickerFor = (entry: PlanEntry.Type): ReactNode =>
    pickingFor.pipe(
      Option.filter((key) => Equal.equals(key, entry.record.key)),
      Option.flatMap(() => ExistingRecordQuery.personTypeOf(entry.record)),
      Option.map((resourceType) => (
        <HeldWhileMounted
          key="existing-picker"
          recordKey={entry.record.key}
          setPickingFor={setPickingFor}
        >
          <ExistingPicker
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
        </HeldWhileMounted>
      )),
      Option.getOrNull
    )
  return { openPicker, pickerFor }
}

export { useExistingRecordPicking }

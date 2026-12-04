/**
 * The existing-record picker open for one record of a list, holding that
 * record as the list's picked-for record exactly while it is mounted.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { Equal, Option } from 'effect'
import { type Dispatch, type JSX, type ReactNode, type SetStateAction, useEffect } from 'react'

/** Whether `pickingFor` holds the record under `key`. */
const isPickingFor = (pickingFor: Option.Option<RecordKey.Type>, key: RecordKey.Type): boolean =>
  Option.exists(pickingFor, (held) => Equal.equals(held, key))

/**
 * `children`, the picker open for the record under `recordKey`, holding
 * that record as the one the list's picker is open for exactly while it is
 * mounted: once it unmounts, because its dialog closed or because its row
 * or card left the page with it, the list holds it no longer.
 *
 * @remarks
 * Mounting holds the record again, so a mount StrictMode undoes and redoes
 * leaves it held.
 */
const HeldWhileMounted = ({
  recordKey,
  setPickingFor,
  children,
}: {
  readonly recordKey: RecordKey.Type
  readonly setPickingFor: Dispatch<SetStateAction<Option.Option<RecordKey.Type>>>
  readonly children: ReactNode
}): JSX.Element => {
  useEffect(() => {
    setPickingFor((current) =>
      isPickingFor(current, recordKey) ? current : Option.some(recordKey)
    )
    return () => {
      setPickingFor((current) => (isPickingFor(current, recordKey) ? Option.none() : current))
    }
  }, [recordKey, setPickingFor])
  return <>{children}</>
}

export { HeldWhileMounted }

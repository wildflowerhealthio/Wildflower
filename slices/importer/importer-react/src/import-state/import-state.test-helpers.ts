import {
  defaultFormatSettings,
  ImportEvent,
  ImportState,
  type Review,
} from '@wildflowerhealthio/importer-core'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Option } from 'effect'

/**
 * Builders for the tests of components under an import's state: a state
 * reviewing a plan, built by folding the events a read brings, for
 * `TestImportStateProvider` to hold.
 */

/** The picks a test state is read from: none of them is ever read, since no work runs. */
const PICKS: readonly PickedFile.NamedBytes[] = [{ fileName: 'a.har', bytes: new Uint8Array() }]

/**
 * A fresh import under the default settings that read `batchCopies` at
 * `readAt` into `plan`: the files picked, then the read reported landed
 * under the generation the state asks it under.
 */
const reviewingState = ({
  batchCopies,
  plan,
  readAt,
}: Pick<Review, 'batchCopies' | 'plan' | 'readAt'>): ImportState.Type => {
  const reading = ImportState.apply(
    ImportState.initial(defaultFormatSettings),
    ImportEvent.FilesPicked({ picks: PICKS })
  )
  const { generation } = Option.getOrThrowWith(
    ImportState.pendingWorkOf(reading),
    () => new Error('Picking files asks for no read')
  )
  return ImportState.apply(
    reading,
    ImportEvent.ReadLanded({ generation, batchCopies, plan, readAt })
  )
}

export { reviewingState }

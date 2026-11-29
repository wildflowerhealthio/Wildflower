/**
 * Work: a piece of asynchronous work an import's state asks for, which
 * `runWork` runs and reports as an `ImportEvent`.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Data } from 'effect'

import type { BatchCopies } from '../read/read-batch-copies.ts'
import type { FormatKind, FormatSettings } from '../registry.ts'
import * as ImportEvent from './import-event.ts'

/**
 * `ReadPicks`: read `picks` under `settings` and plan them;
 * `ReadFormatsAgain`: read `formats` of `batchCopies` again under
 * `settings` and plan the whole batch again; `SendWrite`: send `resources`,
 * a ready write, as one transaction. Each carries the `generation` it is
 * started under, which its report carries back, so a report of work a later
 * event overtook changes nothing.
 */
type Type = Data.TaggedEnum<{
  ReadPicks: {
    readonly generation: number
    readonly picks: readonly PickedFile.NamedBytes[]
    readonly settings: FormatSettings
  }
  ReadFormatsAgain: {
    readonly generation: number
    readonly batchCopies: BatchCopies
    readonly formats: readonly FormatKind[]
    readonly settings: FormatSettings
  }
  SendWrite: { readonly generation: number; readonly resources: readonly FhirResourceWithId[] }
}>

/** Work that reads the picked files, never the server's write. */
type Read = Data.TaggedEnum.Value<Type, 'ReadPicks' | 'ReadFormatsAgain'>

const { ReadPicks, ReadFormatsAgain, SendWrite, $is: is, $match: match } = Data.taggedEnum<Type>()

/** What the log says when `work` did not finish. */
const failureMessageOf = (work: Type): string =>
  match(work, {
    ReadPicks: () => 'The picked files could not be planned',
    ReadFormatsAgain: () => 'The files could not be read again under the new settings',
    SendWrite: () => 'The import plan could not be written',
  })

/** The event that reports `work` did not finish. */
const failureReportOf = (work: Type): ImportEvent.Type =>
  match(work, {
    ReadPicks: ({ generation }) => ImportEvent.ReadFailed({ generation }),
    ReadFormatsAgain: ({ generation }) => ImportEvent.ReadAgainFailed({ generation }),
    SendWrite: ({ generation }) => ImportEvent.WriteUnanswered({ generation }),
  })

export { failureMessageOf, failureReportOf, is, match, ReadFormatsAgain, ReadPicks, SendWrite }
export type { Read, Type }

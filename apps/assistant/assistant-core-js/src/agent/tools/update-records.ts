// SKETCH: types and signatures only, not built and not wired in. It says
// what `update_records` is before any of it is written.

import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import type { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { type Array, type Effect, Schema } from 'effect'

import type * as ChatPatient from '../../chat-patient.ts'
import type { FhirReadFailed, FhirRecords } from '../../fhir-records.ts'
import type * as WriteProposal from '../../write-proposal.ts'
import type { Call } from './chat-tools.ts'
import type * as ChatTools from './chat-tools.ts'
import type { ToolCallRefused } from './refusal.ts'

/**
 * `update_records`: propose one change to many records read in this chat,
 * without writing each whole record out. It makes one ordinary update
 * proposal for each record, so the person sees every record's change field
 * by field and decides them as they decide any round's writes, and each is
 * saved against the version that was read.
 *
 * @remarks
 * It is a shorter way to ask for updates, not a second kind of write: there
 * is no bulk request to the server, no FHIR `batch` or `transaction`, no
 * conditional update. Each approved record is one `PUT` with `If-Match`,
 * made one after another, and one failing does not undo or stop the rest.
 *
 * @packageDocumentation
 */

/** The most records one call may name. Every one is read again to propose it, and listed for the person. */
declare const MAX_RECORDS: 50

/**
 * `update_records`'s input: the records, all of one type, and the change to
 * make to each: top-level fields to set, with `null` removing a field (a
 * JSON merge patch of the record). `resourceType`, `id` and `meta` can't be
 * set.
 */
declare const UpdateRecordsInput: Schema.Schema<{
  readonly resourceType: string
  readonly ids: Array.NonEmptyReadonlyArray<string>
  readonly change: Readonly<Record<string, unknown>>
}>

/** How one record of an `update_records` call came out. */
type RecordOutcome =
  | { readonly kind: 'saved'; readonly id: string; readonly versionId?: string }
  | { readonly kind: 'declined'; readonly id: string; readonly reason?: string }
  /** `why` in the words a failed `update_record` result uses: changed since it was read, not saved, may have been saved. */
  | { readonly kind: 'not-saved'; readonly id: string; readonly why: string }

/**
 * `update_records`'s result, as the JSON the agent reads: how many records
 * were saved, declined and not saved, then each record's outcome, so it
 * never takes the whole set as saved. `is_error` only when none was saved.
 * The stored records are not in it: the agent reads again what it needs.
 */
declare const UpdateRecordsResult: Schema.Schema<{
  readonly saved: number
  readonly declined: number
  readonly notSaved: number
  readonly records: Array.NonEmptyReadonlyArray<RecordOutcome>
}>

/** `update_records`'s definition, offered when the grant lets the agent update any type. */
declare const updateRecordsDefinition: (
  patient: ChatPatient.Type,
  updatableTypes: readonly ResourceType.Type[]
) => BetaTool

/**
 * One update proposal for each record the `update_records` call `call`
 * names, in the order given, each exactly as `proposeUpdate` would make it
 * for the record with the change applied; or why the call is refused.
 *
 * The call is refused whole, naming the records at fault, when any of them
 * could not be proposed alone (not read in this chat, changed since, about
 * another patient, already as the change would leave it) or when the change
 * touches a field it may not. So the set the person is shown is the set the
 * agent asked for, never a quiet part of it.
 */
declare const proposeUpdates: (
  tools: ChatTools.Type,
  call: Call,
  versionsRead: ReadonlyMap<string, string>
) => Effect.Effect<
  Array.NonEmptyReadonlyArray<WriteProposal.Type & { readonly kind: 'update' }>,
  ToolCallRefused | FhirReadFailed,
  FhirRecords
>

export { MAX_RECORDS, proposeUpdates, updateRecordsDefinition, UpdateRecordsInput, UpdateRecordsResult }
export type { RecordOutcome }

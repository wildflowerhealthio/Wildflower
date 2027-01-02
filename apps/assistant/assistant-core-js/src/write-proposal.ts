import type { FieldDiff, ResourceWrite } from '@wildflowerhealthio/fhir-r4/clients'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { type Array, type Brand, Match, type Option } from 'effect'
import type { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'

/**
 * A write the agent proposed, as the person sees it before deciding: the
 * record a `create_record` call would create, or the change an
 * `update_record` call would make, field by field against the record as it
 * is now; and the person's decision on it.
 *
 * @remarks
 * A namespace module: `WriteProposal.Type`, `WriteProposal.Decision`,
 * `WriteProposal.FieldChange`, `WriteProposal.summaryOf`,
 * `WriteProposal.fieldChangeOf`. `Tools.propose` builds one from a write call;
 * `Tools.carryOut` runs it once decided. A proposal is never kept: the chat
 * keeps the call and its result.
 *
 * @packageDocumentation
 */

/**
 * SKETCH (types only, not built). Which proposed write of a round this is:
 * the id of the call that asked for it, and for a call that asks for
 * several (`update_records`) its place among them, as `<callId>#<index>`.
 * A round's decisions, and what a chat keeps of them, are by this key.
 */
type Key = string & Brand.Brand<'WriteProposalKey'>

/**
 * A proposed write, for the call `callId` names.
 *
 * SKETCH: `key` is new on both kinds. `create_record` and `update_record`
 * still make one proposal a call; `update_records` makes one `update` for
 * each record it names, all with its `callId`.
 */
type Type =
  /** Create `resource`, as it will be sent (in a chat about one patient, its reference to them set). */
  | {
      readonly kind: 'create'
      readonly key: Key
      readonly callId: string
      readonly resource: ResourceWrite.ResourceJson
    }
  /**
   * Update the record `resource` names to `resource`, against the version
   * `versionId`, which is the record as it is now: `fields` is how
   * `resource` differs from it, server-managed `meta` left out.
   */
  | {
      readonly kind: 'update'
      readonly key: Key
      readonly callId: string
      readonly resource: ResourceWrite.ResourceJson & { readonly id: string }
      readonly versionId: string
      readonly fields: readonly FieldDiff[]
    }

/**
 * The person's decision on a proposal: approved, or declined with their reason if they gave one.
 *
 * SKETCH: `asked` is new. A decision is still one per proposal, and a write
 * is still made only under its own decision: "Approve all" gives every
 * proposal of the round not yet decided the same decision, each marked
 * `together`. Nothing outlives the round: no decision covers a write that
 * was not on screen when it was made.
 */
type Decision =
  | { readonly kind: 'approved'; readonly asked: Asked }
  | { readonly kind: 'declined'; readonly asked: Asked; readonly reason: Option.Option<string> }

/** SKETCH. How a decision was asked for: on the write's own card, or for every undecided write of the round at once. */
type Asked = 'alone' | 'together'

/**
 * SKETCH. What a round's proposals come to, for the line the person decides
 * them together under: how many, and how many of each kind and type
 * ("12 changes: 10 updates to Observation, 2 new Condition").
 */
interface Tally {
  readonly total: number
  readonly byKindAndType: ReadonlyArray<{
    readonly kind: Type['kind']
    readonly resourceType: ResourceType.Type
    readonly count: number
  }>
}

/** SKETCH. The tally of `proposals`, kinds and types in the order they first appear. */
declare const tallyOf: (proposals: Array.NonEmptyReadonlyArray<Type>) => Tally

/**
 * SKETCH. One line for a proposal in a list of many, naming the record and
 * what changes without opening it: "Update Observation/o1: status final →
 * entered-in-error", "Update Observation/o2, 3 fields", "Create Condition".
 */
declare const rowLineOf: (proposal: Type) => string

/** What an update does to one field: adds it, changes it, or removes it. */
type FieldChange = 'added' | 'changed' | 'removed'

/** What `field`, a leaf of an update's diff, does: added where the record has none, removed where the change has none. */
const fieldChangeOf = ({ server, incoming }: FieldDiff): FieldChange => {
  if (server._tag === 'absent') return 'added'
  if (incoming._tag === 'absent') return 'removed'
  return 'changed'
}

/** One line saying what `proposal` would do: "Create Observation", "Update MedicationRequest/123, 2 fields". */
const summaryOf = (proposal: Type): string =>
  Match.value(proposal).pipe(
    Match.when({ kind: 'create' }, ({ resource }) => `Create ${resource.resourceType}`),
    Match.when(
      { kind: 'update' },
      ({ resource, fields }) =>
        `Update ${resource.resourceType}/${resource.id}, ${formatCount(fields.length, 'field')}`
    ),
    Match.exhaustive
  )

export { fieldChangeOf, rowLineOf, summaryOf, tallyOf }
export type { Asked, Decision, FieldChange, Key, Tally, Type }

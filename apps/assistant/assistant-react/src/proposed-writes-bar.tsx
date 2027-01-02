// SKETCH: props and doc comment only, not built and not mounted.

import type { Turn, WriteProposal } from '@wildflowerhealthio/assistant-core-js'
import type { ComponentProps, JSX } from 'react'

/** Props for {@link ProposedWritesBar}. */
interface ProposedWritesBarProps extends Omit<ComponentProps<'section'>, 'children'> {
  /** The round waiting on the person. */
  readonly proposed: Turn.ProposedWrites
  /** The decisions made so far, by proposal key. */
  readonly decisions: ReadonlyMap<WriteProposal.Key, WriteProposal.Decision>
  /** Give every proposal not yet decided this decision, marked `together`. */
  readonly onDecideRest: (decision: WriteProposal.Decision) => void
}

/**
 * Where a round of more than one proposed write is decided together. It
 * sits above the composer, in the part of the page that does not scroll,
 * so it stays in reach however long the list of writes above it is.
 *
 * It says what the set is, in counts by kind and type
 * (`WriteProposal.tallyOf`): "Claude proposes 12 changes: 10 updates to
 * Observation, 2 new Condition. Each is listed above." Then "Decline all"
 * (which asks for an optional reason first, as a card's Decline does) and
 * "Approve all 12". Once some are decided on their own cards the buttons
 * count what is left: "Approve the other 9".
 *
 * Every write of the set is a row in the transcript above
 * (`WriteProposal.rowLineOf`), folded, opening to the card it has today
 * (the change field by field, the JSON, its own Approve and Decline). A
 * round with one proposed write shows no bar: its card is as it is today.
 *
 * Not a dialog and not a second approval: it gives the same decisions the
 * cards give, to the writes listed, and to nothing proposed later.
 */
declare const ProposedWritesBar: (props: ProposedWritesBarProps) => JSX.Element

export { ProposedWritesBar }
export type { ProposedWritesBarProps }

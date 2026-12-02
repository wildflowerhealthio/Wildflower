/**
 * An import's side effect: one thing to do outside the state, which the
 * import's apply gives (`ImportState.apply`) and a handler runs
 * (`handleSideEffect`), answering with an `ImportEvent`.
 *
 * @remarks
 * It holds each phase's side effects as they are.
 *
 * @packageDocumentation
 */
import { Data } from 'effect'

import type * as PlanningPhase from '../phases/planning-phase.ts'
import type * as WritingPhase from '../phases/writing-phase.ts'

/** A thing to do: a `Planning` or a `Writing` side effect. */
type Type = Data.TaggedEnum<{
  Planning: { readonly sideEffect: PlanningPhase.SideEffect }
  Writing: { readonly sideEffect: WritingPhase.SideEffect }
}>

const { Planning, Writing, $match: match } = Data.taggedEnum<Type>()

export { match, Planning, Writing }
export type { Type }

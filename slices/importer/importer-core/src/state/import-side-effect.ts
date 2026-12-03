/**
 * An import's side effect: one thing to do outside the state, which the
 * import's apply gives (`ImportState.apply`) and a handler runs
 * (`handleSideEffect`), answering with an `ImportEvent`.
 *
 * @remarks
 * It holds each machine's side effects as they are.
 *
 * @packageDocumentation
 */
import { Data } from 'effect'

import type * as PlanningMachine from '../phases/planning-machine.ts'
import type * as WritingMachine from '../phases/writing-machine.ts'

/** A thing to do: a side effect of the Planning machine or of the Writing machine. */
type Type = Data.TaggedEnum<{
  Planning: { readonly sideEffect: PlanningMachine.SideEffect }
  Writing: { readonly sideEffect: WritingMachine.SideEffect }
}>

const { Planning, Writing, $match: match } = Data.taggedEnum<Type>()

export { match, Planning, Writing }
export type { Type }

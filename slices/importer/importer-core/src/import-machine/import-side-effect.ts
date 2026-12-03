/**
 * An import's side effect: one thing to do outside the state, which the
 * import's apply gives (`ImportMachine.apply`) and a handler runs
 * (`ImportMachine.handleSideEffect`), answering with an
 * `ImportMachine.Event`.
 *
 * @remarks
 * It holds each machine's side effects as they are.
 *
 * @packageDocumentation
 */
import { Data } from 'effect'

import type * as PlanningMachine from '../planning/planning-machine.ts'
import type * as WritingMachine from '../writing/writing-machine.ts'

/**
 * A thing to do: a side effect of the Planning machine (`PlanningMachine`)
 * or of the Writing machine (`WritingMachine`).
 */
type SideEffect = Data.TaggedEnum<{
  PlanningMachine: { readonly sideEffect: PlanningMachine.SideEffect }
  WritingMachine: { readonly sideEffect: WritingMachine.SideEffect }
}>

const SideEffect = Data.taggedEnum<SideEffect>()

export { SideEffect }

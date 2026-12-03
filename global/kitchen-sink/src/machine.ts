/**
 * A machine: a state changed only by events, through one pure function.
 * Events go in. Side effects come out: applying an event gives a
 * transition, the state it leads to and the side effects to run. A
 * handler runs a side effect and answers with an event, which goes in
 * like any other.
 *
 * @remarks
 * The state is held in a `SubscriptionRef`. Its applies are serialised, and
 * its changes can be followed. A side effect is never an event: the
 * machine never applies one, and runs each with its handler.
 *
 * @packageDocumentation
 */
import { Data, Effect, type Subscribable, SubscriptionRef } from 'effect'

/** What applying an event gives: the state it leads to, and the side effects to run. */
interface Transition<State, SideEffect> {
  readonly destination: State
  readonly sideEffects: readonly SideEffect[]
}

/**
 * What a child machine's apply gives its parent.
 *
 * - `Unchanged`: the child does not take the event. Its state stays as it
 *   is, with no side effect to run.
 * - `Continues`: the child still runs. It holds the child's transition: the
 *   state it leads to and the side effects to run.
 * - `Finished`: the child is done and hands `handedOn` to its parent. The
 *   parent decides what follows.
 * - `Failed`: the child could not do its job, for `failure`. The parent
 *   decides what that means.
 *
 * @typeParam State - What the child holds
 * @typeParam SideEffect - What the child gives to run
 * @typeParam HandedOn - What the child gives its parent when it is done
 * @typeParam Failure - Why the child could not do its job
 */
type Outcome<State, SideEffect, HandedOn, Failure> = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Unchanged: Record<never, never>
  Continues: Transition<State, SideEffect>
  Finished: { readonly handedOn: HandedOn }
  Failed: { readonly failure: Failure }
}>

/** The type-level definition of {@link Outcome}, so its constructors take its four generics. */
interface OutcomeDefinition extends Data.TaggedEnum.WithGenerics<4> {
  readonly taggedEnum: Outcome<this['A'], this['B'], this['C'], this['D']>
}

/** The constructors and matchers of {@link Outcome}. */
const Outcome = Data.taggedEnum<OutcomeDefinition>()

/**
 * A machine over states of `State` and events of `Event`.
 *
 * @typeParam State - What the machine holds
 * @typeParam Event - Every event it takes, the handlers' answers included
 * @typeParam R - What its handlers require
 */
interface Type<State, Event, R> {
  /** The state now, and its changes. */
  readonly state: Subscribable.Subscribable<State>
  /** Apply `event`, then run each side effect it gives and deliver the handler's answer. */
  readonly deliver: (event: Event) => Effect.Effect<void, never, R>
}

/**
 * A machine starting at `initial`.
 *
 * @remarks
 * A delivery applies its event, then runs every side effect the event
 * gave, all at once, and delivers each answer the same way. Its effect
 * ends once every side effect it set off has been answered. It forks
 * nothing: two deliveries run as two fibers, and an apply waits for no
 * handler.
 *
 * The side effects one event gives run as one group, in the delivery's
 * fiber. When one of them dies, in its handler or in the apply of its
 * answer, the delivery dies with that defect and the others of the group
 * are interrupted: their answers are never delivered. A delivery
 * interrupted from outside delivers no further answer either. In both
 * cases the state stays where the last apply left it, which can be a
 * state that waits on an answer. So a handler answers its own failures
 * and defects with an event, and an apply does not throw.
 *
 * @param options.initial - The state before any event
 * @param options.apply - The transition an event makes from a state: the
 *   state it leads to, and the side effects to run
 * @param options.handle - Runs a side effect and answers with an event.
 *   It never fails.
 */
const make = <State, Event, SideEffect, R>(options: {
  readonly initial: State
  readonly apply: (applying: {
    readonly state: State
    readonly event: Event
  }) => Transition<State, SideEffect>
  readonly handle: (sideEffect: SideEffect) => Effect.Effect<Event, never, R>
}): Effect.Effect<Type<State, Event, R>> =>
  Effect.map(SubscriptionRef.make(options.initial), (ref) => {
    const deliver = (event: Event): Effect.Effect<void, never, R> =>
      SubscriptionRef.modify(ref, (state) => {
        const { destination, sideEffects } = options.apply({ state, event })
        return [sideEffects, destination] as const
      }).pipe(
        Effect.flatMap((sideEffects) =>
          Effect.forEach(
            sideEffects,
            (sideEffect) => Effect.flatMap(options.handle(sideEffect), deliver),
            { concurrency: 'unbounded', discard: true }
          )
        )
      )
    return { state: ref, deliver }
  })

export { make, Outcome }
export type { Transition, Type }

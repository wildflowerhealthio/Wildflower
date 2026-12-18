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
 * machine never applies one, and runs each with its handler. One side
 * effect is the machine's own, {@link AbortRunning}: it aborts the side
 * effects still running, as Elm's `Http.cancel` does, so an apply that
 * replaces or drops work in flight aborts it.
 *
 * @packageDocumentation
 */
import {
  Array as Arr,
  Cause,
  Data,
  Effect,
  Exit,
  Fiber,
  HashSet,
  Ref,
  type Subscribable,
  SubscriptionRef,
} from 'effect'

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
 * The machine's own side effect: abort every side effect still running.
 * An apply gives it, beside its other side effects, when it replaces or
 * drops work in flight. The machine runs it; a handler never sees it.
 */
// oxlint-disable-next-line typescript/no-generated-empty-object-type -- it holds nothing
class AbortRunning extends Data.TaggedClass('AbortRunning')<Record<never, never>> {}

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

/** Options for {@link make}. */
interface MakeOptions<State, Event, SideEffect, R> {
  /** The state before any event. */
  readonly initial: State
  /**
   * The transition an event makes from a state: the state it leads to, and
   * the side effects to run, `AbortRunning` among them when it aborts what
   * is running.
   */
  readonly apply: (applying: {
    readonly state: State
    readonly event: Event
  }) => Transition<State, SideEffect | AbortRunning>
  /** Runs a side effect and answers with an event. It never fails. */
  readonly handle: (sideEffect: SideEffect) => Effect.Effect<Event, never, R>
}

/**
 * A machine starting at `initial`.
 *
 * @remarks
 * A delivery applies its event, then runs every side effect the event
 * gave, all at once, and delivers each answer the same way. Its effect
 * ends once every side effect it set off has been answered or aborted.
 * Each handler runs in a fiber of its own, which the delivery awaits: two
 * deliveries run as two fibers, and an apply waits for no handler.
 *
 * When an apply gives `AbortRunning`, the machine interrupts every handler
 * that was running before it, and does not wait for any to end; the other
 * side effects the apply gave start as usual. An aborted handler answers
 * nothing. One that runs uninterruptibly, as a write must, runs to its
 * end, and answers nothing either. An answer given before the abort
 * reached its handler is delivered like any other: the apply decides what
 * an answer to work it dropped does. The apply, the abort and the start
 * of the new handlers happen together, under the state's lock, so no
 * other apply comes between them.
 *
 * The side effects one event gives run as one group. When one of them
 * dies, in its handler or in the apply of its answer, the delivery dies
 * with that defect and the others of the group are interrupted: their
 * answers are never delivered. A delivery interrupted from outside
 * interrupts its handlers, waits for each to end, and delivers no further
 * answer. In both cases the state stays where the last apply left it,
 * which can be a state that waits on an answer. So a handler answers its
 * own failures and defects with an event, and an apply does not throw.
 */
const make = <State, Event, SideEffect, R>(
  options: MakeOptions<State, Event, SideEffect, R>
): Effect.Effect<Type<State, Event, R>> =>
  Effect.gen(function* () {
    const ref = yield* SubscriptionRef.make(options.initial)
    const running = yield* Ref.make(HashSet.empty<Fiber.RuntimeFiber<Event>>())

    /** Interrupt every handler running, waiting for none. */
    const abortRunning = Effect.flatMap(
      Ref.getAndSet(running, HashSet.empty()),
      Effect.forEach(Fiber.interruptFork, { discard: true })
    )

    /**
     * Await each of `handlers` and deliver its answer. An aborted one
     * answers nothing. When one dies, the others are interrupted.
     * Interrupted from outside, it interrupts them and waits for each.
     */
    const deliverAnswers = (
      handlers: readonly Fiber.RuntimeFiber<Event>[]
    ): Effect.Effect<void, never, R> =>
      Effect.forEach(
        handlers,
        (handler) =>
          Fiber.await(handler).pipe(
            Effect.onInterrupt(() => Fiber.interrupt(handler)),
            Effect.ensuring(Ref.update(running, HashSet.remove(handler))),
            Effect.flatMap(
              Exit.match({
                onSuccess: deliver,
                onFailure: (cause) =>
                  Cause.isInterruptedOnly(cause) ? Effect.void : Effect.failCause(cause),
              })
            )
          ),
        { concurrency: 'unbounded', discard: true }
      )

    // The apply, the abort and the forks run uninterruptibly under the lock,
    // so every handler started is recorded as running and awaited; each
    // handler, and the wait for it, runs interruptibly (`restore`).
    const deliver = (event: Event): Effect.Effect<void, never, R> =>
      Effect.uninterruptibleMask((restore) =>
        SubscriptionRef.modifyEffect(ref, (state) => {
          const { destination, sideEffects } = options.apply({ state, event })
          const [sideEffectsToHandle, aborts] = Arr.partition(
            sideEffects,
            (sideEffect) => sideEffect instanceof AbortRunning
          )
          return Effect.gen(function* () {
            if (Arr.isNonEmptyReadonlyArray(aborts)) yield* abortRunning
            const handlers = yield* Effect.forEach(sideEffectsToHandle, (sideEffect) =>
              Effect.fork(restore(options.handle(sideEffect)))
            )
            yield* Ref.update(running, HashSet.union(handlers))
            return [handlers, destination] as const
          })
        }).pipe(Effect.flatMap((handlers) => restore(deliverAnswers(handlers))))
      )

    return { state: ref, deliver }
  })

export { AbortRunning, make, Outcome }
export type { Transition, Type }

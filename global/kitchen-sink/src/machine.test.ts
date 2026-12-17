import {
  Array as Arr,
  Cause,
  Chunk,
  Context,
  Data,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Option,
  Order,
  Ref,
  Stream,
} from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Machine } from './index.ts'

/**
 * Covers the machine over a small tally: events that add to it, and a
 * side effect that fetches a number, whose answer adds that number, and
 * events that abort the fetches running. Every wait is on a `Deferred` or
 * on scheduler turns, never on time.
 */

/** An event of the tally. */
type Event = Data.TaggedEnum<{
  /** The person's: add `amount`. */
  Added: { readonly amount: number }
  /** The person's: ask for the number under `key`. */
  Asked: { readonly key: number }
  /** The person's: ask for the numbers under `first` and `second` at once. */
  AskedBoth: { readonly first: number; readonly second: number }
  /** The person's: ask for the number under `key` instead, aborting every fetch running. */
  AskedInstead: { readonly key: number }
  /** The person's: abort every fetch running. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Cancelled: Record<never, never>
  /** An answer: the number under `key` is `amount`. */
  Fetched: { readonly key: number; readonly amount: number }
}>

const {
  Added,
  Asked,
  AskedBoth,
  AskedInstead,
  Cancelled,
  Fetched,
  $match: match,
} = Data.taggedEnum<Event>()

/** The tally's side effect: fetch the number under `key`. */
interface Fetch {
  readonly key: number
}

/** The tally, and the tags of the events it took, in order. */
interface Tally {
  readonly total: number
  readonly took: readonly string[]
}

const initial: Tally = { total: 0, took: [] }

/**
 * The tally after `event`. Asking gives a fetch; asking for both gives
 * two; asking instead gives an abort and a fetch; cancelling gives an
 * abort. An answer adds its number and, under `chainTo`, gives the fetch
 * of the next key.
 */
const applyUpTo =
  (chainTo: number) =>
  ({
    state,
    event,
  }: {
    readonly state: Tally
    readonly event: Event
  }): Machine.Transition<Tally, Fetch | Machine.AbortRunning> => {
    const took = [...state.took, event._tag]
    return match(event, {
      Added: ({ amount }) => ({
        destination: { total: state.total + amount, took },
        sideEffects: [],
      }),
      Asked: ({ key }) => ({ destination: { ...state, took }, sideEffects: [{ key }] }),
      AskedBoth: ({ first, second }) => ({
        destination: { ...state, took },
        sideEffects: [{ key: first }, { key: second }],
      }),
      AskedInstead: ({ key }) => ({
        destination: { ...state, took },
        sideEffects: [new Machine.AbortRunning(), { key }],
      }),
      Cancelled: () => ({
        destination: { ...state, took },
        sideEffects: [new Machine.AbortRunning()],
      }),
      Fetched: ({ key, amount }) => ({
        destination: { total: state.total + amount, took },
        sideEffects: key < chainTo ? [{ key: key + 1 }] : [],
      }),
    })
  }

/** Answers a fetch with ten times its key. */
const tenTimes = ({ key }: Fetch): Effect.Effect<Event> =>
  Effect.succeed(Fetched({ key, amount: key * 10 }))

/**
 * Scheduler turns that let an interruption reach every fiber it stops,
 * so a fiber still running after them is waiting on something else.
 */
const SCHEDULER_TURNS = 20

/** A handler that holds some fetches, and what it saw. */
interface Holding {
  readonly handle: (fetch: Fetch) => Effect.Effect<Event>
  /** Done once the held fetch of `key` has started. */
  readonly heldStarted: (key: number) => Effect.Effect<void>
  /** Lets every held fetch go on to its answer. */
  readonly release: Effect.Effect<void>
  /** The held keys whose fetch was interrupted, in order. */
  readonly interrupted: Ref.Ref<readonly number[]>
  /** The keys whose fetch ran to its answer, in order. */
  readonly answered: Ref.Ref<readonly number[]>
}

/**
 * A handler that answers each fetch with ten times its key, holding the
 * fetch of each of `heldKeys` until `release`. Under `uninterruptible`,
 * each fetch runs uninterruptibly, as a write does.
 */
const holdingFetches = (
  heldKeys: readonly number[],
  { uninterruptible }: { readonly uninterruptible: boolean }
): Effect.Effect<Holding> =>
  Effect.gen(function* () {
    const heldStartedByKey = new Map(
      yield* Effect.forEach(heldKeys, (key) =>
        Effect.map(Deferred.make<void>(), (heldStarted) => [key, heldStarted] as const)
      )
    )
    const released = yield* Deferred.make<void>()
    const interrupted = yield* Ref.make<readonly number[]>([])
    const answered = yield* Ref.make<readonly number[]>([])
    const holdIfHeld = (key: number): Effect.Effect<void> => {
      const heldStarted = heldStartedByKey.get(key)
      return heldStarted === undefined
        ? Effect.void
        : Deferred.succeed(heldStarted, undefined).pipe(
            Effect.zipRight(Deferred.await(released)),
            Effect.onInterrupt(() => Ref.update(interrupted, (keys) => [...keys, key]))
          )
    }
    const fetchAndAnswer = (fetch: Fetch): Effect.Effect<Event> =>
      holdIfHeld(fetch.key).pipe(
        Effect.zipRight(Ref.update(answered, (keys) => [...keys, fetch.key])),
        Effect.zipRight(tenTimes(fetch))
      )
    return {
      handle: uninterruptible
        ? (fetch) => Effect.uninterruptible(fetchAndAnswer(fetch))
        : fetchAndAnswer,
      heldStarted: (key) =>
        Effect.suspend(() => {
          const heldStarted = heldStartedByKey.get(key)
          return heldStarted === undefined
            ? Effect.die(`${key} is not held`)
            : Deferred.await(heldStarted)
        }),
      release: Deferred.succeed(released, undefined),
      interrupted,
      answered,
    }
  })

describe('Machine', () => {
  it('should apply an event and publish the state it leaves', async () => {
    // Arrange / Act
    const state = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* Machine.make({ initial, apply: applyUpTo(0), handle: tenTimes })
        yield* machine.deliver(Added({ amount: 2 }))
        return yield* machine.state.get
      })
    )

    // Assert
    expect(state).toEqual({ total: 2, took: ['Added'] })
  })

  it('should run a side effect an event gives and deliver its answer, before the delivery ends', async () => {
    // Arrange / Act
    const state = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* Machine.make({ initial, apply: applyUpTo(0), handle: tenTimes })
        yield* machine.deliver(Asked({ key: 3 }))
        return yield* machine.state.get
      })
    )

    // Assert
    expect(state).toEqual({ total: 30, took: ['Asked', 'Fetched'] })
  })

  it('should run both side effects one event gives and deliver both answers, before the delivery ends', async () => {
    // Arrange / Act
    const state = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* Machine.make({ initial, apply: applyUpTo(0), handle: tenTimes })
        yield* machine.deliver(AskedBoth({ first: 1, second: 2 }))
        return yield* machine.state.get
      })
    )

    // Assert
    expect(state).toEqual({ total: 30, took: ['AskedBoth', 'Fetched', 'Fetched'] })
  })

  it('should fail the delivery with the defect of a handler that dies, the event applied and no answer delivered', async () => {
    // Arrange
    const dies = (): Effect.Effect<Event> => Effect.die('the line dropped')

    // Act
    const { exit, state } = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* Machine.make({ initial, apply: applyUpTo(0), handle: dies })
        const delivered = yield* Effect.exit(machine.deliver(Asked({ key: 1 })))
        return { exit: delivered, state: yield* machine.state.get }
      })
    )

    // Assert
    expect({
      defects: Exit.match(exit, {
        onFailure: (cause) => [...Cause.defects(cause)],
        onSuccess: () => [],
      }),
      state,
    }).toEqual({ defects: ['the line dropped'], state: { total: 0, took: ['Asked'] } })
  })

  it('should interrupt the other side effect an event gave when one handler dies, its answer never delivered', async () => {
    // Act — the first fetch dies once the second has started, and the second never answers by itself
    const { exit, secondInterrupted, state } = await Effect.runPromise(
      Effect.gen(function* () {
        const secondStarted = yield* Deferred.make<void>()
        const secondWasInterrupted = yield* Deferred.make<void>()
        const handle = ({ key }: Fetch): Effect.Effect<Event> =>
          key === 1
            ? Effect.zipRight(Deferred.await(secondStarted), Effect.die('the line dropped'))
            : Deferred.succeed(secondStarted, undefined).pipe(
                Effect.zipRight(Effect.never),
                Effect.onInterrupt(() => Deferred.succeed(secondWasInterrupted, undefined))
              )
        const machine = yield* Machine.make({ initial, apply: applyUpTo(0), handle })
        const delivered = yield* Effect.exit(machine.deliver(AskedBoth({ first: 1, second: 2 })))
        return {
          exit: delivered,
          secondInterrupted: yield* Deferred.isDone(secondWasInterrupted),
          state: yield* machine.state.get,
        }
      })
    )

    // Assert
    expect({
      defects: Exit.match(exit, {
        onFailure: (cause) => [...Cause.defects(cause)],
        onSuccess: () => [],
      }),
      secondInterrupted,
      state,
    }).toEqual({
      defects: ['the line dropped'],
      secondInterrupted: true,
      state: { total: 0, took: ['AskedBoth'] },
    })
  })

  it('should run a side effect an answer gives, and so on down the chain', async () => {
    // Arrange / Act
    const state = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* Machine.make({ initial, apply: applyUpTo(3), handle: tenTimes })
        yield* machine.deliver(Asked({ key: 1 }))
        return yield* machine.state.get
      })
    )

    // Assert
    expect(state).toEqual({ total: 60, took: ['Asked', 'Fetched', 'Fetched', 'Fetched'] })
  })

  it('should apply a second delivery while a handler of the first still runs', async () => {
    // Arrange / Act
    const { whileHandling, afterAnswer } = await Effect.runPromise(
      Effect.gen(function* () {
        const handling = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const slow = (fetch: Fetch): Effect.Effect<Event> =>
          Deferred.succeed(handling, undefined).pipe(
            Effect.zipRight(Deferred.await(release)),
            Effect.zipRight(tenTimes(fetch))
          )
        const machine = yield* Machine.make({ initial, apply: applyUpTo(0), handle: slow })
        const first = yield* Effect.fork(machine.deliver(Asked({ key: 1 })))
        yield* Deferred.await(handling)
        yield* machine.deliver(Added({ amount: 5 }))
        const before = yield* machine.state.get
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(first)
        return { whileHandling: before, afterAnswer: yield* machine.state.get }
      })
    )

    // Assert
    expect({ whileHandling, afterAnswer }).toEqual({
      whileHandling: { total: 5, took: ['Asked', 'Added'] },
      afterAnswer: { total: 15, took: ['Asked', 'Added', 'Fetched'] },
    })
  })

  it('should give a handler the services the caller of deliver provides', async () => {
    // Arrange
    class Multiplier extends Context.Tag('Multiplier')<Multiplier, number>() {}
    const multiplied = ({ key }: Fetch): Effect.Effect<Event, never, Multiplier> =>
      Effect.map(Multiplier, (by) => Fetched({ key, amount: key * by }))

    // Act
    const state = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* Machine.make({ initial, apply: applyUpTo(0), handle: multiplied })
        yield* machine.deliver(Asked({ key: 2 })).pipe(Effect.provideService(Multiplier, 7))
        return yield* machine.state.get
      })
    )

    // Assert
    expect(state.total).toBe(14)
  })

  it('should publish each state as a Subscribable: the state now, then each change', async () => {
    // Arrange / Act
    const totals = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* Machine.make({ initial, apply: applyUpTo(0), handle: tenTimes })
        const subscribed = yield* Deferred.make<void>()
        const following = yield* Effect.fork(
          machine.state.changes.pipe(
            Stream.tap(() => Deferred.succeed(subscribed, undefined)),
            Stream.map(({ total }) => total),
            Stream.take(3),
            Stream.runCollect
          )
        )
        yield* Deferred.await(subscribed)
        yield* machine.deliver(Added({ amount: 1 }))
        yield* machine.deliver(Added({ amount: 2 }))
        return {
          changes: Chunk.toReadonlyArray(yield* Fiber.join(following)),
          now: (yield* machine.state.get).total,
        }
      })
    )

    // Assert
    expect(totals).toEqual({ changes: [0, 1, 3], now: 3 })
  })

  it('should end a delivery interrupted from outside only once its uninterruptible side effect has run to its answer, delivering no answer', async () => {
    // Act — the delivery is interrupted while the fetch of 1 is held, and the fetch is released only once the interruption has had its turns
    const { interruptionEndedBeforeRelease, answered, state } = await Effect.runPromise(
      Effect.gen(function* () {
        const holding = yield* holdingFetches([1], { uninterruptible: true })
        const machine = yield* Machine.make({
          initial,
          apply: applyUpTo(0),
          handle: holding.handle,
        })
        const asked = yield* Effect.fork(machine.deliver(Asked({ key: 1 })))
        yield* holding.heldStarted(1)
        const interrupting = yield* Effect.fork(Fiber.interrupt(asked))
        yield* Effect.repeatN(Effect.yieldNow(), SCHEDULER_TURNS)
        const interruptionEnded = yield* Fiber.poll(interrupting)
        yield* holding.release
        yield* Fiber.join(interrupting)
        return {
          interruptionEndedBeforeRelease: Option.isSome(interruptionEnded),
          answered: yield* Ref.get(holding.answered),
          state: yield* machine.state.get,
        }
      })
    )

    // Assert
    expect({ interruptionEndedBeforeRelease, answered, state }).toEqual({
      interruptionEndedBeforeRelease: false,
      answered: [1],
      state: { total: 0, took: ['Asked'] },
    })
  })
})

describe('Machine: AbortRunning', () => {
  it('should interrupt a handler an earlier event set running, its answer never delivered, and end the delivery that ran it', async () => {
    // Act — the fetch of 1 is held when the person cancels
    const { interrupted, answered, state } = await Effect.runPromise(
      Effect.gen(function* () {
        const holding = yield* holdingFetches([1], { uninterruptible: false })
        const machine = yield* Machine.make({
          initial,
          apply: applyUpTo(0),
          handle: holding.handle,
        })
        const asked = yield* Effect.fork(machine.deliver(Asked({ key: 1 })))
        yield* holding.heldStarted(1)
        yield* machine.deliver(Cancelled())
        yield* Fiber.join(asked)
        return {
          interrupted: yield* Ref.get(holding.interrupted),
          answered: yield* Ref.get(holding.answered),
          state: yield* machine.state.get,
        }
      })
    )

    // Assert
    expect({ interrupted, answered, state }).toEqual({
      interrupted: [1],
      answered: [],
      state: { total: 0, took: ['Asked', 'Cancelled'] },
    })
  })

  it('should spare the side effects of the apply that gave it, which run to their answers', async () => {
    // Act — the fetch of 1 is held when the person asks for 2 instead, and the fetch of 2 is held until released
    const { interrupted, answered, state } = await Effect.runPromise(
      Effect.gen(function* () {
        const holding = yield* holdingFetches([1, 2], { uninterruptible: false })
        const machine = yield* Machine.make({
          initial,
          apply: applyUpTo(0),
          handle: holding.handle,
        })
        const asked = yield* Effect.fork(machine.deliver(Asked({ key: 1 })))
        yield* holding.heldStarted(1)
        const askedInstead = yield* Effect.fork(machine.deliver(AskedInstead({ key: 2 })))
        yield* holding.heldStarted(2)
        yield* holding.release
        yield* Fiber.join(asked)
        yield* Fiber.join(askedInstead)
        return {
          interrupted: yield* Ref.get(holding.interrupted),
          answered: yield* Ref.get(holding.answered),
          state: yield* machine.state.get,
        }
      })
    )

    // Assert
    expect({ interrupted, answered, state }).toEqual({
      interrupted: [1],
      answered: [2],
      state: { total: 20, took: ['Asked', 'AskedInstead', 'Fetched'] },
    })
  })

  it('should interrupt every handler running, from every delivery', async () => {
    // Act — the fetches of 1 and 2, asked by two deliveries, are both held when the person cancels
    const { interrupted, answered, state } = await Effect.runPromise(
      Effect.gen(function* () {
        const holding = yield* holdingFetches([1, 2], { uninterruptible: false })
        const machine = yield* Machine.make({
          initial,
          apply: applyUpTo(0),
          handle: holding.handle,
        })
        const askedFirst = yield* Effect.fork(machine.deliver(Asked({ key: 1 })))
        const askedSecond = yield* Effect.fork(machine.deliver(Asked({ key: 2 })))
        yield* holding.heldStarted(1)
        yield* holding.heldStarted(2)
        yield* machine.deliver(Cancelled())
        yield* Fiber.join(askedFirst)
        yield* Fiber.join(askedSecond)
        return {
          interrupted: Arr.sort(yield* Ref.get(holding.interrupted), Order.number),
          answered: yield* Ref.get(holding.answered),
          state: yield* machine.state.get,
        }
      })
    )

    // Assert
    expect({ interrupted, answered, state }).toEqual({
      interrupted: [1, 2],
      answered: [],
      state: { total: 0, took: ['Asked', 'Asked', 'Cancelled'] },
    })
  })

  it('should not wait for an uninterruptible handler, which runs to its end with its answer not delivered', async () => {
    // Act — the fetch of 1 runs uninterruptibly and is held when the person cancels, and is released only once the cancel has had its turns
    const { cancelEndedBeforeRelease, interrupted, answered, state } = await Effect.runPromise(
      Effect.gen(function* () {
        const holding = yield* holdingFetches([1], { uninterruptible: true })
        const machine = yield* Machine.make({
          initial,
          apply: applyUpTo(0),
          handle: holding.handle,
        })
        const asked = yield* Effect.fork(machine.deliver(Asked({ key: 1 })))
        yield* holding.heldStarted(1)
        const cancelled = yield* Effect.fork(machine.deliver(Cancelled()))
        yield* Effect.repeatN(Effect.yieldNow(), SCHEDULER_TURNS)
        const cancelEnded = yield* Fiber.poll(cancelled)
        yield* holding.release
        yield* Fiber.join(asked)
        return {
          cancelEndedBeforeRelease: Option.isSome(cancelEnded),
          interrupted: yield* Ref.get(holding.interrupted),
          answered: yield* Ref.get(holding.answered),
          state: yield* machine.state.get,
        }
      })
    )

    // Assert
    expect({ cancelEndedBeforeRelease, interrupted, answered, state }).toEqual({
      cancelEndedBeforeRelease: true,
      interrupted: [],
      answered: [1],
      state: { total: 0, took: ['Asked', 'Cancelled'] },
    })
  })
})

describe('Machine.Outcome', () => {
  it('should build each outcome of a child machine and match on it', () => {
    // Arrange
    const outcomes: readonly Machine.Outcome<Tally, Fetch, number, string>[] = [
      Machine.Outcome.Unchanged(),
      Machine.Outcome.Continues({ destination: initial, sideEffects: [{ key: 1 }] }),
      Machine.Outcome.Finished({ handedOn: 7 }),
      Machine.Outcome.Failed({ failure: 'unreachable' }),
    ]

    // Act
    const read = outcomes.map((outcome) =>
      Machine.Outcome.$match(outcome, {
        Unchanged: () => 'unchanged',
        Continues: ({ sideEffects }) => `continues with ${sideEffects.length} side effect`,
        Finished: ({ handedOn }) => `finished with ${handedOn}`,
        Failed: ({ failure }) => `failed: ${failure}`,
      })
    )

    // Assert
    expect(read).toEqual([
      'unchanged',
      'continues with 1 side effect',
      'finished with 7',
      'failed: unreachable',
    ])
  })
})

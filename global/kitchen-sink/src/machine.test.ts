import { Cause, Chunk, Context, Data, Deferred, Effect, Exit, Fiber, Stream } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Machine } from './index.ts'

/**
 * Covers the machine over a small tally: events that add to it, and a
 * side effect that fetches a number, whose answer adds that number. Every
 * wait is on a `Deferred`, never on time.
 */

/** An event of the tally. */
type Event = Data.TaggedEnum<{
  /** The person's: add `amount`. */
  Added: { readonly amount: number }
  /** The person's: ask for the number under `key`. */
  Asked: { readonly key: number }
  /** The person's: ask for the numbers under `first` and `second` at once. */
  AskedBoth: { readonly first: number; readonly second: number }
  /** An answer: the number under `key` is `amount`. */
  Fetched: { readonly key: number; readonly amount: number }
}>

const { Added, Asked, AskedBoth, Fetched, $match: match } = Data.taggedEnum<Event>()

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
 * two. An answer adds its number and, under `chainTo`, gives the fetch of
 * the next key.
 */
const applyUpTo =
  (chainTo: number) =>
  ({
    state,
    event,
  }: {
    readonly state: Tally
    readonly event: Event
  }): Machine.Transition<Tally, Fetch> => {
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
      Fetched: ({ key, amount }) => ({
        destination: { total: state.total + amount, took },
        sideEffects: key < chainTo ? [{ key: key + 1 }] : [],
      }),
    })
  }

/** Answers a fetch with ten times its key. */
const tenTimes = ({ key }: Fetch): Effect.Effect<Event> =>
  Effect.succeed(Fetched({ key, amount: key * 10 }))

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

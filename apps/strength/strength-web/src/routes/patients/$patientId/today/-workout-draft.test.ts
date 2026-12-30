import { KeyValueStore } from '@effect/platform'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, DateTime, Duration, Effect, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  readWorkoutDraft,
  removePastWorkoutDrafts,
  removeWorkoutDraft,
  WORKOUT_UNDER_WAY_FOR,
  WorkoutDraft,
  workoutDraftKeyOf,
  writeWorkoutDraft,
} from './-workout-draft.ts'

const UNDER_WAY_MILLIS = Duration.toMillis(WORKOUT_UNDER_WAY_FOR)

/** A set as Today enters one: not done, or its reps and whether it was clean. */
const enteredSetArb = Arbitrary.make(
  Schema.Option(Schema.Struct({ reps: Schema.NonNegativeInt, isClean: Schema.Boolean }))
)

/**
 * A draft as Today keeps one: sets under `ExerciseRequest` ids, and a start,
 * which an entry has once a set is entered, in this century or the next.
 */
const workoutDraftArb: fc.Arbitrary<WorkoutDraft> = fc
  .record({
    enteredSetsByExerciseRequestId: fc.dictionary(
      fc.stringMatching(/^[A-Za-z0-9\-.]{1,64}$/),
      fc.array(enteredSetArb, { maxLength: 8 }),
      { maxKeys: 4 }
    ),
    start: fc
      .date({ min: new Date('2000-01-01'), max: new Date('2100-01-01'), noInvalidDate: true })
      .map((date) => DateTime.unsafeMake(date)),
    millisToLastEntry: fc.nat({ max: UNDER_WAY_MILLIS }),
  })
  .map(({ enteredSetsByExerciseRequestId, start, millisToLastEntry }) => ({
    workoutEntry: { enteredSetsByExerciseRequestId, start: Option.some(start) },
    lastEnteredAt: DateTime.add(start, { millis: millisToLastEntry }),
  }))

/** Whose draft, of which planned workout: any two strings, neither read by the draft's module. */
const draftOwnerArb = fc.record({
  patientId: fc.stringMatching(/^[A-Za-z0-9\-.]{1,64}$/),
  plannedWorkoutKey: fc
    .tuple(fc.string(), fc.string(), fc.option(fc.string()))
    .map((parts) => JSON.stringify(parts)),
})

/** How long after a start, the last instant a workout is under way and the first it is not among them. */
const millisSinceStartArb = fc.oneof(
  fc.constantFrom(0, UNDER_WAY_MILLIS, UNDER_WAY_MILLIS + 1),
  fc.integer({ min: 0, max: 30 * UNDER_WAY_MILLIS })
)

/** Two reads alike as Effect data, by the schema's equivalence rather than `toEqual` over their own fields. */
const isSameRead = Option.getEquivalence(Schema.equivalence(WorkoutDraft))
const encodeWorkoutDraft = Schema.encodeSync(Schema.parseJson(WorkoutDraft))

const NOW = DateTime.unsafeMake('2026-09-21T17:30:00Z')
const WORKOUT_DRAFT_KEY = workoutDraftKeyOf({ patientId: 'pat-1', plannedWorkoutKey: '["A"]' })

/** `workoutDraft`'s start, `millis` later. */
const afterStartOf = ({ workoutEntry }: WorkoutDraft, millis: number): DateTime.Utc =>
  DateTime.add(Option.getOrThrow(workoutEntry.start), { millis })

/** Run `effect` over one empty store in memory, as the page's `localStorage` starts. */
const runOnMemory = <A, E>(effect: Effect.Effect<A, E, KeyValueStore.KeyValueStore>): A =>
  Effect.runSync(effect.pipe(Effect.orDie, Effect.provide(KeyValueStore.layerMemory)))

/** A store that refuses every call, as a browser in private mode or over its quota may. */
const refusingStoreLayer = KeyValueStore.layerStorage(() => ({
  length: 0,
  clear: refuse,
  getItem: refuse,
  key: refuse,
  removeItem: refuse,
  setItem: refuse,
}))

function refuse(): never {
  throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
}

describe('workout draft', () => {
  it('should read back a draft up to 12 hours after its start, and leave it kept either way', () => {
    fc.assert(
      fc.property(workoutDraftArb, millisSinceStartArb, (workoutDraft, millisSinceStart) => {
        const [resumed, isKept] = runOnMemory(
          Effect.gen(function* () {
            yield* writeWorkoutDraft({ workoutDraftKey: WORKOUT_DRAFT_KEY, workoutDraft })
            const read = yield* readWorkoutDraft({
              workoutDraftKey: WORKOUT_DRAFT_KEY,
              now: afterStartOf(workoutDraft, millisSinceStart),
            })
            const store = yield* KeyValueStore.KeyValueStore
            return [read, yield* store.has(WORKOUT_DRAFT_KEY)] as const
          })
        )

        expect(
          isSameRead(
            resumed,
            millisSinceStart <= UNDER_WAY_MILLIS ? Option.some(workoutDraft) : Option.none()
          )
        ).toBe(true)
        expect(isKept).toBe(true)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should keep a draft per lifter and planned workout, and write over or remove no other', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(draftOwnerArb, {
          minLength: 2,
          maxLength: 2,
          selector: (owner) => JSON.stringify([owner.patientId, owner.plannedWorkoutKey]),
        }),
        workoutDraftArb,
        workoutDraftArb,
        (owners, workoutDraft, otherWorkoutDraft) => {
          const [workoutDraftKey = '', otherWorkoutDraftKey = ''] = owners.map(workoutDraftKeyOf)
          const [resumed, removed] = runOnMemory(
            Effect.gen(function* () {
              yield* writeWorkoutDraft({ workoutDraftKey, workoutDraft })
              yield* writeWorkoutDraft({
                workoutDraftKey: otherWorkoutDraftKey,
                workoutDraft: otherWorkoutDraft,
              })
              yield* removeWorkoutDraft(otherWorkoutDraftKey)
              return [
                yield* readWorkoutDraft({ workoutDraftKey, now: afterStartOf(workoutDraft, 0) }),
                yield* readWorkoutDraft({
                  workoutDraftKey: otherWorkoutDraftKey,
                  now: afterStartOf(otherWorkoutDraft, 0),
                }),
              ] as const
            })
          )

          expect(isSameRead(resumed, Option.some(workoutDraft))).toBe(true)
          expect(removed).toEqual(Option.none())
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read nothing for an entry that does not decode', () => {
    fc.assert(
      fc.property(fc.string(), (unreadable) => {
        const resumed = runOnMemory(
          Effect.gen(function* () {
            const store = yield* KeyValueStore.KeyValueStore
            yield* store.set(WORKOUT_DRAFT_KEY, unreadable)
            return yield* readWorkoutDraft({ workoutDraftKey: WORKOUT_DRAFT_KEY, now: NOW })
          })
        )

        expect(resumed).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should leave out sets kept under a key no `ExerciseRequest` id could be', () => {
    const keptUnderAnotherKey = JSON.stringify({
      workoutEntry: {
        enteredSetRepsByExerciseRequestId: { 'not an id': [5], 'sr-squat': [5] },
        start: '2026-09-21T17:30:00.000Z',
      },
      lastEnteredAt: '2026-09-21T17:35:00.000Z',
    })

    const resumed = runOnMemory(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore
        yield* store.set(WORKOUT_DRAFT_KEY, keptUnderAnotherKey)
        return yield* readWorkoutDraft({ workoutDraftKey: WORKOUT_DRAFT_KEY, now: NOW })
      })
    )

    expect(
      Option.map(resumed, ({ workoutEntry }) =>
        Object.keys(workoutEntry.enteredSetsByExerciseRequestId)
      )
    ).toEqual(Option.some(['sr-squat']))
  })

  it('should keep each set done as its reps and whether it was clean, under the name every kept draft has', () => {
    // Arrange
    const start = DateTime.unsafeMake('2026-09-21T17:30:00Z')
    const workoutDraft: WorkoutDraft = {
      workoutEntry: {
        enteredSetsByExerciseRequestId: {
          'sr-squat': [
            Option.some({ reps: 5, isClean: true }),
            Option.some({ reps: 5, isClean: false }),
            Option.none(),
          ],
        },
        start: Option.some(start),
      },
      lastEnteredAt: DateTime.add(start, { minutes: 5 }),
    }

    // Act
    const kept: unknown = JSON.parse(encodeWorkoutDraft(workoutDraft))

    // Assert
    expect(kept).toEqual({
      workoutEntry: {
        enteredSetRepsByExerciseRequestId: {
          'sr-squat': [{ reps: 5, isClean: true }, { reps: 5, isClean: false }, null],
        },
        start: '2026-09-21T17:30:00.000Z',
      },
      lastEnteredAt: '2026-09-21T17:35:00.000Z',
    })
  })

  it('should read a set a draft keeps as its reps alone as clean, beside sets kept whole', () => {
    // Arrange
    const keptAsReps = JSON.stringify({
      workoutEntry: {
        enteredSetRepsByExerciseRequestId: {
          'sr-squat': [5, 3, null],
          'sr-bench-press': [{ reps: 5, isClean: false }, 5],
        },
        start: '2026-09-21T17:30:00.000Z',
      },
      lastEnteredAt: '2026-09-21T17:35:00.000Z',
    })

    // Act
    const resumed = runOnMemory(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore
        yield* store.set(WORKOUT_DRAFT_KEY, keptAsReps)
        return yield* readWorkoutDraft({ workoutDraftKey: WORKOUT_DRAFT_KEY, now: NOW })
      })
    )

    // Assert
    expect(
      Option.map(resumed, ({ workoutEntry }) => workoutEntry.enteredSetsByExerciseRequestId)
    ).toEqual(
      Option.some({
        'sr-squat': [
          Option.some({ reps: 5, isClean: true }),
          Option.some({ reps: 3, isClean: true }),
          Option.none(),
        ],
        'sr-bench-press': [
          Option.some({ reps: 5, isClean: false }),
          Option.some({ reps: 5, isClean: true }),
        ],
      })
    )
  })

  it('should read nothing and fail nothing on a store that refuses every call', () => {
    fc.assert(
      fc.property(workoutDraftArb, (workoutDraft) => {
        const resumed = Effect.runSync(
          Effect.gen(function* () {
            yield* writeWorkoutDraft({ workoutDraftKey: WORKOUT_DRAFT_KEY, workoutDraft })
            yield* removeWorkoutDraft(WORKOUT_DRAFT_KEY)
            yield* removePastWorkoutDrafts({ storedKeys: [WORKOUT_DRAFT_KEY], now: NOW })
            return yield* readWorkoutDraft({
              workoutDraftKey: WORKOUT_DRAFT_KEY,
              now: afterStartOf(workoutDraft, 0),
            })
          }).pipe(Effect.provide(refusingStoreLayer))
        )

        expect(resumed).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 20 }) }
    )
  })
})

describe('removePastWorkoutDrafts', () => {
  /** What is left of `stored` at {@link NOW}, by key. */
  const leftOf = (stored: Readonly<Record<string, string>>): readonly string[] =>
    runOnMemory(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore
        const storedKeys = Object.keys(stored)
        yield* Effect.forEach(Object.entries(stored), ([key, value]) => store.set(key, value))
        yield* removePastWorkoutDrafts({ storedKeys, now: NOW })
        return yield* Effect.filter(storedKeys, (key) => store.has(key))
      })
    )

  it('should remove every draft no longer under way or with no set entered, whoever’s, and keep the rest', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.record({
            owner: draftOwnerArb,
            workoutDraft: workoutDraftArb,
            millisSinceStart: fc.option(millisSinceStartArb),
          }),
          { selector: ({ owner }) => workoutDraftKeyOf(owner), maxLength: 6 }
        ),
        (keptDrafts) => {
          const stored = Object.fromEntries(
            keptDrafts.map(({ owner, workoutDraft, millisSinceStart }) => [
              workoutDraftKeyOf(owner),
              encodeWorkoutDraft({
                ...workoutDraft,
                workoutEntry: {
                  ...workoutDraft.workoutEntry,
                  start: Option.map(Option.fromNullable(millisSinceStart), (millis) =>
                    DateTime.subtract(NOW, { millis })
                  ),
                },
              }),
            ])
          )

          expect(leftOf(stored).toSorted()).toEqual(
            keptDrafts
              .filter(
                ({ millisSinceStart }) =>
                  millisSinceStart !== null && millisSinceStart <= UNDER_WAY_MILLIS
              )
              .map(({ owner }) => workoutDraftKeyOf(owner))
              .toSorted()
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should leave every key that is not a draft’s alone, whatever it holds, and remove a draft that does not decode', () => {
    fc.assert(
      fc.property(
        fc.string().filter((key) => !key.startsWith('wildflower.strength.workout-draft.')),
        fc.string(),
        (key, value) => {
          expect(leftOf({ [key]: value, [WORKOUT_DRAFT_KEY]: value })).toEqual([key])
        }
      ),
      {
        numRuns: numRunsFor({ base: 100 }),
        examples: [
          ['wildflower.strength.workout-draft', '{}'],
          ['wildflower.strength.workout-drafts.pat-1', '{}'],
          ['other.wildflower.strength.workout-draft.pat-1', '{}'],
        ],
      }
    )
  })
})

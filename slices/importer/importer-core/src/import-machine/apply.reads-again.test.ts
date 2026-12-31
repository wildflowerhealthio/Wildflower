// oxlint-disable import/max-dependencies -- compares every query, so it names every type they answer
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, DateTime, FastCheck as fc, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ImportPlan,
  type FileSetRecord,
  OnePerRecord,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
} from '../domain/index.ts'
import type { PlanningMachine } from '../planning/index.ts'
import { carryChoicesOver } from '../review/carry-choices-over.ts'
import { possibleMergeIntoPicked, ReviewMachine, type Review } from '../review/index.ts'
import { reviewOf } from '../review/review.ts'
import {
  fileSetRecordOf,
  detached,
  OTHER_SOURCE,
  SAMPLE_FILE_SET_RECORDS,
  sampleServer,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import { LIFELABS_DEFAULT, lifeLabsSettingsInZone } from '../testing/planned-batch.test-helpers.ts'
import { planOf } from '../testing/resolve-plan.test-helpers.ts'
import { apply } from './apply.ts'
import { Event } from './import-event.ts'
import {
  afterEvents,
  lifeLabsZoneChanged,
  plannedBatchIn,
  planningWaitingOn,
  readAgainPlannedAs,
  reviewAt,
  reviewing,
  settingsStatusIn,
} from './import-state.test-helpers.ts'
import { State } from './import-state.ts'
import type { SettingsStatus } from './settings-status.ts'

/**
 * Covers the import's reads again against a model of the planned batch
 * under review. Choices, resets, existing records picked and reads again finished
 * come in any order. The state they leave must answer every query as a
 * state rebuilt from the last plan read alone does, under the same
 * settings, with the model's choices in force made on it.
 *
 * The model makes the plan the reviewer's choices make (`ImportPlan.choose`,
 * `ImportPlan.reset`, `mergeFillingGaps` over `possibleMergeIntoPicked`). It
 * keeps them across each read again as `carryChoicesOver` does: a choice whose
 * record is gone is not carried over, and a merge keeps only the fields that still
 * differ. The choices not carried over are compared with the model's on their own,
 * since the rebuilt state makes its choices after its read.
 *
 * Covers too that the plan under review holds each record key once
 * whatever the moves, and its resolution one resolved record per entry.
 */

/**
 * A reviewer's event over a plan, naming its records by the key at an index
 * of the plan, taken round its records, beside what the model does with it:
 * the plan it makes, `None` for an event that changes nothing.
 */
type ReviewerEvent = (keyAt: (index: number) => RecordKey.Type) => {
  readonly event: Event
  readonly modelPlan: (plan: ImportPlan.Type) => Option.Option<ImportPlan.Type>
}

/** A move of the import: one of the reviewer's events, or a LifeLabs time zone set to `zone` and the batch read again as `fileSetRecords`. */
type Move =
  | { readonly kind: 'reviewer'; readonly event: ReviewerEvent }
  | {
      readonly kind: 'readAgain'
      readonly zone: string
      readonly fileSetRecords: readonly FileSetRecord.Type[]
    }

/** A few server records a reviewer can pick or merge into. */
const existingArbitrary = fc.constantFrom(storedTyra, storedBrown, storedTyraUnder('p-9'))

/** Some records' indexes. */
const indexesArbitrary = fc.array(fc.nat({ max: 5 }), { minLength: 1, maxLength: 2 })

/** A reviewer's event: a choice for some records, a reset of some, or an existing record picked for one. */
const reviewerEventArbitrary: fc.Arbitrary<ReviewerEvent> = fc.oneof(
  fc
    .record({
      indexes: indexesArbitrary,
      choice: fc.oneof(
        fc.constant(RecordChoice.SaveAsNewRecord()),
        fc.constant(RecordChoice.DontAdd()),
        existingArbitrary.map(RecordChoice.mergeTakingNoField)
      ),
    })
    .map(({ indexes, choice }): ReviewerEvent => (keyAt) => {
      const keys = indexes.map(keyAt)
      return {
        event: Event.ReviewMachine({ event: ReviewMachine.Event.ChoiceMade({ keys, choice }) }),
        modelPlan: (plan) => Option.some(ImportPlan.choose(plan, keys, choice)),
      }
    }),
  indexesArbitrary.map((indexes): ReviewerEvent => (keyAt) => {
    const keys = indexes.map(keyAt)
    return {
      event: Event.ReviewMachine({ event: ReviewMachine.Event.ChoicesReset({ keys }) }),
      modelPlan: (plan) => Option.some(ImportPlan.reset(plan, keys)),
    }
  }),
  fc
    .record({ index: fc.nat({ max: 5 }), existing: existingArbitrary })
    .map(({ index, existing }): ReviewerEvent => (keyAt) => {
      const key = keyAt(index)
      return {
        event: Event.ReviewMachine({
          event: ReviewMachine.Event.ExistingRecordPicked({ key, existing }),
        }),
        modelPlan: (plan) =>
          Option.map(possibleMergeIntoPicked(plan, key, existing), ({ differences }) =>
            ImportPlan.choose(plan, [key], RecordChoice.mergeFillingGaps(existing, differences))
          ),
      }
    })
)

/** `event` on `plan`: its import event, and what the model does with it. */
const reviewerEventOn = (plan: ImportPlan.Type, event: ReviewerEvent): ReturnType<ReviewerEvent> =>
  event((index) =>
    RecordKeyed.keyOf(Option.getOrThrow(Arr.get(plan.entries, index % plan.entries.length)))
  )

/** Tyra's Patient from `b.pdf`, which states her gender. */
const tyraB = fileSetRecordOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'b.pdf')
/**
 * Tyra from `b.pdf` read under another setting: keyed in another source, so
 * another record, under a provisional id of its own.
 */
const tyraBRekeyed = fileSetRecordOf(
  detached(tyraWire('tyra-at-other', { gender: 'male' }, OTHER_SOURCE)),
  'tyra',
  'b.pdf',
  { provisionalId: { _tag: 'Minted', id: 'minted/b.pdf/tyra-at-other' } }
)

/** Some of the sample import's file-set records, a Tyra keyed in another source among them: one read of a small batch. */
const fileSetRecordsArbitrary = fc.subarray([...SAMPLE_FILE_SET_RECORDS, tyraB, tyraBRekeyed], {
  minLength: 1,
})

/** A move: a reviewer's event, or a read again under a time zone, landing as some file-set records. */
const moveArbitrary: fc.Arbitrary<Move> = fc.oneof(
  {
    weight: 3,
    arbitrary: reviewerEventArbitrary.map((event): Move => ({ kind: 'reviewer', event })),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({
        zone: fc.constantFrom('America/Vancouver', 'America/Halifax', 'Asia/Tokyo'),
        fileSetRecords: fileSetRecordsArbitrary,
      })
      .map(({ zone, fileSetRecords }): Move => ({ kind: 'readAgain', zone, fileSetRecords })),
  }
)

/** The plan of `fileSetRecords`, as the sample server matches them. */
const planOfFileSetRecords = (fileSetRecords: readonly FileSetRecord.Type[]): ImportPlan.Type =>
  planOf(fileSetRecords, sampleServer())

/**
 * The import as the test follows it: the state its apply leaves, and the
 * model beside it: the plan the choices make, the choices the last read
 * again could not carry over, and the last read again's zone and plan.
 */
interface Followed {
  readonly state: State
  readonly plan: ImportPlan.Type
  readonly notCarriedOver: readonly RecordKey.Type[]
  readonly lastRead: Option.Option<{ readonly zone: string; readonly plan: ImportPlan.Type }>
}

/** `followed` after `move`, the import and the model each moved on by it. */
const followMove = (followed: Followed, move: Move): Followed => {
  if (move.kind === 'reviewer') {
    const { event, modelPlan } = reviewerEventOn(followed.plan, move.event)
    const { destination } = apply({ state: followed.state, event })
    return Option.match(modelPlan(followed.plan), {
      onNone: () => ({ ...followed, state: destination }),
      onSome: (plan) => ({ ...followed, state: destination, plan, notCarriedOver: [] }),
    })
  }
  const zoneChanged = afterEvents(followed.state, [
    lifeLabsZoneChanged(lifeLabsSettingsInZone(DateTime.zoneUnsafeMakeNamed(move.zone))),
  ])
  const zoneReadUnder = Option.match(followed.lastRead, {
    onNone: () => LIFELABS_DEFAULT.timeZone.id,
    onSome: ({ zone }) => zone,
  })
  // Set to the zone the batch was read under, nothing is read again.
  if (move.zone === zoneReadUnder) return { ...followed, state: zoneChanged }
  const landedPlan = planOfFileSetRecords(move.fileSetRecords)
  const state = readAgainPlannedAs(zoneChanged, landedPlan)
  const { plan, keysOfChoicesNotCarriedOver } = carryChoicesOver({
    from: followed.plan,
    onto: landedPlan,
  })
  return {
    state,
    plan,
    notCarriedOver: keysOfChoicesNotCarriedOver,
    lastRead: Option.some({ zone: move.zone, plan: landedPlan }),
  }
}

/**
 * The state rebuilt from scratch for `followed`: `firstPlan` read, the last
 * read again finished alone, under its zone, and every choice the model has in
 * force made.
 */
const rebuiltOf = (firstPlan: ImportPlan.Type, followed: Followed): State => {
  const read = Option.match(followed.lastRead, {
    onNone: () => reviewing(firstPlan),
    onSome: ({ zone, plan }) =>
      readAgainPlannedAs(
        afterEvents(reviewing(firstPlan), [
          lifeLabsZoneChanged(lifeLabsSettingsInZone(DateTime.zoneUnsafeMakeNamed(zone))),
        ]),
        plan
      ),
  })
  return afterEvents(
    read,
    Arr.filterMap(followed.plan.entries, ({ record, chosen }) =>
      Option.map(chosen, (choice) =>
        Event.ReviewMachine({
          event: ReviewMachine.Event.ChoiceMade({ keys: [RecordKeyed.keyOf(record)], choice }),
        })
      )
    )
  )
}

/** Every query's answer on a state, the choices not carried over left out of its phase. */
interface Answers {
  readonly phase: unknown
  readonly waitingOn: Option.Option<PlanningMachine.SideEffect>
  readonly settingsStatus: Option.Option<SettingsStatus>
  readonly review: Option.Option<Review>
}

/** Every query's answer on `state`, and the review of its planned batch, the choices not carried over left out of its phase. */
const answersOf = (state: State): Answers => ({
  phase:
    state._tag === 'Reviewing'
      ? State.Reviewing({
          reviewing: { ...state.reviewing, choicesNotCarriedOver: [] },
          requestedSettings: state.requestedSettings,
          readAgain: state.readAgain,
          lastReadAgainFailure: state.lastReadAgainFailure,
          lastWriteFailure: state.lastWriteFailure,
        })
      : state,
  waitingOn: planningWaitingOn(state),
  settingsStatus: settingsStatusIn(state),
  review: Option.map(plannedBatchIn(state), reviewOf),
})

/** The keys of the choices the last read again could not carry over, while reviewing; else none. */
const choicesNotCarriedOverOf = (state: State): readonly RecordKey.Type[] =>
  state._tag === 'Reviewing' ? state.reviewing.choicesNotCarriedOver : []

describe('ImportMachine reads again', () => {
  it('should answer every query after choices and reads again as on the last plan read with the choices in force carried over, and not carry over the choices that drops', () => {
    fc.assert(
      fc.property(
        fileSetRecordsArbitrary,
        fc.array(moveArbitrary, { maxLength: 8 }),
        (firstFileSetRecords, moves) => {
          // Arrange
          const firstPlan = planOfFileSetRecords(firstFileSetRecords)
          const start: Followed = {
            state: reviewing(firstPlan),
            plan: firstPlan,
            notCarriedOver: [],
            lastRead: Option.none(),
          }

          // Act
          const followed = moves.reduce(followMove, start)
          const rebuilt = rebuiltOf(firstPlan, followed)

          // Assert
          expect({
            answers: answersOf(followed.state),
            choicesNotCarriedOver: choicesNotCarriedOverOf(followed.state),
          }).toEqual({
            answers: answersOf(rebuilt),
            choicesNotCarriedOver: followed.notCarriedOver,
          })
        }
      ),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('should hold one resolved record per entry of the plan under review, in plan order, each record key once, after choices, existing records picked and reads again', () => {
    fc.assert(
      fc.property(
        fileSetRecordsArbitrary,
        fc.array(moveArbitrary, { maxLength: 8 }),
        (firstFileSetRecords, moves) => {
          // Arrange
          const firstPlan = planOfFileSetRecords(firstFileSetRecords)
          const start: Followed = {
            state: reviewing(firstPlan),
            plan: firstPlan,
            notCarriedOver: [],
            lastRead: Option.none(),
          }

          // Act
          const followed = moves.reduce(followMove, start)

          // Assert
          const { plan, resolution } = reviewAt(followed.state)
          const entryKeys = plan.entries.map(RecordKeyed.keyOf)
          expect({
            resolvedKeys: OnePerRecord.inOrder(resolution).map(RecordKeyed.keyOf),
            distinctEntryKeys: HashSet.size(HashSet.fromIterable(entryKeys)),
          }).toEqual({ resolvedKeys: entryKeys, distinctEntryKeys: entryKeys.length })
        }
      ),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })
})

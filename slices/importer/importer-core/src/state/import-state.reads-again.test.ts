// oxlint-disable import/max-dependencies -- compares every query, so it names every type they answer
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, DateTime, Option } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import type * as PlacedResource from '../pipeline/3-place/placed-resource.ts'
import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import { planOf } from '../pipeline/7-resolve/resolve-plan.test-helpers.ts'
import type * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import { carryChoices } from '../pipeline/plan/carry-choices.ts'
import { differencesInPlan } from '../pipeline/plan/differences-in-plan.ts'
import {
  copyOf,
  detached,
  OTHER_SOURCE,
  SAMPLE_COPIES,
  sampleServer,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraWire,
} from '../pipeline/plan/import-plan.test-helpers.ts'
import * as ImportPlan from '../pipeline/plan/import-plan.ts'
import * as RecordChoice from '../pipeline/plan/record-choice.ts'
import type { FormatSettings } from '../registry.ts'
import * as ImportEvent from './import-event.ts'
import {
  afterEvents,
  lifeLabsZoneChanged,
  readAgainLandedAs,
  reported,
  reviewing,
} from './import-state.test-helpers.ts'
import * as ImportState from './import-state.ts'
import type { Review } from './review.ts'
import type { SettingsStatus } from './settings-status.ts'
import type * as Work from './work.ts'

/**
 * Covers the reducer's reads again against a model of the plan under
 * review: whatever choices, resets, existing records picked and reads
 * again landed come in whatever order, every query on the state they leave
 * answers what it answers on a state rebuilt from the last plan read alone,
 * under the same settings, with the choices the model has in force made on
 * it. The model keeps the plan the reviewer's choices make
 * (`ImportPlan.choose`, `ImportPlan.reset`, `mergeFillingGaps` over
 * `differencesInPlan`) and carries them over each read again as
 * `carryChoices` does: a choice whose record is gone is not kept, a merge
 * keeps only the fields that still differ. The choices not kept are
 * compared with the model's apart, since the rebuilt state makes its
 * choices after its read.
 */

/**
 * A reviewer's event over a plan, naming its records by the key at an index
 * of the plan, taken round its records, beside what the model does with it:
 * the plan it makes, `None` for an event that changes nothing.
 */
type ReviewerEvent = (keyAt: (index: number) => RecordKey.Type) => {
  readonly event: ImportEvent.Type
  readonly modelPlan: (plan: ImportPlan.Type) => Option.Option<ImportPlan.Type>
}

/** A step of the import: one of the reviewer's events, or a LifeLabs time zone set to `zone` and the batch read again as `copies`. */
type Step =
  | { readonly kind: 'reviewer'; readonly event: ReviewerEvent }
  | {
      readonly kind: 'readAgain'
      readonly zone: string
      readonly copies: readonly PlacedResource.Type[]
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
        event: ImportEvent.ChoiceMade({ keys, choice }),
        modelPlan: (plan) => Option.some(ImportPlan.choose(plan, keys, choice)),
      }
    }),
  indexesArbitrary.map((indexes): ReviewerEvent => (keyAt) => {
    const keys = indexes.map(keyAt)
    return {
      event: ImportEvent.ChoicesReset({ keys }),
      modelPlan: (plan) => Option.some(ImportPlan.reset(plan, keys)),
    }
  }),
  fc
    .record({ index: fc.nat({ max: 5 }), existing: existingArbitrary })
    .map(({ index, existing }): ReviewerEvent => (keyAt) => {
      const key = keyAt(index)
      return {
        event: ImportEvent.ExistingRecordPicked({ key, existing }),
        modelPlan: (plan) =>
          Option.map(differencesInPlan(plan, key, existing), ({ differences }) =>
            ImportPlan.choose(plan, [key], RecordChoice.mergeFillingGaps(existing, differences))
          ),
      }
    })
)

/** `event` on `plan`: its import event, and what the model does with it. */
const reviewerStepOf = (plan: ImportPlan.Type, event: ReviewerEvent): ReturnType<ReviewerEvent> =>
  event((index) => Option.getOrThrow(Arr.get(plan.records, index % plan.records.length)).record.key)

/** Tyra's Patient from `b.pdf`, which states her gender. */
const tyraB = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'b.pdf')
/** Tyra from `b.pdf` read under another setting: keyed in another source, so another record. */
const tyraBRekeyed = copyOf(
  detached(tyraWire('tyra-at-other', { gender: 'male' }, OTHER_SOURCE)),
  'tyra',
  'b.pdf'
)

/** Some of the sample import's copies, a Tyra keyed in another source among them: one read of a small batch. */
const copiesArbitrary = fc.subarray([...SAMPLE_COPIES, tyraB, tyraBRekeyed], { minLength: 1 })

/** A step: a reviewer's event, or a read again under a time zone, landing as some copies. */
const stepArbitrary: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 3,
    arbitrary: reviewerEventArbitrary.map((event): Step => ({ kind: 'reviewer', event })),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({
        zone: fc.constantFrom('America/Vancouver', 'America/Halifax', 'Asia/Tokyo'),
        copies: copiesArbitrary,
      })
      .map(({ zone, copies }): Step => ({ kind: 'readAgain', zone, copies })),
  }
)

/** The plan of `copies`, as the sample server matches them. */
const planOfCopies = (copies: readonly PlacedResource.Type[]): ImportPlan.Type =>
  planOf(copies, sampleServer())

/**
 * The import as the test follows it: the state the reducer leaves, and the
 * model beside it: the plan the choices make, the choices the last read
 * again could not keep, and the last read again's zone and plan.
 */
interface Followed {
  readonly state: ImportState.Type
  readonly plan: ImportPlan.Type
  readonly notKept: readonly RecordKey.Type[]
  readonly lastRead: Option.Option<{ readonly zone: string; readonly plan: ImportPlan.Type }>
}

/** `followed` after `step`, the reducer and the model each moved on by it. */
const followStep = (followed: Followed, step: Step): Followed => {
  if (step.kind === 'reviewer') {
    const { event, modelPlan } = reviewerStepOf(followed.plan, step.event)
    const state = ImportState.apply(followed.state, event)
    return Option.match(modelPlan(followed.plan), {
      onNone: () => ({ ...followed, state }),
      onSome: (plan) => ({ ...followed, state, plan, notKept: [] }),
    })
  }
  const landedPlan = planOfCopies(step.copies)
  const state = reported(
    ImportState.apply(followed.state, lifeLabsZoneChanged(DateTime.zoneUnsafeMakeNamed(step.zone))),
    readAgainLandedAs(landedPlan)
  )
  const carried = carryChoices(followed.plan, landedPlan)
  return {
    state,
    plan: carried.plan,
    notKept: carried.notCarried,
    lastRead: Option.some({ zone: step.zone, plan: landedPlan }),
  }
}

/**
 * The state rebuilt from scratch for `followed`: `firstPlan` read, the last
 * read again landed alone, under its zone, and every choice the model has in
 * force made.
 */
const rebuiltOf = (firstPlan: ImportPlan.Type, followed: Followed): ImportState.Type => {
  const read = Option.match(followed.lastRead, {
    onNone: () => reviewing(firstPlan),
    onSome: ({ zone, plan }) =>
      reported(
        ImportState.apply(
          reviewing(firstPlan),
          lifeLabsZoneChanged(DateTime.zoneUnsafeMakeNamed(zone))
        ),
        readAgainLandedAs(plan)
      ),
  })
  return afterEvents(
    read,
    Arr.filterMap(followed.plan.records, ({ record, chosen }) =>
      Option.map(chosen, (choice) => ImportEvent.ChoiceMade({ keys: [record.key], choice }))
    )
  )
}

/** Every query's answer on a state, but the choices not kept. */
interface Answers {
  readonly phase: ImportState.Phase
  readonly settings: FormatSettings
  readonly settingsStatus: Option.Option<SettingsStatus>
  readonly review: Option.Option<Review>
  readonly writeFailure: Option.Option<WriteFailure.Type>
  readonly pendingWork: Option.Option<Work.Type>
}

/** Every query's answer on `state`, but the choices not kept. */
const answersOf = (state: ImportState.Type): Answers => ({
  phase: ImportState.phaseOf(state),
  settings: ImportState.settingsOf(state),
  settingsStatus: ImportState.settingsStatusOf(state),
  review: ImportState.reviewOf(state),
  writeFailure: ImportState.writeFailureOf(state),
  pendingWork: ImportState.pendingWorkOf(state),
})

describe('ImportState reads again', () => {
  it('should answer every query after choices and reads again as on the last plan read with the choices in force carried, and not keep the choices carrying drops', () => {
    fc.assert(
      fc.property(
        copiesArbitrary,
        fc.array(stepArbitrary, { maxLength: 8 }),
        (firstCopies, steps) => {
          // Arrange
          const firstPlan = planOfCopies(firstCopies)
          const start: Followed = {
            state: reviewing(firstPlan),
            plan: firstPlan,
            notKept: [],
            lastRead: Option.none(),
          }

          // Act
          const followed = steps.reduce(followStep, start)
          const rebuilt = rebuiltOf(firstPlan, followed)

          // Assert
          expect({
            answers: answersOf(followed.state),
            choicesNotKept: ImportState.choicesNotKeptOf(followed.state),
          }).toEqual({ answers: answersOf(rebuilt), choicesNotKept: followed.notKept })
        }
      ),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })
})

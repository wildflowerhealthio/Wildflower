import {
  Derivation,
  type DerivationPlan,
  type DerivedObservation,
} from '@wildflowerhealthio/derivation-core'
import type { DerivationRead } from '@wildflowerhealthio/derivation-react'
import { Array as Arr, Data, Either, Option, Order, pipe } from 'effect'

import type { RuleAbout } from '../../../../../rules.tsx'
import { type ValueState, worstStateOf } from './-value-state.ts'
import { monthOf } from './-value-text.ts'

/**
 * One value of a plan, as the plan holds it: made and stored nowhere, made
 * and stored saying something else, stored and withdrawn, or stored as the
 * rule would write it.
 */
type PlanValue = Data.TaggedEnum<{
  New: { readonly made: DerivedObservation.Made }
  Updated: DerivationPlan.Updated
  Withdrawn: { readonly stored: DerivedObservation.Stored }
  Current: DerivationPlan.Current
}>

const PlanValue = Data.taggedEnum<PlanValue>()

/** Where `value` stands, in result words. */
const stateOf: (value: PlanValue) => ValueState = PlanValue.$match({
  New: (): ValueState => 'new',
  Updated: (): ValueState => 'updated',
  Withdrawn: (): ValueState => 'withdrawn',
  Current: (): ValueState => 'current',
})

/** What is stored under `value`'s id; none for a new value. */
const storedOf: (value: PlanValue) => Option.Option<DerivedObservation.Stored> = PlanValue.$match({
  New: () => Option.none(),
  Updated: ({ stored }) => Option.some(stored),
  Withdrawn: ({ stored }) => Option.some(stored),
  Current: ({ stored }) => Option.some(stored),
})

/** What the rule makes now under `value`'s id, with its sources; none for a value it no longer makes. */
const madeOf: (value: PlanValue) => Option.Option<DerivedObservation.Made> = PlanValue.$match({
  New: ({ made }) => Option.some(made),
  Updated: ({ made }) => Option.some(made),
  Withdrawn: () => Option.none(),
  Current: ({ made }) => made,
})

/** The Observation `value` is about: what the rule makes now, or what is stored when it makes nothing. */
const observationOfValue: (value: PlanValue) => DerivedObservation.Stored = PlanValue.$match({
  New: ({ made }) => made.observation,
  Updated: ({ made }) => made.observation,
  Withdrawn: ({ stored }) => stored,
  Current: ({ stored, made }) =>
    pipe(
      made,
      Option.map(({ observation }) => observation),
      Option.getOrElse(() => stored)
    ),
})

/** The ids `values` are written at: the one test of whether an entry on the server could be one of them. */
const idsOfValues = (values: ReadonlyArray<PlanValue>): ReadonlyArray<string> =>
  values.map((value) => observationOfValue(value).id)

/** Every value of `plan`, each once. */
const planValuesOf = (plan: DerivationPlan.Type): ReadonlyArray<PlanValue> => [
  ...plan.new.map((made) => PlanValue.New({ made })),
  ...plan.updated.map((updated) => PlanValue.Updated(updated)),
  ...plan.orphaned.map((stored) => PlanValue.Withdrawn({ stored })),
  ...plan.current.map((current) => PlanValue.Current(current)),
]

/** One day of a plan: its values in the rule's order of codes, and the worst of their states. */
interface PlanDay {
  /** `2026-12-26`, in `Derivation.ASSUMED_ZONE`. */
  readonly day: string
  readonly state: ValueState
  readonly values: Arr.NonEmptyReadonlyArray<PlanValue>
}

/** A plan day by day. */
interface PlanDays {
  /** Newest first. */
  readonly days: ReadonlyArray<PlanDay>
  /** Stored values that say no start time, so fall on no day. */
  readonly undated: ReadonlyArray<PlanValue>
}

/** Where `observation`'s code stands among `derivation`'s codes; after them all when it is none of them. */
const codeIndexOf = (derivation: RuleAbout, observation: DerivedObservation.Stored): number =>
  pipe(
    Derivation.derivedCodeOf(derivation)(observation),
    Option.map((derivedCode) => derivation.derivedCodes.indexOf(derivedCode)),
    Option.getOrElse(() => derivation.derivedCodes.length)
  )

/**
 * A reading's plan day by day, each value on the day `derivation` places it on, in
 * `Derivation.ASSUMED_ZONE`: newest day first, each day's values in the
 * order of the rule's codes.
 */
const planDaysOf = (derivation: RuleAbout, { plan }: Pick<DerivationRead, 'plan'>): PlanDays => {
  const daysOf = derivation.daysOf(Derivation.ASSUMED_ZONE)
  const [undated, dated] = Arr.partitionMap(planValuesOf(plan), (value) =>
    pipe(
      Arr.head(daysOf(observationOfValue(value))),
      Option.map((day) => ({ day, value })),
      Either.fromOption(() => value)
    )
  )
  const byCode = Order.mapInput(Order.number, (value: PlanValue) =>
    codeIndexOf(derivation, observationOfValue(value))
  )
  const days = Object.entries(Arr.groupBy(dated, ({ day }) => day)).map(([day, onDay]): PlanDay => {
    const values = Arr.sort(
      Arr.map(onDay, ({ value }) => value),
      byCode
    )
    return { day, state: worstStateOf(Arr.map(values, stateOf)), values }
  })
  return {
    days: Arr.sort(days, Order.reverse(Order.mapInput(Order.string, ({ day }: PlanDay) => day))),
    undated,
  }
}

/**
 * Whether `planDay` is among the days with a value in `state`: one with a
 * new, updated or withdrawn value among others is with that state; only a
 * day whose every value is current is with current.
 */
const isDayWithValueIn =
  (state: ValueState) =>
  (planDay: PlanDay): boolean =>
    state === 'current'
      ? planDay.state === 'current'
      : planDay.values.some((value) => stateOf(value) === state)

/** A month of plan days: `2026-12`, and its days, newest first. */
interface PlanMonth {
  readonly month: string
  readonly days: Arr.NonEmptyReadonlyArray<PlanDay>
}

/** `days`, newest first, month by month, newest month first. */
const planMonthsOf = (days: ReadonlyArray<PlanDay>): ReadonlyArray<PlanMonth> =>
  Arr.sort(
    Object.entries(Arr.groupBy(days, ({ day }) => monthOf(day))).map(
      ([month, daysOfMonth]): PlanMonth => ({ month, days: daysOfMonth })
    ),
    Order.reverse(Order.mapInput(Order.string, ({ month }: PlanMonth) => month))
  )

export {
  codeIndexOf,
  idsOfValues,
  isDayWithValueIn,
  madeOf,
  observationOfValue,
  planDaysOf,
  planMonthsOf,
  PlanValue,
  stateOf,
  storedOf,
}
export type { PlanDay, PlanDays, PlanMonth }

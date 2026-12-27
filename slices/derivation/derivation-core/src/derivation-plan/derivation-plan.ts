import { Array as Arr, Option } from 'effect'

import * as DerivedObservation from '../derived-observation/derived-observation.ts'

/** Made, and what is stored under its id says something else. */
interface Updated {
  readonly stored: DerivedObservation.Stored
  readonly made: DerivedObservation.Made
}

/**
 * Stored as the rule would write it: the same as it makes now, or
 * `entered-in-error` where it makes nothing.
 */
interface Current {
  readonly stored: DerivedObservation.Stored
  /** What the rule makes now under its id; none for a withdrawn value it still does not make. */
  readonly made: Option.Option<DerivedObservation.Made>
}

/**
 * What Generate would do for one rule and one patient: what the rule makes
 * now, set against what is stored, matched by id and compared by
 * `DerivedObservation.isSameAs`.
 *
 * @remarks
 * Pure, and made from two lists. Reading them is the caller's.
 */
interface Type {
  /** Made, and nothing stored under its id. */
  readonly new: ReadonlyArray<DerivedObservation.Made>
  readonly updated: ReadonlyArray<Updated>
  /**
   * Stored with the derived tag, not yet `entered-in-error`, and the rule no
   * longer makes it: its sources are gone. One without the tag is not known to
   * be a rule's, so it is in no list.
   */
  readonly orphaned: ReadonlyArray<DerivedObservation.Stored>
  readonly current: ReadonlyArray<Current>
}

/** The plan for what is `stored` against what the rule has `made` now. */
const make = (
  stored: ReadonlyArray<DerivedObservation.Stored>,
  made: ReadonlyArray<DerivedObservation.Made>
): Type => {
  const storedById = new Map(stored.map((storedValue) => [storedValue.id, storedValue] as const))
  const madeIds = new Set(made.map(({ observation }) => observation.id))
  const storedUnder = (
    madeValue: DerivedObservation.Made
  ): Option.Option<DerivedObservation.Stored> =>
    Option.fromNullable(storedById.get(madeValue.observation.id))
  const storedTheSame = (
    madeValue: DerivedObservation.Made
  ): Option.Option<DerivedObservation.Stored> =>
    Option.filter(storedUnder(madeValue), (storedValue) =>
      DerivedObservation.isSameAs(storedValue)(madeValue.observation)
    )
  const storedOtherwise = (
    madeValue: DerivedObservation.Made
  ): Option.Option<DerivedObservation.Stored> =>
    Option.filter(
      storedUnder(madeValue),
      (storedValue) => !DerivedObservation.isSameAs(storedValue)(madeValue.observation)
    )
  const unsupported = stored.filter(
    (storedValue) => !madeIds.has(storedValue.id) && DerivedObservation.isDerived(storedValue)
  )

  return {
    new: made.filter((madeValue) => Option.isNone(storedUnder(madeValue))),
    updated: Arr.filterMap(made, (madeValue) =>
      Option.map(storedOtherwise(madeValue), (storedValue): Updated => ({
        stored: storedValue,
        made: madeValue,
      }))
    ),
    orphaned: unsupported.filter(({ status }) => status !== 'entered-in-error'),
    current: [
      ...Arr.filterMap(made, (madeValue) =>
        Option.map(storedTheSame(madeValue), (storedValue): Current => ({
          stored: storedValue,
          made: Option.some(madeValue),
        }))
      ),
      ...unsupported
        .filter(({ status }) => status === 'entered-in-error')
        .map((storedValue): Current => ({ stored: storedValue, made: Option.none() })),
    ],
  }
}

/** Nothing new, updated or orphaned: there is nothing to generate. */
const isCurrent = (plan: Type): boolean =>
  plan.new.length === 0 && plan.updated.length === 0 && plan.orphaned.length === 0

/** Each value `plan` writes, as a plan that writes it alone. */
const writtenValuesOf = (plan: Type): ReadonlyArray<Type> => [
  ...plan.new.map((made): Type => ({ new: [made], updated: [], orphaned: [], current: [] })),
  ...plan.updated.map((updated): Type => ({
    new: [],
    updated: [updated],
    orphaned: [],
    current: [],
  })),
  ...plan.orphaned.map((stored): Type => ({
    new: [],
    updated: [],
    orphaned: [stored],
    current: [],
  })),
]

/**
 * What `plan` writes, in parts of at most `valuesPerPart` values each, in its
 * order: the new, then the updated, then the orphaned. Each part is a plan
 * with nothing current, for a transaction of its own; together they write
 * each value `plan` writes, once.
 */
const chunksOf = (plan: Type, valuesPerPart: number): ReadonlyArray<Type> =>
  Arr.chunksOf(writtenValuesOf(plan), valuesPerPart).map((values): Type => ({
    new: values.flatMap((value) => value.new),
    updated: values.flatMap((value) => value.updated),
    orphaned: values.flatMap((value) => value.orphaned),
    current: [],
  }))

export { chunksOf, isCurrent, make }
export type { Current, Type, Updated }

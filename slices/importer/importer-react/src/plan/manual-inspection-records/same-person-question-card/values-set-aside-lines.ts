/**
 * Values set aside lines: what the same-person card says of the values the
 * combined record does not use where the records
 * disagree, a line for each field, reason and value that stands.
 *
 * @packageDocumentation
 */
import { ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import {
  type Review,
  SetAsideReason,
  type ValueSetAside,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option, Schema } from 'effect'

import { type ShownValue, shownEntryOfWire } from '../../wording/field-value-text.ts'
import {
  fromRecordLabel,
  fromRecordValueLabel,
  type IdentifierLack,
  identifiersNotAddedLine,
  USED_VALUE_LABEL,
  valuesSetAsideLine,
} from '../../wording/plan-text.ts'
import { recordFromFileOf } from '../../wording/row-text.ts'

/** A value of a line as JSON, whole, under what it is: the value used, or one set aside from a record. */
interface WholeValue {
  /** Its React key, which no other value of the line shares. */
  readonly key: string
  readonly label: string
  readonly json: string
}

/** One line of the values set aside, and each of its values whole when the line does not show one whole. */
interface ValuesSetAsideLine {
  /** Its React key, which no other line of the list shares. */
  readonly key: string
  readonly text: string
  /** The value used, then each set aside, as JSON; `None` when the line shows each whole: every one a short scalar. */
  readonly wholeValues: Option.Option<Arr.NonEmptyReadonlyArray<WholeValue>>
}

/** The value that stands where `reason` set a value aside; `None` for one meaningful in its own record only, where none does. */
const standingOf: (reason: SetAsideReason) => Option.Option<unknown> = SetAsideReason.$match({
  AnotherValueStands: ({ standing }) => Option.some(standing),
  AnotherVariantStands: ({ standing }) => Option.some(standing),
  ExtensionOfSameUrlStands: ({ standing }) => Option.some(standing),
  CoveredByAnotherEntry: ({ standing }) => Option.some(standing),
  MeaningfulInItsOwnRecordOnly: () => Option.none(),
  IdentifierWithoutSystemOrValue: () => Option.none(),
})

/** The system and value an identifier states, as far as it states them. */
const decodeIdentifierParts = Schema.decodeUnknownOption(
  Schema.Struct({ system: Schema.optional(Schema.String), value: Schema.optional(Schema.String) })
)

/** What `identifier`, an identifier set aside as not qualified, lacks: a system, a value, or both. */
const identifierLackOf = (identifier: unknown): IdentifierLack => {
  const { system = '', value = '' } = Option.getOrElse(decodeIdentifierParts(identifier), () => ({
    system: undefined,
    value: undefined,
  }))
  if (system === '' && value === '') return 'system or value'
  return system === '' ? 'system' : 'value'
}

/** What an identifier set aside lacks, when `reason` is that it is not qualified; `None` for any other reason. */
const lackIfIdentifierOf = ({ reason, value }: ValueSetAside): Option.Option<IdentifierLack> =>
  reason._tag === 'IdentifierWithoutSystemOrValue'
    ? Option.some(identifierLackOf(value))
    : Option.none()

/** Whether a value shown as `shown` is shown whole: a scalar not cut short. */
const isShownWhole = (value: unknown, shown: ShownValue): boolean =>
  (typeof value !== 'object' || value === null) && Option.isNone(shown.whole)

/** Values set aside that one line says: of one field, for one reason, under one value that stands, or lacking one thing. */
const lineKeyOf = (valueSetAside: ValueSetAside): string =>
  JSON.stringify([
    valueSetAside.field,
    valueSetAside.reason,
    Option.getOrNull(lackIfIdentifierOf(valueSetAside)),
  ])

/**
 * A line's text, by the reason of `first`, its first value set aside: an
 * identifier that lacks a system or a value is not added
 * (`identifiersNotAddedLine`); any other is set aside under what stands
 * (`valuesSetAsideLine`).
 */
const textOf = (
  first: ValueSetAside,
  {
    standing,
    setAside,
  }: {
    readonly standing: string
    readonly setAside: Arr.NonEmptyReadonlyArray<{
      readonly value: string
      readonly record: string
    }>
  }
): string => {
  const { field, reason } = first
  return reason._tag === 'IdentifierWithoutSystemOrValue'
    ? identifiersNotAddedLine({ lacking: identifierLackOf(first.value), setAside })
    : valuesSetAsideLine({ field, reason, standing, setAside })
}

/** A value set aside as a line shows it, and the record that states it as a sentence names it. */
interface SetAsideShown {
  readonly shown: ShownValue
  readonly record: string
}

/**
 * The label over `valueSetAside`, at `index` of `setAside`, a line's, as
 * JSON: the record that states it ({@link fromRecordLabel}); for one of
 * several values one record states, also the value as the line shows it
 * ({@link fromRecordValueLabel}); and for one of several that show alike,
 * also its place among them, "(2)".
 */
const setAsideLabelOf = (
  setAside: readonly SetAsideShown[],
  { shown, record }: SetAsideShown,
  index: number
): string => {
  const ofRecord = setAside.filter((other) => other.record === record)
  if (ofRecord.length === 1) return fromRecordLabel(record)
  const alike = setAside
    .slice(0, index + 1)
    .filter((other) => other.record === record && other.shown.text === shown.text).length
  const isShownAlike = ofRecord.filter((other) => other.shown.text === shown.text).length > 1
  return fromRecordValueLabel(record, isShownAlike ? `${shown.text} (${alike})` : shown.text)
}

/** The review a list of values set aside reads its records from. */
type ReviewForValuesSetAside = Pick<Review, 'readAt' | 'fileSets' | 'plan'>

/**
 * The lines the list of values set aside shows for `valuesSetAside`, a
 * synthesized combination's (`SynthesizedCombination.valuesSetAside`), in
 * their order: one for each field, reason and value that stands, its values
 * set aside from every record in the order core gives them, each value
 * shown as a field's entry reads (`shownEntryOfWire`) and each record named
 * by its name in its file (`recordFromFileOf`), which is what core read the
 * value from. A value whose record `review`'s plan does not
 * hold is left out.
 */
const valuesSetAsideLinesOf = (
  review: ReviewForValuesSetAside,
  valuesSetAside: readonly ValueSetAside[]
): readonly ValuesSetAsideLine[] => {
  return Object.values(Arr.groupBy(valuesSetAside, lineKeyOf)).flatMap((sameLine) => {
    const { field, reason } = Arr.headNonEmpty(sameLine)
    const standing = standingOf(reason)
    const standingShown = Option.map(standing, (value) =>
      shownEntryOfWire(review.readAt, field, value)
    )
    const setAside = Arr.filterMap(sameLine, ({ record, value }) =>
      Option.map(ImportPlan.get(review.plan, record), (entry) => ({
        value,
        shown: shownEntryOfWire(review.readAt, field, value),
        record: recordFromFileOf(review.readAt, review, entry),
      }))
    )
    if (!Arr.isNonEmptyReadonlyArray(setAside)) return []
    const isEachShownWhole =
      !Option.exists(
        Option.all([standing, standingShown]),
        ([value, shown]) => !isShownWhole(value, shown)
      ) && setAside.every(({ value, shown }) => isShownWhole(value, shown))
    return [
      {
        key: lineKeyOf(Arr.headNonEmpty(sameLine)),
        text: textOf(Arr.headNonEmpty(sameLine), {
          standing: Option.match(standingShown, { onNone: () => '', onSome: ({ text }) => text }),
          setAside: Arr.map(setAside, ({ shown, record }) => ({ value: shown.text, record })),
        }),
        wholeValues: isEachShownWhole
          ? Option.none()
          : Option.some(
              Arr.appendAll(
                Option.match(standing, {
                  onNone: (): readonly WholeValue[] => [],
                  onSome: (value) => [
                    { key: 'used', label: USED_VALUE_LABEL, json: JSON.stringify(value, null, 2) },
                  ],
                }),
                Arr.map(setAside, (valueSetAside, index): WholeValue => ({
                  key: `set-aside-${index}`,
                  label: setAsideLabelOf(setAside, valueSetAside, index),
                  json: JSON.stringify(valueSetAside.value, null, 2),
                }))
              )
            ),
      },
    ]
  })
}

export { valuesSetAsideLinesOf }
export type { ReviewForValuesSetAside, ValuesSetAsideLine, WholeValue }

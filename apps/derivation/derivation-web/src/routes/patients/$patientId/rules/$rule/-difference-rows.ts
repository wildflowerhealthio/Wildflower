import { DerivedObservation } from '@wildflowerhealthio/derivation-core'
import { relativeReferenceOf } from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Option, pipe } from 'effect'

import { periodTextOf, statusTextOf, unitTextOf, valueNameOf, valueTextOf } from './-value-text.ts'

/**
 * One respect a saved value differs in from what the rule makes now, as the
 * day page sets them side by side: its label, and each side in plain words,
 * a line or more. The two sides never read the same: where their plain
 * words would, they say what tells them apart, or that another detail of
 * the respect differs.
 */
interface DifferenceRow {
  readonly respect: DerivedObservation.Difference
  readonly label: string
  readonly saved: Arr.NonEmptyReadonlyArray<string>
  readonly madeNow: Arr.NonEmptyReadonlyArray<string>
}

/** What the words of a row are read against: the two values, and the server. */
interface ComparedPair {
  readonly saved: DerivedObservation.Stored
  readonly madeNow: DerivedObservation.Type
  readonly fhirBaseUrl: FhirBaseUrl
}

/** A respect's label and its two sides, before they are told apart. */
type Sides = Pick<DifferenceRow, 'label' | 'saved' | 'madeNow'>

/** Two sides, each one line. */
const sidesOf = (label: string, saved: string, madeNow: string): Sides => ({
  label,
  saved: [saved],
  madeNow: [madeNow],
})

/** What the `device` is called, as its display says or else as its reference does. */
const deviceNameOf = ({ device }: DerivedObservation.Stored): string =>
  device === null
    ? 'names nothing'
    : (device.display ?? device.reference ?? device.identifier?.value ?? 'names nothing')

/**
 * What the `device` names, told apart from another that is called the same:
 * its name and the reference it reads, or that it names no Device to read.
 */
const deviceInFullOf = ({ device }: DerivedObservation.Stored): string =>
  device === null
    ? 'names nothing'
    : `${device.display ?? device.identifier?.value ?? 'no name'}, ${
        device.reference === null ? 'which names no Device to read' : `reading ${device.reference}`
      }`

/** What worked each side out: by name, or in full where the names are the same. */
const deviceSidesOf = ({ saved, madeNow }: ComparedPair): Sides =>
  deviceNameOf(saved) === deviceNameOf(madeNow)
    ? sidesOf('Worked out by', deviceInFullOf(saved), deviceInFullOf(madeNow))
    : sidesOf('Worked out by', deviceNameOf(saved), deviceNameOf(madeNow))

/**
 * The sources a value names (`derivedFrom`), each once, as the one reading
 * of references reads it, `Observation/<id>`; a reference it cannot read,
 * as it is written.
 */
const sourceKeysOf = (
  { derivedFrom }: DerivedObservation.Stored,
  fhirBaseUrl: FhirBaseUrl
): ReadonlyArray<string> =>
  Arr.dedupe(
    derivedFrom.map(({ reference }) =>
      pipe(
        Option.fromNullable(reference),
        Option.flatMap(relativeReferenceOf(fhirBaseUrl)),
        Option.map(({ resourceType, id }) => `${resourceType}/${id}`),
        Option.getOrElse(() => reference ?? 'a reference with no address')
      )
    )
  )

/** How many sources a side names: "names 2 sources". */
const namesOf = (count: number): string => `names ${formatCount(count, 'source')}`

/**
 * The sources each side names, counted, then each named on one side only,
 * in plain words; where both name the same, that the saved value writes
 * them differently.
 */
const sourcesSidesOf = ({ saved, madeNow, fhirBaseUrl }: ComparedPair): Sides => {
  const savedKeys = sourceKeysOf(saved, fhirBaseUrl)
  const madeKeys = sourceKeysOf(madeNow, fhirBaseUrl)
  const onlySaved = Arr.difference(savedKeys, madeKeys)
  const onlyMade = Arr.difference(madeKeys, savedKeys)
  if (onlySaved.length === 0 && onlyMade.length === 0) {
    return sidesOf(
      'Sources named',
      `names the same ${formatCount(savedKeys.length, 'source')}, written differently`,
      namesOf(madeKeys.length)
    )
  }
  return {
    label: 'Sources named',
    saved: [
      namesOf(savedKeys.length),
      ...onlySaved.map((key) => `named in the saved value, not counted now: ${key}`),
    ],
    madeNow: [
      namesOf(madeKeys.length),
      ...onlyMade.map((key) => `counted now, not named in the saved value: ${key}`),
    ],
  }
}

/**
 * Each respect's label and its two sides in plain words. A value the rule
 * makes is always tagged as derived, so a tag that differs is one the saved
 * value lacks.
 */
const SIDES_OF_RESPECT: Readonly<
  Record<DerivedObservation.Difference, (pair: ComparedPair) => Sides>
> = {
  value: ({ saved, madeNow }) => sidesOf('Value', valueTextOf(saved), valueTextOf(madeNow)),
  unit: ({ saved, madeNow }) => sidesOf('Unit', unitTextOf(saved), unitTextOf(madeNow)),
  status: ({ saved, madeNow }) => sidesOf('Status', statusTextOf(saved), statusTextOf(madeNow)),
  period: ({ saved, madeNow }) =>
    sidesOf(
      'Effective period',
      periodTextOf(saved.effectivePeriod),
      periodTextOf(madeNow.effectivePeriod)
    ),
  code: ({ saved, madeNow }) => sidesOf('What it is of', valueNameOf(saved), valueNameOf(madeNow)),
  device: deviceSidesOf,
  sources: sourcesSidesOf,
  derivedTag: () => sidesOf('Derived tag', 'not tagged as derived', 'tagged as derived'),
  otherDetail: () =>
    sidesOf('Other details', 'differ from what the rule writes', 'as the rule writes them'),
}

/**
 * `sides` as they are shown: as they are when their words differ; when
 * they would read the same, the saved side adds that another detail of the
 * respect differs, which is true of any respect `differencesOf` names.
 */
const toldApart = (sides: Sides): Sides =>
  sides.saved.join('\n') === sides.madeNow.join('\n')
    ? { ...sides, saved: [...sides.saved, 'another detail of it differs'] }
    : sides

/**
 * A row for every respect `saved` differs in from `madeNow`, in the order
 * `DerivedObservation.differencesOf` names them: never none for an updated
 * value, so its page always says why, and never two sides that read the same.
 */
const differenceRowsOf = (pair: ComparedPair): ReadonlyArray<DifferenceRow> =>
  DerivedObservation.differencesOf(pair.saved)(pair.madeNow).map((respect) => ({
    respect,
    ...toldApart(SIDES_OF_RESPECT[respect](pair)),
  }))

export { differenceRowsOf }
export type { ComparedPair, DifferenceRow }

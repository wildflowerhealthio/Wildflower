import { Derivation, DerivedObservation } from '@wildflowerhealthio/derivation-core'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, DateTime } from 'effect'

import { namedSourceOf } from './-source-rows.ts'
import {
  periodTextOf,
  periodToTheSecondTextOf,
  periodWithYearTextOf,
  statusTextOf,
  unitTextOf,
  valueNameOf,
  valueTextOf,
} from './-value-text.ts'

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
 * The sources a value names (`derivedFrom`), each once, in the words
 * {@link namedSourceOf} reads them in: two that say different things stay
 * two.
 */
const sourceKeysOf = (
  { derivedFrom }: DerivedObservation.Stored,
  fhirBaseUrl: FhirBaseUrl
): ReadonlyArray<string> => Arr.dedupe(derivedFrom.map(namedSourceOf(fhirBaseUrl)))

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

/** The years a value's period touches, in the rule's zone. */
const yearsOf = ({ effectivePeriod }: DerivedObservation.Stored): string =>
  [effectivePeriod?.start, effectivePeriod?.end]
    .map((instant) =>
      instant === null || instant === undefined
        ? ''
        : String(DateTime.getPart(DateTime.setZone(instant, Derivation.ASSUMED_ZONE), 'year'))
    )
    .join('/')

/** How the two periods are written: with their years when those differ, else as the page writes times. */
const periodShownOf = (
  saved: DerivedObservation.Stored,
  madeNow: DerivedObservation.Stored
): typeof periodTextOf =>
  yearsOf(saved) === yearsOf(madeNow) ? periodTextOf : periodWithYearTextOf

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
      periodShownOf(saved, madeNow)(saved.effectivePeriod),
      periodShownOf(saved, madeNow)(madeNow.effectivePeriod)
    ),
  code: ({ saved, madeNow }) => sidesOf('What it is of', valueNameOf(saved), valueNameOf(madeNow)),
  device: deviceSidesOf,
  sources: sourcesSidesOf,
  derivedTag: () => sidesOf('Derived tag', 'not tagged as derived', 'tagged as derived'),
  otherDetail: () =>
    sidesOf('Other details', 'differ from what the rule writes', 'as the rule writes them'),
}

/** A value's unit as it is written: "unit h, code h, system http://unitsofmeasure.org, comparator none". */
const unitAsWrittenOf = ({ valueQuantity }: DerivedObservation.Stored): string =>
  valueQuantity === null
    ? 'no quantity'
    : `unit ${valueQuantity.unit ?? 'none'}, code ${valueQuantity.code ?? 'none'}, system ${
        valueQuantity.system ?? 'none'
      }, comparator ${valueQuantity.comparator ?? 'none'}`

/** What a value is of, as its codings write it: "http://loinc.org|93832-4 (Sleep duration); …". */
const codingsOf = ({ code }: DerivedObservation.Stored): string =>
  [
    ...code.coding.map(
      ({ system, code: value, display }) =>
        `${system?.href ?? 'no system'}|${value ?? 'no code'}${display === null ? '' : ` (${display})`}`
    ),
    ...(code.text === null ? [] : [`text "${code.text}"`]),
  ].join('; ') || 'no codings'

/**
 * Each respect's two sides at a finer grain, for when the plain words of
 * both read the same: a period to the second, a unit as written, a code as
 * its codings. The others have no finer words than their own.
 */
const FINER_SIDES_OF_RESPECT: Partial<
  Readonly<Record<DerivedObservation.Difference, (pair: ComparedPair) => Sides>>
> = {
  period: ({ saved, madeNow }) =>
    sidesOf(
      'Effective period',
      periodToTheSecondTextOf(saved.effectivePeriod),
      periodToTheSecondTextOf(madeNow.effectivePeriod)
    ),
  unit: ({ saved, madeNow }) => sidesOf('Unit', unitAsWrittenOf(saved), unitAsWrittenOf(madeNow)),
  code: ({ saved, madeNow }) => sidesOf('What it is of', codingsOf(saved), codingsOf(madeNow)),
}

/** Whether two sides read the same. */
const readTheSame = ({ saved, madeNow }: Sides): boolean => saved.join('\n') === madeNow.join('\n')

/**
 * The sides of `respect` as they are shown: in plain words when those
 * differ; else at the finer grain the respect has, when that differs; else
 * the saved side adds that another detail of it differs, which is true of
 * any respect `differencesOf` names.
 */
const sidesShownOf = (respect: DerivedObservation.Difference, pair: ComparedPair): Sides => {
  const plain = SIDES_OF_RESPECT[respect](pair)
  if (!readTheSame(plain)) return plain
  const finer = FINER_SIDES_OF_RESPECT[respect]?.(pair)
  if (finer !== undefined && !readTheSame(finer)) return finer
  return { ...plain, saved: [...plain.saved, 'another detail of it differs'] }
}

/**
 * A row for every respect `saved` differs in from `madeNow`, in the order
 * `DerivedObservation.differencesOf` names them: never none for an updated
 * value, so its page always says why, and never two sides that read the same.
 */
const differenceRowsOf = (pair: ComparedPair): ReadonlyArray<DifferenceRow> =>
  DerivedObservation.differencesOf(pair.saved)(pair.madeNow).map((respect) => ({
    respect,
    ...sidesShownOf(respect, pair),
  }))

export { differenceRowsOf }
export type { ComparedPair, DifferenceRow }

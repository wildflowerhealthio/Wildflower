import { DerivedObservation } from '@wildflowerhealthio/derivation-core'
import { relativeReferenceOf } from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { Option, pipe } from 'effect'

import type { RuleAbout } from '../../../../../rules.tsx'
import { periodTextOf, statusTextOf, unitTextOf, valueNameOf, valueTextOf } from './-value-text.ts'

/**
 * One respect a saved value differs in from what the rule makes now, as the
 * day page sets them side by side: its label, and each side in plain words.
 * `sameInWords` when the words of both sides are the same, so the page says
 * them once, saved differently, and never "X → X".
 */
interface DifferenceRow {
  readonly respect: DerivedObservation.Difference
  readonly label: string
  readonly saved: string
  readonly madeNow: string
  readonly sameInWords: boolean
}

/** What the words of a row are read against: the two values, the rule's source noun, and the server. */
interface ComparedPair {
  readonly saved: DerivedObservation.Stored
  readonly madeNow: DerivedObservation.Type
  readonly sourceNoun: RuleAbout['sourceNoun']
  readonly fhirBaseUrl: FhirBaseUrl
}

/** A respect's label and its two sides, before they are compared as words. */
type Sides = Pick<DifferenceRow, 'label' | 'saved' | 'madeNow'>

/** What a `device` names, in plain words: its display, else its reference, else none. */
const deviceTextOf = ({ device }: DerivedObservation.Stored): string =>
  device === null
    ? 'names nothing'
    : (device.display ?? device.reference ?? device.identifier?.value ?? 'names nothing')

/**
 * The sources a value names (`derivedFrom`), each as the one reading of
 * references reads it, `Observation/<id>`; a reference it cannot read, as
 * it is written.
 */
const sourceKeysOf = (
  { derivedFrom }: DerivedObservation.Stored,
  fhirBaseUrl: FhirBaseUrl
): ReadonlySet<string> =>
  new Set(
    derivedFrom.map(({ reference }) =>
      pipe(
        Option.fromNullable(reference),
        Option.flatMap(relativeReferenceOf(fhirBaseUrl)),
        Option.map(({ resourceType, id }) => `${resourceType}/${id}`),
        Option.getOrElse(() => reference ?? '')
      )
    )
  )

/** The sources each side names, counted, with how many the other side does not name. */
const sourcesSidesOf = ({ saved, madeNow, sourceNoun, fhirBaseUrl }: ComparedPair): Sides => {
  const savedKeys = sourceKeysOf(saved, fhirBaseUrl)
  const madeKeys = sourceKeysOf(madeNow, fhirBaseUrl)
  const onlySaved = [...savedKeys].filter((key) => !madeKeys.has(key)).length
  const onlyMade = [...madeKeys].filter((key) => !savedKeys.has(key)).length
  const countOf = (count: number): string =>
    formatCount(count, sourceNoun.singular, sourceNoun.plural)
  return {
    label: 'Sources named',
    saved:
      onlySaved === 0 && onlyMade === 0
        ? `the same ${countOf(savedKeys.size)}, written differently`
        : `${countOf(savedKeys.size)}${onlySaved === 0 ? '' : `, ${String(onlySaved)} not among those now`}`,
    madeNow: `${countOf(madeKeys.size)}${onlyMade === 0 ? '' : `, ${String(onlyMade)} not named in the saved value`}`,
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
  value: ({ saved, madeNow }) => ({
    label: 'Value',
    saved: valueTextOf(saved),
    madeNow: valueTextOf(madeNow),
  }),
  unit: ({ saved, madeNow }) => ({
    label: 'Unit',
    saved: unitTextOf(saved),
    madeNow: unitTextOf(madeNow),
  }),
  status: ({ saved, madeNow }) => ({
    label: 'Status',
    saved: statusTextOf(saved),
    madeNow: statusTextOf(madeNow),
  }),
  period: ({ saved, madeNow }) => ({
    label: 'Effective period',
    saved: periodTextOf(saved.effectivePeriod),
    madeNow: periodTextOf(madeNow.effectivePeriod),
  }),
  code: ({ saved, madeNow }) => ({
    label: 'What it is of',
    saved: valueNameOf(saved),
    madeNow: valueNameOf(madeNow),
  }),
  device: ({ saved, madeNow }) => ({
    label: 'Worked out by',
    saved: deviceTextOf(saved),
    madeNow: deviceTextOf(madeNow),
  }),
  sources: sourcesSidesOf,
  derivedTag: () => ({
    label: 'Derived tag',
    saved: 'not tagged as derived',
    madeNow: 'tagged as derived',
  }),
  otherDetail: () => ({
    label: 'Other details',
    saved: 'differ from what the rule writes',
    madeNow: 'as the rule writes them',
  }),
}

/**
 * A row for every respect `saved` differs in from `madeNow`, in the order
 * `DerivedObservation.differencesOf` names them: never none for an updated
 * value, so its page always says why.
 */
const differenceRowsOf = (pair: ComparedPair): ReadonlyArray<DifferenceRow> =>
  DerivedObservation.differencesOf(pair.saved)(pair.madeNow).map((respect) => {
    const sides = SIDES_OF_RESPECT[respect](pair)
    return { respect, ...sides, sameInWords: sides.saved === sides.madeNow }
  })

export { differenceRowsOf }
export type { ComparedPair, DifferenceRow }

import {
  type Derivation,
  type DerivedObservation,
  SleepPerDay,
  SleepWindow,
} from '@wildflowerhealthio/derivation-core'
import {
  DerivationNotice,
  type DerivationPlanReading,
  useDerivationPlan,
  type SavedByReading,
  useSavedBy,
  useValueProvenance,
  type ValueProvenanceReading,
} from '@wildflowerhealthio/derivation-react'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type Option } from 'effect'
import type { JSX, ReactNode } from 'react'

/** What a page reads of a rule itself: nothing that names the type of its sources. */
type RuleAbout = Pick<
  Derivation.Type<FhirResourceWithId>,
  'canonical' | 'version' | 'title' | 'sourceNoun' | 'derivedCodes' | 'daysOf'
>

/**
 * One rule the app shows, whatever it reads: the rule itself, and
 * `derivation-react`'s reads and notice, each already bound to it.
 */
interface ShownRule {
  /** The rule's path segment: the last segment of its canonical URL, which never changes. */
  readonly slug: string
  readonly derivation: RuleAbout
  /** What the rule's days are, in plain words: "Night: 20:00 the evening before to 12:00. …". */
  readonly daysInWords: string
  /** Renders `children` over `derivation-react`'s reading of the rule over `patientId`'s record. */
  readonly PlanReading: (props: {
    readonly patientId: string
    readonly children: (reading: DerivationPlanReading) => ReactNode
  }) => JSX.Element
  /** Renders `children` over `derivation-react`'s read of what `stored`, a value of `patientId`'s, names as what worked it out. */
  readonly SavedBy: (props: {
    readonly patientId: string
    readonly stored: DerivedObservation.Stored
    readonly children: (reading: SavedByReading) => ReactNode
  }) => JSX.Element
  /** Renders `children` over `derivation-react`'s read of how `stored`, a value of `patientId`'s, was saved. */
  readonly ValueProvenance: (props: {
    readonly patientId: string
    readonly stored: DerivedObservation.Stored
    readonly children: (reading: ValueProvenanceReading) => ReactNode
  }) => JSX.Element
  /**
   * `derivation-react`'s notice for the rule and `patientId`: its counts,
   * what was left out, and Generate; with no title of its own where the page
   * shows the rule's right above it.
   */
  readonly Notice: (props: {
    readonly patientId: string
    readonly titleShownAbove?: boolean
  }) => JSX.Element
}

/** `derivation` as the app shows it. */
const shownRuleOf = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  daysInWords: string
): ShownRule => ({
  slug: derivation.canonical.pathname.split('/').at(-1) ?? derivation.canonical.pathname,
  derivation,
  daysInWords,
  PlanReading: function PlanReading({ patientId, children }) {
    const reading = useDerivationPlan(derivation, patientId)
    return <>{children(reading)}</>
  },
  SavedBy: function SavedBy({ patientId, stored, children }) {
    const reading = useSavedBy(derivation, patientId, stored)
    return <>{children(reading)}</>
  },
  ValueProvenance: function ValueProvenance({ patientId, stored, children }) {
    const reading = useValueProvenance(derivation, patientId, stored)
    return <>{children(reading)}</>
  },
  Notice: function Notice({ patientId, titleShownAbove }) {
    return (
      <DerivationNotice
        derivation={derivation}
        patientId={patientId}
        titleShownAbove={titleShownAbove}
      />
    )
  },
})

/** A time of day on the 24-hour clock: "20:00". */
const clockTextOf = ({ hours, minutes }: SleepWindow.TimeOfDay): string =>
  `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`

/** `SleepPerDay`'s two windows of a day, as its pages say them. */
const SLEEP_WINDOWS_IN_WORDS =
  `Night: ${clockTextOf(SleepWindow.NIGHT_STARTS_AT)} the evening before to ` +
  `${clockTextOf(SleepWindow.NIGHT_ENDS_AT)}. Daytime: ${clockTextOf(SleepWindow.NIGHT_ENDS_AT)} ` +
  `to ${clockTextOf(SleepWindow.NIGHT_STARTS_AT)}.`

/** Every rule the app shows, in the order the rules page lists them. */
const RULES: Arr.NonEmptyReadonlyArray<ShownRule> = [
  shownRuleOf(SleepPerDay.derivation, SLEEP_WINDOWS_IN_WORDS),
]

/** The rule whose path segment is `slug`; none when no rule has it. */
const ruleOfSlug = (slug: string): Option.Option<ShownRule> =>
  Arr.findFirst(RULES, (rule) => rule.slug === slug)

export { ruleOfSlug, RULES }
export type { RuleAbout, ShownRule }

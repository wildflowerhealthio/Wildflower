import { Array as Arr, DateTime, Option, Order, String as Str } from 'effect'

import * as FhirDateTime from '../base/fhir-date-time.ts'

/*
 * The display name of a person's `HumanName`s, apart from the `HumanName`
 * schema: this module imports no schema and registers no datatype, so a page
 * that only shows names (the authorization server's consent card) loads it,
 * through `@wildflowerhealthio/fhir-r4/patient-minimal`, without the FHIR
 * datatype registry. `HumanName.displayName` re-exports it.
 */

/**
 * The fields a name's display text is read from. A decoded `HumanName` has them
 * (`null` when absent, `given` defaulting to `[]`), and so does a name decoded
 * loosely from raw wire JSON (where absence is `undefined` and `period.end` is
 * the wire string, as a decoded date alone also is), so a reader working on
 * either picks and renders a name by the same rule.
 */
interface Displayable {
  readonly use?: string | null | undefined
  readonly given?: readonly string[] | null | undefined
  readonly family?: string | null | undefined
  readonly text?: string | null | undefined
  readonly period?:
    | { readonly end?: DateTime.DateTime | string | null | undefined }
    | null
    | undefined
}

/** Uses that name who the person was, not who they are. */
const FORMER_USES: ReadonlySet<string> = new Set(['old', 'maiden'])

/**
 * How strongly a name's `use` claims to be the one to show: lower wins.
 * `official`, then `usual`, then a name with no `use` at all (most records
 * mark none), then the uses that say the name is not the everyday one —
 * `nickname`, `temp`, `anonymous`.
 */
const useRank = (use: string | null | undefined): number => {
  if (use === 'official') return 0
  if (use === 'usual') return 1
  if (use === null || use === undefined) return 2
  return 3
}

/**
 * `name` as its `text`, the best guess at how the name is shown, trimmed and
 * single-spaced; else, when the text is blank, as `given family`, each part
 * trimmed and blanks dropped.
 */
const renderName = (name: Displayable): string => {
  const text = (name.text ?? '').split(/\s+/u).filter(Str.isNonEmpty).join(' ')
  return Str.isNonEmpty(text)
    ? text
    : [...(name.given ?? []), name.family ?? '']
        .map((part) => part.trim())
        .filter(Str.isNonEmpty)
        .join(' ')
}

/** The zone `now` is read in: its own when it has one, else UTC. */
const timeZoneOf = (now: DateTime.DateTime): DateTime.TimeZone =>
  DateTime.isZoned(now) ? now.zone : DateTime.zoneMakeOffset(0)

/**
 * Whether `name`'s period has ended by `now`. No end, or a wire end that is
 * no FHIR `dateTime`, is not taken as ended.
 *
 * @remarks
 * A FHIR `Period.end` is inclusive to its precision: `2024-06-01` runs to the
 * end of that day, `2020-05` to the end of May, `2020` to the end of the year.
 * So the period has ended once `now` is after the last instant its end covers
 * ({@link FhirDateTime.endIn}), a date alone read in `now`'s zone.
 */
const hasEndedAt = (name: Displayable, now: DateTime.DateTime): boolean =>
  Option.fromNullable(name.period?.end).pipe(
    Option.flatMap((end) =>
      DateTime.isDateTime(end) ? Option.some(end) : FhirDateTime.tryFromWire(end)
    ),
    Option.exists((end) => DateTime.lessThan(FhirDateTime.endIn(timeZoneOf(now), end), now))
  )

/** Whether `name` is still in use at `now`: not a former name, and not ended by `now`. */
const isCurrentAt =
  (now: DateTime.DateTime) =>
  (name: Displayable): boolean =>
    !FORMER_USES.has(name.use ?? '') && !hasEndedAt(name, now)

/** One name alongside what it renders to. */
interface RenderedName<TName extends Displayable> {
  readonly name: TName
  readonly text: string
}

const byUseRank: Order.Order<RenderedName<Displayable>> = Order.mapInput(
  Order.number,
  (rendered: RenderedName<Displayable>) => useRank(rendered.name.use)
)

/**
 * The name of `names` a person goes by at `now`: the one {@link displayName}
 * shows, by the rule it states, as the name itself; `None` when no name
 * renders to anything.
 *
 * @param names - The person's names in record order, e.g. `Patient.name`
 * @param now - The instant "current" is judged at
 */
const currentName = <TName extends Displayable>(
  names: readonly TName[],
  now: DateTime.DateTime
): Option.Option<TName> => {
  const rendered = names
    .map((name): RenderedName<TName> => ({ name, text: renderName(name) }))
    .filter((candidate) => Str.isNonEmpty(candidate.text))
  const isCurrent = isCurrentAt(now)
  const current = Arr.sort(
    rendered.filter((candidate) => isCurrent(candidate.name)),
    byUseRank
  )
  return Option.fromNullable((current[0] ?? rendered[0])?.name)
}

/**
 * The text to show for a person with `names` — the name they go by now,
 * rendered as its `text` (else `given family`) — or `null` when no name
 * renders to anything.
 *
 * @param names - The person's names in record order, e.g. `Patient.name`
 * @param now - The instant "current" is judged at, in the viewer's zone
 *   when it has one; defaults to the device's clock and zone
 * @returns The chosen name's text, trimmed and single-spaced, or `null`
 *
 * @remarks
 * A person's record can carry several names, and the first is not always the
 * one to show: a record that kept a maiden name first would otherwise greet the
 * person by it. So the choice runs in three steps:
 *
 * 1. Every name is rendered — its `text`, the best guess at how the name is
 *    shown, trimmed and single-spaced, else its non-blank `given` parts and
 *    `family`, each trimmed and joined by single spaces — and a name that
 *    renders blank is never chosen.
 * 2. Of the rest, a name still in use at `now` is preferred: not `old` or
 *    `maiden`, and without a `period.end` that has passed — an `end` counts to
 *    the end of the day, month or year it names in `now`'s zone (UTC when it
 *    has none), and one that is no FHIR `dateTime` is not taken as ended. Among those, `official` beats `usual`
 *    beats a name with no `use` beats `nickname`, `temp` and `anonymous`, and
 *    record order breaks a tie.
 * 3. When no name is current, the first that renders in record order is shown
 *    anyway: a record whose only name is `old` still names someone.
 *
 * `now` is a parameter so the period cut-off is testable; a caller that is
 * showing the name to someone today omits it.
 */
const displayName = (
  names: readonly Displayable[],
  now: DateTime.DateTime = DateTime.setZone(DateTime.unsafeNow(), DateTime.zoneMakeLocal())
): string | null => Option.getOrNull(Option.map(currentName(names, now), renderName))

export { currentName, displayName }
export type { Displayable }

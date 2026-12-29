import { Array as Arr, DateTime, Match, Option, pipe } from 'effect'

import {
  CodeableConcept,
  Coding,
  FhirDateTime,
  HumanName,
  type IdentifierAndReference,
  IdentifierTypeCoding,
  type Period,
  Quantity,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResource, MedicationChoice } from '@wildflowerhealthio/fhir-r4/resources'

/**
 * The one-line summary of one FHIR resource, which an automatic-choice
 * record row reads when its record is not a person
 * ({@link summaryIfDescribed}). Pure — the summaries are asserted per
 * resource type in this module's test.
 *
 * @remarks
 * It reads the few fields a summary shows straight off the decoded
 * resource, which fhir-r4 has already checked and typed. A decode leaves an
 * absent field `null`; a resource built in code and never decoded may leave
 * one `undefined`. Either says nothing, as a blank part does, since every
 * part a summary joins is trimmed. There is no summary when nothing is
 * left.
 *
 * @packageDocumentation
 */

/** A summary field, or `null` as a decode leaves an absent one, or `undefined` as a resource no decode made may (named as Effect names `Schema.NullishOr`). */
type NullishOr<A> = A | null | undefined

/** `text`; empty when it is absent. */
const textOrEmpty = (text: NullishOr<string>): string => text ?? ''

/** `list`; empty when it is absent. */
const listOrEmpty = <A>(list: NullishOr<readonly A[]>): readonly A[] => list ?? []

/** A CodeableConcept as a summary shows it (`CodeableConcept.labelOrCode`); empty for none. */
const codeableText = (concept: NullishOr<CodeableConcept.Type>): string =>
  Option.fromNullable(concept).pipe(
    Option.flatMap(CodeableConcept.labelOrCode),
    Option.getOrElse(() => '')
  )

/** A Quantity as a summary shows it (`Quantity.text`); empty for none. */
const quantityText = (quantity: NullishOr<Quantity.Type>): string =>
  Option.fromNullable(quantity).pipe(
    Option.flatMap(Quantity.text),
    Option.getOrElse(() => '')
  )

/** Join parts with `separator`, each trimmed, dropping empties. */
const joinNonEmpty = (separator: string, parts: readonly string[]): string =>
  parts
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(separator)

/** Join reviewer-facing parts with a middle dot, dropping empties. */
const joinSummary = (parts: readonly string[]): string => joinNonEmpty(' · ', parts)

/** Join the words of one part with a space, dropping empties: "CT Chest". */
const joinWords = (words: readonly string[]): string => joinNonEmpty(' ', words)

/** `text`; `None` when it is empty. */
const nonEmpty = (text: string): Option.Option<string> =>
  Option.liftPredicate(text, (summary) => summary.length > 0)

/** The day `instant` falls on in `timeZone`, as `YYYY-MM-DD`. */
const dayIn = (timeZone: DateTime.TimeZone, instant: DateTime.DateTime): string =>
  DateTime.formatIsoDate(DateTime.setZone(instant, timeZone))

/**
 * A FHIR `dateTime` as the day it names: a date alone as written, an instant
 * as the day it falls on in `timeZone` ({@link dayIn}).
 */
const dayOf = (timeZone: DateTime.TimeZone, dateTime: FhirDateTime.Type): string =>
  DateTime.isDateTime(dateTime) ? dayIn(timeZone, dateTime) : dateTime

/** The day `dateTime` names ({@link dayOf}); `None` when it is absent. */
const dayTextIfStated = (
  timeZone: DateTime.TimeZone,
  dateTime: NullishOr<FhirDateTime.Type>
): Option.Option<string> =>
  Option.map(Option.fromNullable(dateTime), (stated) => dayOf(timeZone, stated))

/**
 * A DiagnosticReport's `effective[x]` as the days it names in `timeZone`:
 * the `dateTime`'s day, or the period's start and end days, one day when
 * they name the same one.
 */
const effectiveText = (
  timeZone: DateTime.TimeZone,
  effectiveDateTime: NullishOr<FhirDateTime.Type>,
  effectivePeriod: NullishOr<typeof Period.Schema.Type>
): string =>
  pipe(
    dayTextIfStated(timeZone, effectiveDateTime),
    Option.orElse(() =>
      Option.map(Option.fromNullable(effectivePeriod), ({ start, end }) =>
        Arr.dedupe(
          Arr.getSomes([dayTextIfStated(timeZone, start), dayTextIfStated(timeZone, end)])
        ).join(' – ')
      )
    ),
    Option.getOrElse(() => '')
  )

/**
 * A FHIR `dateTime` still in its wire text as the day it names
 * ({@link dayOf}); empty for none, or for text that is no `dateTime`.
 */
const dayText = (timeZone: DateTime.TimeZone, wireDateTime: NullishOr<string>): string =>
  Option.fromNullable(wireDateTime).pipe(
    Option.flatMap(FhirDateTime.tryFromWire),
    Option.map((dateTime) => dayOf(timeZone, dateTime)),
    Option.getOrElse(() => '')
  )

/**
 * Whether `identifier` is typed an accession number
 * (`IdentifierTypeCoding.AccessionNumber`), whichever source wrote it.
 */
const isAccessionNumber = ({ type }: IdentifierAndReference.IdentifierType): boolean =>
  listOrEmpty(type?.coding).some(
    (coding) =>
      Coding.isInSystem(IdentifierTypeCoding.AccessionNumber.system)(coding) &&
      coding.code === IdentifierTypeCoding.AccessionNumber.code
  )

/** The first accession number of `identifiers`, as "Accession 12345"; `None` when they carry none. */
const accessionTextIfAny = (
  identifiers: NullishOr<readonly IdentifierAndReference.IdentifierType[]>
): Option.Option<string> =>
  Arr.findFirst(listOrEmpty(identifiers), isAccessionNumber).pipe(
    Option.flatMapNullable(({ value }) => value),
    Option.map((accessionNumber) => `Accession ${accessionNumber}`)
  )

/** How many results a DiagnosticReport lists, as "1 result" or "3 results"; empty for none. */
const resultCountText = (results: number): string =>
  Match.value(results).pipe(
    Match.when(0, () => ''),
    Match.when(1, () => '1 result'),
    Match.orElse(() => `${results} results`)
  )

/**
 * A prescription's or a dispense's summary: its medication, however the
 * resource names it (`MedicationChoice.labelOrCode`), and its status.
 */
const medicationSummary = (
  resource: MedicationChoice.Stated & { readonly status: NullishOr<string> }
): string =>
  joinSummary([
    Option.getOrElse(MedicationChoice.labelOrCode(resource), () => ''),
    textOrEmpty(resource.status),
  ])

/**
 * `resource`'s one-line summary, an instant it dates by read as its day in
 * `timeZone`; `None` for a type with no summary, or one whose summary fields
 * say nothing.
 */
const summaryIfDescribed = (
  timeZone: DateTime.TimeZone,
  resource: FhirResource
): Option.Option<string> =>
  Match.value(resource).pipe(
    Match.discriminators('resourceType')({
      Patient: ({ name, birthDate }) =>
        joinSummary([
          textOrEmpty(HumanName.displayName(listOrEmpty(name))),
          textOrEmpty(birthDate),
        ]),
      MedicationRequest: medicationSummary,
      MedicationDispense: medicationSummary,
      Observation: ({ code, valueQuantity, valueCodeableConcept, valueString }) =>
        joinSummary([
          codeableText(code),
          textOrEmpty(
            [
              quantityText(valueQuantity),
              codeableText(valueCodeableConcept),
              textOrEmpty(valueString).trim(),
            ].find((part) => part.length > 0)
          ),
        ]),
      DiagnosticReport: ({ code, effectiveDateTime, effectivePeriod, result, status }) =>
        joinSummary([
          codeableText(code),
          effectiveText(timeZone, effectiveDateTime, effectivePeriod),
          resultCountText(listOrEmpty(result).length),
          textOrEmpty(status),
        ]),
      Practitioner: ({ name }) => textOrEmpty(HumanName.displayName(listOrEmpty(name))),
      ImagingStudy: ({ modality, description, started }) =>
        joinSummary([
          joinWords([
            ...listOrEmpty(modality).map(({ code }) => textOrEmpty(code)),
            textOrEmpty(description),
          ]),
          dayText(timeZone, started),
        ]),
      ServiceRequest: ({ code, identifier }) =>
        Option.fromNullable(code).pipe(
          Option.flatMap(CodeableConcept.labelOrCode),
          Option.orElse(() => accessionTextIfAny(identifier)),
          Option.getOrElse(() => '')
        ),
    }),
    Match.option,
    Option.flatMap(nonEmpty)
  )

export { summaryIfDescribed }

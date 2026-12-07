import { DateTime, Match, Option } from 'effect'

import {
  CodeableConcept,
  HumanName,
  type Period,
  Quantity,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResource } from '@wildflowerhealthio/fhir-r4/resources'

/**
 * The one-line summary of one FHIR resource, which a plan record row reads
 * when its record is not a person ({@link summaryIfDescribed}). Pure — the
 * summaries are asserted per resource type in this module's test.
 *
 * @remarks
 * It reads the few fields a summary shows straight off the decoded
 * resource, which fhir-r4 has already checked and typed: a field the
 * decode left absent is `null`, and every part a summary joins is trimmed,
 * so an absent or blank part says nothing. There is no summary when
 * nothing is left.
 *
 * @packageDocumentation
 */

/** A CodeableConcept as a summary shows it (`CodeableConcept.labelOrCode`); empty for none. */
const codeableText = (concept: CodeableConcept.Type | null): string =>
  Option.fromNullable(concept).pipe(
    Option.flatMap(CodeableConcept.labelOrCode),
    Option.getOrElse(() => '')
  )

/** A Quantity as a summary shows it (`Quantity.text`); empty for none. */
const quantityText = (quantity: Quantity.Type | null): string =>
  Option.fromNullable(quantity).pipe(
    Option.flatMap(Quantity.text),
    Option.getOrElse(() => '')
  )

/** Join reviewer-facing parts with a middle dot, dropping empties. */
const joinSummary = (parts: readonly string[]): string =>
  parts
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(' · ')

/** `text`; `None` when it is empty. */
const nonEmpty = (text: string): Option.Option<string> =>
  Option.liftPredicate(text, (summary) => summary.length > 0)

/** A DiagnosticReport's `effective[x]` as text: the instant, or the period's start and end. */
const effectiveText = (
  effectiveDateTime: DateTime.Utc | null,
  effectivePeriod: typeof Period.Schema.Type | null
): string => {
  if (effectiveDateTime !== null) return DateTime.formatIso(effectiveDateTime)
  if (effectivePeriod === null) return ''
  return [effectivePeriod.start, effectivePeriod.end]
    .map((instant) => (instant === null ? '' : DateTime.formatIso(instant)))
    .filter((part) => part.length > 0)
    .join(' – ')
}

/**
 * `resource`'s one-line summary; `None` for a type with no summary, or one
 * whose summary fields say nothing.
 */
const summaryIfDescribed = (resource: FhirResource): Option.Option<string> =>
  Match.value(resource).pipe(
    Match.discriminators('resourceType')({
      Patient: ({ name, birthDate }) =>
        joinSummary([HumanName.displayName(name) ?? '', birthDate ?? '']),
      MedicationRequest: ({ medicationCodeableConcept, status }) =>
        joinSummary([codeableText(medicationCodeableConcept), status]),
      MedicationDispense: ({ medicationCodeableConcept, status }) =>
        joinSummary([codeableText(medicationCodeableConcept), status]),
      Observation: ({ code, valueQuantity, valueCodeableConcept, valueString }) =>
        joinSummary([
          codeableText(code),
          [
            quantityText(valueQuantity),
            codeableText(valueCodeableConcept),
            (valueString ?? '').trim(),
          ].find((part) => part.length > 0) ?? '',
        ]),
      DiagnosticReport: ({ code, effectiveDateTime, effectivePeriod, result, status }) =>
        joinSummary([
          codeableText(code),
          effectiveText(effectiveDateTime, effectivePeriod),
          result.length === 0
            ? ''
            : `${result.length} ${result.length === 1 ? 'result' : 'results'}`,
          status,
        ]),
      Practitioner: ({ name }) => HumanName.displayName(name) ?? '',
    }),
    Match.option,
    Option.flatMap(nonEmpty)
  )

export { summaryIfDescribed }

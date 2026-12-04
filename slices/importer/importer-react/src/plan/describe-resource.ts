import { DateTime, Match, Option } from 'effect'

import {
  type CodeableConcept,
  HumanName,
  type Period,
  type Quantity,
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

/**
 * A CodeableConcept's user-facing text: its `text`, else the first coding
 * with a `display` or a `code`, its `display` before its `code`; empty for
 * none.
 */
const codeableText = (concept: CodeableConcept.Type | null): string => {
  if (concept === null) return ''
  const text = (concept.text ?? '').trim()
  if (text.length > 0) return text
  for (const coding of concept.coding) {
    const display = (coding.display ?? '').trim()
    if (display.length > 0) return display
    const code = (coding.code ?? '').trim()
    if (code.length > 0) return code
  }
  return ''
}

/** A Quantity's display: `value unit`, or just one of them, or empty. */
const quantityText = (quantity: Quantity.Type | null): string => {
  if (quantity === null) return ''
  const value = quantity.value === null ? '' : String(quantity.value)
  const unit = (quantity.unit ?? quantity.code ?? '').trim()
  return [value, unit].filter((part) => part.length > 0).join(' ')
}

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

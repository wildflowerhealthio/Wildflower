import { DateTime, Either, Option, Schema } from 'effect'

import {
  choiceElementSetPassthroughFields,
  ChoiceElementSet,
  HumanName,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Memo } from '@wildflowerhealthio/kitchen-sink'

/**
 * The one-line summary of one FHIR resource, which a plan record row reads
 * when its record is not a person ({@link summaryIfDescribed}). Pure — the
 * summaries are asserted per resource type in this module's test — and
 * remembered by the resource, since a record's resource is the same object
 * from one review to the next.
 *
 * @remarks
 * A decoded `FhirResource` is read in its wire form, which is what the
 * summary fields are written against (a decode carries `null` for every
 * absent field, which the summary schemas would reject); one that does not
 * encode is a defect, thrown to the render's error boundary. The read is a
 * per-type Effect
 * Schema decode against the summary fields we care about (never the whole
 * resource), so a partial or mis-typed field folds cleanly to `''` instead
 * of throwing, and there is no summary when nothing survives.
 *
 * @packageDocumentation
 */

/** The permissive shape every resource shares — enough to read the type. */
const ResourceHeader = Schema.Struct({
  resourceType: Schema.optional(Schema.String),
})

/** Any value at all, decoded as absent. */
const AsAbsent = Schema.transform(Schema.Unknown, Schema.Undefined, {
  strict: true,
  decode: () => undefined,
  encode: () => undefined,
})

/**
 * An optional field read as `schema` when it decodes as one, and as absent when
 * it does not — for a field that only refines the summary, so a mistyped value
 * is ignored rather than costing the whole summary.
 */
const OptionalOrIgnored = <A, I>(
  schema: Schema.Schema<A, I>
): Schema.optional<Schema.Union<[Schema.Schema<A, I>, typeof AsAbsent]>> =>
  Schema.optional(Schema.Union(schema, AsAbsent))

/**
 * The `HumanName` fields the summaries read — the shared shape a Patient and a
 * Practitioner both carry, so both summaries reference it rather than repeating
 * it. Exactly what `fhir-r4`'s `HumanName.displayName` picks and renders a name
 * from, so the summary shows the name that rule chooses. `use` and `period`
 * only steer which name is chosen, so a mistyped one is ignored rather than
 * failing the summary.
 */
const HumanNames = Schema.Array(
  Schema.Struct({
    use: OptionalOrIgnored(Schema.String),
    text: Schema.optional(Schema.String),
    given: Schema.optional(Schema.Array(Schema.String)),
    family: Schema.optional(Schema.String),
    period: OptionalOrIgnored(Schema.Struct({ end: Schema.optional(Schema.String) })),
  })
)

/** The Patient summary fields. */
const PatientSummary = Schema.Struct({
  name: Schema.optional(HumanNames),
  birthDate: Schema.optional(Schema.String),
})

/** The MedicationRequest / MedicationDispense summary fields. */
const MedicationSummary = Schema.Struct({
  status: Schema.optional(Schema.String),
  medicationCodeableConcept: Schema.optional(
    Schema.Struct({
      text: Schema.optional(Schema.String),
      coding: Schema.optional(
        Schema.Array(
          Schema.Struct({
            display: Schema.optional(Schema.String),
            code: Schema.optional(Schema.String),
          })
        )
      ),
    })
  ),
})

/** A shared CodeableConcept summary shape used by Observation.code / value. */
const CodeableFields = Schema.Struct({
  text: Schema.optional(Schema.String),
  coding: Schema.optional(
    Schema.Array(
      Schema.Struct({
        display: Schema.optional(Schema.String),
        code: Schema.optional(Schema.String),
      })
    )
  ),
})

/** The DiagnosticReport summary fields. */
const DiagnosticReportSummary = Schema.Struct({
  code: Schema.optional(CodeableFields),
  status: Schema.optional(Schema.String),
  ...choiceElementSetPassthroughFields(
    'effective',
    ChoiceElementSet.FhirR4SetChoices['DiagnosticReport.effective[x]']
  ),
  result: Schema.optional(Schema.Array(Schema.Struct({}))),
})

/** The Practitioner summary fields — its names, the same shape a Patient carries. */
const PractitionerSummary = Schema.Struct({
  name: Schema.optional(HumanNames),
})

/** The Observation summary fields. */
const ObservationSummary = Schema.Struct({
  code: Schema.optional(CodeableFields),
  valueCodeableConcept: Schema.optional(CodeableFields),
  valueQuantity: Schema.optional(
    Schema.Struct({
      value: Schema.optional(Schema.Number),
      unit: Schema.optional(Schema.String),
      code: Schema.optional(Schema.String),
    })
  ),
  valueString: Schema.optional(Schema.String),
})

/** Decode a resource against `schema`, folding a decode error to `undefined`. */
const decode = <A, I>(schema: Schema.Schema<A, I>, resource: unknown): A | undefined => {
  const result = Schema.decodeUnknownEither(schema)(resource)
  return Either.isRight(result) ? result.right : undefined
}

/** A CodeableConcept's user-facing text: prefer `text`, else `coding.display`, else `coding.code`. */
const codeableText = (concept: typeof CodeableFields.Type | undefined): string => {
  if (concept === undefined) return ''
  const text = (concept.text ?? '').trim()
  if (text.length > 0) return text
  for (const coding of concept.coding ?? []) {
    const display = (coding.display ?? '').trim()
    if (display.length > 0) return display
    const code = (coding.code ?? '').trim()
    if (code.length > 0) return code
  }
  return ''
}

/** A Quantity's display: `value unit`, or just one of them, or empty. */
const quantityText = (
  quantity: { readonly value?: number; readonly unit?: string; readonly code?: string } | undefined
): string => {
  if (quantity === undefined) return ''
  const value = quantity.value === undefined ? '' : String(quantity.value)
  const unit = (quantity.unit ?? quantity.code ?? '').trim()
  return [value, unit].filter((part) => part.length > 0).join(' ')
}

/** Join reviewer-facing parts with a middle dot, dropping empties. */
const joinSummary = (parts: readonly string[]): string =>
  parts
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(' · ')

/** A decoded `FhirResource` in its wire form; throws when it does not encode. */
const wireOf: (resource: FhirResource) => unknown = Schema.encodeSync(FhirResourceSchema)

/** `text`; `None` when it is empty. */
const nonEmpty = (text: string): Option.Option<string> =>
  Option.liftPredicate(text, (summary) => summary.length > 0)

/**
 * The summary of a resource read in its wire form; `None` for a type with no
 * summary, or one whose summary fields say nothing.
 */
const summaryOf = (resource: unknown): Option.Option<string> => {
  const header = decode(ResourceHeader, resource) ?? {}
  const resourceType = header.resourceType ?? 'Unknown'
  switch (resourceType) {
    case 'Patient': {
      const patient = decode(PatientSummary, resource)
      const primary = HumanName.displayName(patient?.name ?? []) ?? ''
      const birthDate = (patient?.birthDate ?? '').trim()
      const summary = joinSummary([primary, birthDate])
      return nonEmpty(summary)
    }
    case 'MedicationRequest': {
      const medication = decode(MedicationSummary, resource)
      const medicationText = codeableText(medication?.medicationCodeableConcept)
      const status = (medication?.status ?? '').trim()
      const summary = joinSummary([medicationText, status])
      return nonEmpty(summary)
    }
    case 'MedicationDispense': {
      const medication = decode(MedicationSummary, resource)
      const medicationText = codeableText(medication?.medicationCodeableConcept)
      const status = (medication?.status ?? '').trim()
      const summary = joinSummary([medicationText, status])
      return nonEmpty(summary)
    }
    case 'Observation': {
      const observation = decode(ObservationSummary, resource)
      const code = codeableText(observation?.code)
      const valueQuantity = quantityText(observation?.valueQuantity)
      const valueCode = codeableText(observation?.valueCodeableConcept)
      const valueString = (observation?.valueString ?? '').trim()
      const value =
        [valueQuantity, valueCode, valueString].find((part) => part.trim().length > 0) ?? ''
      const summary = joinSummary([code, value])
      return nonEmpty(summary)
    }
    case 'DiagnosticReport': {
      const report = decode(DiagnosticReportSummary, resource)
      const code = codeableText(report?.code)
      const effectiveDateTime = report?.effectiveDateTime
      // oxlint-disable-next-line typescript/no-unsafe-assignment -- SchemaFor<'Period'> is `Schema<any>` for complex types; the Period fields (start/end) are DateTime.Utc by construction.
      const effectivePeriod = report?.effectivePeriod
      let effective = ''
      if (effectiveDateTime != null) {
        effective = DateTime.formatIso(effectiveDateTime)
      } else if (effectivePeriod != null) {
        const start = effectivePeriod.start != null ? DateTime.formatIso(effectivePeriod.start) : ''
        const end = effectivePeriod.end != null ? DateTime.formatIso(effectivePeriod.end) : ''
        effective = [start, end].filter((part) => part.length > 0).join(' – ')
      }
      const results = report?.result ?? []
      const resultCount =
        results.length === 0
          ? ''
          : `${results.length} ${results.length === 1 ? 'result' : 'results'}`
      const status = (report?.status ?? '').trim()
      const summary = joinSummary([code, effective, resultCount, status])
      return nonEmpty(summary)
    }
    case 'Practitioner': {
      const practitioner = decode(PractitionerSummary, resource)
      const primary = HumanName.displayName(practitioner?.name ?? []) ?? ''
      return nonEmpty(primary)
    }
    default:
      return Option.none()
  }
}

/**
 * Each resource's summary, by the resource.
 *
 * @remarks
 * The one mutable value of the module, private to it and written only by
 * {@link summaryIfDescribed}.
 */
const summaries = Memo.make<Option.Option<string>>()

/**
 * `resource`'s one-line summary, read in its wire form; `None` for a type
 * with no summary, or one whose summary fields say nothing; worked out
 * once per resource object, the same `Option` each time after. Throws when
 * `resource` does not encode.
 */
const summaryIfDescribed = (resource: FhirResource): Option.Option<string> =>
  Memo.getOrWorkOut(summaries, [resource], () => summaryOf(wireOf(resource)))

export { summaryIfDescribed }

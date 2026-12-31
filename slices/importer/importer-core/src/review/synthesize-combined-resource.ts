/**
 * Synthesizing a combined resource: one resource made from those of several
 * incoming records said to be one, for the reviewer to start an edit from.
 *
 * @packageDocumentation
 */
import { ChoiceElementSet } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Either, Option, Schema, String as Str } from 'effect'

import { ImportPlan, RecordReviewed } from '../domain/index.ts'
import {
  combineIncomingRecords,
  CombineRefusal,
  type RecordsToCombine,
} from './combine-incoming-records.ts'
import { possibleMergesOf, resourceEditStartsFrom } from './possible-merges.ts'

/** The top-level fields of `resource` as it is written, by name. */
const encodedFieldsOf = (resource: FhirResource): Readonly<Record<string, unknown>> =>
  Schema.decodeUnknownSync(Schema.Record({ key: Schema.String, value: Schema.Unknown }))(
    Schema.encodeSync(FhirResourceSchema)(resource)
  )

/**
 * The top-level fields a synthesis never takes from another record:
 *
 * - `resourceType`, `id`, `meta`: what says which record a resource is.
 * - `identifier`: the import adds a combined record's identifiers itself.
 * - `text`: the narrative, which describes one record's content.
 * - `contained`: resources named by a `#id` that means something inside
 *   one record only, so two records' lists cannot be put together.
 * - `modifierExtension`: it changes what the rest of its own record means.
 * - `link`: what a record says of other records of the same person.
 */
const FIELDS_NEVER_TAKEN: readonly string[] = [
  'resourceType',
  'id',
  'meta',
  'identifier',
  'text',
  'contained',
  'modifierExtension',
  'link',
]

/**
 * The choice groups of a resource of `resourceType`: for each element it
 * states as one of several types (`deceased[x]`, `value[x]`), the names of
 * the fields that are its variants (`deceasedBoolean`, `deceasedDateTime`).
 * A resource states at most one field of a group. Read off fhir-r4's table
 * of every choice element of FHIR R4 (`ChoiceElementSet.FhirR4SetChoices`),
 * the one its schemas build these fields from.
 */
const choiceGroupsOf = (resourceType: string): readonly (readonly string[])[] =>
  Object.entries(ChoiceElementSet.FhirR4SetChoices).flatMap(([element, datatypeNames]) => {
    const prefix = element.slice(`${resourceType}.`.length, -'[x]'.length)
    return element.startsWith(`${resourceType}.`) && !prefix.includes('.')
      ? [datatypeNames.map((name) => `${prefix}${Str.capitalize(name)}`)]
      : []
  })

/** `json` with the keys of every object in it sorted, as text: equal for two values of equal structure. */
const canonicalTextOf = (json: unknown): string =>
  JSON.stringify(json, (_key, value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).toSorted(([left], [right]) => (left < right ? -1 : 1))
        )
      : value
  )

/** The `url` of `extension`, an entry of an `extension` list as it is written, as text; one with none has the url of nothing. */
const extensionUrlTextOf = (extension: unknown): string =>
  canonicalTextOf(
    Schema.decodeUnknownOption(Schema.Struct({ url: Schema.Unknown }))(extension).pipe(
      Option.map(({ url }) => url),
      Option.getOrNull
    )
  )

/** Whether `value` is no value for a field: absent, null, or a list of nothing. */
const isLacking = (value: unknown): boolean =>
  value === undefined || value === null || (Array.isArray(value) && value.length === 0)

/**
 * `held`, a list the result holds, with each entry of `others` it does not
 * hold already, once: two entries are one when `sameBy` gives them the
 * same text.
 */
const withEntriesNotHeld = (
  held: readonly unknown[],
  others: readonly unknown[],
  sameBy: (entry: unknown) => string
): readonly unknown[] => {
  const heldTexts = new Set(held.map(sameBy))
  return [
    ...held,
    ...Arr.dedupeWith(
      others.filter((entry) => !heldTexts.has(sameBy(entry))),
      (left, right) => sameBy(left) === sameBy(right)
    ),
  ]
}

/**
 * `fields`, the encoded fields of the resource so far, with what `other`,
 * another record's encoded fields, adds:
 *
 * - a field it lacks, unless it is one of `choiceGroups`' and the result
 *   states another variant of that group already;
 * - for `extension`, each entry whose `url` no entry it holds has;
 * - for any other list, each entry it does not hold already (by structure).
 *
 * A field both state that is no list stays as it is.
 */
const withFieldsOf = (
  choiceGroups: readonly (readonly string[])[],
  fields: Readonly<Record<string, unknown>>,
  other: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  Arr.reduce(
    Object.entries(other).filter(
      ([field, value]) => !FIELDS_NEVER_TAKEN.includes(field) && !isLacking(value)
    ),
    fields,
    (soFar, [field, value]) => {
      const held = soFar[field]
      if (isLacking(held)) {
        const isVariantStated = choiceGroups
          .filter((group) => group.includes(field))
          .some((group) => group.some((variant) => !isLacking(soFar[variant])))
        return isVariantStated ? soFar : { ...soFar, [field]: value }
      }
      if (!Array.isArray(held) || !Array.isArray(value)) return soFar
      return {
        ...soFar,
        [field]: withEntriesNotHeld(
          held,
          value,
          field === 'extension' ? extensionUrlTextOf : canonicalTextOf
        ),
      }
    }
  )

/**
 * {@link synthesizedResourceOf} when what it makes is a resource by
 * `decode`, else `None`. `decode` is `FhirResourceSchema`'s everywhere but
 * in a test of the `None`.
 */
const synthesisDecodedBy =
  (decode: (json: unknown) => Option.Option<FhirResource>) =>
  (startsFrom: FhirResource, others: readonly FhirResource[]): Option.Option<FhirResource> => {
    const choiceGroups = choiceGroupsOf(startsFrom.resourceType)
    return decode(
      Arr.reduce(
        others.filter(({ resourceType }) => resourceType === startsFrom.resourceType),
        encodedFieldsOf(startsFrom),
        (fields, other) => withFieldsOf(choiceGroups, fields, encodedFieldsOf(other))
      )
    )
  }

const synthesisOf = synthesisDecodedBy(Schema.decodeUnknownOption(FhirResourceSchema))

/**
 * One resource made from `startsFrom` and `others`, in that order:
 * `startsFrom` with, from each of `others` in turn,
 *
 * - every top-level field the result lacks. The variants of one choice
 *   element (`deceasedBoolean` and `deceasedDateTime` of `deceased[x]`) are
 *   one field: none is taken once the result states any.
 * - for a list-valued field, every entry the result does not already hold
 *   (equal structure of the encoded value); for `extension`, every entry
 *   whose `url` no extension of the result has.
 *
 * Where two state a single-valued field, a choice element or an extension
 * of one `url` differently, the earlier one stands. `resourceType`, `id`,
 * `meta`, `identifier`, `text`, `contained`, `modifierExtension` and `link`
 * are never taken.
 *
 * @remarks
 * Fields are compared as the resources are written (`FhirResourceSchema`
 * encoded), and the result is decoded again, so it is a resource of
 * `startsFrom`'s type. Should what the fields make not decode, the result
 * is `startsFrom` as it is: nothing is taken, and nothing is thrown.
 *
 * A reference a field taken holds is written with the result, so the
 * record it names is one the result's record names.
 */
const synthesizedResourceOf = (
  startsFrom: FhirResource,
  others: readonly FhirResource[]
): FhirResource => Option.getOrElse(synthesisOf(startsFrom, others), () => startsFrom)

/** What a combination of several incoming records writes for the terminal one, before and after the others' content is taken. */
interface SynthesizedCombination {
  /**
   * What the terminal record writes once the others are combined into it
   * and it has no edit (`resourceEditStartsFrom`): its own resource, or for
   * a record that goes into a server record what that merge writes. An
   * edit equal to it is no edit.
   */
  readonly withoutEdit: FhirResource
  /**
   * The resource to start the reviewer's edit from
   * ({@link synthesizedResourceOf}): the terminal record's edit when it
   * has one, else `withoutEdit`, with what each combined record's resource as
   * reviewed adds, in order.
   */
  readonly synthesized: FhirResource
  /**
   * Whether `synthesized` is the records combined. False when what they
   * make together is no resource: `synthesized` is then what the
   * terminal record's edit starts from alone, nothing taken.
   */
  readonly isCombined: boolean
}

/**
 * The synthesized combination of `recordsToCombine` in `plan`
 * ({@link SynthesizedCombination}), read off the plan once they are combined and
 * the terminal record has no edit, or why they are not combined
 * (`combineIncomingRecords`).
 */
const synthesizedCombinationOf = (
  plan: ImportPlan.Type,
  recordsToCombine: RecordsToCombine
): Either.Either<SynthesizedCombination, CombineRefusal> =>
  Either.gen(function* () {
    const combinedPlan = yield* combineIncomingRecords(plan, {
      ...recordsToCombine,
      editOfTerminal: Option.none(),
    })
    const notInPlan = (): CombineRefusal =>
      CombineRefusal.UndefinedForConstituents({ record: recordsToCombine.terminal })
    const terminal = yield* Either.fromOption(
      ImportPlan.get(plan, recordsToCombine.terminal),
      notInPlan
    )
    const terminalWithoutEdit = yield* Either.fromOption(
      ImportPlan.get(combinedPlan, recordsToCombine.terminal),
      notInPlan
    )
    const possibleMerges = possibleMergesOf(combinedPlan)
    const withoutEdit = resourceEditStartsFrom(possibleMerges, terminalWithoutEdit)
    const startsFrom = Option.getOrElse(RecordReviewed.editIfAny(terminal), () => withoutEdit)
    const synthesis = synthesisOf(
      startsFrom,
      Arr.filterMap(recordsToCombine.otherConstituents, (key) =>
        Option.map(ImportPlan.get(plan, key), RecordReviewed.reviewedResourceOf)
      )
    )
    return {
      withoutEdit,
      synthesized: Option.getOrElse(synthesis, () => startsFrom),
      isCombined: Option.isSome(synthesis),
    }
  })

export { synthesisDecodedBy, synthesizedCombinationOf, synthesizedResourceOf }
export type { SynthesizedCombination }

/**
 * Synthesizing a combined resource: one resource made from those of several
 * incoming records said to be one, for the reviewer to start an edit from.
 *
 * @packageDocumentation
 */
import { hasValue } from '@wildflowerhealthio/fhir-r4/clients'
import {
  ChoiceElementSet,
  HumanName,
  IdentifierAndReference,
  type ReferenceType,
} from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  FhirResourceSchema,
  hasIdentifier,
  identifiersOf,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Either, Equal, Option, pipe, Schema, String as Str } from 'effect'

import {
  ImportPlan,
  IncomingRecord,
  type PlanEntry,
  type RecordKey,
  RecordKeyed,
  RecordKeyIndex,
  RecordReviewed,
} from '../domain/index.ts'
import {
  combineIncomingRecords,
  CombineRefusal,
  type RecordsToCombine,
} from './combine-incoming-records.ts'
import * as CombinedRecords from './combined-records.ts'
import { possibleMergesOf, resourceEditStartsFrom } from './possible-merges.ts'
import { withIdentifiersOf } from './resolve/new-record-writes.ts'

/** The top-level fields of `resource` as it is written, by name. */
const encodedFieldsOf = (resource: FhirResource): Readonly<Record<string, unknown>> =>
  Schema.decodeUnknownSync(Schema.Record({ key: Schema.String, value: Schema.Unknown }))(
    Schema.encodeSync(FhirResourceSchema)(resource)
  )

/**
 * The top-level fields a synthesis never takes from another record, and
 * never says it set aside:
 *
 * - `resourceType`, `id`, `meta`: what says which record a resource is.
 * - `identifier`: the import adds a combined record's identifiers itself.
 * - `text`: the narrative, which describes one record's content.
 */
const FIELDS_NEVER_COMPARED: readonly string[] = [
  'resourceType',
  'id',
  'meta',
  'identifier',
  'text',
]

/**
 * The top-level fields that mean something in their own record only, so a
 * synthesis never takes them from another record, and says it set aside
 * each entry another record states:
 *
 * - `contained`: resources named by a `#id` that means something inside
 *   one record only, so two records' lists cannot be put together.
 * - `modifierExtension`: it changes what the rest of its own record means.
 * - `link`: what a record says of other records of the same person.
 */
const FIELDS_OF_ITS_OWN_RECORD_ONLY: readonly string[] = ['contained', 'modifierExtension', 'link']

/** The top-level fields a synthesis never takes from another record. */
const FIELDS_NEVER_TAKEN: readonly string[] = [
  ...FIELDS_NEVER_COMPARED,
  ...FIELDS_OF_ITS_OWN_RECORD_ONLY,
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
      ([field, value]) => !FIELDS_NEVER_TAKEN.includes(field) && hasValue(value)
    ),
    fields,
    (soFar, [field, value]) => {
      const held = soFar[field]
      if (!hasValue(held)) {
        const isVariantStated = choiceGroups
          .filter((group) => group.includes(field))
          .some((group) => group.some((variant) => hasValue(soFar[variant])))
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

/** What a synthesis makes: the `resource`, and its top-level `fields` as they were put together, which the values set aside are read against. */
interface Synthesis {
  readonly resource: FhirResource
  readonly fields: Readonly<Record<string, unknown>>
}

const HumanNamesSchema = Schema.Array(HumanName.Schema)
const decodeHumanNames = Schema.decodeUnknownOption(HumanNamesSchema, {
  onExcessProperty: 'error',
})
const encodeHumanNames = Schema.encodeSync(HumanNamesSchema)

/**
 * The names `fields` state, when its `name` is a list of `HumanName`s, as a
 * Patient's, Practitioner's, RelatedPerson's and Person's is, each read
 * whole; `None` otherwise (an Organization's `name` is a string).
 */
const humanNamesIn = (
  fields: Readonly<Record<string, unknown>>
): Option.Option<readonly (typeof HumanName.Schema.Type)[]> => decodeHumanNames(fields['name'])

/**
 * `fields` with its names combined, when it states `HumanName`s
 * ({@link humanNamesIn}): each name that another covers left out, its
 * prefixes and suffixes added to the one that covers it, and each word in
 * the most detailed casing they write
 * (`HumanName.combinedNamesOf`). Else `fields` as they are.
 */
const withNamesCombined = (
  fields: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  pipe(
    humanNamesIn(fields),
    Option.map((names) => ({
      ...fields,
      name: encodeHumanNames(HumanName.combinedNamesOf(names)),
    })),
    Option.getOrElse(() => fields)
  )

/**
 * {@link synthesizedResourceOf} when what it makes is a resource by
 * `decode`, else `None`. `decode` is `FhirResourceSchema`'s everywhere but
 * in a test of the `None`.
 */
const synthesisDecodedBy =
  (decode: (json: unknown) => Option.Option<FhirResource>) =>
  (startsFrom: FhirResource, others: readonly FhirResource[]): Option.Option<Synthesis> => {
    const choiceGroups = choiceGroupsOf(startsFrom.resourceType)
    const fields = withNamesCombined(
      Arr.reduce(
        others.filter(({ resourceType }) => resourceType === startsFrom.resourceType),
        encodedFieldsOf(startsFrom),
        (soFar, other) => withFieldsOf(choiceGroups, soFar, encodedFieldsOf(other))
      )
    )
    return Option.map(decode(fields), (resource) => ({ resource, fields }))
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
 * A `name` list of `HumanName`s, the terminal record's own names among them,
 * has each name another covers left out, its prefixes and suffixes added
 * to the one that covers it, and each word in the most detailed casing they
 * write (`HumanName.combinedNamesOf`): "Nadia Okafor" beside "NADIA TOBY
 * OKAFOR" makes "Nadia TOBY Okafor".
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
): FhirResource =>
  synthesisOf(startsFrom, others).pipe(
    Option.map(({ resource }) => resource),
    Option.getOrElse(() => startsFrom)
  )

/**
 * Why a synthesis does not hold a value a constituent states
 * ({@link ValueSetAside}):
 *
 * - `AnotherValueStands`: the synthesized resource states the field
 *   otherwise, as `standing`; the earlier record's value stands.
 * - `AnotherVariantStands`: the field is one variant of a choice element
 *   (`deceasedDateTime` of `deceased[x]`), and the synthesized resource
 *   states another, `standingVariant`, as `standing`.
 * - `ExtensionOfSameUrlStands`: an entry of `extension` whose `url` the
 *   synthesized resource's `standing` extension has, stating otherwise.
 * - `CoveredByAnotherEntry`: an entry of a `name` list that the
 *   synthesized resource's `standing` name covers
 *   (`HumanName.isCoveredBy`): it says no more of who the person is than
 *   that one, its titles and generational suffixes included; that one
 *   stands, with the credentials it lacked, the titles and generational
 *   suffix when it carried none, and the most detailed casing.
 * - `MeaningfulInItsOwnRecordOnly`: an entry of `contained`,
 *   `modifierExtension` or `link`, which are never taken from another
 *   record.
 * - `IdentifierWithoutSystemOrValue`: an identifier of another constituent
 *   that is not qualified (it lacks a `system` or a `value`), which the
 *   combination neither shows nor writes: identifiers are joined by the
 *   `system|value` a search finds them by.
 */
type SetAsideReason = Data.TaggedEnum<{
  AnotherValueStands: { readonly standing: unknown }
  AnotherVariantStands: { readonly standingVariant: string; readonly standing: unknown }
  ExtensionOfSameUrlStands: { readonly standing: unknown }
  CoveredByAnotherEntry: { readonly standing: unknown }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  MeaningfulInItsOwnRecordOnly: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  IdentifierWithoutSystemOrValue: Record<never, never>
}>

const SetAsideReason = Data.taggedEnum<SetAsideReason>()

/**
 * A value one of the constituents states that the synthesized resource
 * does not hold, and why ({@link SetAsideReason}).
 *
 * - `record`: the constituent that states it: the terminal record, or one
 *   of its other constituents. When the terminal record goes into an
 *   existing record, what that merge writes is the terminal record's
 *   statement, so a value of the existing record is attributed to the
 *   terminal record. In a chain of combinations, a value held in an edit of
 *   an intermediate constituent is attributed to that constituent.
 * - `field`: the top-level field as written, `gender`, `deceasedDateTime`,
 *   `name`.
 * - `value`: what the record states there, as FHIR JSON writes it
 *   (`FhirResourceSchema` encoded, without the fields that hold no value);
 *   for a list-valued field, the one entry set aside. A reason's
 *   `standing` is written the same way.
 */
interface ValueSetAside {
  readonly record: RecordKey.Type
  readonly field: string
  readonly value: unknown
  readonly reason: SetAsideReason
}

/**
 * `json`, a value as its schema encodes it, as FHIR JSON writes it: without
 * the fields, at any depth, that hold no value (absent, null or a list of
 * nothing), which FHIR JSON never writes.
 */
const fhirJsonOf = (json: unknown): unknown => {
  if (Array.isArray(json)) return json.map(fhirJsonOf)
  if (typeof json !== 'object' || json === null) return json
  return Object.fromEntries(
    Object.entries(json)
      .filter(([, value]) => hasValue(value))
      .map(([field, value]) => [field, fhirJsonOf(value)])
  )
}

/**
 * A value a constituent states, `asCopied` as the terminal record would hold
 * it ({@link asHeldByTerminal}), which is what is compared, beside `stated`,
 * as its record states it, which is what is shown.
 */
interface StatedValue {
  readonly asCopied: unknown
  readonly stated: unknown
}

/** Each entry of `value`, a list-valued field's, beside its stated form; none when it is no list. */
const entriesOf = ({ asCopied, stated }: StatedValue): readonly StatedValue[] =>
  Array.isArray(asCopied) && Array.isArray(stated)
    ? Arr.zipWith(asCopied, stated, (entryAsCopied: unknown, statedEntry: unknown) => ({
        asCopied: entryAsCopied,
        stated: statedEntry,
      }))
    : []

/** The entries of `entries` that `held`, the list the synthesis holds, has no entry equal to by structure, as copied. */
const entriesNotHeld = (held: unknown, entries: readonly StatedValue[]): readonly StatedValue[] => {
  const heldTexts = new Set(Array.isArray(held) ? held.map(canonicalTextOf) : [])
  return entries.filter(({ asCopied }) => !heldTexts.has(canonicalTextOf(asCopied)))
}

const decodeHumanName = Schema.decodeUnknownOption(HumanName.Schema)
const encodeHumanName = Schema.encodeSync(HumanName.Schema)
const isSameHumanName = Schema.equivalence(HumanName.Schema)

/**
 * The entries of `entries`, a record's names, that none of `heldNames`, the
 * synthesis's, holds, each with the name that covers it. A held name holds
 * an entry when it is that entry with the prefixes, suffixes and casing it
 * took from the names it covers (`HumanName.withDetailOf`), so "JOHN DOE" is
 * not said to be set aside beside "John Doe".
 */
const namesSetAside = (
  heldNames: readonly (typeof HumanName.Schema.Type)[],
  entries: readonly StatedValue[]
): readonly (readonly [unknown, SetAsideReason])[] =>
  Arr.filterMap(entries, (entry) =>
    pipe(
      decodeHumanName(entry.asCopied),
      Option.filter(
        (name) =>
          !heldNames.some((held) => isSameHumanName(HumanName.withDetailOf(name, held), held))
      ),
      Option.flatMap((name) =>
        Arr.findFirst(heldNames, (held) => HumanName.isCoveredBy(name, held))
      ),
      Option.map(
        (standing) =>
          [
            entry.stated,
            SetAsideReason.CoveredByAnotherEntry({
              standing: fhirJsonOf(encodeHumanName(standing)),
            }),
          ] as const
      )
    )
  )

/**
 * What of `value`, which a constituent states in `field`, the
 * synthesis's `fields` do not hold, each with why: none when they hold it.
 * Each is compared as copied, and given as stated.
 */
const fieldValuesSetAside = (
  choiceGroups: readonly (readonly string[])[],
  fields: Readonly<Record<string, unknown>>,
  [field, value]: readonly [string, StatedValue]
): readonly (readonly [unknown, SetAsideReason])[] => {
  const held = fields[field]
  if (FIELDS_OF_ITS_OWN_RECORD_ONLY.includes(field) && Array.isArray(value.asCopied)) {
    return entriesNotHeld(held, entriesOf(value)).map(({ stated }) => [
      stated,
      SetAsideReason.MeaningfulInItsOwnRecordOnly(),
    ])
  }
  if (!hasValue(held)) {
    return choiceGroups
      .filter((group) => group.includes(field))
      .flatMap((group) => group.filter((variant) => hasValue(fields[variant])))
      .map((standingVariant) => [
        value.stated,
        SetAsideReason.AnotherVariantStands({
          standingVariant,
          standing: fhirJsonOf(fields[standingVariant]),
        }),
      ])
  }
  if (field === 'extension' && Array.isArray(held)) {
    return Arr.filterMap(entriesNotHeld(held, entriesOf(value)), (entry) =>
      Option.map(
        Arr.findFirst(
          held,
          (heldEntry) => extensionUrlTextOf(heldEntry) === extensionUrlTextOf(entry.asCopied)
        ),
        (standing) =>
          [
            entry.stated,
            SetAsideReason.ExtensionOfSameUrlStands({ standing: fhirJsonOf(standing) }),
          ] as const
      )
    )
  }
  if (field === 'name' && Array.isArray(value.asCopied)) {
    return Option.match(humanNamesIn(fields), {
      onNone: () => [],
      onSome: (heldNames) => namesSetAside(heldNames, entriesOf(value)),
    })
  }
  if (Array.isArray(held) && Array.isArray(value.asCopied)) return []
  return canonicalTextOf(held) === canonicalTextOf(value.asCopied)
    ? []
    : [[value.stated, SetAsideReason.AnotherValueStands({ standing: fhirJsonOf(held) })]]
}

const decodeIdentifier = Schema.decodeUnknownOption(IdentifierAndReference.IdentifierSchema)

/**
 * A constituent beside the resource it states: its own, or for the terminal
 * record what the synthesis started from. `asCopied` is that resource as the
 * terminal record would hold it ({@link asHeldByTerminal}): what a synthesis
 * takes from, and is compared with. The terminal record's is `stated`.
 */
interface ConstituentStating {
  readonly record: RecordKey.Type
  readonly stated: FhirResource
  readonly asCopied: FhirResource
}

/**
 * `entry`'s resource as reviewed as `terminal`'s record would hold it: each
 * reference that names a record of the import in `entry`'s file, and would
 * not name that one in the terminal record's, with the literal Place wrote
 * that record under beside its `type`, `identifier` and `display`.
 *
 * @remarks
 * Two files can give two doctors one number. So a reference by it copied
 * from one file's record into the other's says whom its own file meant. One
 * its own file leaves unclear stays as it is, and unlinked: the terminal
 * record's file is read only for the very references it holds
 * (`RecordKeyIndex.recordKeyNamedByLogicalReference`), so a copy is not read
 * as that file means it, though the file holds another by the same number.
 * A copy equal to one the terminal record holds, as that record's file
 * reads it ({@link asLinkedByOtherConstituents}), is that one, and the
 * synthesis keeps the terminal record's.
 */
const asHeldByTerminal = (
  plan: ImportPlan.Type,
  terminal: PlanEntry.Type,
  entry: PlanEntry.Type
): FhirResource => {
  const { recordKeyIndex } = plan.recordReferences
  return ResourceReferences.mapReferences(
    RecordReviewed.reviewedResourceOf(entry),
    (heldReference) => {
      const keyMeant = RecordKeyIndex.recordKeyNamedBy(
        recordKeyIndex,
        Option.some(entry),
        heldReference
      )
      const keyRead = RecordKeyIndex.recordKeyNamedBy(
        recordKeyIndex,
        Option.some(terminal),
        heldReference
      )
      return linkedIf(
        plan,
        heldReference,
        Option.filter(keyMeant, () => !Equal.equals(keyMeant, keyRead))
      )
    }
  )
}

/**
 * `heldReference` with the literal Place wrote the record under `key` under,
 * beside its `type`, `identifier` and `display`; as it is when `key` is
 * `None` or names no record of `plan`.
 */
const linkedIf = (
  plan: ImportPlan.Type,
  heldReference: ReferenceType,
  key: Option.Option<RecordKey.Type>
): ReferenceType =>
  key.pipe(
    Option.flatMap((recordKey) => ImportPlan.get(plan, recordKey)),
    Option.map(({ record }) => ({
      ...heldReference,
      reference: IncomingRecord.provisionalLiteralOf(record),
    })),
    Option.getOrElse(() => heldReference)
  )

/** Whether `entry`'s resource as reviewed holds `heldReference` itself (`RecordKeyIndex.isSameReference`). */
const holdsAsReviewed = (entry: PlanEntry.Type, heldReference: ReferenceType): boolean =>
  ResourceReferences.collect(RecordReviewed.reviewedResourceOf(entry)).some(({ reference }) =>
    RecordKeyIndex.isSameReference(reference, heldReference)
  )

/**
 * `startsFrom`, what the terminal record's synthesis starts from, with each
 * reference that names no record of the import as `terminal`'s file reads
 * it linked as the first of `otherConstituents` whose own file says whom
 * that very reference means: one that holds it as reviewed, equal `display`
 * and all, and names a record by it (`RecordKeyIndex.recordKeyNamedBy`).
 * Every other reference stays as it is.
 *
 * @remarks
 * Two records can hold one reference, of which one file says whom it means
 * and the other does not. It is one statement, so whichever record is kept,
 * the synthesis holds it once, linked as the file that says whom it means
 * states it. No reference gains a link no file states.
 */
const asLinkedByOtherConstituents = (
  plan: ImportPlan.Type,
  terminal: PlanEntry.Type,
  otherConstituents: readonly PlanEntry.Type[],
  startsFrom: FhirResource
): FhirResource => {
  const { recordKeyIndex } = plan.recordReferences
  return ResourceReferences.mapReferences(startsFrom, (heldReference) =>
    Option.isSome(
      RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, Option.some(terminal), heldReference)
    )
      ? heldReference
      : linkedIf(
          plan,
          heldReference,
          Arr.findFirst(otherConstituents, (entry) =>
            holdsAsReviewed(entry, heldReference)
              ? RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, Option.some(entry), heldReference)
              : Option.none()
          )
        )
  )
}

/**
 * Each identifier `stated`, another constituent's resource, carries that
 * the write's union drops, not being qualified ({@link ValueSetAside}).
 */
const identifiersSetAside = ({
  record,
  stated,
}: Omit<ConstituentStating, 'asCopied'>): readonly ValueSetAside[] =>
  pipe(
    Option.fromNullable(encodedFieldsOf(stated)['identifier']),
    Option.filter(Array.isArray),
    Option.map((entries: readonly unknown[]) =>
      Arr.filterMap(entries, (entry) =>
        pipe(
          decodeIdentifier(entry),
          Option.filter((identifier) => !IdentifierAndReference.isQualifiedIdentifier(identifier)),
          Option.map((): ValueSetAside => ({
            record,
            field: 'identifier',
            value: fhirJsonOf(entry),
            reason: SetAsideReason.IdentifierWithoutSystemOrValue(),
          }))
        )
      )
    ),
    Option.getOrElse((): readonly ValueSetAside[] => [])
  )

/**
 * Each value `stated`, a constituent's resource, holds that the
 * synthesis's `fields` do not ({@link ValueSetAside}), in the order of its
 * fields, each as `stated` states it, though it is compared as copied; nothing of the fields never compared (`resourceType`, `id`,
 * `meta`, `identifier`, `text`).
 */
const recordValuesSetAside = (
  choiceGroups: readonly (readonly string[])[],
  fields: Readonly<Record<string, unknown>>,
  { record, stated, asCopied }: ConstituentStating
): readonly ValueSetAside[] => {
  const statedFields = encodedFieldsOf(stated)
  return Object.entries(encodedFieldsOf(asCopied))
    .filter(([field, value]) => hasValue(value) && !FIELDS_NEVER_COMPARED.includes(field))
    .flatMap(([field, valueAsCopied]) =>
      fieldValuesSetAside(choiceGroups, fields, [
        field,
        { asCopied: valueAsCopied, stated: statedFields[field] },
      ]).map(([statedValueSetAside, reason]): ValueSetAside => ({
        record,
        field,
        value: fhirJsonOf(statedValueSetAside),
        reason,
      }))
    )
}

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
   * has one, else `withoutEdit`, its references linked as the other
   * constituents' files say whom they mean ({@link asLinkedByOtherConstituents}),
   * with what each combined record's resource as reviewed adds, in order
   * ({@link asHeldByTerminal}). It carries every identifier the combination writes:
   * its own, then those of each record combined with it, straight or through
   * another, in merge order, combined as the write combines them
   * (`NewRecordWrites.withIdentifiersOf`). The edit keeps none of the
   * others' ({@link editOfTerminalFrom}).
   */
  readonly synthesized: FhirResource
  /**
   * The identifiers `synthesized` shows that only the other constituents
   * bring: those it carries beyond what the synthesis started from (the
   * terminal record's edit, else `withoutEdit`). The combination writes
   * them, so an edit holds none of them.
   */
  readonly identifiersAddedByOtherConstituents: readonly IdentifierAndReference.IdentifierType[]
  /**
   * Whether `synthesized` is the records combined. False when what they
   * make together is no resource: `synthesized` is then what the
   * terminal record's edit starts from alone, nothing taken.
   */
  readonly isCombined: boolean
  /**
   * Each value a constituent states that `synthesized` does not
   * hold ({@link ValueSetAside}): first the content values, the terminal
   * record's, then each other constituent's in the order its content is
   * taken, each record's in the order of its fields; then each identifier
   * the write does not add, of every other constituent, those combined
   * into it earlier included, in merge order. A value equal to what stands
   * is not one. When `isCombined` is false the records make no resource
   * together, so the list holds no content value, which does not mean
   * nothing was set aside; the identifiers the write does not add are
   * still listed.
   */
  readonly valuesSetAside: readonly ValueSetAside[]
}

const isSameIdentifier = Schema.equivalence(IdentifierAndReference.IdentifierSchema)

/** The identifiers of `identifiers` equal to none of `among`, in their order. */
const identifiersNotAmong = (
  among: readonly IdentifierAndReference.IdentifierType[],
  identifiers: readonly IdentifierAndReference.IdentifierType[]
): readonly IdentifierAndReference.IdentifierType[] =>
  identifiers.filter((identifier) => !among.some((other) => isSameIdentifier(other, identifier)))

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
    const otherConstituentsInMergeOrder = IncomingRecord.inMergeOrder(
      CombinedRecords.otherConstituentsOf(
        CombinedRecords.groupedByTerminalEntry(combinedPlan),
        recordsToCombine.terminal
      )
    ).map((entry) => ({
      record: RecordKeyed.keyOf(entry),
      stated: RecordReviewed.reviewedResourceOf(entry),
    }))
    const otherConstituentResources = otherConstituentsInMergeOrder.map(({ stated }) => stated)
    const possibleMerges = possibleMergesOf(combinedPlan)
    const withoutEdit = resourceEditStartsFrom(possibleMerges, terminalWithoutEdit)
    const startsFrom = Option.getOrElse(RecordReviewed.editIfAny(terminal), () => withoutEdit)
    const otherConstituentEntries = Arr.filterMap(recordsToCombine.otherConstituents, (record) =>
      ImportPlan.get(plan, record)
    )
    const otherConstituents = otherConstituentEntries.map((entry): ConstituentStating => ({
      record: RecordKeyed.keyOf(entry),
      stated: RecordReviewed.reviewedResourceOf(entry),
      asCopied: asHeldByTerminal(plan, terminal, entry),
    }))
    const startsFromLinked = asLinkedByOtherConstituents(
      plan,
      terminal,
      otherConstituentEntries,
      startsFrom
    )
    const synthesis = synthesisOf(
      startsFromLinked,
      otherConstituents.map(({ asCopied }) => asCopied)
    )
    const choiceGroups = choiceGroupsOf(startsFrom.resourceType)
    const synthesized = withIdentifiersOf(
      synthesis.pipe(
        Option.map(({ resource }) => resource),
        Option.getOrElse(() => startsFrom)
      ),
      otherConstituentResources
    )
    return {
      withoutEdit,
      synthesized,
      identifiersAddedByOtherConstituents: identifiersNotAmong(
        identifiersOf(startsFrom),
        identifiersOf(synthesized)
      ),
      isCombined: Option.isSome(synthesis),
      valuesSetAside: [
        ...synthesis.pipe(
          Option.map(({ fields }) =>
            [
              {
                record: recordsToCombine.terminal,
                stated: startsFrom,
                asCopied: startsFromLinked,
              },
              ...otherConstituents,
            ].flatMap((constituent) => recordValuesSetAside(choiceGroups, fields, constituent))
          ),
          Option.getOrElse((): readonly ValueSetAside[] => [])
        ),
        ...otherConstituentsInMergeOrder.flatMap(identifiersSetAside),
      ],
    }
  })

const isSameResource = Schema.equivalence(FhirResourceSchema)

/**
 * The edit of the terminal record, from `accepted`, the synthesized resource
 * of `synthesizedCombination` as the reviewer accepts it: `accepted` without
 * the identifiers only the other constituents bring
 * (`identifiersAddedByOtherConstituents`); `None` when that is
 * `withoutEdit`, which is no edit.
 *
 * @remarks
 * The edit holds the identifiers of what the synthesis started from (the
 * terminal record's own, a prior edit's, or for a record going into an
 * existing record that merge's) and any the reviewer added, never the other
 * constituents': the combination writes theirs whatever the edit says, so
 * taking a record back out of the combination takes its identifiers with
 * it.
 */
const editOfTerminalFrom = (
  synthesizedCombination: SynthesizedCombination,
  accepted: FhirResource
): Option.Option<FhirResource> => {
  const { withoutEdit, identifiersAddedByOtherConstituents } = synthesizedCombination
  const edit = hasIdentifier(accepted)
    ? {
        ...accepted,
        identifier: identifiersNotAmong(identifiersAddedByOtherConstituents, accepted.identifier),
      }
    : accepted
  return isSameResource(withoutEdit, edit) ? Option.none() : Option.some(edit)
}

export {
  editOfTerminalFrom,
  SetAsideReason,
  synthesisDecodedBy,
  synthesizedCombinationOf,
  synthesizedResourceOf,
}
export type { SynthesizedCombination, ValueSetAside }

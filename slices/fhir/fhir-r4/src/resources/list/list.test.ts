import { AnnotateArrayWithArbitrary } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, Either, FastCheck as fc, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { Code } from '../../data-types/base/code.ts'
import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import {
  Annotation,
  CodeableConcept,
  FhirString,
  IdentifierAndReference,
  Meta,
} from '../../data-types/index.ts'
import * as ListEntry from './list-entry.ts'
import * as List from './list.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts): each property
// generates one field group from the component schema the struct embeds,
// spreads it over a fixed shell, and round-trips the WHOLE List.
// ---------------------------------------------------------------------------

const sampleList: List.Type = {
  resourceType: 'List',
  id: 'list-1',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  status: 'current',
  mode: 'working',
  title: null,
  code: null,
  subject: null,
  encounter: null,
  date: null,
  source: null,
  orderedBy: null,
  note: [],
  entry: [],
  emptyReason: null,
}

const sampleEntry: typeof ListEntry.Schema.Type = {
  id: null,
  extension: [],
  modifierExtension: [],
  flag: null,
  deleted: null,
  date: null,
  item: {
    id: null,
    extension: [],
    reference: 'Endpoint/app-1',
    type: null,
    identifier: null,
    display: null,
  },
}

/** The shell list carrying the single entry `entry`. */
const withEntry = (entry: typeof ListEntry.Schema.Type): List.Type => ({
  ...sampleList,
  entry: [entry],
})

const roundTrip = (resource: List.Type): void => {
  const fhir = Schema.encodeSync(List.Schema)(resource)
  const decoded = Schema.decodeSync(List.Schema)(fhir)
  expect(decoded).toSchemaEqual(List.Schema, resource)
}

const overrideArb = <Fields extends Schema.Struct.Fields>(
  fields: Fields
): fc.Arbitrary<Schema.Schema.Type<Schema.Struct<Fields>>> => Arbitrary.make(Schema.Struct(fields))

describe('FhirR4List', () => {
  test('decodes a minimal wire list, defaulting every absent field', () => {
    // Arrange — only the 1..1 elements; `subject` is 0..1, so a list about no
    // one (a person's own selection) decodes too
    const wire = { resourceType: 'List', id: 'list-1', status: 'current', mode: 'working' }

    // Act
    const decoded = Schema.decodeUnknownSync(List.Schema)(wire)

    // Assert
    expect(decoded).toSchemaEqual(List.Schema, sampleList)
  })

  test('encode-decode round-trip with shell list', () => {
    roundTrip(sampleList)
  })

  test('encode-decode round-trip with a shell entry', () => {
    roundTrip(withEntry(sampleEntry))
  })

  test.each(['status', 'mode'] as const)(
    'rejects a list with no %s — the spec marks it 1..1',
    (field) => {
      const { [field]: _dropped, ...without } = Schema.encodeSync(List.Schema)(sampleList)
      expect(Schema.decodeUnknownEither(List.Schema)(without)._tag).toBe('Left')
    }
  )

  test.each([
    { field: 'status', value: 'active' },
    { field: 'mode', value: 'draft' },
  ])('rejects a $field outside its value set', ({ field, value }) => {
    const wire = Schema.encodeSync(List.Schema)(sampleList)
    expect(Schema.decodeUnknownEither(List.Schema)({ ...wire, [field]: value })._tag).toBe('Left')
  })

  test('rejects an entry with no item — the spec marks it 1..1', () => {
    const wire = Schema.encodeSync(List.Schema)(sampleList)
    expect(
      Schema.decodeUnknownEither(List.Schema)({ ...wire, entry: [{ deleted: false }] })._tag
    ).toBe('Left')
  })

  // A list is ordered: a homescreen's entries, or a ranked problem list, must
  // come back in the order they were written.
  test('property: entries keep their order through encode and decode', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.stringMatching(/^[A-Za-z0-9-]{1,16}$/), { minLength: 2, maxLength: 8 }),
        (ids) => {
          // Arrange
          const references = ids.map((id) => `Endpoint/${id}`)
          const list: List.Type = {
            ...sampleList,
            entry: references.map((reference) => ({
              ...sampleEntry,
              item: { ...sampleEntry.item, reference },
            })),
          }

          // Act
          const wire = Schema.encodeSync(List.Schema)(list)
          const decoded = Schema.decodeSync(List.Schema)(wire)

          // Assert
          expect({
            onTheWire: wire.entry?.map(({ item }) => item.reference),
            decoded: decoded.entry.map(({ item }) => item.reference),
          }).toEqual({ onTheWire: references, decoded: references })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  // `date` and `entry.date` are R4 `dateTime`s, decoded to what the wire
  // said: an instant keeps its offset and a date alone stays one (see the
  // Consumer Gotchas Reference).
  test.each([
    { wire: '2026-09-30T18:00:00-04:00', reEncoded: '2026-09-30T18:00:00.000-04:00' },
    { wire: '2026-09-30', reEncoded: '2026-09-30' },
  ])('date and entry.date $wire re-encode as $reEncoded', ({ wire, reEncoded }) => {
    // Arrange
    const shell = Schema.encodeSync(List.Schema)(sampleList)

    // Act
    const decoded = Schema.decodeUnknownSync(List.Schema)({
      ...shell,
      date: wire,
      entry: [{ date: wire, item: { reference: 'Endpoint/app-1' } }],
    })
    const encoded = Schema.encodeSync(List.Schema)(decoded)

    // Assert
    expect({ date: encoded.date, entryDate: encoded.entry?.[0]?.date }).toEqual({
      date: reEncoded,
      entryDate: reEncoded,
    })
  })

  // The R4 invariants are recorded as unenforced in the Client Capabilities
  // Reference: a list violating each still decodes.
  test.each([
    {
      invariant: 'lst-1, an emptyReason on a list with entries',
      override: {
        emptyReason: { text: 'Nil known' },
        entry: [{ item: { reference: 'Condition/c-1' } }],
      },
    },
    {
      invariant: 'lst-2, a deleted entry outside changes mode',
      override: {
        mode: 'snapshot',
        entry: [{ deleted: true, item: { reference: 'Condition/c-1' } }],
      },
    },
    {
      invariant: 'lst-3, an entry date outside working mode',
      override: {
        mode: 'snapshot',
        entry: [{ date: '2026-09-30T22:00:00Z', item: { reference: 'Condition/c-1' } }],
      },
    },
  ])('still decodes a list violating $invariant', ({ override }) => {
    // Arrange
    const wire = { ...Schema.encodeSync(List.Schema)(sampleList), ...override }

    // Act
    const result = Schema.decodeUnknownEither(List.Schema)(wire)

    // Assert
    expect(Either.isRight(result)).toBe(true)
  })

  test('property: status and mode round-trip', () => {
    fc.assert(
      fc.property(overrideArb({ status: List.StatusSchema, mode: List.ModeSchema }), (override) =>
        roundTrip({ ...sampleList, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: identifier[] round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          identifier: Schema.Array(IdentifierAndReference.IdentifierSchema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleList, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: reference fields round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          subject: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
          encounter: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
          source: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
        }),
        (override) => roundTrip({ ...sampleList, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: CodeableConcept fields round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          code: Schema.NullOr(CodeableConcept.Schema),
          orderedBy: Schema.NullOr(CodeableConcept.Schema),
          emptyReason: Schema.NullOr(CodeableConcept.Schema),
        }),
        (override) => roundTrip({ ...sampleList, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: note round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          note: Schema.Array(Annotation.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
        }),
        (override) => roundTrip({ ...sampleList, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          title: Schema.NullOr(FhirString.Schema),
          date: Schema.NullOr(DateTimeSchema),
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...sampleList, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: entry[] round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          entry: Schema.Array(ListEntry.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 3 })),
        }),
        (override) => roundTrip({ ...sampleList, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  describe('entry', () => {
    test('property: entry fields round-trip', () => {
      fc.assert(
        fc.property(
          overrideArb({
            flag: Schema.NullOr(CodeableConcept.Schema),
            deleted: Schema.NullOr(Schema.Boolean),
            date: Schema.NullOr(DateTimeSchema),
            item: IdentifierAndReference.ReferenceSchema,
          }),
          (override) => roundTrip(withEntry({ ...sampleEntry, ...override }))
        ),
        { numRuns: numRunsFor({ base: 100 }) }
      )
    })
  })
})

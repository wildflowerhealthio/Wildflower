import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference, ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as DecodedResource from './decoded-resource.ts'
import * as ImpliedRecord from './implied-record.ts'

/**
 * Covers the implied record a logical reference and its display call for
 * for each type, that each carries the reference's identifier, its source
 * record id, and the file-set-scoped key its row is reviewed under.
 */

const SYSTEM = 'https://pharmacy.example/practitioner-name'

/** The qualified identifier `{ system, value }`. */
const qualified = (
  system: string,
  value: string
): IdentifierAndReference.QualifiedIdentifierType => {
  const identifier = Schema.decodeUnknownSync(IdentifierAndReference.IdentifierSchema)({
    system,
    value,
  })
  if (!IdentifierAndReference.isQualifiedIdentifier(identifier)) {
    throw new Error('unreachable: the wire has a system and a value')
  }
  return identifier
}

const SMITH = qualified(SYSTEM, 'Dr. A Smith')

describe('ImpliedRecord.tryFromLogicalReference', () => {
  it.each([
    {
      resourceType: 'Patient',
      display: 'DR A SMITH',
      name: { text: 'DR A SMITH', family: null, given: [], prefix: [], suffix: [] },
    },
    {
      resourceType: 'Practitioner',
      display: 'DR A SMITH MD',
      name: {
        text: 'DR A SMITH MD',
        family: 'SMITH',
        given: ['A'],
        prefix: ['DR'],
        suffix: ['MD'],
      },
    },
    {
      resourceType: 'Practitioner',
      display: 'OSEI DR. KWAME',
      name: {
        text: 'OSEI DR. KWAME',
        family: 'OSEI',
        given: ['KWAME'],
        prefix: ['DR.'],
        suffix: [],
      },
    },
    {
      resourceType: 'Practitioner',
      display: 'Dr.',
      name: { text: 'Dr.', family: null, given: [], prefix: [], suffix: [] },
    },
  ] as const)(
    'calls for an implied $resourceType keyed by the identifier, named $name.text with family $name.family',
    ({ resourceType, display, name }) => {
      const implied = ImpliedRecord.tryFromLogicalReference(
        LogicalReference.make(resourceType, SMITH),
        display
      ).pipe(Option.map(Either.getOrThrow))

      expect(
        Option.map(implied, (record) =>
          record.resourceType === 'Patient' || record.resourceType === 'Practitioner'
            ? {
                resourceType: record.resourceType,
                id: record.id,
                identifier: record.identifier.map(({ system, value }) => [system?.href, value]),
                name: record.name.map(({ text, family, given, prefix, suffix }) => ({
                  text,
                  family,
                  given,
                  prefix,
                  suffix,
                })),
              }
            : record
        )
      ).toEqual(
        Option.some({
          resourceType,
          id: null,
          identifier: [[SYSTEM, 'Dr. A Smith']],
          name: [name],
        })
      )
    }
  )

  it.each([
    { name: 'a type whose record needs more than a reference says', resourceType: 'Observation' },
    {
      name: 'a Location, which the pharmacy sources name by a literal reference',
      resourceType: 'Location',
    },
    { name: 'a type fhir-r4 does not model', resourceType: 'ResearchStudy' },
  ] as const)('calls for no implied record for $name', ({ resourceType }) => {
    expect(
      ImpliedRecord.tryFromLogicalReference(LogicalReference.make(resourceType, SMITH), 'Anyone')
    ).toEqual(Option.none())
  })
})

describe('ImpliedRecord.tryFromLogicalReference, over every type a reference calls for an implied record of', () => {
  // Every R4 type, so every type the registry gives a maker is among them.
  const implied = ResourceType.VALUES.flatMap((resourceType) =>
    Option.toArray(
      Option.map(
        ImpliedRecord.tryFromLogicalReference(
          LogicalReference.make(resourceType, SMITH),
          'DR A SMITH'
        ),
        (record) => ({ resourceType, record: Either.getOrThrow(record) })
      )
    )
  )

  it('finds some type a reference calls for an implied record of', () => {
    expect(implied.length).toBeGreaterThan(0)
  })

  // Matching and the references of its file set find an implied record by
  // the identifier of the reference that calls for it, so it has to carry
  // exactly that identifier.
  it.each(implied.map(({ resourceType, record }) => [resourceType, record] as const))(
    'identifies the implied %s by the identifier of the reference that calls for it',
    (resourceType, record) => {
      const identifier = DecodedResource.firstIdentifierOf(record)
      expect(record.resourceType).toBe(resourceType)
      expect(Option.map(identifier, ({ system, value }) => [system.href, value])).toEqual(
        Option.some([SMITH.system.href, SMITH.value])
      )
    }
  )
})

describe('ImpliedRecord.sourceRecordIdOf', () => {
  it('is none for a provider named by a printed name, and the identifier of one named by a source id', () => {
    const byId = qualified('https://pharmacy.example/prescriber-id', 'dr-9')
    expect([
      ImpliedRecord.sourceRecordIdOf(LogicalReference.make('Practitioner', SMITH)),
      ImpliedRecord.sourceRecordIdOf(LogicalReference.make('Practitioner', byId)),
      ImpliedRecord.sourceRecordIdOf(LogicalReference.make('Patient', byId)),
    ]).toEqual([Option.none(), Option.some(byId), Option.some(byId)])
  })
})

describe('ImpliedRecord.fileSetScopedKeyOf', () => {
  it('keys the record by the referencing file-set-scoped key and the logical reference, one per target', () => {
    expect([
      ImpliedRecord.fileSetScopedKeyOf('rx:0', LogicalReference.make('Practitioner', SMITH)),
      ImpliedRecord.fileSetScopedKeyOf('rx:0', LogicalReference.make('Patient', SMITH)),
      ImpliedRecord.fileSetScopedKeyOf('rx:1', LogicalReference.make('Practitioner', SMITH)),
    ]).toEqual([
      `rx:0#placeholder:Practitioner|${SYSTEM}|Dr. A Smith`,
      `rx:0#placeholder:Patient|${SYSTEM}|Dr. A Smith`,
      `rx:1#placeholder:Practitioner|${SYSTEM}|Dr. A Smith`,
    ])
  })
})

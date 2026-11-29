import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { LogicalReference, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Option } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import { detached, NAMES, SOURCE, tyraWire } from '../plan/import-plan.test-helpers.ts'
import { resolvedByFourPasses } from './reference-table.test-helpers.ts'
import * as ReferenceTable from './reference-table.ts'

/**
 * Covers applying a reference table to one resource: each spelling of a
 * record landed on its target, a stub's display, and what a stub leaves;
 * and, over generated tables and resources, that it lands each as the four
 * passes it is made of do one after another.
 */

const SOURCE_URL = 'https://source.example/fhir/Binary/b-1'

const tyraReference = LogicalReference.make(
  'Patient',
  Option.getOrThrow(DetachedResource.keyIdentifierOf(detached(tyraWire('tyra'))))
)

/** The stub of Tyra, by her key identifier, showing `display`. */
const tyraStub = (display: Option.Option<string>): ReferenceTable.Target =>
  ReferenceTable.Stub({
    resourceType: 'Patient',
    keyIdentifier: Option.some(tyraReference.identifier[0]),
    display,
  })

/** A source file naming Tyra by her provisional literal, its attachment by the source's URL, read from `source`. */
const sourceFile = detached({
  resourceType: 'DocumentReference',
  status: 'current',
  meta: { source: 'DocumentReference/stage-file' },
  subject: { reference: 'Patient/stage-tyra' },
  author: [{ reference: 'Binary/stage-binary' }],
  content: [{ attachment: { contentType: 'text/plain', url: SOURCE_URL } }],
})

describe('ReferenceTable.resolve', () => {
  it('should land each spelling of a record with a literal target on its literal', () => {
    // Arrange
    const table = ReferenceTable.make({
      logicalReferences: [],
      provisionalLiterals: [
        {
          provisionalLiteral: 'Patient/stage-tyra',
          target: ReferenceTable.Literal({ literalReference: 'Patient/p-1' }),
        },
        {
          provisionalLiteral: 'DocumentReference/stage-file',
          target: ReferenceTable.Literal({ literalReference: 'DocumentReference/f-1' }),
        },
      ],
      sourceUrls: [
        {
          sourceUrl: new URL(SOURCE_URL),
          target: ReferenceTable.Literal({ literalReference: 'Binary/b-new' }),
        },
      ],
    })

    // Act
    const resolved = ReferenceTable.resolve(table, sourceFile)

    // Assert
    expect(resolved).toMatchObject({
      meta: { source: 'DocumentReference/f-1' },
      subject: { reference: 'Patient/p-1' },
      content: [{ attachment: { url: 'Binary/b-new' } }],
    })
  })

  it('should make a provisional literal a stub by the record’s type and key, by its type and display alone with no key identifier, and leave a source URL and meta.source with a stub target as they are', () => {
    // Arrange
    const keylessStub = (resourceType: 'Binary' | 'DocumentReference'): ReferenceTable.Target =>
      ReferenceTable.Stub({
        resourceType,
        keyIdentifier: Option.none(),
        display: Option.some('Lab report'),
      })
    const table = ReferenceTable.make({
      logicalReferences: [],
      provisionalLiterals: [
        { provisionalLiteral: 'Patient/stage-tyra', target: tyraStub(Option.some('Tyra Ashford')) },
        { provisionalLiteral: 'Binary/stage-binary', target: keylessStub('Binary') },
        {
          provisionalLiteral: 'DocumentReference/stage-file',
          target: keylessStub('DocumentReference'),
        },
      ],
      sourceUrls: [{ sourceUrl: new URL(SOURCE_URL), target: keylessStub('Binary') }],
    })

    // Act
    const resolved = ReferenceTable.resolve(table, sourceFile)

    // Assert
    expect(resolved).toMatchObject({
      meta: { source: 'DocumentReference/stage-file' },
      subject: {
        reference: null,
        type: 'Patient',
        identifier: { value: 'tyra' },
        display: 'Tyra Ashford',
      },
      author: [{ reference: null, type: 'Binary', identifier: null, display: 'Lab report' }],
      content: [{ attachment: { url: SOURCE_URL } }],
    })
  })

  it('should give a logical reference to a stub the stub’s display only when it has none of its own', () => {
    // Arrange
    const table = ReferenceTable.make({
      logicalReferences: [
        {
          logicalReference: tyraReference,
          target: tyraStub(Option.some('Tyra Ashford')),
        },
      ],
      provisionalLiterals: [],
      sourceUrls: [],
    })
    const named = (display: string | null): DetachedResource.Type =>
      detached({
        resourceType: 'Observation',
        status: 'final',
        code: { text: 'A1c' },
        subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' }, display },
      })

    // Act
    const displays = [named(null), named('T. Ashford')].map((resource) =>
      ResourceReferences.collect(ReferenceTable.resolve(table, resource)).map(
        ({ reference }) => reference.display
      )
    )

    // Assert
    expect(displays).toEqual([['Tyra Ashford'], ['T. Ashford']])
  })

  it('should write no display on a stub that has none, by a logical reference or a provisional literal', () => {
    // Arrange
    const noDisplay = tyraStub(Option.none())
    const table = ReferenceTable.make({
      logicalReferences: [{ logicalReference: tyraReference, target: noDisplay }],
      provisionalLiterals: [{ provisionalLiteral: 'Patient/stage-tyra', target: noDisplay }],
      sourceUrls: [],
    })
    const naming = (subject: object): DetachedResource.Type =>
      detached({ resourceType: 'Observation', status: 'final', code: { text: 'A1c' }, subject })

    // Act
    const subjects = [
      naming({ type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } }),
      naming({ reference: 'Patient/stage-tyra' }),
    ].map((resource) =>
      ResourceReferences.collect(ReferenceTable.resolve(table, resource)).map(({ reference }) => ({
        reference: reference.reference,
        display: reference.display,
      }))
    )

    // Assert
    expect(subjects).toEqual([
      [{ reference: null, display: null }],
      [{ reference: null, display: null }],
    ])
  })
})

/** The provisional literals the generated tables and resources spell records by. */
const PROVISIONAL_LITERALS = [
  'Patient/stage-tyra',
  'Practitioner/stage-brown',
  'Binary/stage-binary',
  'DocumentReference/stage-file',
] as const

const OTHER_SOURCE_URL = 'https://source.example/fhir/Binary/b-2'

/** Dr. Brown by his printed name, as a logical reference spells him. */
const brownWire = { type: 'Practitioner', identifier: { system: NAMES, value: 'Dr. Brown' } }

/**
 * Tyra's key identifier, its assigner Dr. Brown by a logical reference, so a
 * stub that fills it in brings a reference the table can land. (By a
 * provisional literal whose stub fills in this identifier again, the
 * references would nest without end.)
 */
const assignedTyraIdentifier = Option.getOrThrow(
  DetachedResource.keyIdentifierOf(
    detached(
      tyraWire('tyra', {
        identifier: [{ system: SOURCE, value: 'tyra', assigner: brownWire }],
      })
    )
  )
)

const brownReference = LogicalReference.make(
  'Practitioner',
  Option.getOrThrow(
    DetachedResource.keyIdentifierOf(
      detached({
        resourceType: 'Practitioner',
        identifier: [{ system: NAMES, value: 'Dr. Brown' }],
      })
    )
  )
)

/** A target a table can give: a literal, among them a source URL, or a stub with or without a key identifier and a display. */
const targetArbitrary: fc.Arbitrary<ReferenceTable.Target> = fc.oneof(
  fc
    .constantFrom(
      'Patient/p-1',
      'Practitioner/pr-1',
      'Binary/b-new',
      'DocumentReference/f-1',
      'DocumentReference/f-2',
      SOURCE_URL
    )
    .map((literalReference) => ReferenceTable.Literal({ literalReference })),
  fc
    .record({
      resourceType: fc.constantFrom('Patient' as const, 'Practitioner' as const),
      keyIdentifier: fc.constantFrom(
        Option.none(),
        Option.some(tyraReference.identifier[0]),
        Option.some(assignedTyraIdentifier)
      ),
      display: fc.constantFrom(Option.none(), Option.some('Tyra Ashford')),
    })
    .map(ReferenceTable.Stub)
)

/**
 * A table over the provisional literals, Tyra's and Dr. Brown's logical
 * references and two source URLs, each spelling given a target or none, a
 * logical reference or a source URL maybe twice.
 */
const tableArbitrary: fc.Arbitrary<ReferenceTable.Type> = fc
  .record({
    provisionalLiterals: fc.array(
      fc.record({
        provisionalLiteral: fc.constantFrom(...PROVISIONAL_LITERALS),
        target: targetArbitrary,
      }),
      { maxLength: 4 }
    ),
    logicalReferences: fc.array(
      fc.record({
        logicalReference: fc.constantFrom(tyraReference, brownReference),
        target: targetArbitrary,
      }),
      { maxLength: 3 }
    ),
    sourceUrls: fc.array(
      fc.record({
        sourceUrl: fc.constantFrom(SOURCE_URL, OTHER_SOURCE_URL).map((url) => new URL(url)),
        target: targetArbitrary,
      }),
      { maxLength: 2 }
    ),
  })
  .map(ReferenceTable.make)

/** A wire reference: by a provisional literal or a source URL, logical, display only, or with an assigned identifier. */
const wireReferenceArbitrary: fc.Arbitrary<object> = fc.oneof(
  fc.record(
    {
      reference: fc.constantFrom(...PROVISIONAL_LITERALS, SOURCE_URL),
      type: fc.constantFrom('Patient', 'Practitioner'),
      display: fc.constantFrom('Shown'),
    },
    { requiredKeys: ['reference'] }
  ),
  fc.record(
    {
      type: fc.constantFrom('Patient', 'Practitioner'),
      identifier: fc.constantFrom(
        { system: SOURCE, value: 'tyra' },
        { system: NAMES, value: 'Dr. Brown' },
        { system: SOURCE, value: 'tyra', assigner: { reference: 'Practitioner/stage-brown' } },
        { system: SOURCE, value: 'tyra', assigner: brownWire }
      ),
      display: fc.constantFrom('Shown'),
    },
    { requiredKeys: ['type', 'identifier'] }
  ),
  fc.constant({ display: 'Only shown' })
)

/** A DocumentReference holding generated references at several depths, attachments by source URL and maybe a `meta.source`. */
const resourceArbitrary: fc.Arbitrary<DetachedResource.Type> = fc
  .record({
    source: fc.option(
      fc.constantFrom('DocumentReference/stage-file', 'DocumentReference/elsewhere'),
      { nil: undefined }
    ),
    subject: fc.option(wireReferenceArbitrary, { nil: undefined }),
    author: fc.array(wireReferenceArbitrary, { maxLength: 4 }),
    related: fc.array(wireReferenceArbitrary, { maxLength: 2 }),
    urls: fc.array(fc.constantFrom(SOURCE_URL, OTHER_SOURCE_URL, 'Binary/stage-binary'), {
      maxLength: 2,
    }),
  })
  .map(({ source, subject, author, related, urls }) =>
    detached({
      resourceType: 'DocumentReference',
      status: 'current',
      ...(source === undefined ? {} : { meta: { source } }),
      ...(subject === undefined ? {} : { subject }),
      author,
      relatesTo: related.map((target) => ({ code: 'appends', target })),
      content: [
        { attachment: { contentType: 'text/plain' } },
        ...urls.map((url) => ({ attachment: { contentType: 'text/plain', url } })),
      ],
    })
  )

/**
 * A few resources the property below resolves again and again, by every
 * table it is handed across all its runs, so what a resource was resolved to
 * before is there to be given back.
 */
const RESOLVED_AGAIN: readonly DetachedResource.Type[] = fc.sample(resourceArbitrary, {
  numRuns: 16,
  seed: 1566,
})

describe('ReferenceTable.resolve, a resource resolved again', () => {
  it('should land the references inside the identifier a stub fills in by the table it is resolved by', () => {
    // Arrange
    const tableLandingBrownOn = (literalReference: string): ReferenceTable.Type =>
      ReferenceTable.make({
        logicalReferences: [
          {
            logicalReference: brownReference,
            target: ReferenceTable.Literal({ literalReference }),
          },
        ],
        provisionalLiterals: [
          {
            provisionalLiteral: 'Patient/stage-tyra',
            target: ReferenceTable.Stub({
              resourceType: 'Patient',
              keyIdentifier: Option.some(assignedTyraIdentifier),
              display: Option.none(),
            }),
          },
        ],
        sourceUrls: [],
      })
    const naming = detached({
      resourceType: 'Observation',
      status: 'final',
      code: { text: 'A1c' },
      subject: { reference: 'Patient/stage-tyra' },
    })
    ReferenceTable.resolve(tableLandingBrownOn('Practitioner/pr-1'), naming)

    // Act
    const resolved = ReferenceTable.resolve(tableLandingBrownOn('Practitioner/pr-2'), naming)

    // Assert
    expect(resolved).toMatchObject({
      subject: { identifier: { assigner: { reference: 'Practitioner/pr-2' } } },
    })
  })
})

describe('ReferenceTable.resolve properties', () => {
  it('should resolve every resource as the four passes one after another do', () => {
    fc.assert(
      fc.property(tableArbitrary, resourceArbitrary, (table, resource) => {
        // Act
        const resolved = ReferenceTable.resolve(table, resource)

        // Assert
        const fromFourPasses = resolvedByFourPasses(table, resource)
        expect({ resolved, json: JSON.stringify(resolved) }).toEqual({
          resolved: fromFourPasses,
          json: JSON.stringify(fromFourPasses),
        })
      }),
      { numRuns: numRunsFor({ base: 500 }) }
    )
  })

  it('should resolve a resource resolved before, by one table after another, as the four passes do', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...RESOLVED_AGAIN),
        fc.array(tableArbitrary, { minLength: 1, maxLength: 4 }),
        (resource, tables) => {
          // Act
          const resolved = tables.map((table) => ReferenceTable.resolve(table, resource))

          // Assert
          const fromFourPasses = tables.map((table) => resolvedByFourPasses(table, resource))
          expect({ resolved, json: JSON.stringify(resolved) }).toEqual({
            resolved: fromFourPasses,
            json: JSON.stringify(fromFourPasses),
          })
        }
      ),
      { numRuns: numRunsFor({ base: 500 }) }
    )
  })

  it('should give back the same resolved object for a resource whose places land as they did, by a table built anew', () => {
    fc.assert(
      fc.property(tableArbitrary, resourceArbitrary, (table, resource) => {
        // Arrange
        const rebuilt = ReferenceTable.make({
          logicalReferences: [],
          provisionalLiterals: [],
          sourceUrls: [],
        })
        const first = ReferenceTable.resolve(table, resource)
        const sameTableAgain = ReferenceTable.resolve(table, resource)

        // Act
        const byEmptyTable = ReferenceTable.resolve(rebuilt, resource)
        const byEmptyTableAgain = ReferenceTable.resolve(rebuilt, resource)

        // Assert
        expect({
          sameTableAgain: sameTableAgain === first,
          byEmptyTableAgain: byEmptyTableAgain === byEmptyTable,
        }).toEqual({ sameTableAgain: true, byEmptyTableAgain: true })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

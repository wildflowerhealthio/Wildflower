import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as LiteralReferenceMap from './literal-reference-map.ts'

/**
 * Covers the literal reference map: the literal reference a logical reference
 * resolves to, matched on type, system and value alone, and
 * nothing for an identifier given two different literal references.
 */

/** The qualified identifier `wire` decodes to. */
const qualified = (
  wire: typeof IdentifierAndReference.IdentifierSchema.Encoded
): IdentifierAndReference.QualifiedIdentifierType => {
  const identifier = Schema.decodeUnknownSync(IdentifierAndReference.IdentifierSchema)(wire)
  if (!IdentifierAndReference.isQualifiedIdentifier(identifier)) {
    throw new Error('unreachable: the wire has a system and a value')
  }
  return identifier
}

const SYSTEM = 'https://portal.example/patient-id'

const PATIENT_KEY = qualified({ system: SYSTEM, value: 'pat-7' })

/** The map with one entry: the Patient keyed by {@link PATIENT_KEY} resolves to `Patient/stored-7`. */
const patientMap = (): LiteralReferenceMap.Type =>
  LiteralReferenceMap.of(
    [
      {
        logicalReference: LogicalReference.make('Patient', PATIENT_KEY),
        literalReference: 'Patient/stored-7',
      },
    ],
    []
  )

describe('LiteralReferenceMap.literalReferenceFor', () => {
  it('resolves a type and identifier the map holds to its literal reference', () => {
    expect(
      LiteralReferenceMap.literalReferenceFor(
        patientMap(),
        LogicalReference.make('Patient', PATIENT_KEY)
      )
    ).toEqual(Option.some('Patient/stored-7'))
  })

  it('resolves nothing for another type, system or value', () => {
    const literalReferenceMap = patientMap()
    expect([
      LiteralReferenceMap.literalReferenceFor(
        literalReferenceMap,
        LogicalReference.make('Practitioner', PATIENT_KEY)
      ),
      LiteralReferenceMap.literalReferenceFor(
        literalReferenceMap,
        LogicalReference.make(
          'Patient',
          qualified({ system: 'https://other.example/patient-id', value: 'pat-7' })
        )
      ),
      LiteralReferenceMap.literalReferenceFor(
        literalReferenceMap,
        LogicalReference.make('Patient', qualified({ system: SYSTEM, value: 'pat-8' }))
      ),
    ]).toEqual([Option.none(), Option.none(), Option.none()])
  })

  // As a FHIR conditional reference that matches several records: which one
  // is meant cannot be told, so the reference stays logical.
  it('resolves nothing for an identifier given two different literal references', () => {
    const literalReferenceMap = LiteralReferenceMap.of(
      [
        {
          logicalReference: LogicalReference.make('Patient', PATIENT_KEY),
          literalReference: 'Patient/stored-7',
        },
        {
          logicalReference: LogicalReference.make('Patient', PATIENT_KEY),
          literalReference: 'Patient/stored-8',
        },
      ],
      []
    )
    expect(
      LiteralReferenceMap.literalReferenceFor(
        literalReferenceMap,
        LogicalReference.make('Patient', PATIENT_KEY)
      )
    ).toEqual(Option.none())
  })

  it('resolves an identifier given the same literal reference twice', () => {
    const literalReferenceMap = LiteralReferenceMap.of(
      [
        {
          logicalReference: LogicalReference.make('Patient', PATIENT_KEY),
          literalReference: 'Patient/stored-7',
        },
        {
          logicalReference: LogicalReference.make('Patient', PATIENT_KEY),
          literalReference: 'Patient/stored-7',
        },
      ],
      []
    )
    expect(
      LiteralReferenceMap.literalReferenceFor(
        literalReferenceMap,
        LogicalReference.make('Patient', PATIENT_KEY)
      )
    ).toEqual(Option.some('Patient/stored-7'))
  })

  // A system may carry the character a naive `<Type>|<system>|<value>` join
  // would split on: `https://a.example/x|y` and `y|z` would spell alike.
  it('tells apart identifiers that only a separator inside a system or value would join', () => {
    const joinedAtSystem = qualified({ system: 'https://a.example/x|y', value: 'z' })
    const joinedAtValue = qualified({ system: 'https://a.example/x', value: 'y|z' })
    const literalReferenceMap = LiteralReferenceMap.of(
      [
        {
          logicalReference: LogicalReference.make('Patient', joinedAtSystem),
          literalReference: 'Patient/stored-7',
        },
      ],
      []
    )
    expect([
      LiteralReferenceMap.literalReferenceFor(
        literalReferenceMap,
        LogicalReference.make('Patient', joinedAtSystem)
      ),
      LiteralReferenceMap.literalReferenceFor(
        literalReferenceMap,
        LogicalReference.make('Patient', joinedAtValue)
      ),
    ]).toEqual([Option.some('Patient/stored-7'), Option.none()])
  })

  // A reference's identifier names its target by system and value; the rest
  // describes the identifier, and a reference rarely repeats it.
  it("matches on system and value alone, whatever the identifier's other fields say", () => {
    const describedKey = qualified({
      system: SYSTEM,
      value: 'pat-7',
      use: 'official',
      type: { text: 'Patient portal id' },
      period: { start: '2020-01-01' },
    })
    expect([
      LiteralReferenceMap.literalReferenceFor(
        patientMap(),
        LogicalReference.make('Patient', describedKey)
      ),
      LiteralReferenceMap.literalReferenceFor(
        LiteralReferenceMap.of(
          [
            {
              logicalReference: LogicalReference.make('Patient', describedKey),
              literalReference: 'Patient/stored-7',
            },
          ],
          []
        ),
        LogicalReference.make('Patient', PATIENT_KEY)
      ),
    ]).toEqual([Option.some('Patient/stored-7'), Option.some('Patient/stored-7')])
  })
})

describe('LiteralReferenceMap.literalReferenceIfResolved', () => {
  const decodeReference = Schema.decodeUnknownSync(IdentifierAndReference.ReferenceSchema)

  const resolved = (
    literalReferenceMap: LiteralReferenceMap.Type,
    wire: unknown
  ): Option.Option<string> =>
    LiteralReferenceMap.literalReferenceIfResolved(literalReferenceMap, decodeReference(wire))

  it('resolves a logical reference by an R4 type and an identifier the map holds', () => {
    expect(
      resolved(patientMap(), { type: 'Patient', identifier: { system: SYSTEM, value: 'pat-7' } })
    ).toEqual(Option.some('Patient/stored-7'))
  })

  it.each([
    {
      name: 'one that already has a literal',
      wire: {
        reference: 'Patient/other',
        type: 'Patient',
        identifier: { system: SYSTEM, value: 'pat-7' },
      },
    },
    { name: 'one that states no type', wire: { identifier: { system: SYSTEM, value: 'pat-7' } } },
    {
      name: 'one whose type is not an R4 resource type',
      wire: { type: 'Pet', identifier: { system: SYSTEM, value: 'pat-7' } },
    },
    {
      name: 'an identifier with no system',
      wire: { type: 'Patient', identifier: { value: 'pat-7' } },
    },
    {
      name: 'an identifier the map does not hold',
      wire: { type: 'Patient', identifier: { system: SYSTEM, value: 'pat-8' } },
    },
  ])('resolves nothing for $name', ({ wire }) => {
    expect(resolved(patientMap(), wire)).toEqual(Option.none())
  })

  it('resolves nothing for an identifier given two different literal references', () => {
    const literalReferenceMap = LiteralReferenceMap.of(
      [
        {
          logicalReference: LogicalReference.make('Patient', PATIENT_KEY),
          literalReference: 'Patient/stored-7',
        },
        {
          logicalReference: LogicalReference.make('Patient', PATIENT_KEY),
          literalReference: 'Patient/stored-8',
        },
      ],
      []
    )
    expect(
      resolved(literalReferenceMap, {
        type: 'Patient',
        identifier: { system: SYSTEM, value: 'pat-7' },
      })
    ).toEqual(Option.none())
  })
})

describe('LiteralReferenceMap.holds', () => {
  it('holds a type and identifier given once, or given two different literal references', () => {
    const ambiguous = LiteralReferenceMap.of(
      [
        {
          logicalReference: LogicalReference.make('Patient', PATIENT_KEY),
          literalReference: 'Patient/stored-7',
        },
        {
          logicalReference: LogicalReference.make('Patient', PATIENT_KEY),
          literalReference: 'Patient/stored-8',
        },
      ],
      []
    )

    expect([
      LiteralReferenceMap.holds(patientMap(), LogicalReference.make('Patient', PATIENT_KEY)),
      LiteralReferenceMap.holds(ambiguous, LogicalReference.make('Patient', PATIENT_KEY)),
    ]).toEqual([true, true])
  })

  it('holds nothing for another type or value', () => {
    expect([
      LiteralReferenceMap.holds(patientMap(), LogicalReference.make('Practitioner', PATIENT_KEY)),
      LiteralReferenceMap.holds(
        patientMap(),
        LogicalReference.make('Patient', qualified({ system: SYSTEM, value: 'pat-8' }))
      ),
    ]).toEqual([false, false])
  })
})

describe('LiteralReferenceMap.literalReferenceForSourceUrl', () => {
  const BINARY_URL = 'https://fhir.example/R4/Binary/bin-1'

  /** The map with one source URL entry: {@link BINARY_URL} resolves to `Binary/stored-1`. */
  const binaryMap = (): LiteralReferenceMap.Type =>
    LiteralReferenceMap.of(
      [],
      [{ sourceUrl: new URL(BINARY_URL), literalReference: 'Binary/stored-1' }]
    )

  it.each([
    BINARY_URL,
    'https://FHIR.example/R4/Binary/bin-1',
    'https://fhir.example:443/R4/Binary/bin-1',
  ])('resolves %s, a spelling of a source URL the map holds', (url) => {
    expect(LiteralReferenceMap.literalReferenceForSourceUrl(binaryMap(), url)).toEqual(
      Option.some('Binary/stored-1')
    )
  })

  it.each(['Binary/bin-1', 'https://fhir.example/R4/Binary/bin-2', 'not a url'])(
    'resolves nothing for %s',
    (url) => {
      expect(LiteralReferenceMap.literalReferenceForSourceUrl(binaryMap(), url)).toEqual(
        Option.none()
      )
    }
  )

  it('resolves nothing for a source URL given two different literal references', () => {
    const literalReferenceMap = LiteralReferenceMap.of(
      [],
      [
        { sourceUrl: new URL(BINARY_URL), literalReference: 'Binary/stored-1' },
        { sourceUrl: new URL(BINARY_URL), literalReference: 'Binary/stored-2' },
      ]
    )
    expect(
      LiteralReferenceMap.literalReferenceForSourceUrl(literalReferenceMap, BINARY_URL)
    ).toEqual(Option.none())
  })

  it('resolves a literal reference spelling the source URL, and leaves a logical one to the identifiers', () => {
    const decodeReference = Schema.decodeUnknownSync(IdentifierAndReference.ReferenceSchema)
    expect([
      LiteralReferenceMap.literalReferenceIfResolved(
        binaryMap(),
        decodeReference({ reference: BINARY_URL })
      ),
      LiteralReferenceMap.literalReferenceIfResolved(
        binaryMap(),
        decodeReference({ type: 'Patient', identifier: { system: SYSTEM, value: 'pat-7' } })
      ),
    ]).toEqual([Option.some('Binary/stored-1'), Option.none()])
  })
})

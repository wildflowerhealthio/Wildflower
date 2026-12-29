import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as LogicalReferenceMap from './logical-reference-map.ts'

const SYSTEM = new URL('https://source.example/names')

/** The logical reference to the `resourceType` record numbered `value`. */
const referenceTo = (
  resourceType: 'Patient' | 'Practitioner',
  value: string
): LogicalReference.Type =>
  Option.getOrThrow(
    LogicalReference.tryFromIdentifier(
      resourceType,
      IdentifierAndReference.makeIdentifier(SYSTEM, value)
    )
  )

describe('LogicalReferenceMap', () => {
  const tyra = referenceTo('Patient', 'tyra')
  const drBrown = referenceTo('Practitioner', 'brown')
  const literalsFound = LogicalReferenceMap.fromEntries([
    [tyra, ['p-7', 'p-8']],
    [drBrown, []],
  ])

  it('should give the value held under a logical reference, by what the reference names, and none for one it holds nothing under', () => {
    expect({
      held: LogicalReferenceMap.get(literalsFound, referenceTo('Patient', 'tyra')),
      heldWithNothingFound: LogicalReferenceMap.get(literalsFound, drBrown),
      sameNumberOfAnotherType: LogicalReferenceMap.get(
        literalsFound,
        referenceTo('Practitioner', 'tyra')
      ),
    }).toEqual({
      held: Option.some(['p-7', 'p-8']),
      heldWithNothingFound: Option.some([]),
      sameNumberOfAnotherType: Option.none(),
    })
  })

  it('should map each value, under the same logical reference', () => {
    // Act
    const counted = LogicalReferenceMap.map(
      literalsFound,
      (found, { resourceType }) => `${found.length} of ${resourceType}`
    )

    // Assert
    expect(new Set(LogicalReferenceMap.entries(counted))).toEqual(
      new Set([
        [tyra, '2 of Patient'],
        [drBrown, '0 of Practitioner'],
      ])
    )
  })
})

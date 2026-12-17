import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as LiteralReference from './literal-reference.ts'
import * as ResourceType from './resource-type.ts'

/**
 * Covers the literal reference: the base, type, id and version R4's grammar
 * reads off a relative, absolute or versioned literal, and none off anything
 * else.
 */

/** An id or a version as R4 allows them: 1 to 64 of `A-Z a-z 0-9 - .`. */
const idArbitrary = fc.stringMatching(/^[A-Za-z0-9\-.]{1,64}$/u)

describe('LiteralReference.parse', () => {
  it('reads the base, type, id and version of every literal R4 spells, relative or absolute, versioned or not', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ResourceType.VALUES),
        idArbitrary,
        fc.option(idArbitrary, { nil: undefined }),
        fc.constantFrom('', 'https://fhir.example/r4/', 'http://localhost:8080/fhir/'),
        (resourceType, id, version, base) => {
          const versionPart = version === undefined ? '' : `/_history/${version}`

          expect(LiteralReference.parse(`${base}${resourceType}/${id}${versionPart}`)).toEqual(
            Option.some({
              base: base === '' ? Option.none() : Option.some(base),
              resourceType,
              id,
              version: Option.fromNullable(version),
            })
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('keeps apart an absolute literal and the relative one it shares a type and id with', () => {
    expect(LiteralReference.parse('https://other.example/fhir/Patient/1')).not.toEqual(
      LiteralReference.parse('Patient/1')
    )
  })

  it('is none for a literal that names no R4 resource', () => {
    expect(
      [
        '#contained-1',
        'urn:uuid:9b7c3e3a-0f5e-4f3e-9c1e-1f3d6c7a8b9c',
        'Patient?identifier=123',
        'https://files.example/scans/report',
        'PrescriptionOrder/123',
        `Patient/${'a'.repeat(65)}`,
        'Patient/123/_history/',
        'Patient',
      ].map(LiteralReference.parse)
    ).toEqual(Array.from({ length: 8 }, () => Option.none()))
  })
})

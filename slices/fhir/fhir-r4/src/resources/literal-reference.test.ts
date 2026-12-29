import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as LiteralReference from './literal-reference.ts'
import * as ResourceType from './resource-type.ts'

/**
 * Covers the literal reference: the base, type, id and version R4's grammar
 * reads off a relative, absolute or versioned literal, whatever host and
 * path its base has, and none off anything else, a base with no host or a
 * character R4's grammar does not allow in one included.
 */

/** An id or a version as R4 allows them: 1 to 64 of `A-Z a-z 0-9 - .`. */
const idArbitrary = fc.stringMatching(/^[A-Za-z0-9\-.]{1,64}$/u)

/** A host, its port optional, as a base can name one. */
const hostArbitrary = fc
  .tuple(
    fc.stringMatching(/^[a-z0-9][a-z0-9\-.]{0,20}$/u),
    fc.option(fc.integer({ min: 1, max: 65_535 }), { nil: undefined })
  )
  .map(([name, port]) => (port === undefined ? name : `${name}:${port}`))

/** A path segment of a base as R4's grammar allows one: 1 to 12 of `A-Z a-z 0-9 - . : % $`. */
const baseSegmentArbitrary = fc.stringMatching(/^[A-Za-z0-9\-.:%$]{1,12}$/u)

/** An absolute base: `http` or `https`, a host, then none to three path segments, ending in `/`. */
const absoluteBaseArbitrary = fc
  .tuple(
    fc.constantFrom('http', 'https'),
    hostArbitrary,
    fc.array(baseSegmentArbitrary, { maxLength: 3 })
  )
  .map(
    ([scheme, host, segments]) =>
      `${scheme}://${host}/${segments.map((segment) => `${segment}/`).join('')}`
  )

describe('LiteralReference.parse', () => {
  it('reads the base, type, id and version of every literal R4 spells, relative or absolute, versioned or not', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ResourceType.VALUES),
        idArbitrary,
        fc.option(idArbitrary, { nil: undefined }),
        fc.option(absoluteBaseArbitrary, { nil: '' }),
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

  it('reads the base of an absolute literal with no path, a deep path, a path segment that spells a type, an empty segment, or a version', () => {
    expect(
      [
        'https://fhir.example/Patient/1',
        'https://h/a/b/c/Patient/1',
        'https://h/Observation/Patient/1',
        'https://h//Patient/1',
        'https://h/Patient/abc/_history/v2',
      ].map(LiteralReference.parse)
    ).toEqual([
      Option.some({
        base: Option.some('https://fhir.example/'),
        resourceType: 'Patient',
        id: '1',
        version: Option.none(),
      }),
      Option.some({
        base: Option.some('https://h/a/b/c/'),
        resourceType: 'Patient',
        id: '1',
        version: Option.none(),
      }),
      Option.some({
        base: Option.some('https://h/Observation/'),
        resourceType: 'Patient',
        id: '1',
        version: Option.none(),
      }),
      Option.some({
        base: Option.some('https://h//'),
        resourceType: 'Patient',
        id: '1',
        version: Option.none(),
      }),
      Option.some({
        base: Option.some('https://h/'),
        resourceType: 'Patient',
        id: 'abc',
        version: Option.some('v2'),
      }),
    ])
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
        'https:///Patient/1',
        'https://h/fhir_r4/Patient/1',
        'https://user@h/Patient/1',
      ].map(LiteralReference.parse)
    ).toEqual(Array.from({ length: 11 }, () => Option.none()))
  })
})

describe('LiteralReference.nameSameResource', () => {
  it.each([
    {
      pair: 'the same relative literal',
      first: 'Patient/p-1',
      second: 'Patient/p-1',
      expected: true,
    },
    {
      pair: 'one resource, a version pinned on one alone',
      first: 'Patient/p-1',
      second: 'Patient/p-1/_history/2',
      expected: true,
    },
    {
      pair: 'one resource at two versions',
      first: 'Patient/p-1/_history/1',
      second: 'Patient/p-1/_history/2',
      expected: true,
    },
    { pair: 'two ids', first: 'Patient/p-1', second: 'Patient/p-2', expected: false },
    { pair: 'two types under one id', first: 'Patient/p-1', second: 'Group/p-1', expected: false },
    {
      pair: 'one absolute literal twice',
      first: 'https://fhir.example/r4/Patient/p-1',
      second: 'https://fhir.example/r4/Patient/p-1/_history/3',
      expected: true,
    },
    {
      pair: 'one id on two servers',
      first: 'https://fhir.example/r4/Patient/p-1',
      second: 'https://elsewhere.example/Patient/p-1',
      expected: false,
    },
    {
      pair: 'a relative literal and an absolute one',
      first: 'Patient/p-1',
      second: 'https://fhir.example/r4/Patient/p-1',
      expected: false,
    },
    {
      pair: 'one literal the grammar does not read, twice',
      first: 'urn:uuid:0c3a',
      second: 'urn:uuid:0c3a',
      expected: true,
    },
    {
      pair: 'two literals the grammar does not read',
      first: 'urn:uuid:0c3a',
      second: 'urn:uuid:9f1b',
      expected: false,
    },
  ])('should give $expected for $pair', ({ first, second, expected }) => {
    expect(LiteralReference.nameSameResource(first, second)).toBe(expected)
  })

  it('should not depend on which literal is given first', () => {
    fc.assert(
      fc.property(literalArbitrary, literalArbitrary, (first, second) => {
        expect(LiteralReference.nameSameResource(first, second)).toBe(
          LiteralReference.nameSameResource(second, first)
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

/** A literal over a few bases, types, ids and versions, and a few the grammar does not read. */
const literalArbitrary = fc.oneof(
  fc
    .record({
      base: fc.constantFrom('', 'https://fhir.example/r4/', 'https://elsewhere.example/'),
      resourceType: fc.constantFrom('Patient', 'Group'),
      id: fc.constantFrom('p-1', 'p-2'),
      version: fc.constantFrom('', '/_history/1', '/_history/2'),
    })
    .map(({ base, resourceType, id, version }) => `${base}${resourceType}/${id}${version}`),
  fc.constantFrom('urn:uuid:0c3a', '#contained', 'Patient?name=x')
)

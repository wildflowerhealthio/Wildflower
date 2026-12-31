import { HttpClient, HttpClientRequest, HttpClientResponse } from '@effect/platform'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array, Effect, Either, FastCheck as fc, Layer, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { IdentifierAndReference } from '../data-types/index.ts'
import { FhirResourceSchema, literalReferenceOf, LogicalReference } from '../resources/index.ts'
import {
  FhirR4ResourcesHttpApiClient,
  gradeCandidatesByIdentifier,
  MatchQuery,
  PatientOfQuery,
  ResourceMatch,
} from './index.ts'
import { OR_VALUES_PER_SEARCH } from './search-by-type.ts'

const RUNS = numRunsFor({ base: 50 })

const CERTAIN_ONLY: ResourceMatch.Options = { onlyCertainMatches: true }
const EVERY_GRADE: ResourceMatch.Options = { onlyCertainMatches: false }

describe('ResourceMatch.search: the identifier stage', () => {
  it('should search each type once, every identifier of every query of it, and nothing for a type with none', async () => {
    // Arrange
    const queries = [
      queryOf(patientWire({ identifier: [SHOPPERS_1, REXALL_9] })),
      MatchQuery.fromLogicalReference(logicalReference('Patient', SHOPPERS_2)),
      queryOf(patientWire({ name: [{ family: 'Keyless' }] })),
      MatchQuery.fromLogicalReference(logicalReference('Practitioner', LICENCE_7)),
      queryOf(practitionerWire({ identifier: [LICENCE_7] })),
      MatchQuery.fromLogicalReference(logicalReference('Binary', SHOPPERS_1)),
    ]
    const server = inMemoryServer([
      patientWire({ id: 'p-1', identifier: [SHOPPERS_1] }),
      patientWire({ id: 'p-2', identifier: [SHOPPERS_2] }),
      practitionerWire({ id: 'd-7', identifier: [LICENCE_7] }),
    ])

    // Act
    const { requests, result } = await runWith(ResourceMatch.search(queries, CERTAIN_ONLY), server)

    // Assert
    // The searches of different types run concurrently, so their order is not pinned.
    expect(requests).toHaveLength(2)
    expect(requests).toEqual(
      expect.arrayContaining([
        {
          url: '/Patient/_search',
          form: {
            identifier:
              'https://shoppers.example/customer|1,https://rexall.example/uid|9,https://shoppers.example/customer|2',
            _count: '1000',
          },
        },
        {
          url: '/Practitioner/_search',
          form: { identifier: 'https://cpso.example/licence|7', _count: '1000' },
        },
      ])
    )
    expect(Array.zipWith(queries, result, foundRefs)).toEqual([
      ['Patient/p-1 certain exact'],
      ['Patient/p-2 certain exact'],
      [],
      ['Practitioner/d-7 certain exact'],
      ['Practitioner/d-7 certain exact'],
      [],
    ])
  })

  it('should send nothing for no query with an identifier', async () => {
    const query = queryOf(patientWire({}))
    const { requests, result } = await runWith(
      ResourceMatch.search([query], CERTAIN_ONLY),
      inMemoryServer([])
    )

    expect({ requests, result: Array.zipWith([query], result, foundRefs) }).toEqual({
      requests: [],
      result: [[]],
    })
  })

  it('should give a hit to every query whose identifier it carries, and one carrying none to nobody', async () => {
    // Arrange: the server answers with a hit no query named, too
    const queries = [
      MatchQuery.fromLogicalReference(logicalReference('Patient', SHOPPERS_1)),
      MatchQuery.fromLogicalReference(logicalReference('Patient', REXALL_9)),
    ]
    const shared = patientWire({ id: 'shared', identifier: [SHOPPERS_1, REXALL_9] })
    const unrelated = patientWire({ id: 'unrelated', identifier: [SHOPPERS_2] })

    // Act
    const { result } = await runWith(ResourceMatch.search(queries, CERTAIN_ONLY), () =>
      searchset([shared, unrelated])
    )

    // Assert
    expect(Array.zipWith(queries, result, foundRefs)).toEqual([
      ['Patient/shared certain exact'],
      ['Patient/shared certain exact'],
    ])
  })

  it('should grade each exact match of a query whose identifiers name several stored resources possible when no name says which', async () => {
    // Arrange
    const query = queryOf(patientWire({ identifier: [SHOPPERS_1, SHOPPERS_2] }))
    const server = inMemoryServer([
      patientWire({ id: 'p-1', identifier: [SHOPPERS_1] }),
      patientWire({ id: 'p-2', identifier: [SHOPPERS_2] }),
    ])

    // Act
    const { requests, result } = await runWith(ResourceMatch.search([query], EVERY_GRADE), server)

    // Assert: still found by identifier, so no name stage
    expect({
      found: Array.zipWith([query], result, foundRefs),
      urls: requests.map(({ url }) => url),
    }).toEqual({
      found: [['Patient/p-1 possible exact', 'Patient/p-2 possible exact']],
      urls: ['/Patient/_search'],
    })
  })
})

describe('ResourceMatch.search: the name stage', () => {
  it('should search each person type once, by the queries nothing was found for by identifier', async () => {
    // Arrange
    const queries = [
      queryOf(patientWire({ identifier: [SHOPPERS_1], name: [ANN_BROWN], birthDate: BORN })),
      queryOf(patientWire({ name: [ANN_BROWN], birthDate: BORN })),
      queryOf(patientWire({ name: [{ family: 'BROWN', given: ['Beth'] }], birthDate: BORN })),
      queryOf(patientWire({ name: [ANN_BROWN] })),
      queryOf(practitionerWire({ name: [{ text: 'DR J BROWN' }] })),
      queryOf(practitionerWire({ name: [{ family: 'Brown', given: ['Jonathan'] }] })),
    ]
    // Arrange: a stored practitioner named only as text, which HFS does not find by family
    const server = inMemoryServer([
      patientWire({ id: 'p-1', identifier: [SHOPPERS_1], name: [ANN_BROWN], birthDate: BORN }),
      patientWire({ id: 'p-ann', name: [ANN_BROWN], birthDate: BORN }),
      patientWire({
        id: 'p-browning',
        name: [{ family: 'Browning', given: ['Ann'] }],
        birthDate: BORN,
      }),
      patientWire({ id: 'p-older', name: [ANN_BROWN], birthDate: '1950-01-01' }),
      patientWire({ id: 'p-zoe', name: [{ family: 'Smith', given: ['Zoe'] }], birthDate: BORN }),
      practitionerWire({ id: 'd-jon', name: [{ family: 'Brown', given: ['Jonathan'] }] }),
      practitionerWire({ id: 'd-text', name: [{ text: 'Jonathan Brown' }] }),
      practitionerWire({ id: 'd-smith', name: [{ family: 'Smith', given: ['Jonathan'] }] }),
    ])

    // Act
    const { requests, result } = await runWith(ResourceMatch.search(queries, EVERY_GRADE), server)

    // Assert
    const [identifierSearch, ...nameSearches] = requests
    expect(identifierSearch).toEqual({
      url: '/Patient/_search',
      form: { identifier: 'https://shoppers.example/customer|1', _count: '1000' },
    })
    // The searches of different types run concurrently, so their order is not pinned.
    expect(nameSearches).toHaveLength(3)
    expect(nameSearches).toEqual(
      expect.arrayContaining([
        { url: '/Patient/_search', form: { birthdate: BORN, _count: '1000' } },
        { url: '/Patient/_search', form: { name: 'brown', _count: '1000' } },
        { url: '/Practitioner/_search', form: { name: 'brown', _count: '1000' } },
      ])
    )
    expect(Array.zipWith(queries, result, foundRefs)).toEqual([
      ['Patient/p-1 certain exact'],
      [
        'Patient/p-1 probable fuzzy',
        'Patient/p-ann probable fuzzy',
        'Patient/p-browning possible fuzzy',
      ],
      ['Patient/p-1 possible fuzzy', 'Patient/p-ann possible fuzzy'],
      // Ann Brown who states no birth date: possibly any of that name
      [
        'Patient/p-1 possible fuzzy',
        'Patient/p-ann possible fuzzy',
        'Patient/p-older possible fuzzy',
      ],
      ['Practitioner/d-jon possible fuzzy'],
      ['Practitioner/d-jon probable fuzzy'],
    ])
  })

  it('should read every page of a search', async () => {
    // Arrange: one resource a page, the match on the last
    const query = queryOf(patientWire({ name: [ANN_BROWN], birthDate: BORN }))
    const server = inMemoryServer(
      [
        patientWire({ id: 'p-0', name: [{ family: 'Smith', given: ['Zoe'] }], birthDate: BORN }),
        patientWire({ id: 'p-1', name: [{ family: 'Jones', given: ['Liz'] }], birthDate: BORN }),
        patientWire({ id: 'p-ann', name: [ANN_BROWN], birthDate: BORN }),
      ],
      { pageSize: 1 }
    )

    // Act
    const { requests, result } = await runWith(ResourceMatch.search([query], EVERY_GRADE), server)

    // Assert
    expect({
      forms: requests.map(({ form }) => form),
      result: Array.zipWith([query], result, foundRefs),
    }).toEqual({
      forms: [
        { birthdate: BORN, _count: '1000' },
        { birthdate: BORN, _count: '1000', _cursor: '1' },
        { birthdate: BORN, _count: '1000', _cursor: '2' },
        { name: 'brown', _count: '1000' },
      ],
      result: [['Patient/p-ann probable fuzzy']],
    })
  })

  it('should search Patients by the distinct birth dates of every query, then by the distinct family words', async () => {
    // Arrange
    const queries = [
      queryOf(patientWire({ name: [ANN_BROWN], birthDate: BORN })),
      queryOf(patientWire({ name: [{ text: 'Dr Zoe Smith' }], birthDate: '1990-05-06' })),
      queryOf(patientWire({ name: [{ family: 'Jones' }], birthDate: BORN })),
    ]

    // Act
    const { requests } = await runWith(
      ResourceMatch.search(queries, EVERY_GRADE),
      inMemoryServer([])
    )

    // Assert
    expect(requests).toEqual([
      { url: '/Patient/_search', form: { birthdate: `${BORN},1990-05-06`, _count: '1000' } },
      { url: '/Patient/_search', form: { name: 'brown,smith,jones', _count: '1000' } },
    ])
  })

  it('should search Practitioners by the distinct family words of every query, without titles, credentials, suffixes, initials or given names', async () => {
    // Arrange
    const queries = [
      queryOf(practitionerWire({ name: [{ text: 'DR J BROWN' }] })),
      queryOf(practitionerWire({ name: [{ family: 'Brown', given: ['Jonathan'] }] })),
      queryOf(practitionerWire({ name: [{ text: 'Smith, John, MD' }] })),
      queryOf(practitionerWire({ name: [{ text: 'John Schmitt Jr' }] })),
      queryOf(practitionerWire({ name: [{ family: 'van der Berg', given: ['Anna'] }] })),
      queryOf(practitionerWire({ name: [{ family: 'Dr. Patel Jr. PharmD' }] })),
      queryOf(practitionerWire({ name: [{ family: 'Müller' }] })),
      queryOf(practitionerWire({ name: [{ family: 'O', given: ['Liz'] }] })),
    ]

    // Act
    const { requests } = await runWith(
      ResourceMatch.search(queries, EVERY_GRADE),
      inMemoryServer([])
    )

    // Assert
    expect(requests).toEqual([
      {
        url: '/Practitioner/_search',
        form: { name: 'brown,smith,schmitt,van,der,berg,patel,muller', _count: '1000' },
      },
    ])
  })

  it('should send nothing for a Practitioner with no family word to search by', async () => {
    const query = queryOf(practitionerWire({ name: [{ family: 'J', given: ['Liz'] }] }))

    const { requests, result } = await runWith(
      ResourceMatch.search([query], EVERY_GRADE),
      inMemoryServer([practitionerWire({ id: 'd-j', name: [{ family: 'J', given: ['Liz'] }] })])
    )

    expect({ requests, result: Array.zipWith([query], result, foundRefs) }).toEqual({
      requests: [],
      result: [[]],
    })
  })

  it('should search a chunk of values at a time, giving a resource two chunks find once', async () => {
    // Arrange: one birth date more than a chunk holds, each its own query
    const birthDates = Array.makeBy(OR_VALUES_PER_SEARCH + 1, (day) =>
      new Date(Date.UTC(1900, 0, 1 + day)).toISOString().slice(0, 10)
    )
    const queries = birthDates.map((birthDate) =>
      queryOf(patientWire({ name: [ANN_BROWN], birthDate }))
    )
    const lastBirthDate = birthDates.at(-1) ?? ''
    const ann = patientWire({ id: 'p-ann', name: [ANN_BROWN], birthDate: lastBirthDate })

    // Act: the server finds p-ann in both chunks
    const { requests, result } = await runWith(ResourceMatch.search(queries, EVERY_GRADE), () =>
      searchset([ann])
    )
    const searchesByBirthDate = Array.filterMap(requests, ({ form }) =>
      Option.fromNullable(form['birthdate'])
    )

    // Assert
    expect({
      chunkSizes: searchesByBirthDate.map((birthdate) => birthdate.split(',').length),
      lastChunk: searchesByBirthDate.at(-1),
      found: Array.zipWith(queries, result, foundRefs).flat(),
    }).toEqual({
      chunkSizes: [OR_VALUES_PER_SEARCH, 1],
      lastChunk: lastBirthDate,
      found: ['Patient/p-ann probable fuzzy'],
    })
  })

  it('should also search by name for a Patient whose every exact match was born another day, and give her own record, under another number, beside the stranger', async () => {
    // Arrange — Ann's number is a stranger's on the server, where she is under no number
    const query = queryOf(
      patientWire({ identifier: [SHOPPERS_1], name: [ANN_BROWN], birthDate: BORN })
    )
    const server = inMemoryServer([
      patientWire({
        id: 'p-stranger',
        identifier: [SHOPPERS_1],
        name: [{ family: 'Smith', given: ['John'] }],
        birthDate: '1950-01-01',
      }),
      patientWire({ id: 'p-ann', name: [ANN_BROWN], birthDate: BORN }),
    ])

    // Act
    const { requests, result } = await runWith(ResourceMatch.search([query], EVERY_GRADE), server)

    // Assert
    expect({
      searches: requests.map(({ form }) => form),
      found: Array.zipWith([query], result, foundRefs),
      holdsBoth: result.map(({ _tag }) => _tag),
    }).toEqual({
      searches: [
        { identifier: 'https://shoppers.example/customer|1', _count: '1000' },
        { birthdate: BORN, _count: '1000' },
        { name: 'brown', _count: '1000' },
      ],
      found: [['Patient/p-stranger possible exact', 'Patient/p-ann probable fuzzy']],
      holdsBoth: ['ExactAndFuzzyMatches'],
    })
  })

  it('should search nothing by name when one of several exact matches was not born another day', async () => {
    // Arrange — one of the two carrying her number states no birth date, so it may be her
    const query = queryOf(
      patientWire({ identifier: [SHOPPERS_1], name: [ANN_BROWN], birthDate: BORN })
    )
    const server = inMemoryServer([
      patientWire({ id: 'p-stranger', identifier: [SHOPPERS_1], birthDate: '1950-01-01' }),
      patientWire({ id: 'p-undated', identifier: [SHOPPERS_1] }),
      patientWire({ id: 'p-ann', name: [ANN_BROWN], birthDate: BORN }),
    ])

    // Act
    const { requests, result } = await runWith(ResourceMatch.search([query], EVERY_GRADE), server)

    // Assert
    expect({
      searches: requests.length,
      found: result.map(({ _tag }) => _tag),
    }).toEqual({ searches: 1, found: ['ExactMatches'] })
  })

  it('should search nothing by name when every query was found by identifier', async () => {
    const query = queryOf(
      patientWire({ identifier: [SHOPPERS_1], name: [ANN_BROWN], birthDate: BORN })
    )
    const server = inMemoryServer([patientWire({ id: 'p-1', identifier: [SHOPPERS_1] })])

    const { requests } = await runWith(ResourceMatch.search([query], EVERY_GRADE), server)

    expect(requests.map(({ form }) => form)).toEqual([
      { identifier: 'https://shoppers.example/customer|1', _count: '1000' },
    ])
  })

  it('should search nothing by name when only certain matches are asked for', async () => {
    const query = queryOf(
      patientWire({ identifier: [SHOPPERS_1], name: [ANN_BROWN], birthDate: BORN })
    )
    const server = inMemoryServer([
      patientWire({ id: 'p-ann', name: [ANN_BROWN], birthDate: BORN }),
    ])

    const { requests, result } = await runWith(ResourceMatch.search([query], CERTAIN_ONLY), server)

    expect({
      forms: requests.map(({ form }) => form),
      result: Array.zipWith([query], result, foundRefs),
    }).toEqual({
      forms: [{ identifier: 'https://shoppers.example/customer|1', _count: '1000' }],
      result: [[]],
    })
  })

  it('should search nothing by name for a person with no family name', async () => {
    const queries = [
      queryOf(patientWire({ name: [{ given: ['Ann'] }], birthDate: BORN })),
      queryOf(practitionerWire({ name: [{ given: ['Jonathan'] }] })),
    ]

    const { requests, result } = await runWith(
      ResourceMatch.search(queries, EVERY_GRADE),
      inMemoryServer([patientWire({ id: 'p-ann', name: [ANN_BROWN], birthDate: BORN })])
    )

    expect({ requests, result: Array.zipWith(queries, result, foundRefs) }).toEqual({
      requests: [],
      result: [[], []],
    })
  })

  it('should search nothing by name for a logical reference, which carries no resource', async () => {
    const query = MatchQuery.fromLogicalReference(logicalReference('Patient', SHOPPERS_1))

    const { requests } = await runWith(
      ResourceMatch.search([query], EVERY_GRADE),
      inMemoryServer([patientWire({ id: 'p-ann', name: [ANN_BROWN], birthDate: BORN })])
    )

    expect(requests.map(({ form }) => form)).toEqual([
      { identifier: 'https://shoppers.example/customer|1', _count: '1000' },
    ])
  })

  it('should give fuzzy matches best grade first', async () => {
    // Arrange
    const query = queryOf(patientWire({ name: [ANN_BROWN], birthDate: BORN }))
    const server = inMemoryServer([
      patientWire({ id: 'p-beth', name: [{ family: 'Brown', given: ['Beth'] }], birthDate: BORN }),
      patientWire({ id: 'p-ann', name: [ANN_BROWN], birthDate: BORN }),
    ])

    // Act
    const { result } = await runWith(ResourceMatch.search([query], EVERY_GRADE), server)

    // Assert
    expect(Array.zipWith([query], result, foundRefs)).toEqual([
      ['Patient/p-ann probable fuzzy', 'Patient/p-beth possible fuzzy'],
    ])
  })
})

describe('ResourceMatch.search: failures', () => {
  it('should fail with a failed identifier search, not find no match', async () => {
    const query = MatchQuery.fromLogicalReference(logicalReference('Patient', SHOPPERS_1))

    const outcome = await failureOf(
      ResourceMatch.search([query], CERTAIN_ONLY),
      () => new Response('', { status: 503 })
    )

    expect(outcome).toMatchObject({ _tag: 'ServiceUnavailable' })
  })

  it('should fail with a failed name stage search, not find no match', async () => {
    const query = queryOf(patientWire({ name: [ANN_BROWN], birthDate: BORN }))

    const outcome = await failureOf(
      ResourceMatch.search([query], EVERY_GRADE),
      () => new Response('', { status: 503 })
    )

    expect(outcome).toMatchObject({ _tag: 'ServiceUnavailable' })
  })
})

describe('ResourceMatch.search: what the identifier stage found, graded', () => {
  /** What the query of a Patient carrying `SHOPPERS_1`, born `queryBirthDate`, finds among `stored`, graded. */
  const foundFor = async (
    queryBirthDate: string | undefined,
    stored: readonly Wire[]
  ): Promise<readonly string[]> => {
    const query = queryOf(patientWire({ identifier: [SHOPPERS_1], birthDate: queryBirthDate }))
    const { result } = await runWith(
      ResourceMatch.search([query], CERTAIN_ONLY),
      inMemoryServer(stored)
    )
    return Array.zipWith([query], result, foundRefs).flat()
  }
  const storedBorn = (id: string, birthDate: string | undefined): Wire =>
    patientWire({ id, identifier: [SHOPPERS_1], birthDate })

  it('should grade a Patient born another day possible, and certain when either states no birth date or both state one', async () => {
    // Act
    const found = {
      another: await foundFor(BORN, [storedBorn('p-1', '1950-06-07')]),
      same: await foundFor(BORN, [storedBorn('p-1', BORN)]),
      onlyQuery: await foundFor(BORN, [storedBorn('p-1', undefined)]),
      onlyStored: await foundFor(undefined, [storedBorn('p-1', BORN)]),
    }

    // Assert
    expect(found).toEqual({
      another: ['Patient/p-1 possible exact'],
      same: ['Patient/p-1 certain exact'],
      onlyQuery: ['Patient/p-1 certain exact'],
      onlyStored: ['Patient/p-1 certain exact'],
    })
  })

  it('should grade each of several possible, one born another day among them, when no name says which', async () => {
    // Act
    const found = await foundFor(BORN, [storedBorn('p-1', BORN), storedBorn('p-2', '1950-06-07')])

    // Assert
    expect(found).toEqual(['Patient/p-1 possible exact', 'Patient/p-2 possible exact'])
  })

  it('should grade the one of several whose family and given names agree with the query probable', async () => {
    // Arrange
    const query = queryOf(
      patientWire({ identifier: [SHOPPERS_1], name: [ANN_BROWN], birthDate: BORN })
    )
    const server = inMemoryServer([
      patientWire({ id: 'p-1', identifier: [SHOPPERS_1], name: [ANN_BROWN], birthDate: BORN }),
      patientWire({ id: 'p-2', identifier: [SHOPPERS_1], birthDate: BORN }),
    ])

    // Act
    const { result } = await runWith(ResourceMatch.search([query], CERTAIN_ONLY), server)

    // Assert
    expect(Array.zipWith([query], result, foundRefs)).toEqual([
      ['Patient/p-1 probable exact', 'Patient/p-2 possible exact'],
    ])
  })

  it('should grade the one match of a query that carries no resource certain', async () => {
    // Arrange
    const query = MatchQuery.fromLogicalReference(logicalReference('Patient', SHOPPERS_1))

    // Act
    const { result } = await runWith(
      ResourceMatch.search([query], CERTAIN_ONLY),
      inMemoryServer([storedBorn('p-1', BORN)])
    )

    // Assert
    expect(Array.zipWith([query], result, foundRefs)).toEqual([['Patient/p-1 certain exact']])
  })
})

describe('ResourceMatch.search: batching', () => {
  it('property: matching a batch gives each query what matching it alone gives', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(storedWireArbitrary, { maxLength: 8 }),
        fc.array(queryArbitrary, { maxLength: 6 }),
        optionsArbitrary,
        async (storedWithoutIds, queries, options) => {
          const server = inMemoryServer(
            storedWithoutIds.map((stored, index) => ({ ...stored, id: `s-${index}` }))
          )

          const batched = await runWith(ResourceMatch.search(queries, options), server)
          const alone = await Promise.all(
            queries.map((query) => runWith(ResourceMatch.search([query], options), server))
          )

          expect(Array.zipWith(queries, batched.result, foundRefs)).toEqual(
            Array.zipWith(queries, alone, (query, { result }) =>
              result.flatMap((searchResult) => foundRefs(query, searchResult))
            )
          )
        }
      ),
      { numRuns: RUNS }
    )
  })
})

describe('ResourceMatch.searchExactly', () => {
  it('should give each query the stored resources carrying its identifiers, and search nothing by name', async () => {
    // Arrange: a stored Ann Brown a name search would find, but no stored
    // resource carries the identifier asked for
    const queries = [
      MatchQuery.fromLogicalReference(logicalReference('Patient', SHOPPERS_1)),
      queryOf(patientWire({ identifier: [SHOPPERS_2], name: [ANN_BROWN], birthDate: BORN })),
    ]
    const server = inMemoryServer([
      patientWire({ id: 'p-1', identifier: [SHOPPERS_1] }),
      patientWire({ id: 'p-9', name: [ANN_BROWN], birthDate: BORN }),
    ])

    // Act
    const { requests, result } = await runWith(ResourceMatch.searchExactly(queries), server)

    // Assert
    expect({
      found: result.map((resources) => resources.map(literalReferenceOf)),
      urls: requests.map(({ url }) => url),
    }).toEqual({ found: [['Patient/p-1'], []], urls: ['/Patient/_search'] })
  })

  it('property: gives each query the exact matches ResourceMatch.search finds for it', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(storedWireArbitrary, { maxLength: 8 }),
        fc.array(queryArbitrary, { maxLength: 6 }),
        async (storedWithoutIds, queries) => {
          const server = inMemoryServer(
            storedWithoutIds.map((stored, index) => ({ ...stored, id: `s-${index}` }))
          )

          const exactly = await runWith(ResourceMatch.searchExactly(queries), server)
          const searched = await runWith(ResourceMatch.search(queries, CERTAIN_ONLY), server)

          expect(exactly.result.map((resources) => resources.map(literalReferenceOf))).toEqual(
            searched.result.map((searchResult) =>
              ResourceMatch.resourcesFoundExactlyByIdentifierOf(searchResult).map(
                literalReferenceOf
              )
            )
          )
        }
      ),
      { numRuns: RUNS }
    )
  })
})

// Helpers

interface Wire {
  readonly resourceType: string
  readonly id?: string
  readonly identifier?: readonly { readonly system: string; readonly value: string }[]
  readonly name?: readonly {
    readonly family?: string
    readonly given?: readonly string[]
    readonly text?: string
  }[]
  readonly birthDate?: string
}

const SHOPPERS_1 = { system: 'https://shoppers.example/customer', value: '1' }
const SHOPPERS_2 = { system: 'https://shoppers.example/customer', value: '2' }
const REXALL_9 = { system: 'https://rexall.example/uid', value: '9' }
const LICENCE_7 = { system: 'https://cpso.example/licence', value: '7' }
const ANN_BROWN = { family: 'Brown', given: ['Ann'] }
const BORN = '1980-02-03'

const patientWire = (fields: Omit<Wire, 'resourceType'>): Wire => ({
  resourceType: 'Patient',
  ...fields,
})

const practitionerWire = (fields: Omit<Wire, 'resourceType'>): Wire => ({
  resourceType: 'Practitioner',
  ...fields,
})

const decodeResource = Schema.decodeUnknownSync(FhirResourceSchema)

const queryOf = (wire: Wire): MatchQuery.Type => MatchQuery.fromResource(decodeResource(wire))

const logicalReference = (
  resourceType: LogicalReference.Type['resourceType'],
  identifier: { readonly system: string; readonly value: string }
): LogicalReference.Type => {
  const decoded = Schema.decodeUnknownSync(IdentifierAndReference.IdentifierSchema)(identifier)
  if (!IdentifierAndReference.isQualifiedIdentifier(decoded)) throw new Error('unreachable')
  return LogicalReference.make(resourceType, decoded)
}

/**
 * What `searchResult` found for `query`, one line per stored resource: its literal
 * reference, its grade (`gradeCandidatesByIdentifier`, or a fuzzy match's own), and
 * `exact` or `fuzzy`; nothing for nothing found.
 */
const foundRefs = (
  query: MatchQuery.Type,
  searchResult: ResourceMatch.SearchResult
): readonly string[] => {
  const lineOf =
    (howFound: 'exact' | 'fuzzy') =>
    (match: ResourceMatch.Type): string =>
      `${literalReferenceOf(match.resource)} ${ResourceMatch.gradeOf(match)} ${howFound}`
  const exactMatches = ResourceMatch.resourcesFoundExactlyByIdentifierOf(searchResult)
  return [
    ...gradeCandidatesByIdentifier({
      query,
      candidatesCarryingIdentifier: exactMatches,
      storedUnderDerivedId: Option.none(),
      patientOfQuery: PatientOfQuery.NotCompared(),
    }).map(lineOf('exact')),
    ...ResourceMatch.fuzzyMatchesOf(searchResult).map(lineOf('fuzzy')),
  ]
}

// The in-memory server: a type's _search by identifier, birthdate or name, as HFS answers it

interface RecordedRequest {
  readonly url: string
  /** The search's form parameters. */
  readonly form: Readonly<Record<string, string>>
}

type Server = (request: { readonly url: string; readonly body: string }) => Response

/** The `system|value` tokens of a token search value, each half unescaped. */
const tokensOf = (value: string): readonly string[] => {
  const tokens: string[] = []
  let current = ''
  for (let index = 0; index < value.length; index++) {
    const character = value.charAt(index)
    if (character === '\\') {
      current += value.charAt(index + 1)
      index++
    } else if (character === ',') {
      tokens.push(current)
      current = ''
    } else {
      current += character
    }
  }
  return [...tokens, current]
}

const carriesAnyOf = (stored: Wire, tokens: readonly string[]): boolean =>
  (stored.identifier ?? []).some(({ system, value }) => tokens.includes(`${system}|${value}`))

/** `text` as HFS indexes a name part: lower-cased, without diacritics. */
const folded = (text: string): string =>
  text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase()

/**
 * Whether any of `values` starts a name part of `stored` as HFS indexes them:
 * its family, each given name and its text, each a value of its own.
 */
const nameStartsWithAnyOf = (stored: Wire, values: readonly string[]): boolean =>
  (stored.name ?? [])
    .flatMap(({ family, given = [], text }) => [family, ...given, text])
    .filter((part) => part !== undefined)
    .some((part) => values.some((value) => folded(part).startsWith(folded(value))))

/** Whether `stored` is born on any of `birthDates`, compared as written. */
const bornOnAnyOf = (stored: Wire, birthDates: readonly string[]): boolean =>
  stored.birthDate !== undefined && birthDates.includes(stored.birthDate)

/** Whether `stored` passes the search's filter on `parameter`, or `parameter` is not in `form`. */
const passes = (
  form: URLSearchParams,
  parameter: string,
  filter: (values: readonly string[]) => boolean
): boolean => {
  const value = form.get(parameter)
  return value === null || filter(tokensOf(value))
}

/**
 * A server holding `stored`: a search answers with the resources of its type
 * passing each filter it carries (`identifier`: carrying any of its tokens;
 * `birthdate`: born on any of its dates; `name`: a name part starting with
 * any of its values), `pageSize` to a page (every match on one page by
 * default), a `next` link carrying the offset as `_cursor`.
 */
const inMemoryServer =
  (stored: readonly Wire[], { pageSize = Number.POSITIVE_INFINITY } = {}): Server =>
  ({ url, body }) => {
    const [, resourceType = ''] = /^\/(\w+)\/_search$/u.exec(url) ?? []
    const form = new URLSearchParams(body)
    const matches = stored.filter(
      (resource) =>
        resource.resourceType === resourceType &&
        passes(form, 'identifier', (tokens) => carriesAnyOf(resource, tokens)) &&
        passes(form, 'birthdate', (birthDates) => bornOnAnyOf(resource, birthDates)) &&
        passes(form, 'name', (values) => nameStartsWithAnyOf(resource, values))
    )
    const offset = Number(form.get('_cursor') ?? '0')
    const end = offset + pageSize
    return fhirJson({
      ...searchsetOf(matches.slice(offset, end)),
      link:
        end < matches.length ? [{ relation: 'next', url: `${resourceType}?_cursor=${end}` }] : [],
    })
  }

const searchsetOf = (resources: readonly object[]): object => ({
  resourceType: 'Bundle',
  type: 'searchset',
  entry: resources.map((resource) => ({ resource, search: { mode: 'match' } })),
})

const fhirJson = (body: object): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/fhir+json' },
  })

const searchset = (resources: readonly object[]): Response => fhirJson(searchsetOf(resources))

const TEST_ORIGIN = 'http://fhir-r4.test'

const clientLayer = (
  records: RecordedRequest[],
  server: Server
): Layer.Layer<FhirR4ResourcesHttpApiClient> =>
  FhirR4ResourcesHttpApiClient.layer.pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.mapRequest(
          HttpClient.make((request) => {
            const body =
              request.body._tag === 'Uint8Array' ? new TextDecoder().decode(request.body.body) : ''
            const url = request.url.slice(TEST_ORIGIN.length)
            records.push({ url, form: Object.fromEntries(new URLSearchParams(body)) })
            return Effect.succeed(HttpClientResponse.fromWeb(request, server({ url, body })))
          }),
          HttpClientRequest.prependUrl(TEST_ORIGIN)
        )
      )
    )
  )

const runWith = async <A, E>(
  match: Effect.Effect<A, E, FhirR4ResourcesHttpApiClient>,
  server: Server
): Promise<{ readonly requests: readonly RecordedRequest[]; readonly result: A }> => {
  const records: RecordedRequest[] = []
  const result = await Effect.runPromise(match.pipe(Effect.provide(clientLayer(records, server))))
  return { requests: records, result }
}

const failureOf = async <A, E>(
  match: Effect.Effect<A, E, FhirR4ResourcesHttpApiClient>,
  server: Server
): Promise<E | null> => {
  const outcome = await Effect.runPromise(
    Effect.either(match).pipe(Effect.provide(clientLayer([], server)))
  )
  return Either.getLeft(outcome).pipe(Option.getOrNull)
}

// Arbitraries: few systems, values and names, so queries and stored resources collide

const identifierArbitrary = fc.record({
  system: fc.constantFrom('https://a.example/id', 'https://b.example/id'),
  value: fc.constantFrom('1', '2', '3'),
})

const structuredNameArbitrary = fc.record({
  family: fc.constantFrom('Brown', 'Browning', 'BRÖWN', '李'),
  given: fc.subarray(['Ann', 'Jonathan', 'J']),
})

const nameArbitrary = fc.oneof(
  structuredNameArbitrary,
  fc
    .tuple(fc.constantFrom('Dr', 'Ann', 'J'), fc.constantFrom('Brown', 'Browning'))
    .map(([first, family]) => ({ text: `${first} ${family}` }))
)

const wireArbitrary = (
  names: fc.Arbitrary<NonNullable<Wire['name']>[number]>
): fc.Arbitrary<Wire> =>
  fc.record(
    {
      resourceType: fc.constantFrom('Patient', 'Practitioner'),
      identifier: fc.array(identifierArbitrary, { maxLength: 2 }),
      name: fc.array(names, { maxLength: 2 }),
      birthDate: fc.constantFrom('1980-02-03', '1990-05-06'),
    },
    { requiredKeys: ['resourceType'] }
  )

/**
 * Stored resources with structured names only: HFS does not find a
 * Practitioner by a name written only as text, so a batch whose other
 * queries find such a resource by another of its names grades it where the
 * query alone does not.
 */
const storedWireArbitrary: fc.Arbitrary<Wire> = wireArbitrary(structuredNameArbitrary)

const queryArbitrary: fc.Arbitrary<MatchQuery.Type> = fc.oneof(
  wireArbitrary(nameArbitrary).map(queryOf),
  fc
    .tuple(fc.constantFrom('Patient' as const, 'Practitioner' as const), identifierArbitrary)
    .map(([resourceType, identifier]) =>
      MatchQuery.fromLogicalReference(logicalReference(resourceType, identifier))
    )
)

const optionsArbitrary: fc.Arbitrary<ResourceMatch.Options> = fc.record({
  onlyCertainMatches: fc.boolean(),
})

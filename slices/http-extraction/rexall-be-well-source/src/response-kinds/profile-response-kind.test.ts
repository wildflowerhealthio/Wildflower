import { IdentifierAndReference, type WithoutId } from '@wildflowerhealthio/fhir-r4/data-types'
import type { Patient } from '@wildflowerhealthio/fhir-r4/resources'
import { type HttpResponse, Specificity } from '@wildflowerhealthio/http-extraction-fundamentals'
import { makeHttpResponse } from '@wildflowerhealthio/http-extraction-fundamentals/test-helpers'
import { numRunsFor, utilityExpectations } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, type Either, FastCheck as fc, Option, type ParseResult } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import profileMe from '../fixtures/profile-me.json' with { type: 'json' }
import { REXALL_STU3_PATIENT_SYSTEM } from '../tunnel-url.ts'
import { ProfileResponseKind } from './profile-response-kind.ts'

const { expectLeftToEqual } = utilityExpectations(expect)

const PROFILE_URL = 'https://rexall-prd-tunnel.letsbewell.ca/enduser/profile/v2/me'

const makeResponse = (body: string, url = PROFILE_URL): HttpResponse.HttpResponse =>
  makeHttpResponse({ url, body })

const runParse = (
  r: HttpResponse.HttpResponse
): Either.Either<readonly WithoutId<typeof Patient.Schema.Type>[], ParseResult.ParseError> =>
  Effect.runSync(Effect.either(ProfileResponseKind.parse(r)))

describe('ProfileResponseKind', () => {
  describe('tryRecognize', () => {
    it.each([
      { url: PROFILE_URL, match: true },
      { url: `${PROFILE_URL}?x=1`, match: true },
      // The exact host is pinned — a foreign host with the same path is rejected.
      { url: 'https://tunnel/enduser/profile/v2/me', match: false },
      // No prefix room: a base-path-prefixed variant on the real host is rejected.
      {
        url: 'https://rexall-prd-tunnel.letsbewell.ca/proxy/enduser/profile/v2/me',
        match: false,
      },
      // No suffix room: a trailing sub-path is not the identity endpoint.
      {
        url: 'https://rexall-prd-tunnel.letsbewell.ca/enduser/profile/v2/me/settings',
        match: false,
      },
      // The medication-list neighbour must NOT match (disjointness).
      {
        url: 'https://rexall-prd-tunnel.letsbewell.ca/enduser/health/v1/fhir/stu3/pharmacy/Location?subject=x',
        match: false,
      },
      // A different profile sub-path is not the identity endpoint.
      { url: 'https://rexall-prd-tunnel.letsbewell.ca/enduser/profile/v2/settings', match: false },
    ])('recognizes $match for "$url"', ({ url, match }) => {
      expect(Option.isSome(ProfileResponseKind.tryRecognize(url, Option.some('GET')))).toBe(match)
    })

    it('claims at portal specificity', () => {
      expect(ProfileResponseKind.tryRecognize(PROFILE_URL, Option.some('GET'))).toStrictEqual(
        Option.some({ specificity: Specificity.PORTAL })
      )
    })
  })

  describe('parse', () => {
    it('synthesizes an R4 Patient from the carebook profile identity', () => {
      const result = runParse(makeResponse(JSON.stringify(profileMe)))
      if (result._tag !== 'Right') throw new Error('expected a successful parse')
      expect(result.right).toHaveLength(1)
      const patient = result.right[0]
      // id is the uid every medication's subject references.
      expect(patient.id).toBeNull()
      expect(patient.identifier[0]).toEqual(
        IdentifierAndReference.makeIdentifier(new URL(REXALL_STU3_PATIENT_SYSTEM), 'uid-abc-123')
      )
      expect(patient.birthDate).toBe('1985-07-14')
      expect(patient.name[0]?.family).toBe('Rivera')
      expect(patient.name[0]?.given).toEqual(['Jordan'])
      expect(patient.telecom[0]).toMatchObject({
        system: 'email',
        value: 'jordan.rivera@example.com',
      })
      expect(patient.address[0]?.postalCode).toBe('M5V 2T6')
    })

    it('synthesizes a bare Patient when only the uid is present', () => {
      const result = runParse(
        makeResponse(JSON.stringify({ data: { identifiers: { uid: 'uid-only' } } }))
      )
      if (result._tag !== 'Right') throw new Error('expected a successful parse')
      const patient = result.right[0]
      expect(patient.identifier[0]).toEqual(
        IdentifierAndReference.makeIdentifier(new URL(REXALL_STU3_PATIENT_SYSTEM), 'uid-only')
      )
      expect(patient.name).toEqual([])
      expect(patient.birthDate).toBeNull()
      expect(patient.telecom).toEqual([])
    })

    it('reads the name from the nested `names` object, not a flat one', () => {
      // Names live under `data.names`; a flat `data.firstName`/`lastName` is not
      // read, and the lenient decode drops it silently — so it yields no name.
      const flat = {
        data: { identifiers: { uid: 'uid-1' }, firstName: 'Jordan', lastName: 'Rivera' },
      }
      const result = runParse(makeResponse(JSON.stringify(flat)))
      if (result._tag !== 'Right') throw new Error('expected a successful parse')
      expect(result.right[0]?.name).toEqual([])
    })

    it('ignores blank names rather than synthesizing an empty Patient.name', () => {
      // The carebook profile sends `""` for a name it holds no value for.
      const blank = {
        data: { identifiers: { uid: 'uid-1' }, names: { firstName: '', lastName: '' } },
      }
      const result = runParse(makeResponse(JSON.stringify(blank)))
      if (result._tag !== 'Right') throw new Error('expected a successful parse')
      expect(result.right[0]?.name).toEqual([])
    })

    it('does not fail on a field the Patient does not read, whatever its shape', () => {
      const unreadFieldsOddlyShaped = {
        data: {
          identifiers: { uid: 'uid-1', reportingGuid: null },
          accountState: 7,
          createdOn: null,
          updatedOn: '2010-05-03',
        },
        related: {},
      }
      const result = runParse(makeResponse(JSON.stringify(unreadFieldsOddlyShaped)))
      if (result._tag !== 'Right') throw new Error('expected a successful parse')
      expect(result.right.map(({ identifier }) => identifier[0])).toEqual([
        IdentifierAndReference.makeIdentifier(new URL(REXALL_STU3_PATIENT_SYSTEM), 'uid-1'),
      ])
    })

    it('fails with ParseError when the required uid is missing', () => {
      expectLeftToEqual(
        runParse(makeResponse(JSON.stringify({ data: { identifiers: {} } }))),
        expect.objectContaining({ _tag: 'ParseError' })
      )
    })

    it('fails with ParseError for malformed JSON', () => {
      expectLeftToEqual(
        runParse(makeResponse('{ not valid json }')),
        expect.objectContaining({ _tag: 'ParseError' })
      )
    })

    it('never throws on arbitrary JSON strings', () => {
      fc.assert(
        fc.property(fc.json(), (json) => {
          const result = Effect.runSync(
            Effect.either(ProfileResponseKind.parse(makeResponse(json)))
          )
          expect(['Right', 'Left']).toContain(result._tag)
        }),
        { numRuns: numRunsFor({ base: 100 }) }
      )
    })
  })
})

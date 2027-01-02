import {
  Patient,
  type FhirResourceWithoutId,
  identifiersOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { type HttpResponse, Specificity } from '@wildflowerhealthio/http-extraction-fundamentals'
import { makeHttpResponse } from '@wildflowerhealthio/http-extraction-fundamentals/test-helpers'
import { numRunsFor, utilityExpectations } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, Either, FastCheck as fc, Option, type ParseResult, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ShoppersIdentifierSystem } from '../shoppers.ts'
import { CustomerResponseKind } from './customer-response-kind.ts'

const { expectLeftToEqual } = utilityExpectations(expect)

const CUSTOMERS_BASE = 'https://mypharmacy.shoppersdrugmart.ca'
const ACCOUNT_ID = 'a7353645-83bf-4371-8b87-486b3d5b9802'

const decodePatient = Schema.decodeUnknownSync(Patient.Schema)

const makeResponse = (body: string): HttpResponse.HttpResponse =>
  makeHttpResponse({
    url: `${CUSTOMERS_BASE}/api/v1/customers/pcid/${ACCOUNT_ID}?expand=abc.def`,
    body,
  })

const parse = (payload: unknown): readonly FhirResourceWithoutId[] =>
  Effect.runSync(CustomerResponseKind.parse(makeResponse(JSON.stringify(payload))))

const runParse = (
  r: HttpResponse.HttpResponse
): Either.Either<readonly FhirResourceWithoutId[], ParseResult.ParseError> =>
  Effect.runSync(Effect.either(CustomerResponseKind.parse(r)))

/**
 * A representative multi-patient customers payload modelled on the real capture
 * (two managed people, and the account's own fields the kind does not read),
 * with obviously-fake values.
 * A test can pass its own `customer` (and sibling keys) to pin a minimal shape.
 */
const customerPayload = (overrides?: Record<string, unknown>): Record<string, unknown> =>
  overrides ?? {
    customer: {
      id: 'acct-uuid-1',
      pcid: 'acct-uuid-1',
      firstName: 'Dana',
      lastName: 'Okafor',
      email: 'dana.okafor@example.com',
      phoneNumber: '4165550100',
      address: { line1: '12 Maple Ave', city: 'Toronto', province: 'ON' },
      patients: [
        {
          id: 'pt-uuid-1',
          firstName: 'Dana',
          lastName: 'Okafor',
          displayName: 'Dana Okafor',
          userId: 'acct-uuid-1',
          storeId: 9000,
          phoneNumber: '4165550100',
          address: { line1: '12 Maple Ave', city: 'Toronto', province: 'ON' },
        },
        {
          id: 'pt-uuid-2',
          firstName: 'Sam',
          lastName: 'Okafor',
          displayName: 'Sam Okafor',
          userId: 'acct-uuid-1',
          storeId: 9001,
          phoneNumber: '6135550111',
          address: {
            line1: '77 King St',
            city: 'Ottawa',
            province: 'ON',
            postalCode: 'K1A 0B1',
          },
        },
      ],
    },
    stores: [{ id: 9000 }],
  }

describe('CustomerResponseKind', () => {
  describe('tryRecognize', () => {
    it.each([
      // The exact endpoint: `/api/v1/customers/pcid/<uuid>`.
      { url: `${CUSTOMERS_BASE}/api/v1/customers/pcid/${ACCOUNT_ID}`, match: true },
      // The real request carries an `?expand=…` query.
      { url: `${CUSTOMERS_BASE}/api/v1/customers/pcid/${ACCOUNT_ID}?expand=abc.def`, match: true },
      // A `p1` version segment must NOT match — the pattern pins `v1`.
      { url: `${CUSTOMERS_BASE}/api/p1/customers/pcid/${ACCOUNT_ID}`, match: false },
      // The `pcid` path segment is required — the bare `/customers/<uuid>` form does not match.
      { url: `${CUSTOMERS_BASE}/api/v1/customers/${ACCOUNT_ID}`, match: false },
      // No suffix room: a bare trailing slash or a sub-path must NOT match.
      { url: `${CUSTOMERS_BASE}/api/v1/customers/pcid/${ACCOUNT_ID}/`, match: false },
      {
        url: `${CUSTOMERS_BASE}/api/v1/customers/pcid/${ACCOUNT_ID}/toasts?source=LOGIN`,
        match: false,
      },
      // The exact host is pinned — a foreign host with the same path is rejected.
      { url: `https://tunnel/api/v1/customers/pcid/${ACCOUNT_ID}`, match: false },
      // The neighbouring entities' URLs must NOT match (disjointness).
      {
        url: `${CUSTOMERS_BASE}/api/v1/prescriptions/${ACCOUNT_ID}/prescription-status`,
        match: false,
      },
      {
        url: `${CUSTOMERS_BASE}/api/v1/prescription-history?customerId=${ACCOUNT_ID}`,
        match: false,
      },
    ])('recognizes $match for "$url"', ({ url, match }) => {
      expect(Option.isSome(CustomerResponseKind.tryRecognize(url, Option.none()))).toBe(match)
    })

    it('claims at portal specificity', () => {
      expect(
        CustomerResponseKind.tryRecognize(
          `${CUSTOMERS_BASE}/api/v1/customers/pcid/${ACCOUNT_ID}`,
          Option.none()
        )
      ).toStrictEqual(Option.some({ specificity: Specificity.PORTAL }))
    })
  })

  describe('parse', () => {
    it('reads the people of either shape the portal sends, the account’s email and phone only under `customer`', () => {
      const person = { id: 'pt-uuid-1', firstName: 'Dana', lastName: 'Okafor' }
      const account = { email: 'dana.okafor@example.com', phoneNumber: '4165550100' }
      const patient = {
        resourceType: 'Patient',
        identifier: [{ system: ShoppersIdentifierSystem.PatientId, value: 'pt-uuid-1' }],
        name: [{ family: 'Okafor', given: ['Dana'] }],
      }

      expect([
        parse({ accountInfo: account, patients: [person], careMembers: [{ id: 'pt-uuid-2' }] }),
        parse({ customer: { ...account, patients: [person] } }),
      ]).toStrictEqual([
        [decodePatient(patient)],
        [
          decodePatient({
            ...patient,
            telecom: [
              { system: 'email', value: 'dana.okafor@example.com' },
              { system: 'phone', value: '4165550100' },
            ],
          }),
        ],
      ])
    })

    it('drops a person with no text id from the top level, and keeps those beside them', () => {
      const people = [{ id: 'pt-uuid-1' }, { id: 2 }, { patientId: 'pt-uuid-3' }, 'pt-uuid-4']
      expect(parse({ patients: people })).toHaveLength(1)
    })

    it('takes the people of a `customer` over a list beside it, and the list where it has none', () => {
      const [ada, sam] = [{ id: 'pt-ada' }, { id: 'pt-sam' }]
      const underCustomer = (patients?: unknown): object => ({
        phoneNumber: '4165550100',
        patients,
      })
      const patientOf = (id: string, telecom: readonly object[] = []): Patient.Type =>
        decodePatient({
          resourceType: 'Patient',
          identifier: [{ system: ShoppersIdentifierSystem.PatientId, value: id }],
          telecom,
        })
      const adaWithThePhone = patientOf('pt-ada', [{ system: 'phone', value: '4165550100' }])

      expect(
        [
          { customer: underCustomer([ada]), patients: [] },
          { customer: underCustomer([ada]), patients: [ada] },
          { customer: underCustomer([ada]), patients: [sam] },
          { customer: underCustomer([ada]), patients: 'none' },
          { customer: underCustomer([{}]), patients: [sam] },
          { customer: underCustomer([]), patients: 'none' },
          { customer: underCustomer([]), patients: [sam] },
          { customer: underCustomer(), patients: [sam] },
          { customer: null, patients: [sam] },
        ].map(parse)
      ).toStrictEqual([
        [adaWithThePhone],
        [adaWithThePhone],
        [adaWithThePhone],
        [adaWithThePhone],
        [],
        [],
        [patientOf('pt-sam')],
        [patientOf('pt-sam')],
        [patientOf('pt-sam')],
      ])
    })

    it.each([{ error: 'Gone' }, { error: 'Gone', patients: null }, { patients: 'none' }])(
      'fails to parse a body with neither an account nor a list of people: %j',
      (body) => {
        expect(Either.isLeft(runParse(makeResponse(JSON.stringify(body))))).toBe(true)
      }
    )

    it('emits a demographic Patient per managed person, in payload order, and none for the account', () => {
      // Act
      const result = parse(customerPayload())

      // Assert — whole-value on the full emitted batch: with two people, the
      // account's own name, email, phone and address become nothing.
      expect(result).toStrictEqual([
        decodePatient({
          resourceType: 'Patient',
          identifier: [{ system: ShoppersIdentifierSystem.PatientId, value: 'pt-uuid-1' }],
          name: [{ family: 'Okafor', given: ['Dana'], text: 'Dana Okafor' }],
          telecom: [{ system: 'phone', value: '4165550100' }],
          address: [{ line: ['12 Maple Ave'], city: 'Toronto', state: 'ON' }],
        }),
        decodePatient({
          resourceType: 'Patient',
          identifier: [{ system: ShoppersIdentifierSystem.PatientId, value: 'pt-uuid-2' }],
          name: [{ family: 'Okafor', given: ['Sam'], text: 'Sam Okafor' }],
          telecom: [{ system: 'phone', value: '6135550111' }],
          address: [{ line: ['77 King St'], city: 'Ottawa', state: 'ON', postalCode: 'K1A 0B1' }],
        }),
      ])
    })

    it.each([
      {
        case: 'the same phone as the person',
        accountPhone: '4165550100',
        telecom: [
          { system: 'phone', value: '4165550100' },
          { system: 'email', value: 'dana.okafor@example.com' },
        ],
      },
      {
        case: 'another phone',
        accountPhone: '4165550199',
        telecom: [
          { system: 'phone', value: '4165550100' },
          { system: 'email', value: 'dana.okafor@example.com' },
          { system: 'phone', value: '4165550199' },
        ],
      },
    ])(
      "gives an account's one person the account's email and phone, once each ($case)",
      ({ accountPhone, telecom }) => {
        const result = parse(
          customerPayload({
            customer: {
              email: 'dana.okafor@example.com',
              phoneNumber: accountPhone,
              patients: [{ id: 'pt-uuid-1', firstName: 'Dana', phoneNumber: '4165550100' }],
            },
          })
        )

        expect(result).toStrictEqual([
          decodePatient({
            resourceType: 'Patient',
            identifier: [{ system: ShoppersIdentifierSystem.PatientId, value: 'pt-uuid-1' }],
            name: [{ given: ['Dana'] }],
            telecom,
          }),
        ])
      }
    )

    it("drops a patient entry with no id, keeps the rest, and gives the survivor none of the account's contacts", () => {
      // Arrange — the second patient has no id, so nothing says the account's
      // email and phone are the first's alone.
      const payload = customerPayload({
        customer: {
          email: 'dana.okafor@example.com',
          phoneNumber: '4165550100',
          patients: [
            { id: 'pt-uuid-1', firstName: 'Dana', lastName: 'Okafor' },
            { firstName: 'Ghost', lastName: 'NoId' },
          ],
        },
      })

      // Act
      const result = parse(payload)

      // Assert — one demographic Patient, without the account's telecom.
      expect(result).toStrictEqual([
        decodePatient({
          resourceType: 'Patient',
          identifier: [{ system: ShoppersIdentifierSystem.PatientId, value: 'pt-uuid-1' }],
          name: [{ family: 'Okafor', given: ['Dana'] }],
        }),
      ])
    })

    it('keeps a patient with an id whose other fields are null or malformed, without those fields', () => {
      // Arrange — the phone number sent as a number, a null last name, an
      // address part that is not a string.
      const payload = customerPayload({
        customer: {
          patients: [
            {
              id: 'pt-uuid-1',
              firstName: 'Dana',
              lastName: null,
              phoneNumber: 4165551234,
              address: { line1: '12 Maple Ave', city: 42, province: 'ON' },
            },
          ],
        },
      })

      // Act
      const result = parse(payload)

      // Assert — the person survives.
      expect(result).toStrictEqual([
        decodePatient({
          resourceType: 'Patient',
          identifier: [{ system: ShoppersIdentifierSystem.PatientId, value: 'pt-uuid-1' }],
          name: [{ given: ['Dana'] }],
          address: [{ line: ['12 Maple Ave'], state: 'ON' }],
        }),
      ])
    })

    it('drops a patient entry that is not an object or whose id is not a string', () => {
      // Arrange
      const payload = customerPayload({
        customer: {
          patients: [null, 'pt-uuid-9', { id: 7, firstName: 'Numeric' }, { id: 'pt-uuid-1' }],
        },
      })

      // Act
      const result = parse(payload)

      // Assert
      expect(result.map((resource) => identifiersOf(resource)[0]?.value ?? null)).toStrictEqual([
        'pt-uuid-1',
      ])
    })

    it('emits nothing for a null or absent patients list', () => {
      expect(parse(customerPayload({ customer: { patients: null } }))).toStrictEqual([])
      expect(parse(customerPayload({ customer: { firstName: 'Dana' } }))).toStrictEqual([])
    })

    it('fails with ParseError when the payload has no customer', () => {
      expectLeftToEqual(
        runParse(makeResponse(JSON.stringify({ stores: [] }))),
        expect.objectContaining({ _tag: 'ParseError' })
      )
    })

    it('never throws on arbitrary JSON strings', () => {
      fc.assert(
        fc.property(fc.json(), (json) => {
          const result = Effect.runSync(
            Effect.either(CustomerResponseKind.parse(makeResponse(json)))
          )
          expect(['Right', 'Left']).toContain(result._tag)
        }),
        { numRuns: numRunsFor({ base: 100 }) }
      )
    })
  })
})

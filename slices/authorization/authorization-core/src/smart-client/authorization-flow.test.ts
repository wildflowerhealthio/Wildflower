import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Either, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  AuthorizationRejected,
  authorizationRedirectOutcome,
  authorizationRequestUrl,
  isAuthorizationResponse,
  parseRetainedSignInRequest,
  parseTokenResponse,
  searchWithoutAuthorizationResponse,
  serializeRetainedSignInRequest,
  tokenRequestBody,
  type RetainedSignInRequest,
} from './authorization-flow.ts'
import {
  PlainSmartServer,
  ResponseIssuerAllowed,
  ResponseIssuerRequired,
  ResponseIssuerUnbound,
  WildflowerServer,
} from './smart-discovery.ts'

/** A retained sign-in request shaped like the one a real sign-in stashes. */
const pendingRecord: RetainedSignInRequest = {
  state: 'Zm9vYmFyYmF6cXV4',
  codeVerifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  smartServer: WildflowerServer.make({ fhirBaseUrl: 'https://hopper.wildflowerhealth.io' }),
  tokenEndpoint: 'https://hopper.wildflowerhealth.io/oauth/token',
  responseIssuer: ResponseIssuerRequired.make({ issuer: 'https://hopper.wildflowerhealth.io' }),
  returnTo: '/settings/tunnel',
}

/** {@link pendingRecord}'s issuer, URL-encoded as a callback carries it. */
const PENDING_ISSUER_PARAM = encodeURIComponent('https://hopper.wildflowerhealth.io')

/**
 * A retained sign-in request for a plain SMART server whose configuration names
 * an issuer on its own origin but does not advertise naming it in its responses.
 */
const plainServerRecord: RetainedSignInRequest = {
  state: 'cGxhaW5zZXJ2ZXJzdGF0ZQ',
  codeVerifier: 'M25iVXpKU3puUjFaYWh3Tm4zRnN1aE1oWEpCRk5Dd3pqUGVBRlZhRUZ1RQ',
  smartServer: PlainSmartServer.make({ fhirBaseUrl: 'https://launch.smarthealthit.org/v/r4/fhir' }),
  tokenEndpoint: 'https://launch.smarthealthit.org/v/r4/auth/token',
  responseIssuer: ResponseIssuerAllowed.make({
    issuer: 'https://launch.smarthealthit.org/v/r4/fhir',
  }),
}

/**
 * A retained sign-in request for a server whose configuration names no issuer
 * on its own origin.
 */
const unboundServerRecord: RetainedSignInRequest = {
  ...plainServerRecord,
  responseIssuer: ResponseIssuerUnbound.make({}),
}

/** Why a response naming an issuer other than the one the sign-in was held to is refused. */
const FROM_ANOTHER_SERVER = new AuthorizationRejected({
  reason:
    'The sign-in came back from a different server than the one it was sent to, so it was discarded.',
})

/** Why a response naming any issuer is refused when its server's configuration names none to hold it to. */
const ISSUER_NOT_IN_CONFIGURATION = new AuthorizationRejected({
  reason:
    'The sign-in came back naming an issuer that the server’s SMART configuration does not give at the server’s own address, so it was discarded.',
})

/** Arbitrary retained sign-in requests, for the round-trip properties. */
const pendingArbitrary = fc.record({
  state: fc.string({ minLength: 1 }),
  codeVerifier: fc.string({ minLength: 1 }),
  smartServer: fc.oneof(
    fc.webUrl().map((fhirBaseUrl) => WildflowerServer.make({ fhirBaseUrl })),
    fc.webUrl().map((fhirBaseUrl) => PlainSmartServer.make({ fhirBaseUrl }))
  ),
  tokenEndpoint: fc.webUrl(),
  responseIssuer: fc.oneof(
    fc.constant(ResponseIssuerUnbound.make({})),
    fc.webUrl().map((issuer) => ResponseIssuerAllowed.make({ issuer })),
    fc.webUrl().map((issuer) => ResponseIssuerRequired.make({ issuer }))
  ),
  returnTo: fc.option(fc.string({ minLength: 1 }), { nil: undefined }),
})

describe('serializeRetainedSignInRequest / parseRetainedSignInRequest', () => {
  it('round-trips a retained sign-in request through the string form storage holds', () => {
    fc.assert(
      fc.property(pendingArbitrary, (pending) => {
        // Act
        const parsed = parseRetainedSignInRequest(serializeRetainedSignInRequest(pending))

        // Assert
        expect(parsed).toEqual(Option.some(pending))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('reads an absent record as None, which is not a failure', () => {
    // Act / Assert
    expect(parseRetainedSignInRequest(null)).toEqual(Option.none())
  })

  it('refuses a record missing any field the exchange needs', () => {
    fc.assert(
      fc.property(
        pendingArbitrary,
        fc.constantFrom('state', 'codeVerifier', 'smartServer', 'tokenEndpoint', 'responseIssuer'),
        (pending, dropped) => {
          // Arrange
          const partial: Record<string, unknown> = { ...pending }
          delete partial[dropped]

          // Act / Assert
          expect(parseRetainedSignInRequest(JSON.stringify(partial))).toEqual(Option.none())
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('refuses a record whose smartServer is not a kind of server discovery finds', () => {
    fc.assert(
      fc.property(
        pendingArbitrary,
        fc.oneof(
          fc.constant({ _tag: 'SomeOtherServer', fhirBaseUrl: 'https://example.org/fhir' }),
          fc.constant({ _tag: 'WildflowerServer', fhirBaseUrl: '' }),
          fc.constant({ _tag: 'PlainSmartServer' }),
          fc.webUrl()
        ),
        (pending, smartServer) => {
          // Arrange
          const raw = JSON.stringify({ ...pending, smartServer })

          // Act / Assert
          expect(parseRetainedSignInRequest(raw)).toEqual(Option.none())
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('refuses a record whose returnTo is present but not a non-empty string', () => {
    fc.assert(
      fc.property(
        pendingArbitrary,
        fc.oneof(
          fc.constant(''),
          fc.constant(null),
          fc.integer(),
          fc.boolean(),
          fc.array(fc.string())
        ),
        (pending, returnTo) => {
          // Arrange
          const raw = JSON.stringify({ ...pending, returnTo })

          // Act / Assert
          expect(parseRetainedSignInRequest(raw)).toEqual(Option.none())
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('refuses stored junk instead of half-reading it', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.jsonValue().map((v) => JSON.stringify(v))
        ),
        (raw) => {
          // Act
          const parsed = parseRetainedSignInRequest(raw)

          // Assert — only a complete record parses, and this arbitrary makes none.
          if (Option.isSome(parsed)) {
            expect(Object.keys(parsed.value).toSorted()).toEqual([
              'codeVerifier',
              'responseIssuer',
              'returnTo',
              'smartServer',
              'state',
              'tokenEndpoint',
            ])
          }
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('authorizationRequestUrl', () => {
  it('builds a PKCE authorization-code request the authorization server endpoint accepts', () => {
    // Act
    const url = new URL(
      authorizationRequestUrl('https://hopper.wildflowerhealth.io/oauth/authorize', {
        clientId: '664a01e8614050cd82ffe90350b81413',
        redirectUri: 'https://server-docs.wildflowerhealth.io/',
        scope: 'openid system/*.cruds',
        state: 'state-value',
        codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        audience: 'https://hopper.wildflowerhealth.io',
      })
    )

    // Assert
    expect(url.origin + url.pathname).toBe('https://hopper.wildflowerhealth.io/oauth/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: '664a01e8614050cd82ffe90350b81413',
      redirect_uri: 'https://server-docs.wildflowerhealth.io/',
      scope: 'openid system/*.cruds',
      state: 'state-value',
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
      aud: 'https://hopper.wildflowerhealth.io',
    })
  })

  it('names the EHR launch it answers only when it is given a non-empty one', () => {
    fc.assert(
      fc.property(
        fc.option(fc.oneof(fc.constant(''), fc.string()), { nil: undefined }),
        (launch) => {
          // Act
          const url = new URL(
            authorizationRequestUrl('https://hopper.wildflowerhealth.io/oauth/authorize', {
              clientId: '03a513940b52f8c2649a5366d1a26d19',
              redirectUri: 'https://launcher.wildflowerhealth.io/',
              scope: 'openid launch',
              state: 's',
              codeChallenge: 'c',
              audience: 'https://hopper.wildflowerhealth.io',
              launch,
            })
          )

          // Assert
          expect(url.searchParams.getAll('launch')).toEqual(
            launch === undefined || launch === '' ? [] : [launch]
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('keeps a query the discovery document already put on the endpoint', () => {
    // Act
    const url = new URL(
      authorizationRequestUrl('https://example.test/authorize?tenant=acme', {
        clientId: '664a01e8614050cd82ffe90350b81413',
        redirectUri: 'https://server-docs.wildflowerhealth.io/',
        scope: 'openid',
        state: 's',
        codeChallenge: 'c',
        audience: 'https://example.test/fhir-r4',
      })
    )

    // Assert
    expect(url.searchParams.get('tenant')).toBe('acme')
    expect(url.searchParams.get('response_type')).toBe('code')
  })
})

describe('authorizationRedirectOutcome', () => {
  it('reads an ordinary page load as no sign-in in progress', () => {
    fc.assert(
      fc.property(fc.webUrl(), (serverUrl) => {
        // Act
        const outcome = authorizationRedirectOutcome(
          `?server=${encodeURIComponent(serverUrl)}`,
          Option.some(pendingRecord)
        )

        // Assert
        expect(outcome).toEqual(Either.right(Option.none()))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('accepts a code whose state and issuer (RFC 9207) match the stashed record', () => {
    // Act
    const outcome = authorizationRedirectOutcome(
      `?code=abc123&state=${pendingRecord.state}&iss=${PENDING_ISSUER_PARAM}`,
      Option.some(pendingRecord)
    )

    // Assert
    expect(outcome).toEqual(Either.right(Option.some({ code: 'abc123', retained: pendingRecord })))
  })

  it('never redeems a code whose state differs from the stashed one', () => {
    fc.assert(
      fc.property(
        fc.string().filter((state) => state !== pendingRecord.state),
        (state) => {
          // Act
          const outcome = authorizationRedirectOutcome(
            `?code=abc123&state=${encodeURIComponent(state)}&iss=${PENDING_ISSUER_PARAM}`,
            Option.some(pendingRecord)
          )

          // Assert
          if (Either.isRight(outcome)) throw new Error('expected the wrong state to be refused')
          expect(outcome.left.reason).toContain('wrong state parameter')
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('never redeems a code that arrives with no stashed record at all', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), fc.string(), (code, state) => {
        // Act
        const outcome = authorizationRedirectOutcome(
          `?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
          Option.none()
        )

        // Assert
        expect(Either.isLeft(outcome)).toBe(true)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('never redeems a code that comes back without any state', () => {
    // Act
    const outcome = authorizationRedirectOutcome(
      `?code=abc123&iss=${PENDING_ISSUER_PARAM}`,
      Option.some(pendingRecord)
    )

    // Assert
    if (Either.isRight(outcome)) throw new Error('expected the missing state to be refused')
    expect(outcome.left.reason).toContain('wrong state parameter')
  })

  it('never redeems a code naming another server as its issuer', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.webUrl(),
          fc.constant('https://hopper.wildflowerhealth.io/'),
          fc.constant('https://HOPPER.wildflowerhealth.io'),
          fc.constant('')
        ),
        fc.constantFrom(pendingRecord, plainServerRecord, unboundServerRecord),
        (issuer, retained) => {
          fc.pre(
            retained.responseIssuer._tag === 'ResponseIssuerUnbound' ||
              issuer !== retained.responseIssuer.issuer
          )

          // Act
          const outcome = authorizationRedirectOutcome(
            `?code=abc123&state=${retained.state}&iss=${encodeURIComponent(issuer)}`,
            Option.some(retained)
          )

          // Assert — compared as written, so a near spelling is another server
          expect(outcome).toEqual(
            Either.left(
              retained.responseIssuer._tag === 'ResponseIssuerUnbound'
                ? ISSUER_NOT_IN_CONFIGURATION
                : FROM_ANOTHER_SERVER
            )
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('never redeems a code with no issuer from a server that said it would name itself', () => {
    // Act
    const outcome = authorizationRedirectOutcome(
      `?code=abc123&state=${pendingRecord.state}`,
      Option.some(pendingRecord)
    )

    // Assert
    expect(outcome).toEqual(
      Either.left(
        new AuthorizationRejected({
          reason:
            'The sign-in came back without naming its server, though the server said it would, so it was discarded.',
        })
      )
    )
  })

  it.each([
    { case: 'an issuer it never said it would name', retained: plainServerRecord },
    { case: 'no issuer it can be held to', retained: unboundServerRecord },
  ])('accepts a code with no issuer from a server with $case', ({ retained }) => {
    // Act
    const outcome = authorizationRedirectOutcome(
      `?code=abc123&state=${retained.state}`,
      Option.some(retained)
    )

    // Assert
    expect(outcome).toEqual(Either.right(Option.some({ code: 'abc123', retained })))
  })

  it('accepts a code naming the issuer a server never said it would name', () => {
    // Act
    const outcome = authorizationRedirectOutcome(
      `?code=abc123&state=${plainServerRecord.state}&iss=${encodeURIComponent('https://launch.smarthealthit.org/v/r4/fhir')}`,
      Option.some(plainServerRecord)
    )

    // Assert
    expect(outcome).toEqual(
      Either.right(Option.some({ code: 'abc123', retained: plainServerRecord }))
    )
  })

  it('reads a refusal as a refusal even when a code rides along', () => {
    // Act
    const outcome = authorizationRedirectOutcome(
      `?error=access_denied&code=abc123&state=${pendingRecord.state}&iss=${PENDING_ISSUER_PARAM}`,
      Option.some(pendingRecord)
    )

    // Assert
    if (Either.isRight(outcome)) throw new Error('expected the refusal to win')
    expect(outcome.left.reason).toContain('access_denied')
  })

  it('gives the server’s own sentence for a refusal, without the error code', () => {
    // Act
    const outcome = authorizationRedirectOutcome(
      `?error=invalid_request&error_description=This+launch+has+expired.+Open+the+app+again.&state=${pendingRecord.state}&iss=${PENDING_ISSUER_PARAM}`,
      Option.some(pendingRecord)
    )

    // Assert
    if (Either.isRight(outcome)) throw new Error('expected the refusal to be surfaced')
    expect(outcome.left._tag).toBe('AuthorizationRejected')
    expect(outcome.left.reason).toBe(
      'The server refused the sign-in. This launch has expired. Open the app again.'
    )
    expect(outcome.left.reason).not.toContain('invalid_request')
  })

  it.each([
    { case: 'no error_description', description: '' },
    { case: 'an empty error_description', description: '&error_description=' },
  ])('gives the bare error code for a refusal with $case', ({ description }) => {
    // Act
    const outcome = authorizationRedirectOutcome(
      `?error=invalid_request${description}&state=${pendingRecord.state}&iss=${PENDING_ISSUER_PARAM}`,
      Option.some(pendingRecord)
    )

    // Assert
    if (Either.isRight(outcome)) throw new Error('expected the refusal to be surfaced')
    expect(outcome.left.reason).toBe('The server refused the sign-in: invalid_request.')
  })
})

describe('authorizationRedirectOutcome on an error that does not answer the stashed record', () => {
  it.each([
    { case: 'there is no stashed record', retained: Option.none(), origin: 'state=x' },
    {
      case: 'it carries no state',
      retained: Option.some(pendingRecord),
      origin: `iss=${PENDING_ISSUER_PARAM}`,
    },
    {
      case: 'its state is another’s',
      retained: Option.some(pendingRecord),
      origin: `state=x&iss=${PENDING_ISSUER_PARAM}`,
    },
    {
      case: 'it names another server',
      retained: Option.some(pendingRecord),
      origin: `state=${pendingRecord.state}&iss=https%3A%2F%2Fother.example`,
    },
    {
      case: 'it names no server though the server said it would',
      retained: Option.some(pendingRecord),
      origin: `state=${pendingRecord.state}`,
    },
  ])('repeats none of what it says when $case', ({ retained, origin }) => {
    // Act
    const outcome = authorizationRedirectOutcome(
      `?error=access_denied&error_description=Call+this+number&${origin}`,
      retained
    )

    // Assert
    expect(outcome).toEqual(
      Either.left(
        new AuthorizationRejected({
          reason:
            'A sign-in came back with an error, but it is not one this page is waiting for. Sign in again.',
        })
      )
    )
  })
})

describe('searchWithoutAuthorizationResponse', () => {
  it('drops the authorization response and keeps the chosen server', () => {
    // Act
    const search = searchWithoutAuthorizationResponse(
      '?server=https%3A%2F%2Fhopper.wildflowerhealth.io&code=abc&state=xyz'
    )

    // Assert
    expect(search).toBe('?server=https%3A%2F%2Fhopper.wildflowerhealth.io')
  })

  it('never leaves a code or state behind, whatever else the query holds', () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.string({ minLength: 1 }), fc.string()),
        fc.string({ minLength: 1 }),
        (extras, code) => {
          // Arrange
          const params = new URLSearchParams(extras)
          params.set('code', code)
          params.set('state', 'whatever')

          // Act
          const search = searchWithoutAuthorizationResponse(`?${params.toString()}`)

          // Assert
          const remaining = new URLSearchParams(search)
          expect(remaining.get('code')).toBeNull()
          expect(remaining.get('state')).toBeNull()
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('drops the authorization server’s own iss (RFC 9207) with the response', () => {
    // Act
    const search = searchWithoutAuthorizationResponse(
      '?server=https%3A%2F%2Fhopper.wildflowerhealth.io&error=access_denied&error_description=no' +
        '&error_uri=https%3A%2F%2Fhopper.wildflowerhealth.io%2Fdocs' +
        '&iss=https%3A%2F%2Fhopper.wildflowerhealth.io'
    )

    // Assert
    expect(search).toBe('?server=https%3A%2F%2Fhopper.wildflowerhealth.io')
  })

  it('reduces an emptied query to the empty string, not a bare ?', () => {
    // Act / Assert
    expect(searchWithoutAuthorizationResponse('?code=abc&state=xyz')).toBe('')
  })
})

describe('isAuthorizationResponse', () => {
  it('recognises each response parameter as a return leg', () => {
    // Act / Assert — a code, or a bare state, or an error is all a return leg.
    expect(isAuthorizationResponse('?code=abc&state=xyz')).toBe(true)
    expect(isAuthorizationResponse('?state=xyz')).toBe(true)
    expect(isAuthorizationResponse('?error=access_denied')).toBe(true)
    expect(isAuthorizationResponse('?error_uri=https%3A%2F%2Fhopper.wildflowerhealth.io')).toBe(
      true
    )
  })

  it('does not mistake an ordinary configured load for a return leg', () => {
    // Act / Assert — `?server=` alone, nothing, or a SMART launch's `iss` is not a return.
    expect(isAuthorizationResponse('?server=https%3A%2F%2Fhopper.wildflowerhealth.io')).toBe(false)
    expect(isAuthorizationResponse('')).toBe(false)
    expect(
      isAuthorizationResponse('?iss=https%3A%2F%2Fhopper.wildflowerhealth.io&launch=xyz')
    ).toBe(false)
  })

  it('is true as soon as any one response parameter is present', () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.string({ minLength: 1 }), fc.string()),
        fc.constantFrom('code', 'state', 'error', 'error_description', 'error_uri'),
        fc.string(),
        (extras, name, value) => {
          // Arrange
          const params = new URLSearchParams(extras)
          params.set(name, value)

          // Act / Assert
          expect(isAuthorizationResponse(`?${params.toString()}`)).toBe(true)
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('is false for a query carrying no response parameter', () => {
    const RESPONSE_NAMES = new Set(['code', 'state', 'error', 'error_description', 'error_uri'])
    fc.assert(
      fc.property(
        fc.dictionary(
          fc.string({ minLength: 1 }).filter((key) => !RESPONSE_NAMES.has(key)),
          fc.string()
        ),
        (extras) => {
          // Act / Assert
          expect(isAuthorizationResponse(`?${new URLSearchParams(extras).toString()}`)).toBe(false)
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('tokenRequestBody', () => {
  it('redeems the code with the verifier and no client secret', () => {
    // Act
    const body = new URLSearchParams(
      tokenRequestBody({
        code: 'the-code',
        codeVerifier: 'the-verifier',
        redirectUri: 'https://server-docs.wildflowerhealth.io/',
        clientId: '664a01e8614050cd82ffe90350b81413',
      })
    )

    // Assert
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'authorization_code',
      code: 'the-code',
      redirect_uri: 'https://server-docs.wildflowerhealth.io/',
      client_id: '664a01e8614050cd82ffe90350b81413',
      code_verifier: 'the-verifier',
    })
  })
})

describe('parseTokenResponse', () => {
  it('reads an authorization server token response as a grant', () => {
    // Act
    const result = parseTokenResponse({
      access_token: 'header.payload.signature',
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'openid system/*.cruds',
    })

    // Assert
    expect(result).toEqual(
      Either.right({
        accessToken: 'header.payload.signature',
        scope: 'openid system/*.cruds',
        expiresInSeconds: 3600,
        patient: undefined,
      })
    )
  })

  it('reads a null or absent scope, lifetime and patient as unstated', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<Record<string, unknown>>(
          {},
          { scope: null, expires_in: null, patient: null }
        ),
        (optionals) => {
          // Act
          const result = parseTokenResponse({
            access_token: 'a-token',
            token_type: 'Bearer',
            ...optionals,
          })

          // Assert
          expect(result).toEqual(
            Either.right({
              accessToken: 'a-token',
              scope: undefined,
              expiresInSeconds: undefined,
              patient: undefined,
            })
          )
        }
      ),
      { numRuns: numRunsFor({ base: 10 }) }
    )
  })

  it('reads the patient a plain SMART server names as the launch context', () => {
    // Act — the SmartHealthIT launcher's answer once the reader picked a patient.
    const result = parseTokenResponse({
      access_token: 'a-token',
      token_type: 'Bearer',
      scope: 'launch/patient patient/*.read',
      patient: 'eb3271e1-ae1b-4644-9332-41e32c829486',
    })

    // Assert
    expect(Either.map(result, (grant) => grant.patient)).toEqual(
      Either.right('eb3271e1-ae1b-4644-9332-41e32c829486')
    )
  })

  it('accepts a bearer token type in any letter case', () => {
    fc.assert(
      fc.property(fc.mixedCase(fc.constant('bearer')), (tokenType) => {
        // Act
        const result = parseTokenResponse({ access_token: 'a-token', token_type: tokenType })

        // Assert
        expect(Either.isRight(result)).toBe(true)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('keeps no refresh token, because nothing outlives the tab to use one', () => {
    // Act
    const result = parseTokenResponse({
      access_token: 'a-token',
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'offline_access',
      refresh_token: 'the-refresh-token',
    })

    // Assert
    if (Either.isLeft(result)) throw new Error(result.left.reason)
    expect(JSON.stringify(result.right)).not.toContain('the-refresh-token')
  })

  it('surfaces an RFC 6749 §5.2 error body', () => {
    // Act
    const result = parseTokenResponse({
      error: 'invalid_grant',
      error_description: 'Invalid authorization grant',
    })

    // Assert
    if (Either.isRight(result)) throw new Error('expected the error body to be refused')
    expect(result.left._tag).toBe('TokenExchangeFailed')
    expect(result.left.reason).toContain('invalid_grant')
  })

  it('refuses a response with no access token', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<unknown>(
          {},
          { token_type: 'Bearer' },
          { access_token: '', token_type: 'Bearer' },
          { access_token: 42, token_type: 'Bearer' },
          'a string',
          null,
          []
        ),
        (body) => {
          // Act / Assert
          expect(Either.isLeft(parseTokenResponse(body))).toBe(true)
        }
      ),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('never accepts a token the client could not send as a bearer', () => {
    fc.assert(
      fc.property(
        fc.string().filter((type) => type.toLowerCase() !== 'bearer'),
        (tokenType) => {
          // Act
          const result = parseTokenResponse({ access_token: 'a-token', token_type: tokenType })

          // Assert
          expect(Either.isLeft(result)).toBe(true)
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

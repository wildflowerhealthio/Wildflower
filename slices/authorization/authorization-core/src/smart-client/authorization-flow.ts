/**
 * The pure half of the authorization-code flow: the URL the reader is sent to
 * (a standalone launch, or an EHR launch when the app hands one in), the record
 * that has to survive the redirect, what comes back, and the token exchange's
 * request and response shapes.
 *
 * Nothing here touches the DOM, storage or the network — `sign-in.ts` supplies
 * those — so every rule the flow depends on (state must match, a token response
 * must actually carry a bearer token, the authorization parameters must be
 * scrubbed from the URL afterwards) is unit-testable.
 *
 * Every fallible step is an `Either` with a tagged error on the left, and
 * "there is no sign-in in progress" is an `Option`, not a failure — so
 * `sign-in.ts` can `yield*` all of it into one Effect and the two cases stay
 * distinguishable at the end. Everything read back from outside (storage, the
 * redirect query, the token endpoint) is decoded with a Schema before any rule
 * looks at it.
 */

import { Data, Either, Match, Option, Schema } from 'effect'

import { ResponseIssuer, SmartServer } from './smart-discovery.ts'

/**
 * Raised when a returning authorization cannot be completed: the server refused
 * it, or the response does not match the request this tab made.
 */
class AuthorizationRejected extends Data.TaggedError('AuthorizationRejected')<{
  readonly reason: string
}> {}

/**
 * Raised when the token endpoint's answer is not a grant this client can use —
 * an RFC 6749 §5.2 error body, a missing token, or a token type it cannot send.
 */
class TokenExchangeFailed extends Data.TaggedError('TokenExchangeFailed')<{
  readonly reason: string
}> {}

/**
 * What the client must remember across the redirect to the authorization
 * server: the PKCE verifier it will redeem the code with, the `state` and the
 * issuer it will check the return against, the target the sign-in was started
 * for, and where the app asked to land once it is signed in. The registered
 * redirect URI carries no query string, so neither `?server=` nor a return path
 * can ride back in the URL, and both travel here instead.
 *
 * This is the one thing that touches `sessionStorage`, because a full-page
 * redirect leaves no other way to carry it. It holds **no credential**: the
 * verifier is worthless without the code, and the record is deleted the moment
 * the client returns. The access token itself never goes near storage — see
 * `slices/authorization/docs/Auth Token Storage Explanation.md`.
 *
 * Every field the exchange needs is required: a half-written record cannot
 * complete a sign-in, and treating it as one would send a request with
 * `undefined` in it.
 */
const RetainedSignInRequest = Schema.Struct({
  state: Schema.NonEmptyString,
  codeVerifier: Schema.NonEmptyString,
  /**
   * The kind of server discovery found where the sign-in started, and its
   * FHIR base: the return leg hands it to the `Session`, since only the
   * outbound leg asked.
   */
  smartServer: SmartServer,
  tokenEndpoint: Schema.NonEmptyString,
  /** What the authorization response must say about its issuer, as discovery decided. */
  responseIssuer: ResponseIssuer,
  /**
   * The in-app path to land on after the sign-in, as the app handed it to
   * `beginSignIn`: raw, so the app sanitises it before navigating. Absent when
   * the app named none.
   */
  returnTo: Schema.optional(Schema.NonEmptyString),
})
type RetainedSignInRequest = Schema.Schema.Type<typeof RetainedSignInRequest>

/**
 * The retained request as the string form the `RetainedSignInRequestStore`
 * keeps (`sign-in-services.ts`).
 */
const serializeRetainedSignInRequest = (retained: RetainedSignInRequest): string =>
  JSON.stringify(retained)

const decodeRetainedSignInRequest = Schema.decodeUnknownOption(
  Schema.parseJson(RetainedSignInRequest)
)

/**
 * `raw` read back as a retained request, or `None` when it is absent or not one.
 * Absence is not an error here — most page loads have no record — so the caller
 * decides whether a missing one matters.
 */
const parseRetainedSignInRequest = (raw: string | null): Option.Option<RetainedSignInRequest> =>
  Option.flatMap(Option.fromNullable(raw), decodeRetainedSignInRequest)

/**
 * An OAuth error: what the authorization server redirects back with instead of
 * a code (RFC 6749 §4.1.2.1), and what the token endpoint answers instead of a
 * token (§5.2).
 */
const OAuthError = Schema.Struct({
  error: Schema.String,
  error_description: Schema.optionalWith(Schema.String, { nullable: true }),
})
type OAuthError = Schema.Schema.Type<typeof OAuthError>

const decodeOAuthError = Schema.decodeUnknownOption(OAuthError)

/** `error` with its human-readable description, when the server gave one. */
const describeOAuthError = ({ error, error_description }: OAuthError): string =>
  error_description === undefined ? error : `${error} (${error_description})`

/**
 * Why the server refused the sign-in: its own sentence when it gave one, and
 * the bare `error` code only when it didn't. The code is never shown beside a
 * sentence.
 */
const signInRefusalReason = ({ error, error_description }: OAuthError): string =>
  error_description === undefined || error_description === ''
    ? `The server refused the sign-in: ${error}.`
    : `The server refused the sign-in. ${error_description}`

/** Everything the authorization request carries beyond the endpoint itself. */
interface AuthorizationRequestParameters {
  readonly clientId: string
  readonly redirectUri: string
  readonly scope: string
  readonly state: string
  readonly codeChallenge: string
  /**
   * SMART's `aud`: the FHIR base the resulting token is meant for. Sent because
   * SMART specifies it for a standalone and an EHR launch alike: the FHIR base
   * whose SMART configuration `beginSignIn`'s discovery found.
   */
  readonly audience: string
  /**
   * SMART's `launch`: the EHR launch this sign-in answers, as the launching
   * system handed it over. Absent for a standalone launch, which sends none;
   * an empty one counts as absent, as `arrivingSmartLaunchFrom` reads it.
   */
  readonly launch?: string
  /**
   * OpenID Connect's `prompt`, sent as `consent` only. A Wildflower server
   * reads it as "show the limited page again": a browser whose session holds
   * less than the app asks for stops there even after it went on past it for
   * this app before, so it can ask the Owner to widen its session. Absent for
   * an ordinary sign-in.
   */
  readonly prompt?: 'consent'
}

/**
 * The URL to send the reader's browser to (RFC 6749 §4.1.1 + RFC 7636 §4.3).
 *
 * Parameters are appended to whatever the discovery document advertised, so an
 * `authorization_endpoint` that already carries a query keeps it. `launch` is
 * sent only when the request carries a non-empty one, and `prompt` only when
 * it carries one.
 */
const authorizationRequestUrl = (
  authorizationEndpoint: string,
  parameters: AuthorizationRequestParameters
): string => {
  const url = new URL(authorizationEndpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', parameters.clientId)
  url.searchParams.set('redirect_uri', parameters.redirectUri)
  url.searchParams.set('scope', parameters.scope)
  url.searchParams.set('state', parameters.state)
  url.searchParams.set('code_challenge', parameters.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('aud', parameters.audience)
  if (parameters.launch !== undefined && parameters.launch !== '') {
    url.searchParams.set('launch', parameters.launch)
  }
  if (parameters.prompt !== undefined) {
    url.searchParams.set('prompt', parameters.prompt)
  }
  return url.toString()
}

/**
 * What an authorization response says of where it belongs, whether it carries
 * a code or an error: the `state` of the request it answers (RFC 6749 §4.1.2),
 * and the `iss` that names the server, when it sends one (RFC 9207).
 */
const ResponseOrigin = Schema.Struct({
  state: Schema.optional(Schema.String),
  iss: Schema.optionalWith(Schema.String, { as: 'Option', exact: true }),
})
type ResponseOrigin = Schema.Schema.Type<typeof ResponseOrigin>

/** A code the authorization server redirected back with (RFC 6749 §4.1.2). */
const ReturnedCode = Schema.Struct({ code: Schema.String, ...ResponseOrigin.fields })

const decodeReturnedCode = Schema.decodeUnknownOption(ReturnedCode)

/** An error the authorization server redirected back with (RFC 6749 §4.1.2.1). */
const ReturnedError = Schema.Struct({ ...OAuthError.fields, ...ResponseOrigin.fields })

const decodeReturnedError = Schema.decodeUnknownOption(ReturnedError)

/**
 * Why a response naming `named` as its `iss` (`None` when it names none) cannot
 * be the answer to a request held to `responseIssuer`, or `None` when it can
 * (RFC 9207 §2.4). A named issuer is compared exactly, as written.
 */
const responseIssuerRejection = (
  responseIssuer: ResponseIssuer,
  named: Option.Option<string>
): Option.Option<AuthorizationRejected> => {
  const fromAnotherServer = new AuthorizationRejected({
    reason:
      'The sign-in came back from a different server than the one it was sent to, so it ' +
      'was discarded.',
  })
  const namedOtherThan = (issuer: string): Option.Option<AuthorizationRejected> =>
    named.pipe(
      Option.filter((name) => name !== issuer),
      Option.as(fromAnotherServer)
    )
  return Match.value(responseIssuer).pipe(
    Match.tagsExhaustive({
      ResponseIssuerUnbound: () =>
        Option.as(
          named,
          new AuthorizationRejected({
            reason:
              'The sign-in came back naming an issuer that the server’s SMART configuration ' +
              'does not give at the server’s own address, so it was discarded.',
          })
        ),
      ResponseIssuerAllowed: ({ issuer }) => namedOtherThan(issuer),
      ResponseIssuerRequired: ({ issuer }) =>
        Option.isNone(named)
          ? Option.some(
              new AuthorizationRejected({
                reason:
                  'The sign-in came back without naming its server, though the server said ' +
                  'it would, so it was discarded.',
              })
            )
          : namedOtherThan(issuer),
    })
  )
}

/**
 * Why a response from `origin` cannot be the answer to the `retained` request,
 * or `None` when it can. The `state` check is the CSRF gate (RFC 6749 §10.12),
 * and the issuer check ({@link responseIssuerRejection}) holds the response to
 * the server the sign-in was sent to.
 */
const responseRejection = (
  origin: ResponseOrigin,
  retained: RetainedSignInRequest
): Option.Option<AuthorizationRejected> =>
  origin.state === retained.state
    ? responseIssuerRejection(retained.responseIssuer, origin.iss)
    : Option.some(
        new AuthorizationRejected({
          reason: 'The sign-in came back with the wrong state parameter, so it was discarded.',
        })
      )

/**
 * Whether a response from `origin` answers the `retained` request. An error
 * response that doesn't could have been written by anyone who can make a link
 * to the page, so what it says must not be shown as the server's words.
 */
const answersRetainedRequest = (
  origin: ResponseOrigin,
  retained: Option.Option<RetainedSignInRequest>
): boolean =>
  Option.exists(retained, (request) => Option.isNone(responseRejection(origin, request)))

/** A code that passed the `state` and issuer checks, with the request it belongs to. */
interface RedeemableCode {
  readonly code: string
  readonly retained: RetainedSignInRequest
}

/**
 * Read `search` as the tail end of an authorization-code flow: `None` when this
 * is an ordinary page load, a {@link RedeemableCode} when a code came back for
 * the request this tab made, and an {@link AuthorizationRejected} when it came
 * back but cannot be completed.
 *
 * Both of {@link responseRejection}'s checks are deliberately strict: a `code`
 * with no stashed record, or that does not answer the one there is, is a
 * failure, never something to redeem anyway, and it is refused before its
 * verifier goes to the server's token endpoint. An error response is a failure
 * either way, and gives the server's reason only when it answers the record
 * ({@link answersRetainedRequest}).
 */
const authorizationRedirectOutcome = (
  search: string,
  retained: Option.Option<RetainedSignInRequest>
): Either.Either<Option.Option<RedeemableCode>, AuthorizationRejected> => {
  const params = Object.fromEntries(new URLSearchParams(search))
  const refusal = decodeReturnedError(params)
  if (Option.isSome(refusal)) {
    return Either.left(
      new AuthorizationRejected({
        reason: answersRetainedRequest(refusal.value, retained)
          ? signInRefusalReason(refusal.value)
          : 'A sign-in came back with an error, but it is not one this page is waiting for. ' +
            'Sign in again.',
      })
    )
  }
  const returned = decodeReturnedCode(params)
  if (Option.isNone(returned)) return Either.right(Option.none())
  if (Option.isNone(retained)) {
    return Either.left(
      new AuthorizationRejected({
        reason:
          'This page received an authorization code it did not ask for, or the ' +
          'browser dropped the request it belongs to. Sign in again.',
      })
    )
  }
  const rejection = responseRejection(returned.value, retained.value)
  if (Option.isSome(rejection)) return Either.left(rejection.value)
  return Either.right(Option.some({ code: returned.value.code, retained: retained.value }))
}

/**
 * The authorization-response parameters that mark a return leg (RFC 6749
 * §4.1.2, and §4.1.2.1 for the error ones): any one of them makes a page load
 * a return from `/oauth/authorize`.
 */
const AUTHORIZATION_RESPONSE_MARKERS = [
  'code',
  'state',
  'error',
  'error_description',
  'error_uri',
] as const

/**
 * Every authorization-response parameter, none of which may linger in the URL:
 * the {@link AUTHORIZATION_RESPONSE_MARKERS}, and the `iss` an authorization
 * server may add beside them to name itself (RFC 9207). `iss` alone marks no
 * return: it is also how a SMART launch names its FHIR server.
 */
const AUTHORIZATION_RESPONSE_PARAMS = [...AUTHORIZATION_RESPONSE_MARKERS, 'iss'] as const

/**
 * Whether `search` carries an authorization response — the marker of a return leg
 * from `/oauth/authorize`, whichever way it turns out.
 *
 * `main.ts` uses it to decide the two things that must happen on *every* return,
 * not just a successful one: defer mounting the reference until the sign-in
 * resolves, and scrub the response out of the address bar afterwards.
 */
const isAuthorizationResponse = (search: string): boolean => {
  const params = new URLSearchParams(search)
  return AUTHORIZATION_RESPONSE_MARKERS.some((name) => params.has(name))
}

/**
 * `search` with the authorization response stripped out, the authorization
 * server's `iss` included, keeping everything else (notably `?server=`).
 *
 * The code is single-use and already redeemed by the time this is written back,
 * but leaving it in the address bar would put it in history, in a shared link
 * and in any referrer — so the client scrubs it either way. The result includes
 * the leading `?` unless it is empty.
 */
const searchWithoutAuthorizationResponse = (search: string): string => {
  const params = new URLSearchParams(search)
  for (const name of AUTHORIZATION_RESPONSE_PARAMS) params.delete(name)
  const query = params.toString()
  return query === '' ? '' : `?${query}`
}

/**
 * The `application/x-www-form-urlencoded` body of the token request (RFC 6749
 * §4.1.3 + RFC 7636 §4.5). No client secret: this is a public client, and PKCE
 * is what binds the redemption to the browser that started the flow.
 */
const tokenRequestBody = (input: {
  readonly code: string
  readonly codeVerifier: string
  readonly redirectUri: string
  readonly clientId: string
}): string =>
  new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId,
    code_verifier: input.codeVerifier,
  }).toString()

/**
 * A successful token response (RFC 6749 §5.1) carrying a token this client can
 * send. Only a `Bearer` token is accepted, because a bearer header is the only
 * thing the client knows how to send. A refresh token is not read: the client
 * keeps no credential past the tab, so there is nothing for it to refresh into.
 */
const BearerTokenResponse = Schema.Struct({
  access_token: Schema.NonEmptyString,
  token_type: Schema.String.pipe(Schema.filter((type) => type.toLowerCase() === 'bearer')),
  scope: Schema.optionalWith(Schema.String, { nullable: true }),
  expires_in: Schema.optionalWith(Schema.Finite, { nullable: true }),
  patient: Schema.optionalWith(Schema.String, { nullable: true }),
})

const decodeBearerTokenResponse = Schema.decodeUnknownEither(BearerTokenResponse)

/** A usable token response, reduced to what the client keeps. */
interface AccessGrant {
  readonly accessToken: string
  /**
   * The scopes actually granted — the Owner's narrowing, not what was asked —
   * or `undefined` when the response left `scope` out, which RFC 6749 §5.1
   * allows only when the grant is the requested scope.
   */
  readonly scope: string | undefined
  /** Seconds the token is good for, when the server said. */
  readonly expiresInSeconds: number | undefined
  /**
   * The id of the patient in context (SMART App Launch's `patient` launch
   * context), when the server named one — a plain SMART server does once the
   * reader picks a patient during authorization.
   */
  readonly patient: string | undefined
}

/**
 * A token-endpoint response read as a grant, or the reason it is not one. An
 * RFC 6749 §5.2 error body is reported with the server's own error; anything
 * else that is not a {@link BearerTokenResponse} gets one generic reason.
 */
const parseTokenResponse = (body: unknown): Either.Either<AccessGrant, TokenExchangeFailed> => {
  const refusal = decodeOAuthError(body)
  if (Option.isSome(refusal)) {
    return Either.left(
      new TokenExchangeFailed({
        reason: `The token request was rejected: ${describeOAuthError(refusal.value)}.`,
      })
    )
  }
  return decodeBearerTokenResponse(body).pipe(
    Either.map((response) => ({
      accessToken: response.access_token,
      scope: response.scope,
      expiresInSeconds: response.expires_in,
      patient: response.patient,
    })),
    Either.mapLeft(
      () =>
        new TokenExchangeFailed({
          reason: 'The token endpoint did not return a usable bearer token.',
        })
    )
  )
}

export {
  answersRetainedRequest,
  AuthorizationRejected,
  TokenExchangeFailed,
  serializeRetainedSignInRequest,
  parseRetainedSignInRequest,
  authorizationRequestUrl,
  authorizationRedirectOutcome,
  searchWithoutAuthorizationResponse,
  isAuthorizationResponse,
  tokenRequestBody,
  parseTokenResponse,
}
export type {
  RetainedSignInRequest,
  AuthorizationRequestParameters,
  RedeemableCode,
  ResponseOrigin,
  AccessGrant,
}

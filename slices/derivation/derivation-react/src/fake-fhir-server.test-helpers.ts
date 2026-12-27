/**
 * An in-memory FHIR server for the tests of this package and of an app that
 * reads a rule through it (`./test-helpers`), behind `fhir-r4-react`'s stub
 * transport: searches answered from its store a few entries a page, with
 * `next` links; a resource read by its type and id; and transaction Bundles
 * applied whole or refused whole. A test drives the real SMART runtime and
 * asserts what went on the wire.
 *
 * @packageDocumentation
 */
import { HttpClientResponse, type HttpClientRequest } from '@effect/platform'
import type { SmartRuntime } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  answerEveryRequest,
  type StubAnswer,
  stubSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { Effect, Option, Schema } from 'effect'

/** How many entries one search page holds: few, so every read pages. */
const PAGE_SIZE = 10

/** The fields of a stored resource a search reads. */
const SearchedFields = Schema.Struct({
  resourceType: Schema.String,
  id: Schema.String,
  subject: Schema.optional(Schema.Struct({ reference: Schema.optional(Schema.String) })),
  code: Schema.optional(
    Schema.Struct({
      coding: Schema.optional(
        Schema.Array(
          Schema.Struct({
            system: Schema.optional(Schema.String),
            code: Schema.optional(Schema.String),
          })
        )
      ),
    })
  ),
})
const searchedFieldsOf = Schema.decodeUnknownSync(SearchedFields)

/** One PUT of a transaction, as the server received it. */
interface Put {
  /** `Type/id`. */
  readonly url: string
  readonly resource: unknown
}

const TransactionBody = Schema.parseJson(
  Schema.Struct({
    type: Schema.Literal('transaction'),
    entry: Schema.Array(
      Schema.Struct({
        request: Schema.Struct({ method: Schema.Literal('PUT'), url: Schema.String }),
        resource: Schema.Unknown,
      })
    ),
  })
)
const transactionBodyOf = Schema.decodeUnknownSync(TransactionBody)

const WireRecord = Schema.Record({ key: Schema.String, value: Schema.Unknown })
const wireRecordOf = Schema.decodeUnknownSync(WireRecord)

interface FakeFhirServer {
  /** The runtime a SMART app runs over, connected to this server. */
  readonly runtime: SmartRuntime
  /** Store `wire` as the server holds it, at version 1. */
  readonly seed: (wire: unknown) => void
  /** The stored resources of `resourceType`, as their wire JSON. */
  readonly storedOf: (resourceType: string) => ReadonlyArray<unknown>
  /** Each search the server answered, its URL as sent, in order. Reads by id are not searches. */
  readonly searches: ReadonlyArray<string>
  /** Each read by id (`Type/id`) the server answered, its URL as sent, in order. */
  readonly reads: ReadonlyArray<string>
  /** Each transaction the server applied, its PUTs in order. */
  readonly transactions: ReadonlyArray<ReadonlyArray<Put>>
  /** Refuse the next transaction whole, after `applyingFirst` more are applied. */
  readonly refuseTransaction: (applyingFirst: number) => void
  /** Fail every request for a later page of a search: the first page of each is answered. */
  readonly failLaterPages: () => void
  /** Answer every page again, after {@link FakeFhirServer.failLaterPages}. */
  readonly answerEveryPageAgain: () => void
  /** Make every later transaction a defect in the client, not an answer from the server. */
  readonly crashTransactions: () => void
  /**
   * Fail every search, first pages included, once `appliedCount` transactions
   * in all are applied. Reads by id are answered as before.
   */
  readonly failSearchesOnceApplied: (appliedCount: number) => void
  /** Apply the next transaction, then answer it with an error: it landed, and the answer says not. */
  readonly loseNextTransactionAnswer: () => void
  /** Hold every search's answer until the returned function is called. Reads by id are answered at once. */
  readonly holdSearches: () => () => void
  /** Fail every read by id with a 500 until the returned function is called. Searches are answered as before. */
  readonly failReads: () => () => void
  /** Hold every read by id's answer until the returned function is called. Searches are answered as before. */
  readonly holdReads: () => () => void
}

/** The `system|code` tokens a resource's `code` carries. */
const codeTokensOf = (fields: typeof SearchedFields.Type): ReadonlyArray<string> =>
  (fields.code?.coding ?? []).map(({ system, code }) => `${system ?? ''}|${code ?? ''}`)

/** How a fake server answers searches. */
interface SearchBehaviour {
  /** Whether a search's `patient` narrows what it finds; a careless server answers every patient's. */
  readonly honoursPatient: boolean
}

/**
 * Whether a stored resource matches a search's `code` (a comma-separated OR)
 * and, when the server honours it, its `patient`.
 */
const matches = (
  fields: typeof SearchedFields.Type,
  params: URLSearchParams,
  { honoursPatient }: SearchBehaviour
): boolean => {
  const patient = params.get('patient')
  const codes = params.get('code')
  return (
    (!honoursPatient || patient === null || fields.subject?.reference === patient) &&
    (codes === null || codes.split(',').some((token) => codeTokensOf(fields).includes(token)))
  )
}

/** `body` as the server's JSON answer to `request`, at `status`. */
const answerOf = (
  request: HttpClientRequest.HttpClientRequest,
  body: unknown,
  status = 200
): HttpClientResponse.HttpClientResponse =>
  HttpClientResponse.fromWeb(request, Response.json(body, { status }))

const bodyTextOf = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === 'Uint8Array' ? new TextDecoder().decode(request.body.body) : ''

/**
 * The `Type/id` a GET reads, when its path names a type and an id; none
 * when it searches a type. The one place the server tells a read from a
 * search.
 */
const readByIdOf = (request: HttpClientRequest.HttpClientRequest): Option.Option<string> => {
  const [resourceType, id] = new URL(request.url).pathname
    .split('/')
    .filter((segment) => segment !== '')
    .map(decodeURIComponent)
  return resourceType === undefined || id === undefined
    ? Option.none()
    : Option.some(`${resourceType}/${id}`)
}

const fakeFhirServer = (
  searchBehaviour: SearchBehaviour = { honoursPatient: true }
): FakeFhirServer => {
  const searches: string[] = []
  const store = new Map<string, { readonly versionId: number; readonly wire: unknown }>()
  const transactions: Put[][] = []
  let transactionsBeforeRefusal: number | null = null
  let laterPagesFail = false
  let transactionsCrash = false
  let searchesFailOnceApplied: number | null = null
  let nextTransactionAnswerLost = false

  const put = (url: string, wire: unknown): void => {
    const versionId = (store.get(url)?.versionId ?? 0) + 1
    const fields = wireRecordOf(JSON.parse(JSON.stringify(wire)))
    store.set(url, {
      versionId,
      wire: {
        ...fields,
        meta: { ...wireRecordOf(fields['meta'] ?? {}), versionId: String(versionId) },
      },
    })
  }

  const search = (
    request: HttpClientRequest.HttpClientRequest
  ): HttpClientResponse.HttpClientResponse => {
    searches.push(request.url)
    const url = new URL(request.url)
    const offset = Number(url.searchParams.get('_offset') ?? '0')
    const searchesFail =
      searchesFailOnceApplied !== null && transactions.length >= searchesFailOnceApplied
    if (searchesFail || (offset > 0 && laterPagesFail)) {
      return answerOf(request, { resourceType: 'OperationOutcome', issue: [] }, 500)
    }
    const resourceType = url.pathname.split('/').at(-1) ?? ''
    const found = [...store.values()]
      .map(({ wire }) => wire)
      .filter((wire) => {
        const fields = searchedFieldsOf(wire)
        return (
          fields.resourceType === resourceType && matches(fields, url.searchParams, searchBehaviour)
        )
      })
    const next = new URL(url)
    next.searchParams.set('_offset', String(offset + PAGE_SIZE))
    return answerOf(request, {
      resourceType: 'Bundle',
      type: 'searchset',
      entry: found.slice(offset, offset + PAGE_SIZE).map((resource) => ({ resource })),
      link: offset + PAGE_SIZE < found.length ? [{ relation: 'next', url: next.href }] : [],
    })
  }

  const transaction = (
    request: HttpClientRequest.HttpClientRequest
  ): HttpClientResponse.HttpClientResponse => {
    if (transactionsBeforeRefusal === 0) {
      transactionsBeforeRefusal = null
      return answerOf(
        request,
        {
          resourceType: 'OperationOutcome',
          issue: [{ severity: 'error', code: 'processing', diagnostics: 'transaction refused' }],
        },
        500
      )
    }
    if (transactionsBeforeRefusal !== null) transactionsBeforeRefusal -= 1
    const { entry } = transactionBodyOf(bodyTextOf(request))
    const puts = entry.map(({ request: { url }, resource }) => ({ url, resource }))
    for (const { url, resource } of puts) put(url, resource)
    transactions.push(puts)
    if (nextTransactionAnswerLost) {
      nextTransactionAnswerLost = false
      return answerOf(request, { resourceType: 'OperationOutcome', issue: [] }, 502)
    }
    return answerOf(request, {
      resourceType: 'Bundle',
      type: 'transaction-response',
      entry: puts.map(() => ({ response: { status: '200 OK' } })),
    })
  }

  let searchesHeld: Promise<void> = Promise.resolve()
  let readsHeld: Promise<void> = Promise.resolve()

  const reads: string[] = []
  let readsFail = false

  /** A read of one resource by `Type/id`: what the store holds there, or a 404; a 500 while reads fail. */
  const read = (
    request: HttpClientRequest.HttpClientRequest,
    url: string
  ): HttpClientResponse.HttpClientResponse => {
    reads.push(request.url)
    if (readsFail) return answerOf(request, { resourceType: 'OperationOutcome', issue: [] }, 500)
    return Option.match(Option.fromNullable(store.get(url)), {
      onNone: () =>
        answerOf(
          request,
          {
            resourceType: 'OperationOutcome',
            issue: [{ severity: 'error', code: 'not-found', diagnostics: `no ${url}` }],
          },
          404
        ),
      onSome: ({ wire }) => answerOf(request, wire),
    })
  }

  /** A GET's answer: a read when its path names a type and an id, a search otherwise. */
  const get = (
    request: HttpClientRequest.HttpClientRequest
  ): HttpClientResponse.HttpClientResponse =>
    Option.match(readByIdOf(request), {
      onNone: () => search(request),
      onSome: (url) => read(request, url),
    })

  const answer: StubAnswer = (request) => {
    if (request.method === 'GET') {
      const held = Option.isSome(readByIdOf(request)) ? readsHeld : searchesHeld
      return Effect.promise(() => held).pipe(Effect.map(() => get(request)))
    }
    return transactionsCrash
      ? Effect.die(new Error('the client crashed'))
      : Effect.sync(() => transaction(request))
  }
  const { runtime } = stubSmartRuntime(answerEveryRequest(answer))

  return {
    runtime,
    seed: (wire) => {
      const { resourceType, id } = searchedFieldsOf(wire)
      put(`${resourceType}/${id}`, wire)
    },
    storedOf: (resourceType) =>
      [...store.entries()]
        .filter(([url]) => url.startsWith(`${resourceType}/`))
        .map(([, { wire }]) => wire),
    searches,
    reads,
    transactions,
    refuseTransaction: (applyingFirst) => {
      transactionsBeforeRefusal = applyingFirst
    },
    failLaterPages: () => {
      laterPagesFail = true
    },
    answerEveryPageAgain: () => {
      laterPagesFail = false
    },
    crashTransactions: () => {
      transactionsCrash = true
    },
    failSearchesOnceApplied: (appliedCount) => {
      searchesFailOnceApplied = appliedCount
    },
    loseNextTransactionAnswer: () => {
      nextTransactionAnswerLost = true
    },
    holdReads: () => {
      let release: (() => void) | undefined
      readsHeld = new Promise((resolve) => {
        release = resolve
      })
      return () => {
        release?.()
        readsHeld = Promise.resolve()
      }
    },
    failReads: () => {
      readsFail = true
      return () => {
        readsFail = false
      }
    },
    holdSearches: () => {
      let release: (() => void) | undefined
      searchesHeld = new Promise((resolve) => {
        release = resolve
      })
      return () => {
        release?.()
        searchesHeld = Promise.resolve()
      }
    },
  }
}

export { fakeFhirServer, PAGE_SIZE }
export type { FakeFhirServer, Put, SearchBehaviour }

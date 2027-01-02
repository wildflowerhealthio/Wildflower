/**
 * The recordings of HFS in `test/snapshots/hfs`, and replaying one on an
 * in-process server.
 *
 * @packageDocumentation
 */
import { readdirSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'

import {
  DateTime,
  Effect,
  Option,
  Predicate,
  Random,
  Record as Rec,
  Schema,
  TestClock,
  TestContext,
} from 'effect'

import { type FhirRequest, type FhirResponse, RequestBody, Server } from './index.ts'

const RECORDINGS_FOLDER = new URL('./test/snapshots/hfs/', import.meta.url)

/** The base HFS answered as while it was recorded. */
const RECORDED_BASE_URL = new URL('https://fhir.example')

/** The target that follows the `next` link of the answer before it. */
const NEXT_PAGE = '<next page>'
/** Stands for a time the server stamped. */
const TIME = '<time>'
/** Stands for a page's cursor, in a link. */
const CURSOR = '<cursor>'
/** Stands for the nth id the server made up. */
const MADE_UP_ID = /<id \d+>/

const Answer = Schema.Struct({
  status: Schema.Int,
  eTag: Schema.NullOr(Schema.String),
  lastModified: Schema.NullOr(Schema.String),
  location: Schema.NullOr(Schema.String),
  body: Schema.Unknown,
})
type Answer = typeof Answer.Type

const RecordedRequest = Schema.Struct({
  method: Schema.String,
  target: Schema.String,
  ifMatch: Schema.optionalWith(Schema.String, { as: 'Option' }),
  json: Schema.optionalWith(Schema.Unknown, { as: 'Option' }),
  form: Schema.optionalWith(Schema.String, { as: 'Option' }),
})
type RecordedRequest = typeof RecordedRequest.Type

const Recording = Schema.Struct({
  about: Schema.String,
  exchanges: Schema.Array(
    Schema.Struct({ name: Schema.String, request: RecordedRequest, answer: Answer })
  ),
})
type Recording = typeof Recording.Type

/** One request of a recording, with HFS's answer and the replaying server's, ready to compare. */
interface ReplayedExchange {
  readonly name: string
  readonly hfsAnswer: Answer
  readonly ownAnswer: Answer
}

/** Every recording, by its file's name without the extension. */
const allRecordings: ReadonlyMap<string, Recording> = new Map(
  readdirSync(RECORDINGS_FOLDER)
    .filter((fileName) => fileName.endsWith('.json'))
    .map((fileName) => [
      basename(fileName, '.json'),
      Schema.decodeUnknownSync(Schema.parseJson(Recording))(
        readFileSync(new URL(fileName, RECORDINGS_FOLDER), 'utf8')
      ),
    ])
)

/** `answer` in the shape a recording holds one. */
const recordedShapeOf = ({ status, eTag, lastModified, location, body }: FhirResponse): Answer => ({
  status,
  eTag: Option.getOrNull(eTag),
  lastModified: Option.getOrNull(Option.map(lastModified, DateTime.formatIso)),
  location: Option.getOrNull(Option.map(location, ({ href }) => href)),
  body,
})

/** Stands for what a server says of an issue, which is its own to word. */
const WORDING = '<wording>'

/** `issue` with its wording taken out, but not where it says it. */
const withoutWordingOf = (issue: Readonly<Record<string, unknown>>): unknown => ({
  ...issue,
  ...('diagnostics' in issue ? { diagnostics: WORDING } : {}),
  ...(Predicate.isRecord(issue['details']) && 'text' in issue['details']
    ? { details: { ...issue['details'], text: WORDING } }
    : {}),
})

/** `json` with the wording of every OperationOutcome in it taken out. */
const withoutWording = (json: unknown): unknown => {
  if (Array.isArray(json)) return json.map(withoutWording)
  if (!Predicate.isRecord(json)) return json
  if (json['resourceType'] === 'OperationOutcome' && Array.isArray(json['issue'])) {
    return { ...json, issue: json['issue'].filter(Predicate.isRecord).map(withoutWordingOf) }
  }
  return Rec.map(json, withoutWording)
}

/** A literal's characters that a pattern reads as its own. */
const PATTERN_CHARACTERS = /[.*+?^${}()|[\]\\]/g

/** The day a replay's clock starts at the beginning of, and never leaves. */
const REPLAY_DAY = '1970-01-01'

/**
 * Puts HFS's placeholders into own answers, so that the two can be compared
 * whole. One belongs to one replay: an id made up once is the same
 * placeholder from then on and no other, and a different id in its place stays
 * as it is.
 */
const makePlaceholders = (): ((recorded: unknown, own: unknown) => unknown) => {
  const madeUpIds = new Map<string, string>()

  const inText = (recorded: string, own: string): string => {
    if (recorded === TIME) return own.startsWith(REPLAY_DAY) ? TIME : own
    const [idPlaceholder] = MADE_UP_ID.exec(recorded) ?? []
    const pattern = recorded
      .replace(PATTERN_CHARACTERS, String.raw`\$&`)
      .replace(CURSOR, '[^&]+')
      .replace(MADE_UP_ID, '([A-Za-z0-9.-]{1,64})')
    const [matched, id] = new RegExp(`^${pattern}$`).exec(own) ?? []
    if (matched === undefined) return own
    if (idPlaceholder === undefined || id === undefined) return recorded
    if (!madeUpIds.has(idPlaceholder) && ![...madeUpIds.values()].includes(id)) {
      madeUpIds.set(idPlaceholder, id)
    }
    return madeUpIds.get(idPlaceholder) === id ? recorded : own
  }

  const inJson = (recorded: unknown, own: unknown): unknown => {
    if (typeof recorded === 'string' && typeof own === 'string') return inText(recorded, own)
    if (Array.isArray(recorded) && Array.isArray(own)) {
      return own.map((item: unknown, index) => inJson(recorded[index], item))
    }
    if (Predicate.isRecord(recorded) && Predicate.isRecord(own)) {
      return Rec.map(own, (value, name) => inJson(recorded[name], value))
    }
    return own
  }
  return inJson
}

/** The target of `answer`'s `next` link, under `baseUrl`. */
const nextPageTargetOf = (baseUrl: URL, answer: FhirResponse): Option.Option<string> =>
  Option.flatMap(decodeLinks(answer.body), ({ link }) =>
    Option.fromNullable(link.find(({ relation }) => relation === 'next'))
  ).pipe(Option.map(({ url }) => url.replace(baseUrl.href, '').replace(/^\//, '')))

const decodeLinks = Schema.decodeUnknownOption(
  Schema.Struct({
    link: Schema.Array(Schema.Struct({ relation: Schema.String, url: Schema.String })),
  })
)

const requestAt = (
  target: string,
  { method, ifMatch, json, form }: RecordedRequest
): FhirRequest => ({
  method,
  target,
  ifMatch,
  body: Option.orElse(
    Option.map(json, (resource) => RequestBody.Json({ json: resource })),
    () => Option.map(form, (text) => RequestBody.Form({ parameters: new URLSearchParams(text) }))
  ),
})

/**
 * `recording`'s requests sent in order to an in-process server that starts
 * empty, a second apart, so that each write has a time of its own.
 */
const replay = ({ exchanges }: Recording): Promise<readonly ReplayedExchange[]> =>
  Effect.gen(function* () {
    const server = yield* Server.make({ baseUrl: RECORDED_BASE_URL, seedResources: [] })
    const withPlaceholders = makePlaceholders()
    const replayed: ReplayedExchange[] = []
    let nextPageTarget = Option.none<string>()
    for (const { name, request, answer: hfsAnswer } of exchanges) {
      yield* TestClock.adjust('1 second')
      const target =
        request.target === NEXT_PAGE
          ? Option.getOrElse(nextPageTarget, () => NEXT_PAGE)
          : request.target
      const response = yield* server.handle(requestAt(target, request))
      nextPageTarget = nextPageTargetOf(server.baseUrl, response)
      const ownAnswer = recordedShapeOf(response)
      replayed.push({
        name,
        hfsAnswer: { ...hfsAnswer, body: withoutWording(hfsAnswer.body) },
        ownAnswer: decodeAnswer(
          withPlaceholders(hfsAnswer, { ...ownAnswer, body: withoutWording(ownAnswer.body) })
        ),
      })
    }
    return replayed
  }).pipe(
    Effect.withRandom(Random.make('seed')),
    Effect.provide(TestContext.TestContext),
    Effect.runPromise
  )

const decodeAnswer = Schema.decodeUnknownSync(Answer)

export { allRecordings, replay }

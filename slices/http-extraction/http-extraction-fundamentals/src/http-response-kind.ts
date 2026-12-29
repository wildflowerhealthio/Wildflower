import type { DiagnosticQuestion } from '@wildflowerhealthio/import-diagnostics'
import { deepFreeze } from '@wildflowerhealthio/kitchen-sink'
import type { Effect, Option, ParseResult } from 'effect'

import { frozenQuestions } from './frozen-questions.ts'
import type { HttpMethod } from './http-method.ts'
import type { HttpResponse } from './http-response.ts'

/**
 * What a {@link HttpResponseKind.tryRecognize} match tells a router: how
 * specific the claim is.
 */
interface RecognizedUrlData {
  /** The number routing ranks by, highest wins — see the `Specificity` tiers. */
  readonly specificity: number
}

/**
 * Stateless, struct-shaped *definition* of an entity — not an entity
 * in and of itself, just a recipe a routing loop uses to recognize
 * matching responses and decode them. A concrete entity
 * (e.g. `PatientResponseKind`) is a value built by {@link make}, not an
 * instance; its `parse` closes over whatever schemas / decoders it
 * needs and takes the {@link HttpResponse} each call. Passing
 * the full response (not a pre-extracted slice of fields) keeps the
 * data flow visible: an entity can read `response.text()`,
 * `response.headers`, and `response.url` on demand without the
 * dispatcher having to know in advance which it'll need.
 */
interface HttpResponseKind<out TParsed> {
  /** Stable identifier, for logging and reporting which entity claimed a response. */
  readonly name: string
  /**
   * URL-match: `Some` a {@link RecognizedUrlData} when this entity claims the
   * (url, method) pair, `None` when it does not. Whichever loop walks the
   * entity list — over an archive or live sniffed traffic — routes each
   * response through this via `Extraction.routeTo`, which owns the ranking
   * rule. `method` is `Option.none()` when the source dropped it (HAR
   * `'UNKNOWN'`); a matcher built with `UrlMatch.make` never claims such a
   * request, since a `verb` list contains only real methods.
   */
  readonly tryRecognize: (
    url: string,
    method: Option.Option<HttpMethod>
  ) => Option.Option<RecognizedUrlData>
  /**
   * A *pure decode* (it never emits navigation) from {@link HttpResponse} to
   * the resource array, with `ParseError` in the error channel. An `Effect`
   * rather than an `Either` so entities can log progress and grow Effect-typed
   * dependencies (clock, randomness, …) without a signature change.
   */
  readonly parse: (
    response: HttpResponse
  ) => Effect.Effect<readonly TParsed[], ParseResult.ParseError>
  /**
   * The diagnostic questions answered from one response's body, read as
   * JSON the way `parse` reads it (`JsonFromResponse.parsed`), before `parse`'s schema
   * drops what it does not read. `Extraction.answerDiagnosticQuestions` asks them of
   * each response the kind claims, whether `parse` reads it or fails.
   */
  readonly bodyQuestions: readonly DiagnosticQuestion.Answerable<unknown>[]
}

/**
 * Shallow-clone + deep-freeze the supplied definition so callers cannot mutate
 * an entity after construction — a routing loop pins the matched entity per
 * response and assumes it stays put. Cloning only the known fields drops any
 * extra property on the caller's object.
 *
 * @remarks
 * `bodyQuestions` is frozen shallowly (`frozenQuestions`): a question
 * holds `Option`s, which `deepFreeze` must not reach.
 */
const make = <TParsed>(definition: HttpResponseKind<TParsed>): HttpResponseKind<TParsed> =>
  Object.freeze({
    ...deepFreeze({
      name: definition.name,
      tryRecognize: definition.tryRecognize,
      parse: definition.parse,
    }),
    bodyQuestions: frozenQuestions(definition.bodyQuestions),
  })

export { make }
export type { HttpResponseKind, RecognizedUrlData }

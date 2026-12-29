import { Effect, Match, Option, type ParseResult } from 'effect'

import type { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { Extraction, type HttpResponseKind } from '@wildflowerhealthio/http-extraction-fundamentals'

/**
 * The HAR-specific preview pipeline: given decoded responses, route each
 * response to its top-ranked kind in the pool (`Extraction.routeTo`) and parse
 * it through that kind into previewed records. The importer's decode folds these
 * previews into the sections and notes of the archive's file set.
 *
 * @packageDocumentation
 */

/**
 * The key one previewed resource is tracked by: the response id plus its index
 * in the parse output, unique within one decode of the archive.
 */
const resourceKey = (responseId: string, index: number): string => `${responseId}:${index}`

/** One previewed record: the record plus its stable key. */
interface PreviewedResource<TParsed> {
  readonly key: string
  readonly resource: TParsed
}

/**
 * One response's preview outcome — every non-resource outcome folded to data so
 * `preview` is total and one bad response cannot abort the archive's decode.
 */
type PreviewedOutcome<TParsed> =
  | { readonly _tag: 'resources'; readonly resources: readonly PreviewedResource<TParsed>[] }
  | { readonly _tag: 'parseError'; readonly error: ParseResult.ParseError }
  | { readonly _tag: 'bodyAbsent' }
  | { readonly _tag: 'noPick' }
  | { readonly _tag: 'duplicate'; readonly of: Extraction.ResponseRef }

/**
 * One response's preview: the response, the kind it routed to, the parse
 * outcome, and the kind's body questions answered from its body.
 */
interface PreviewedResponse<TParsed> {
  readonly response: Extraction.HttpResponseDataInput
  readonly pickKindName: Option.Option<string>
  readonly outcome: PreviewedOutcome<TParsed>
  /**
   * The claiming kind's `bodyQuestions`, each answered from this one body
   * (`Extraction.answerDecodeDiagnosticQuestions`), whether the kind parsed it or not.
   * None for a duplicate or a response no kind claimed, which are asked
   * nothing, and for a claimed response whose body is absent or not JSON.
   */
  readonly bodyDecodeDiagnosticAnswers: readonly DecodeDiagnosticQuestion.Answered[]
}

/**
 * Parse every response through its top-specificity kind, producing one
 * {@link PreviewedResponse} per input response, in input order.
 *
 * @param pool - The kinds to route through
 * @param responses - The archive's responses
 */
const preview = <TParsed>(
  pool: readonly HttpResponseKind.HttpResponseKind<TParsed>[],
  responses: readonly Extraction.HttpResponseDataInput[]
): Effect.Effect<readonly PreviewedResponse<TParsed>[]> => {
  type Previewed = PreviewedResponse<TParsed>
  const duplicates = Extraction.findDuplicates(responses)
  return Effect.forEach(responses, (response) => {
    const duplicateOf = duplicates.get(response.id)
    if (duplicateOf !== undefined) {
      return Effect.succeed<Previewed>({
        response,
        pickKindName: Option.none(),
        outcome: { _tag: 'duplicate', of: duplicateOf },
        bodyDecodeDiagnosticAnswers: [],
      })
    }
    const pick = Extraction.routeTo(pool, response.url, response.method)
    if (Option.isNone(pick)) {
      return Effect.succeed<Previewed>({
        response,
        pickKindName: Option.none(),
        outcome: { _tag: 'noPick' },
        bodyDecodeDiagnosticAnswers: [],
      })
    }
    const candidate = pick.value
    const pickKindName = Option.some(candidate.kind.name)
    return Extraction.parseWith(candidate.kind, response).pipe(
      Effect.map((outcome): Previewed => {
        const previewed = Match.value(outcome).pipe(
          Match.tag('resources', ({ resources }): PreviewedOutcome<TParsed> => ({
            _tag: 'resources',
            resources: resources.map((resource, index): PreviewedResource<TParsed> => ({
              key: resourceKey(response.id, index),
              resource,
            })),
          })),
          Match.tag('parseError', ({ error }): PreviewedOutcome<TParsed> => ({
            _tag: 'parseError',
            error,
          })),
          Match.tag('bodyAbsent', (): PreviewedOutcome<TParsed> => ({ _tag: 'bodyAbsent' })),
          Match.exhaustive
        )
        return {
          response,
          pickKindName,
          outcome: previewed,
          bodyDecodeDiagnosticAnswers: Extraction.answerDecodeDiagnosticQuestions(
            candidate.kind,
            response
          ),
        }
      })
    )
  })
}

export { preview }
export type { PreviewedResource, PreviewedResponse }

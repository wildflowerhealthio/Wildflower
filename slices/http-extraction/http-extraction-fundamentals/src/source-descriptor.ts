import type { DiagnosticQuestion } from '@wildflowerhealthio/import-diagnostics'
import { deepFreeze } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type Option } from 'effect'

import { frozenQuestions } from './frozen-questions.ts'
import type { HttpMethod } from './http-method.ts'
import type * as HttpResponseKind from './http-response-kind.ts'

/**
 * "An HTTP source" as one first-class packaging value: the name, the
 * user-facing strings, and the response kinds a source package contributes.
 *
 * @remarks
 * Packaging, deliberately: recognition and identity live on each kind's own
 * `tryRecognize` (the deleted recognition-carrying `Source` value must not
 * creep back in through this type). A consumer that routes or reviews reads
 * `responseKinds` and works per kind; the descriptor exists so a pool
 * assembles from *sources* ("register a source" is appending one of these)
 * and so a UI can label a source without reaching into its kinds. The one
 * behaviour it carries, `mergeResources`, is one no single kind can own: it
 * spans the resources several of the source's kinds emit.
 *
 * - `name`: stable identifier for logs and registries (`'fhir-r4'`).
 * - `display`: user-facing strings a review or settings surface shows for the
 *   source as a whole.
 * - `responseKinds`: the source's kinds, in the order an importer pool routes
 *   by. Consumers share this array by reference.
 * - `mergeResources`: optional; see {@link ResourceMerge}. Absent, two
 *   resources sharing an identity are both written, and the later one wins.
 * - `questions`: the source's diagnostic questions about its resources,
 *   answered from each response it claimed; see {@link ResponseResources}.
 */
interface SourceDescriptor<TParsed> {
  readonly name: string
  readonly display: { readonly title: string; readonly description: string }
  readonly responseKinds: readonly HttpResponseKind.HttpResponseKind<TParsed>[]
  readonly mergeResources?: ResourceMerge<TParsed>
  readonly questions: readonly DiagnosticQuestion.Answerable<
    readonly ResponseResources<TParsed>[]
  >[]
}

/**
 * One response a source's kind claimed and the resources it parsed from it,
 * before `mergeResources` makes one record of two feeds' accounts: what a
 * source's diagnostic questions are answered from, one per response, in
 * archive order.
 *
 * @remarks
 * Per response, because a question about what two feeds say of one thing,
 * or about the server a response came from, needs to know which response
 * said it; with the request the kind claimed (`url`, `method`), so a source
 * reads what it needs off it with the same `UrlMatch` its kind claimed it
 * by; before the merge, because the merge keeps one account and the
 * disagreement is gone.
 */
interface ResponseResources<TParsed> {
  readonly url: string
  readonly method: Option.Option<HttpMethod>
  readonly resources: readonly TParsed[]
}

/**
 * How a source combines two resources its kinds emitted, in one extraction,
 * under one identity (for FHIR, one `resourceType` and key): the one resource
 * to keep in their place.
 *
 * @typeParam TParsed - What the source's kinds parse
 * @param earlier - The copy that arrived first
 * @param later - The copy that arrived after it
 * @returns The resource to keep, under the same identity
 *
 * @remarks
 * A source needs one when two of its feeds describe the same thing and each
 * knows fields the other lacks, so neither copy alone is the whole record.
 * Only a consumer that holds every response's resources before it writes
 * them can apply it, as an archive import does. Arrival order is passed so a
 * source can keep last-write-wins, returning `later`, for the resources it has
 * no rule for.
 */
type ResourceMerge<TParsed> = (earlier: TParsed, later: TParsed) => TParsed

/**
 * Same clone-and-freeze contract as `HttpResponseKind.make`, for the
 * descriptor; the kinds themselves are already frozen by that constructor,
 * and `questions` is frozen as a kind's `bodyQuestions` is
 * (`frozenQuestions`).
 */
const make = <TParsed>(descriptor: SourceDescriptor<TParsed>): SourceDescriptor<TParsed> =>
  Object.freeze({
    ...deepFreeze({
      name: descriptor.name,
      display: {
        title: descriptor.display.title,
        description: descriptor.display.description,
      },
      responseKinds: [...descriptor.responseKinds],
      ...(descriptor.mergeResources === undefined
        ? {}
        : { mergeResources: descriptor.mergeResources }),
    }),
    questions: frozenQuestions(descriptor.questions),
  })

/**
 * Flatten a list of sources into the single pool of response kinds a consumer
 * routes or reviews against — every source's `responseKinds`, in source-then-kind
 * order. The one place the "pool is exactly its sources flattened" relation is
 * spelled, so a menu grouped by source and the recognizer route can never
 * disagree on which kinds exist.
 */
const poolOf = <TParsed>(
  sources: readonly SourceDescriptor<TParsed>[]
): readonly HttpResponseKind.HttpResponseKind<TParsed>[] =>
  sources.flatMap((source) => source.responseKinds)

/**
 * The one of `sources` whose `responseKinds` hold the kind named
 * `kindName`: the source of a response that kind claimed. `None` when no
 * source holds such a kind.
 *
 * @remarks
 * Kind names are unique across a consumer's sources, as the names reports
 * and the pool key a kind by; a consumer pins that for its own list.
 */
const findByKindName = <TParsed>(
  sources: readonly SourceDescriptor<TParsed>[],
  kindName: string
): Option.Option<SourceDescriptor<TParsed>> =>
  Arr.findFirst(sources, ({ responseKinds }) => responseKinds.some(({ name }) => name === kindName))

export { findByKindName, make, poolOf }
export type { ResourceMerge, ResponseResources, SourceDescriptor }

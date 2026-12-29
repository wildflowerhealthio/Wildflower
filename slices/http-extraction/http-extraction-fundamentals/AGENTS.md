# AGENTS.md — slices/http-extraction/http-extraction-fundamentals

The vocabulary of extracting entities from HTTP traffic: everything needed to
reason about "an HTTP source" — a thing that recognizes traffic and decodes it
into resources — without any reference to how the traffic was obtained. The
HAR importer runs this vocabulary over archives, and builds on this package,
never the reverse.

## Namespaces

One namespace per module, in the `effect` style: the file is the noun, the
principal type shares the namespace's name (`HttpResponseKind.HttpResponseKind`),
and functions read in the namespace's context (`Extraction.routeTo`, not
`routeExtractionTo`). All are exported from the **flat root entry**:
`import { HttpResponseKind, Extraction, Specificity, UrlMatch } from '@wildflowerhealthio/http-extraction-fundamentals'`.

- **`HttpResponseKind`** (`src/http-response-kind.ts`) — the recipe for
  recognizing and decoding one response shape: `name` / `tryRecognize` /
  `parse` / `bodyQuestions`. `tryRecognize(url)` returns
  `Option<RecognizedUrlData>` — `None` when
  the kind does not claim the URL, `Some { specificity }` when it does:
  recognition and confidence are one read. `parse` takes an `HttpResponse` and
  returns `Effect<readonly TParsed[], ParseError>` — a pure decode, never
  navigation. `bodyQuestions` are the kind's decode diagnostic questions
  (`decode-diagnostics`' `DecodeDiagnosticQuestion.Answerable<unknown>`), answered
  from one claimed body as parsed JSON, before `parse`'s schema drops what it
  does not read. `make` shallow-clones and deep-freezes all but
  `bodyQuestions`, kept as given, since a question holds shared `Option`s.
- **`UrlMatch`** (`src/url-match.ts`) — the declarative URL-recognition regex
  builder a kind's `tryRecognize` is made from (`make` / `literal` / `id`,
  `pathEnd` vs `mustHaveQuery` boundaries). A `make` call returns the
  `UrlMatcher` itself — the bare `(url) => Option<root>` function: recognition
  **and** root are one read of one `^`-anchored, scheme-required pattern (group 1
  captures `https?://<authority><base path>`), so they can never disagree. A
  non-`http(s)` or scheme-less URL is `None` (a deliberate tightening — a root
  must be a URL a FHIR server's identifier systems can be built on).
- **`HttpResponse`** (`src/http-response.ts`) — what a `parse` sees: `id` /
  `url` / `status` / `statusText` / `headers` (`Headers`) / `startedAt` /
  `bytes()` / `text()`. An interface, not a class, so an acquisition path can
  supply its own implementation; `make` builds one over bytes already in hand
  (a `Data`, the extraction path).
- **`JsonFromResponse`** (`src/json-from-response.ts`) — the JSON an
  `HttpResponse` holds: `asText(response)` for a kind's schema to decode,
  `parsed(response)` as an `Option` of the parsed value. Both read through
  the HTML page a browser puts around JSON it was opened on directly.
- **`Extraction`** (`src/extraction.ts`) — recognize and decode archived
  responses. `routeTo(pool, url)` picks the one claiming kind of highest
  specificity (ties → list order); `recognize(pool, responses)` keeps **every**
  claiming kind per response, ranked (the input an interactive picker needs);
  `parseWith(kind, response)` decodes one response, folding every outcome —
  resources, `parseError`, `bodyAbsent` — to data, over `Extraction.HttpResponseDataInput`s (an
  `HttpResponse.Data` + `bodyAbsent`). Infallible — failures are data, not
  errors. `answerDecodeDiagnosticQuestions(kind, response)` asks a kind's `bodyQuestions`
  beside it, of the body read as JSON as a kind reads it
  (`JsonFromResponse.parsed`), whether `parse` reads it or fails; a kind with
  no body questions reads no body, and an absent body, or one that is not
  JSON, is asked nothing. It never persists. The batch runner
  (`runExtraction`, the five-way
  `batches` / `unmatched` / `parseFailures` / `bodyAbsent` / `duplicates`
  accounting) lives in `test-helpers`, not production — production reviews
  interactively over `recognize` / `parseWith` — as the executable reference
  model fixture suites (`har-importer-core`'s `decode-har.test.ts`) pin
  against.
- **`SourceDescriptor`** (`src/source-descriptor.ts`) — "a source package" as
  one first-class value: `name`, `display` strings, the `responseKinds` the
  source contributes, an optional `mergeResources`, and its `questions`: the
  decode diagnostic questions answered from each response a kind of it claimed,
  as a `ResponseResources` (the request's `url` and `method` beside the
  resources parsed from it, before `mergeResources` makes one record of two
  feeds' accounts). Recognition and identity stay on each kind's
  `tryRecognize`; this must never grow back the deleted
  recognition-carrying `Source`'s role. `make` shallow-clones and
  deep-freezes, `questions` kept as given as a kind's `bodyQuestions` are.
  `findByKindName(sources, kindName)` is the source whose kinds hold the
  named one: a response's source, kind names being unique across a
  consumer's sources.
- **`SourceDescriptor.ResourceMerge`** — the `mergeResources` hook,
  `(earlier, later) => TParsed`: how a source combines two resources its
  kinds emitted in one extraction under one identity (for FHIR, one
  `resourceType` and key), for a source whose feeds each know part of one
  record. It spans
  kinds, which is why it sits on the source and not on a kind. Only a consumer
  that holds a whole extraction before writing applies it: `har-importer-core`
  does, over the whole preview. A source without one keeps every copy.
- **`Specificity`** (`src/specificity.ts`) — the exported cross-source tier
  constants a kind's `tryRecognize` draws its `specificity` from and routing
  ranks by, **highest wins**: `PORTAL` (100, a named patient portal) > `PROTOCOL`
  (50, any FHIR R4 server) > `CATCH_ALL` (0, a recorder). A plain ordered
  convention, not an enum this package polices — the ranking the deleted `Source`
  value's doc comment used to hold. Room left between tiers so a new source slots
  in without renumbering.

`http-extraction-fundamentals/test-helpers` is the one sub-entry:
`makeHttpResponse`, `makeExtractionInput`, the `SimpleResponseKind` /
`AnotherResponseKind` sample response kinds, the `echoResponseKind` provenance-asserting
builders the `Extraction` suites route with, and `runExtraction`
(`src/run-extraction.ts`) — the archive-runner reference model returning the
five-way `ExtractionResult` accounting.

## Layering

- **This package imports from no slice but `decode-diagnostics`.** Its
  dependencies are exactly `effect`, `kitchen-sink` and `decode-diagnostics`
  (`slices/file-formats`, below this slice and the importer: the
  `DecodeDiagnosticQuestion` a kind's and a source's questions are). In particular
  it must never import a `*-source` package or anything in `slices/importer`.
- Consumer-only concerns extend rather than live here: a consumer that needs
  more on a kind adds it to its own type on top of `HttpResponseKind`, and
  `Extraction` carries those fields through untouched without knowing about
  them — extraction navigates nothing.

## Traps

- **`package.json` `exports` and `vite.config.ts` `pack.entry` must stay in
  sync** (`index`, `test-helpers`). A missing entry silently ships no dist for
  that subpath and only fails downstream on a fresh `vp run pack`.
- **`Extraction.HttpResponseDataInput.bodyAbsent` is not an empty body.** An archive can
  record an exchange while omitting its content; `parseWith` folds that to its
  own outcome and never calls `parse` — decoding it as an empty payload would
  manufacture a parse failure for a response that was never in evidence.
- **`bytes()` returns a fresh copy each call** (`HttpResponse.make`, and any
  other implementation must do the same) so a caller cannot mutate the body out
  from under a later reader.

## References

- [slices/http-extraction/AGENTS.md](../AGENTS.md) — the slice this package
  anchors, and why there is no `-core`.
- [slices/importer/AGENTS.md](../../importer/AGENTS.md) — the archive-driven
  consumer.
- [Doc Comments Reference](../../../docs/Documentation/Doc%20Comments%20Reference.md)
  — TSDoc conventions the modules here follow.

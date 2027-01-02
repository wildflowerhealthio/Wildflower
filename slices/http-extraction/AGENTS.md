# AGENTS.md — slices/http-extraction

The abstract fundamentals of **extracting entities from HTTP traffic**, plus
per-source implementations. The `importer` slice's HAR importer runs the
vocabulary **over archives** (each archived response recognized and decoded
through `Extraction.recognize` / `parseWith`), and the synthetic-data
generators spell the HARs it imports from the source packages' wire schemas and
URLs; neither owns this slice. Nothing here knows about sniffers, navigation,
persistence, HAR, files, or apps.

## Packages

- **`http-extraction-fundamentals`** — the vocabulary, as `effect`-style
  namespaces from one flat entry: `HttpResponseKind` / `UrlMatch` /
  `HttpResponse` (how one response is recognized and decoded into resources),
  `Extraction` (`routeTo` / `recognize` / `parseWith` over
  archived responses), `SourceDescriptor` ("a source package" as one value —
  name, display strings, kinds, an optional merge for resources its kinds
  emit under one key, and its decode diagnostic questions about its resources), and
  `Specificity` (the cross-source tier constants routing ranks a claim by). A
  response kind carries its own recognition on `tryRecognize(url)`, and its
  decode diagnostic questions about one body on `bodyQuestions`; there is no
  separate recognition-carrying `Source` value (a `SourceDescriptor`
  recognizes nothing). Imports from no slice but `decode-diagnostics`. See its
  [AGENTS.md](./http-extraction-fundamentals/AGENTS.md).
- **`fhir-r4-source`** — the first per-source package: `fhirR4Source`, a
  `SourceDescriptor` whose `responseKinds` parse a FHIR R4 server's resources
  and detach them under the root of the URL each claims — the single definition an
  archive import consumes. See its [AGENTS.md](./fhir-r4-source/AGENTS.md).
- **`rexall-be-well-source`** — the Rexall Be Well source: three response kinds
  (Patient, MedicationRequest, MedicationDispense) that decode Rexall's carebook
  STU3 dialect into detached FHIR R4 resources, plus that dialect's catalogue, wire
  schemas and tunnel URLs for a producer of carebook traffic to spell it from.
  See its [AGENTS.md](./rexall-be-well-source/AGENTS.md).
- **`shoppers-drugmart-source`** — the Shoppers Drug Mart source: three response
  kinds (Customer, Prescription, PrescriptionHistory) that synthesize detached
  FHIR R4 Patient / MedicationRequest / MedicationDispense from the portal's bespoke
  JSON, plus that JSON's schemas, API URLs and identifier catalogue for a
  producer of portal traffic to spell it from. See its
  [AGENTS.md](./shoppers-drugmart-source/AGENTS.md).

## There is deliberately no `http-extraction-core`

A consumer assembles its **own** closed list from the per-source packages,
shaped for what it does with it: the HAR importer needs a flat pool of response
kinds every response is routed against by highest specificity
(`har-importer-core`'s `fhirPool`). A shared registry would fix one consumer's
members and payload for every consumer. Add a `-core` only if a genuine shared
enumeration need appears.

## Future formats don't come through here

A CSV or DICOM import is a _document_, not HTTP traffic — its decode belongs
in a pure dialect package (the way rexall's carebook dialect and
`web-trace-core`'s codec already work), which a file importer wraps in the
importer slice. This slice only enters that picture if the same source is
_also_ reachable over HTTP: then an `HttpResponseKind.parse` wraps the same
dialect from `response.bytes()`, and the dialect sits below both transports —
which is exactly what keeps the dependency graph acyclic.

## Guardrails

- **This slice imports from no slice but the resource and dialect packages it
  decodes with, and `decode-diagnostics`.** `http-extraction-fundamentals`
  depends only on `effect`, `kitchen-sink` and `decode-diagnostics`
  (`slices/file-formats`, below this slice and the importer, the vocabulary
  of a kind's and a source's decode diagnostic questions); a source package adds
  `decode-diagnostics` when it states questions, and
  the resource/dialect packages it decodes with (`fhir-r4-source` →
  `fhir-r4`), and `fhir-r4-source` itself when its response is a FHIR
  server's (`rexall-be-well-source`). Never `importer-*`.
- **Every response kind of a source package yields a detached resource, `fhir-r4`'s
  `FhirResourceWithoutId`** (`fhir-r4/resources`): no id, keyed by its first
  identifier, its references logical. A kind whose response is a FHIR
  server's detaches each record with `fhir-r4-source`'s
  `ServerRecord.withServerIdsAsKeys(baseUrl)`, which keys it in
  `<baseUrl>/<Type>`; a kind that synthesizes its records writes them
  detached (its key first in `identifier`, `LogicalReference.makeEncodedReference`,
  `withForbiddenId`).
  See [fhir-r4-source AGENTS.md](./fhir-r4-source/AGENTS.md).

## References

- [http-extraction-fundamentals AGENTS.md](./http-extraction-fundamentals/AGENTS.md)
  — the vocabulary and its namespaces.
- [fhir-r4-source AGENTS.md](./fhir-r4-source/AGENTS.md) — the worked example
  source package.
- [slices/importer/AGENTS.md](../importer/AGENTS.md) — the archive-driven
  consumer.
- [Source Identity Explanation](../fhir/fhir-r4/docs/Source%20Identity%20Explanation.md)
  — how each source package's response kinds key their records, and what
  detaching and resolving do.
- [slices/AGENTS.md](../AGENTS.md) — slice layering rules this slice follows.

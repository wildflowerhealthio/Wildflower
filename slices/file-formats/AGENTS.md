# AGENTS.md — slices/file-formats

The **neutral decode seams** for the files a user picks: the format schemas that
sit **below** both the importer (which parses a decoded file into FHIR) and the
anonymizer (which redacts one). Neither of those slices owns a format; each
depends _down_ into this one, which is what keeps the graph acyclic — before
this slice existed, the anonymizer reached sideways into `har-importer-core` for
the HAR seam.

A package here owns a decoded representation, not the bytes and not the
interpretation: it decodes/encodes and validates a format, and stops there.
Masking (anonymizer) and dialect parsing (importer bindings) live in the
consumer slices.

## Package roles

- **[`import-diagnostics`](./import-diagnostics/AGENTS.md)** — the vocabulary
  for import diagnostics: a `DiagnosticQuestion` asks one thing about the
  files a decode was given and is answered with counts, never a value from a
  file; `CopiedName` bounds a word copied from a file into an answer, and
  `unreadFieldsOf` counts the fields of a JSON body its schema does not read.
  `importer-fundamentals` and `importer-core` depend on it; no HTTP source or
  format binding states questions of its own yet. `effect` and `kitchen-sink`.
- **[`http-archive`](./http-archive/AGENTS.md)** — the HTTP Archive format
  (HAR 1.2): `Har`/`HarFromJson`, `emitHar`/`emitHarFromLog`, the
  `HttpArchive` projection an importer and a replay consume, and `ChromeHar`
  for an archive that keeps the Chrome DevTools entry extras. Moved out of the
  old `har-importer-core/har` subpath.
- **[`positioned-text`](./positioned-text/AGENTS.md)** — a PDF's text content
  as absolutely positioned runs: the `Document.Schema` schema
  (`wildflower-positioned-text` v1) and `Document.FromJson`, and the
  `PositionedTextExtractor` service a PDF dialect requires to read a PDF's
  bytes. Moved out of `pdf-anonymizer-core`. `effect` only.
- **[`positioned-text-web`](./positioned-text-web/AGENTS.md)** — the browser
  (non-React) `extractPositionedText` seam that fills the schema from PDF bytes
  via `pdfjs-dist`, and `positionedTextExtractorPdfjs`, the layer that provides
  `PositionedTextExtractor` with it. Moved out of `pdf-anonymizer-react`. The
  one place PDF extraction is integrated: the anonymizer calls the function,
  and the importer's host provides the layer.
- **`dicom`** — pure DICOM Part 10 tag reader and element-stream writer: `DicomHeader.tryFromDicomFile`
  wraps `dicom-parser` into a typed `DicomHeader.Type` of the tags the importer
  cares about (patient, study, series, instance, equipment modules) plus the
  Image Pixel module and a `PixelDataDescription.Type` of the (7FE0,0010)
  element — the decode-debug half, which nothing in the FHIR synthesis reads
  and a preview needs to explain why a viewer showed nothing. Every export is
  namespaced by the model it belongs to: a module owns one concept, names its
  type `Type`, and hangs the operations over it off the same namespace —
  `DicomHeader.tryFromDicomFile`, `PersonName.tryFromPnString`,
  `PixelDataDescription.tryFromDataSet`. The display names of the values a
  header carries sit beside them the same way: `TransferSyntax.name` /
  `SopClass.name` for the UIDs, `PlanarConfiguration.meaning` /
  `PixelRepresentation.meaning` for the Image Pixel enumerations. All four
  derive from a value rather than reading a tag, so they are functions beside
  the header, not fields in it — and they live here, not in a view, because
  what the standard says a value means is not a presentation choice.
  Text VRs (PN, LO, SH) decode through `SpecificCharacterSet`, under the
  file's (0008,0005); ISO 2022 code extensions fail the file with
  `SpecificCharacterSet.UndecodableText`.
  `Part10` is the production writer: `Part10.tryFromBytes` reads a file whose data
  set is Explicit VR Little Endian (`TransferSyntax.encodesExplicitVrLittleEndianDataSet`)
  into its preamble, file meta group and top-level `DataElement.Type`s, their
  values kept as raw bytes (sequences and encapsulated Pixel Data walked only
  to find their end), and `Part10.toBytes` writes them back, recounting the
  file meta group length; an element left alone writes back byte for byte.
  `effect` + `dicom-parser` only. The `test-helpers` subpath exports
  `writeDicom` (a minimal explicit-VR little-endian writer, which also emits
  native or encapsulated Pixel Data) and fast-check arbitraries for
  synthesizing DICOM fixtures in tests — `dicomHeaderArb` for one header, and
  **`dicomStudyArb` / `writeStudy`** for a coherent _study_ spread across
  files: one `StudyInstanceUID` and patient, several series, one file per
  instance, with the series and instance orders stated on the fixture as the
  oracle a property asserts against. Its `SeriesNumber`s and `InstanceNumber`s
  are a permutation rather than the index order, so "ordered by number" and
  "ordered by UID" are different sequences and a consumer that orders by the
  wrong one fails. `withElementsSpliced` adds the elements `writeDicom` cannot
  write (private groups, sequences, any attribute) at their place in tag
  order, located with `dicom-parser` rather than `Part10`.
- **[`dicom-react`](./dicom-react/AGENTS.md)** — browser-side DICOM rendering:
  `DicomFilePreview` (identifying patient and study tags, plus an Encoding
  block, under a cornerstone-rendered image pane) and the `renderInstance`
  seam. Depends on `dicom` for tag parsing, `@cornerstonejs/core` and
  `@cornerstonejs/dicom-image-loader` for image rendering. The `-react` adapter
  for the `dicom` parser, consumed by `dicom-importer-react` alone (in
  `slices/importer`); it stays in this slice.

The deferred positioned-text preview viewer (React `RunsView`) would join as a
`positioned-text-react` when it is extracted from `pdf-anonymizer-react`.

## Layering

- **Cores here are pure** — no DOM, no `fs`, no platform imports
  (`platform: 'neutral'`). Browser-only pieces live in an adapter:
  `positioned-text-web` carries the `pdfjs-dist` extraction seam (a `-web`, not
  `-react`, package — it touches no React); `dicom-react` carries the
  cornerstone rendering adapter (a `-react` package — it depends on React and
  on `@cornerstonejs/*`, but not on any importer slice).
- **Consumers depend down.** Nothing in this slice imports `slices/importer`
  or `slices/anonymizer`.

## References

- [Cornerstone Rendering Explanation](./docs/Cornerstone%20Rendering%20Explanation.md) —
  why `dicom-react`'s image pane needs a resize observer, which transfer
  syntaxes decode where, and what a host app's build must configure.
- [slices/importer AGENTS.md](../importer/AGENTS.md) — the parse-side consumer.
- [slices/anonymizer AGENTS.md](../../slices/anonymizer/AGENTS.md) — the redact-side
  consumer whose sibling shape this slice sits beneath.
- [slices/AGENTS.md](../AGENTS.md) — slice layering rules this slice follows.

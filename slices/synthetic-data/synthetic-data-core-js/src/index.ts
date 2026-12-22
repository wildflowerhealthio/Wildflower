/**
 * The synthetic data snapshot assembler: generated records, run through the
 * real importers, as a `Snapshot` of a FHIR store — its header (as-of date,
 * generator, members, totals) and its entries, one per resource and one per
 * file an importer read (`Snapshot.Entry`), laid out from each member's
 * importer output (`Snapshot.Layout`, `Snapshot.assemble`). Each entry kind,
 * and the header, owns its codec to the `SnapshotFile` a static host serves it
 * as — `fhir/<ResourceType>/<id>.json`, `har/…` and `dicom/…`, and
 * `index.json` — and `Snapshot.filesOf` gives them all, in path order, with
 * each member's resources again as one file, `people/<member key>.json`
 * (`Snapshot.MemberBundle`). `Snapshot.Reader` reads them back through a
 * caller's `FileFetcher`: the header, and the resources as the import wrote
 * them, one by one or a member at a time, a linked file checked and carried
 * inline again. `Snapshot.WriteOrder` orders those resources into
 * the batch bundles a reader writes them to a FHIR server in.
 *
 * Pure: the step that writes the files, and the app that fetches and loads
 * them, are elsewhere.
 *
 * @packageDocumentation
 */
export * as Snapshot from './snapshot.ts'
export * as SnapshotFile from './snapshot-file.ts'

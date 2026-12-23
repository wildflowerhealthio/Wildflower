# AGENTS.md — apps/plots/plots-web

Plots, a SMART-on-FHIR app published to
<https://plots.wildflowerhealth.io/> (package `plots-web`),
with a `plots-dev` row in debug builds. See [README.md](./README.md)
for the boot structure, the page and how to run it.

`apps/medications/medications-web` is the template: the same one HTML entry, relative
`base`, build into the package's own `dist/`, `SmartAppRoot` shell, and the
same paged-read drain (`useFetchEveryPage`) and read-status lines.

## Rules

- **Compose; decide nothing.** The app wires `plots-core-js` and
  `plots-react` together and owns only the SMART shell, the reads and
  the URL; the patient is `smart-app-react`'s (`usePatientChoice`,
  `PatientPicker`, `PatientChoiceLine`). Which series a record holds, how they
  are grouped, what each axis spans and what window a preset selects are the
  slice's functions —
  `readRecord`, `groupForPanel`, `ValueAxis.assign`, `Series.extentOfAll`,
  `xDomain`, `scatterAxesOf`, `shownViewOf`. No domain package is imported here: `plots-observations`
  and `plots-medications` arrive through core.
- **The page is patient → record read → layout.** `App` settles on the
  patient — one patient, or All patients, whose reads are unscoped (`null`)
  and charted as one record; `useRecordRead` owns every record read and folds
  them into one `RecordRead`; `PatientRecord` renders from it, remounted per
  choice. A new record source is a
  `RecordSourceRead` and its lines in `useRecordRead` — never a branch in a
  component. See the README's "Adding a record source".
- **The URL is the selection's only home.** `useUrlSelection` initialises from
  `decodeSelection` and writes every change back with `withSelection`
  through `history.replaceState` (never `pushState` — a checkbox is not a
  navigation), touching only its own keys: `?patient=` beside them is
  `usePatientChoice`'s. Nothing writes the URL on mount, and the page that
  does mounts only under `SmartHandshakeGate`, once the handshake has taken
  the OAuth `code` / `state` out of the URL.
- **Every selection change is an updater.** Series, range, view and the
  reconciliation all go through `updateSelection((latest) => …)`, never a
  copy of the selection a render saw, so changes made in one tick compose.
- **Reconcile only a complete record.** Selected ids with no series are
  dropped once every read has no next page — never while one is paging,
  where the series could be on a later page, and never after a failed later
  page, which leaves the record incomplete.
- **Every read pages to the end, concurrently.** Each is drained by
  `react-kitchen-sink`'s `useFetchEveryPage`, which halts on a failed page
  rather than retrying it. The patient picker's read (`smart-app-react`'s) is
  the exception: it pages on its "More patients" button. Every paged read's
  status is `pagedQueryStatusOf`, rendered with `smart-app-react`'s
  read-status lines.
- **A MedicationRequest's `id` is required.** `fetchMedicationRequestPage`
  decodes through `withMandatoryId(MedicationRequest.Schema)`, so an entry
  without one is dropped and counted in the page's `droppedEntryCount`, which
  the "couldn't be read" note includes. It is never keyed by position.

## Testing

- `use-url-selection.test.ts` — the URL is left alone on mount, two updates
  issued from one render both land, and `?patient=` survives a write.
- `app.test.tsx` stubs only the handshake. The page reads are the real
  `fhir-r4-react/smart` ones over a stub client whose `request` answers from a
  table of FHIR JSON by URL prefix, so decoding is exercised end to end. Series
  ids and labels in assertions come from core's `readRecord` over the same
  fixtures, never hand-written, so a change to a domain's id grammar or label
  does not silently desynchronise the tests. They cover the patient as the
  page uses it — the launch's, the URL's, a pick, a change, and All patients'
  unscoped reads; the picker, the line and the hook themselves are tested in
  `smart-app-react`.
- `app-root.test.tsx` — that `AppRoot` mounts the shared shell as the health
  viewer (the landing `h1` is `APP_DESCRIPTIONS.plots.name`); the shell
  itself is tested in `smart-app-react`.
- `app-root-demo.test.tsx` — the connect menu's demo (`openDemo`) opens the real
  app on the published people and charts one's lab results, with no request but
  the snapshot's.
- `main.test.tsx` — the Pages 404 redirect is completed before anything reads
  the URL.

## References

- [apps/plots/AGENTS.md](../AGENTS.md) — the
  packages this app composes.
- [apps/medications/medications-web/README.md](../../medications/medications-web/README.md) — the template.
- [slices/fhir/AGENTS.md](../../../slices/fhir/AGENTS.md) — `fhir-r4-react/smart`'s
  paged reads.
- [apps/AGENTS.md](../../AGENTS.md) — the rules every app follows.

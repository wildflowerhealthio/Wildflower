# AGENTS.md — slices/synthetic-data/synthetic-data-lifelabs

The **LifeLabs generator**: a `synthetic-data-fundamentals/story` `Story`'s lab
draws as the reports a LifeLabs laboratory prints. The reports are
`lifelabs-pdf-importer-core`'s `Report` model; nothing here restates it. No
PDF is written. No DOM, no `fs`,
no React.

## Shape

The root entry exports only `LifeLabs`:
`import { LifeLabs } from '@wildflowerhealthio/synthetic-data-lifelabs'`. The story objects it
reads are the `/story` subpath (`src/story/index.ts`), one namespace per
module as in `synthetic-data-fundamentals/story`:
`import { Laboratory, LabRequisition, PrintedRange } from '@wildflowerhealthio/synthetic-data-lifelabs/story'`.

- `src/story/laboratory.ts` — `Laboratory`: a generator input naming how a
  lab prints each test a story draws (`LifeLabsTest`: the story's test name,
  the printed name, section and group heading, decimals, the reference range
  per administrative gender, comment lines), its address block, licence, and
  `timeZone` (the zone its printed clock is in, a
  `DateTime.TimeZone.Named`); `testOf` finds the test
  a story's draw prints as. A catalogue of real tests is data, and lives with
  the stories.
- `src/story/printed-range.ts` — `PrintedRange`: a reference range as its
  printed text (`between` / `below` / `atLeast`, `eitherSex` for the same
  range for every gender); `print` prints it and `flagOf` flags a result
  against it.
- `src/story/lab-requisition.ts` — `LabRequisition`: the `Ordered by:`
  clinician and the `Copy To:` clinicians, as the report prints them.
- `src/lifelabs.ts` — `LifeLabs.reportsOf`, given the as-of date, the story,
  the laboratory and the requisition: one `LifeLabsReport` per day drawn, rows in the laboratory's
  print order, the flag read off the printed (rounded) result, specimens
  collected in the morning and reported the same evening at seeded minutes,
  the patient block printing the person's Ontario health card number (ten
  digits and a two-letter version code, seeded from the person);
  fails with `UncataloguedLabTest` for a draw the laboratory does not print.
  `LifeLabs.HEALTH_CARD_PROVINCE` (`'ON'`) is the province that number is
  read in.

`synthetic-data-lifelabs/test-helpers` (`src/test-helpers.ts`) holds
`laboratoryArbitrary`, `labDrawsArbitrary`, `labStoryArbitrary` and
`requisitionArbitrary`, drawn from the print's alphabet so a report laid out
and read back is the same report.

## Layering

Depends on `synthetic-data-fundamentals` (the story model and `StoryDay` from
`/story`, `Seeding` from `/seeding`), `lifelabs-pdf-importer-core/synthesis`
(the `Report` types and `LabNumber`) and `fhir-r4` (`AdministrativeGender`).
The `/synthesis` subpath is the synthesis alone, without the importer's
decode. The tests also use `lifelabs-pdf-importer-core`'s main entry and
`/test-helpers` (to print a report and read it back) and
`importer-fundamentals` (`SectionedList`, to read the decode's records), as
dev dependencies only. Never imports a
`-react`, `-node` or `-tauri` package.

## Rules

- **The importer is the proof.** `lifelabs.test.ts` prints each generated
  report with the importer's `layoutDocument`, reads it back with
  `Report.tryFromDocument`, and checks the read-back equals the report.
- **The printed clock is the laboratory's, the health card Ontario's**: the
  tests decode the print with `{ timeZone: laboratory.timeZone,
  healthCardProvince: HEALTH_CARD_PROVINCE }`, the settings the importer
  would be given to read it, and read the person's health card number back
  off the decoded Patient.

## Traps

- **A `copyTo` name holds no comma.** The report prints the copied clinicians
  with a comma between, and the importer splits the `Copy To:` field there.
- **A test's `decimals` decide the printed result,** and the flag is read off
  that printed value, so a value that rounds onto a bound flags as the result
  beside it reads.
- **`package.json` `exports` and `vite.config.ts` `pack.entry` must stay in
  sync** (`index`, `story/index`, `test-helpers`).

## References

- [slices/synthetic-data/AGENTS.md](../AGENTS.md) — the slice and its packages.
- [lifelabs-pdf-importer-core AGENTS.md](../../importer/lifelabs-pdf-importer-core/AGENTS.md)
  — the report model, the synthesis and the `/synthesis` subpath.

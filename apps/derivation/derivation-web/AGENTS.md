# AGENTS.md — apps/derivation/derivation-web

Derivation, a SMART-on-FHIR app published to
<https://derivation.wildflowerhealth.io/> (package `derivation-web`), with a
`derivation-dev` row in debug builds. See [README.md](./README.md) for the boot
structure, the page and how to run it.

`apps/strength/strength-web` is the template: the same one HTML entry,
relative `base`, build into the package's own `dist/`, `SmartAppRoot` shell,
and TanStack file routes under `src/routes`, the patient in the path.

## Rules

- **Compose; decide nothing.** The app owns the SMART shell, the routes and
  how a page lays out what `derivation-core` and `derivation-react` give it;
  the patient is `smart-app-react`'s (`requirePatient`, `PatientPicker`,
  `PatientChoiceLine`). The pages group values by the days the rule's `daysOf`
  gives and format them; any number shown is the core's. A reference is
  read only by `derivation-react`'s `relativeReferenceOf`, at the server's
  FHIR base from the router context.
- **The rules are one list.** `src/rules.tsx`'s `RULES` holds each rule as a
  `ShownRule`: the rule, and `derivation-react`'s plan reading, Provenance
  read and notice bound to it, so a page never names the type of a rule's
  sources. A second rule is one more entry.
- **Route-only files sit beside their route**, `-` prefixed; what two routes
  share sits in their nearest common folder (`-left-out.ts` under
  `$patientId`, the plan by day and the value text under `rules/$rule`).
- **`config.ts` is the registration's one TypeScript home.**
  `DERIVATION_SCOPE` and both client ids are read by
  `authorization-server-rust`'s `seeding.rs` test, which holds the seeded
  clients to them.

## Testing

- `app.test.tsx` stubs only the handshake. The patient reads are the real
  `fhir-r4-react/smart` ones over a stub client answering from a table of FHIR
  JSON by URL prefix. They cover the picker before a choice, a patient's
  rules after one, and All patients; the picker and the line themselves are
  tested in `smart-app-react`.
- Each page's `-route.test.tsx` (the day page's `-day-route.test.tsx`)
  mounts the router over `derivation-react`'s in-memory FHIR server
  (`@wildflowerhealthio/derivation-react/test-helpers`), seeded through
  `derivation-app.test-helpers.ts` with Pebble spans and what Generate
  would have saved: the rules page's counts against the core's plan of the
  same record, its one title, and Generate withheld with its reason; the
  rule page's month table, its cells, paging and filter in the address,
  three years of nights rendering one month, left-out sources and another
  patient's data never shown; the day page's one-line and side-by-side
  values, its sources against those the core made each value from and those
  the Provenance names, a withdrawn value, the 9 December night woken for
  ninety minutes, a 19:30 bedtime split at 20:00 and listed on both days,
  sleeping in to 13:00, a span with no end on the next night's page, a value saved
  with no Provenance or rule, and a Device that is no rule.
- The app's tests run with `TZ` set to UTC (`vite.config.ts`), so a time
  formatted in the browser's zone instead of the rule's fails on any
  machine, an Eastern one too.
- The pure parts are tested beside them: `-plan-days.test.ts` over
  `derivation-core/test-helpers`' spans (days, states and months),
  `-value-state.test.ts`, `-value-text.test.ts`, `-source-rows.test.ts` and
  `-left-out-words.test.ts`.

## References

- [apps/derivation/AGENTS.md](../AGENTS.md) — the product.
- [apps/strength/strength-web](../../strength/strength-web/AGENTS.md) — the template.
- [slices/smart-app-react/AGENTS.md](../../../slices/smart-app-react/AGENTS.md) —
  the shell and the patient choice.
- [apps/AGENTS.md](../../AGENTS.md) — the rules every app follows.

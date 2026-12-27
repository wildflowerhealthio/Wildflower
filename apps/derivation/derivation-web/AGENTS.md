# AGENTS.md — apps/derivation/derivation-web

Derivation, a SMART-on-FHIR app published to
<https://derivation.wildflowerhealth.io/> (package `derivation-web`), with a
`derivation-dev` row in debug builds. See [README.md](./README.md) for the boot
structure, the page and how to run it.

`apps/plots/plots-web` is the template: the same one HTML entry, relative
`base`, build into the package's own `dist/`, `SmartAppRoot` shell, and patient
choice.

## Rules

- **Compose; decide nothing.** The app owns only the SMART shell and the
  page's wiring; the patient is `smart-app-react`'s (`usePatientChoice`,
  `PatientPicker`, `PatientChoiceLine`).
- **`config.ts` is the registration's one TypeScript home.**
  `DERIVATION_SCOPE` and both client ids are read by
  `authorization-server-rust`'s `seeding.rs` test, which holds the seeded
  clients to them.

## Testing

- `app.test.tsx` stubs only the handshake. The patient reads are the real
  `fhir-r4-react/smart` ones over a stub client answering from a table of FHIR
  JSON by URL prefix. They cover the picker before a choice and the page
  after one; the picker, the line and the hook themselves are tested in
  `smart-app-react`.
- `app-root.test.tsx` — that `AppRoot` mounts the shared shell as Derivation
  (the landing `h1` is `APP_DESCRIPTIONS.derivation.name`) and reports to its
  own Sentry project; the shell itself is tested in `smart-app-react`.
- `main.test.tsx` — the Pages 404 redirect is completed before anything reads
  the URL.

## References

- [apps/derivation/AGENTS.md](../AGENTS.md) — the product.
- [apps/plots/plots-web/README.md](../../plots/plots-web/README.md) — the template.
- [slices/smart-app-react/AGENTS.md](../../../slices/smart-app-react/AGENTS.md) —
  the shell and the patient choice.
- [apps/AGENTS.md](../../AGENTS.md) — the rules every app follows.

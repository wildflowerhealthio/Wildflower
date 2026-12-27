# AGENTS.md — apps/derivation

**Derivation**: the app for checking, debugging and generating the values
worked out of a person's own record, at
<https://derivation.wildflowerhealth.io/>. It is an app shell: it signs in,
picks a patient and says that no rules are available yet.

## Packages

- **[`derivation-web`](./derivation-web/AGENTS.md)** — the app: the SMART
  shell (`SmartAppRoot`, `usePatientChoice`, `config.ts`) at
  <https://derivation.wildflowerhealth.io/> (tile `derivation`), with one page
  at `/`.

## Rules

- **The patient is `smart-app-react`'s.** `?patient=`, then the launch's
  patient, then `PatientPicker` with "All patients", exactly as Plots does.
- **The scopes are what the rules read and write.** The app reads Devices,
  MedicationAdministrations, MedicationRequests, Observations, Patients and
  Provenances, and creates and updates Devices, Observations and Provenances.
  It never deletes.

## References

- [apps/plots/AGENTS.md](../plots/AGENTS.md) — the sibling the shell mirrors.
- [slices/smart-app-react/AGENTS.md](../../slices/smart-app-react/AGENTS.md) —
  the shell and the patient choice.
- [apps/AGENTS.md](../AGENTS.md) — the rules every app follows.

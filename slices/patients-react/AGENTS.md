# AGENTS.md — slices/patients-react

The controls a page chooses patients with. Each is presentational: the page
that shows one reads the patients itself, says so while they load or when the
read fails, and hands the control the patients as `PatientOption`s. So the
same control serves a page that reads over a browser session (the
authorization server's consent card) and one that reads over a SMART
connection.

## Exports

- `PatientOption` — one patient to choose: `id` (the FHIR `Patient` id),
  `displayName`, and `birthDate` where the page has read it.
  `patientOptionLineOf` is the line every control shows for one:
  `Name · born YYYY-MM-DD`, or the name alone.
- `PatientRadioGroup({ legend, patients, value, onChange, onChooseNoPatient? })`
  — pick one patient. With `onChooseNoPatient` the radios lead with "No
  patient", chosen while `value` is `null`; without it nothing is chosen
  until a patient is.
- `PatientChecklist({ label, patients, value, fixedPatientId, onChange })` —
  tick any number of patients. `fixedPatientId` names one whose tick is on and
  can't be taken off. `onChange` gets the ticked ids in `patients`' order, and
  only ids the checklist shows.

## Guardrails

- **No reads, no queries.** A control takes patients and hands back ids. The
  loading line, the failure and the empty list are the page's, in its own
  words.
- **Built on `react-tundraish`'s `RadioGroup` and `CheckboxGroup`**: native
  inputs, with no styles of this package's own.
- **One option shape.** A new control here takes `PatientOption`s, and a page
  fills `birthDate` rather than folding it into `displayName`.

## References

- [slices/AGENTS.md](../AGENTS.md) — slice layout and naming
- [react-tundraish](../../global/react-tundraish/AGENTS.md) — the primitives
  these controls are built on

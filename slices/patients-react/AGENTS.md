# AGENTS.md — slices/patients-react

The controls a page chooses patients with. Each is presentational: the page
that shows one reads the patients itself, says so while they load or when the
read fails, and hands the control the patients as `PatientOption`s. So the
same control can serve a page that reads over a browser session and one that
reads over a SMART connection.

## Exports

- `PatientOption` — one patient to choose: `id` (the FHIR `Patient` id),
  `displayName`, and `birthDate` where the page has read it.
  `patientOptionLineOf` is the line a patient is shown as,
  `Name · born YYYY-MM-DD` or the name alone, and `bornLineOf` its
  `born YYYY-MM-DD`. `smart-app-react`'s patient line and picker rows say
  both through them.
  `patientOptionOf` makes the option of a patient a page has read
  (`fhir-r4/patient-minimal`'s `PatientMinimal`): its display name, else
  its id, and its birth date when the record has one.
- `PatientRadioGroup({ legend, patients, value, onChange, onChooseNoPatient? })`
  — pick one patient. With `onChooseNoPatient` the radios lead with "No
  patient", chosen while `value` is `null`; without it nothing is chosen
  until a patient is.
- `PatientChecklist({ label, patients, value, fixedPatientIds, fixedReasonOf?, onChange })`
  — tick any number of patients. `fixedPatientIds` names those whose ticks
  are on and can't be taken off, and `fixedReasonOf` says why on each one's
  row, so two patients can be fixed for different reasons.
  `onChange` gets the ticked ids in `patients`' order, and only ids the
  checklist shows.

## Guardrails

- **No reads, no queries.** A control takes patients and hands back ids. The
  loading line, the failure and the empty list are the page's, in its own
  words.
- **Built on `react-tundraish`'s `RadioGroup` and `CheckboxGroup`**: native
  inputs, with no styles of this package's own.
- **The page lists whoever is chosen.** A control shows and hands back only
  the patients it is given. A chosen, ticked or fixed patient the page hasn't
  listed (on a page not yet read, or deleted since) has no row: the page
  lists them, or clears the choice.
- **One option shape.** A new control here takes `PatientOption`s. A birth
  date goes in `birthDate`, never folded into `displayName`, so every control
  says it the same way.

## References

- [slices/AGENTS.md](../AGENTS.md) — slice layout and naming
- [react-tundraish](../../global/react-tundraish/AGENTS.md) — the primitives
  these controls are built on

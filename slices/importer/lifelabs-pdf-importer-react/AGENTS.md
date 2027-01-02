# AGENTS.md — slices/importer/lifelabs-pdf-importer-react

The **LifeLabs PDF format's UI** for the importer slice: the
`LifeLabsPdfSettingsPicker` (the report's time zone and health card
province), mounted by the shell in each LifeLabs report's Settings — a change
re-decodes that report under the new settings. Presentation and interaction only — nothing here decodes
a report, recognizes it, or writes resources. The format has no review UI of
its own: the shell's import plan page shows every format the same way, from
its records. Each report is one file set's section, titled "LifeLabs report"
and the PDF's name: its DiagnosticReport, Observations and other records in a
group per resource type, the notes its decode left, and its Settings, where
this package's picker sits. Its Patient, and the Practitioners Place implies
for the providers it names, sit with every file's in the Patient and
Practitioner section, and any record that needs a decision is a card under
Needs a decision instead. Each record's row holds its choice, and its record
sheet shows and edits the record.

## Shape

- `src/settings-picker.tsx` — **`LifeLabsPdfSettingsPicker`** against
  `SettingsPickerProps<LifeLabsPdfSettings>`: `react-tundraish`'s
  `TimeZoneField` with the two LifeLabs provinces' zones (`America/Toronto`,
  `America/Vancouver`) suggested. It reports settings built by
  `makeLifeLabsPdfSettings`, so they compare by value. The field keeps what is typed as its own
  draft and reports only a zone the runtime makes of it, as the
  `DateTime.TimeZone.Named` the settings hold, 400ms after
  the last keystroke (flushed on blur or Enter): each zone it reports
  re-reads the LifeLabs report, and a half-typed zone would make it
  unreadable, dropping its records from the import plan and the reviewer's
  choices on them. A name still unrecognized once typing pauses (or on blur
  or Enter) is flagged inline instead, and the import keeps the last zone
  that was recognized. A zone set from outside while the picker
  is mounted replaces what it shows; its own report echoing back does not.
  Beside it, a `<select>` (tundra's `input-3`, the field's size) of
  `fhir-ca-infoway`'s health card provinces (`HealthCardProvince.all`:
  Ontario, British Columbia and "Other province", labelled by
  `HealthCardProvince.names`), read back through `HealthCardProvince.is`.
  It shows the province picked at once and reports it after the zone
  field's wait (`TIME_ZONE_SETTLE_DELAY_MS`, react-kitchen-sink's
  `useDebouncedCallback`), flushed on blur or Enter: a closed select changes
  its value per arrow press on Windows and in Firefox, and each province
  reported re-reads the report, so arrowing past one reads nothing. Arrowed
  back to the province the settings hold, or on Escape, it reports nothing
  and shows the settings' province. A province picked from the opened list
  (after a pointer press, or the Enter that picks in a list the page sees
  keys in: Windows, Linux, Firefox) is reported at once. A province set from
  outside while the picker is mounted replaces what it shows; its own
  report echoing back does not, however late it lands. The picker is a
  fragment of the two fields, so the container it is placed in spaces them.
- `src/index.ts` — the package barrel: `LifeLabsPdfSettingsPicker` and the
  `SUGGESTED_TIME_ZONES` list it offers.

## Layering

Depends on `lifelabs-pdf-importer-core` (the settings type), `fhir-ca-infoway`
(`HealthCardProvince`), `importer-fundamentals` (`SettingsPickerProps`),
`react-tundraish` (`TimeZoneField`, `Field`, `TIME_ZONE_SETTLE_DELAY_MS`),
`react-kitchen-sink` (`useDebouncedCallback`, `usePreviousDistinctValue`),
and `react`. Never
imports `importer-react` or a sibling format's UI package.

## References

- [lifelabs-pdf-importer-core AGENTS.md](../../../slices/importer/lifelabs-pdf-importer-core/AGENTS.md)
  — the binding this is the UI for.
- [importer-react AGENTS.md](../importer-react/AGENTS.md) — the shell that
  registers this picker and mounts the general per-resource review body for
  this format.

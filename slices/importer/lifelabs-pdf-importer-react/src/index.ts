/**
 * The LifeLabs PDF format's UI for the importer slice: the
 * {@link LifeLabsPdfSettingsPicker} (the report's time zone and health card
 * province). The LifeLabs PDF
 * format needs no review UI of its own — every record the decode yields is a
 * record of the shell's import plan page, where the reviewer makes one choice
 * per record.
 *
 * @packageDocumentation
 */
export { LifeLabsPdfSettingsPicker } from './settings-picker.tsx'
export { SUGGESTED_TIME_ZONES } from './time-zones.ts'

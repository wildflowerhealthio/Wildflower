/**
 * One patient a page offers to choose, as every control here shows them. The
 * page that read the patients builds these; the controls read nothing.
 */
interface PatientOption {
  /** The FHIR `Patient` id, which a control hands back for the patient chosen. */
  readonly id: string
  /** The name the patient is shown under. */
  readonly displayName: string
  /**
   * The patient's birth date as their record gives it (`YYYY`, `YYYY-MM` or
   * `YYYY-MM-DD`), shown beside the name so two patients of one name read
   * apart. Absent when the page has not read it.
   */
  readonly birthDate?: string
}

/** The line a control shows for `patient`: `Name · born YYYY-MM-DD`, or the name alone. */
const patientOptionLineOf = ({ displayName, birthDate }: PatientOption): string =>
  birthDate === undefined ? displayName : `${displayName} · born ${birthDate}`

export { patientOptionLineOf }
export type { PatientOption }

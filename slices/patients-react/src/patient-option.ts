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
   * apart. Absent when the page has not read it or the record gives none;
   * two patients of one name then read alike.
   */
  readonly birthDate?: string
}

/** How a birth date is said beside a patient's name: `born YYYY-MM-DD`. */
const bornLineOf = (birthDate: string): string => `born ${birthDate}`

/** The line a patient is shown as: `Name · born YYYY-MM-DD`, or the name alone. */
const patientOptionLineOf = ({
  displayName,
  birthDate,
}: Pick<PatientOption, 'displayName' | 'birthDate'>): string =>
  birthDate === undefined ? displayName : `${displayName} · ${bornLineOf(birthDate)}`

export { bornLineOf, patientOptionLineOf }
export type { PatientOption }

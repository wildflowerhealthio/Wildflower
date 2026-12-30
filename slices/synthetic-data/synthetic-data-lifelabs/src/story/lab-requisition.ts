/**
 * Who a person's lab work is ordered by and copied to, as a LifeLabs report
 * prints them in its `Ordered by:` and `Copy To:` fields (`OKAFOR DR. NKECHI`,
 * family name first) — the clinicians on the requisition the person brings to
 * the lab.
 */
interface LabRequisition {
  readonly orderedBy: string
  /**
   * The clinicians copied, or `[]` when none. The report prints them with a
   * comma between, so a name holds no comma.
   */
  readonly copyTo: readonly string[]
}

export type { LabRequisition }

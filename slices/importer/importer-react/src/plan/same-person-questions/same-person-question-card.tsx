import type { SamePersonQuestion } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import type { JSX } from 'react'

/** SKETCH (#1470). What {@link SamePersonQuestionCard} shows and does. */
interface SamePersonQuestionCardProps {
  readonly review: Review
  readonly question: SamePersonQuestion.Type
  /** Opens the combine dialog at its second step for the records ticked: the list of cards shows it, as it shows the existing-record picker. */
  readonly openCheckStep: (question: SamePersonQuestion.Type, ticked: readonly RecordKey.Type[]) => void
}

/**
 * SKETCH (#1470). One card under Needs a decision for all the records that
 * may be one person, in place of a card for each:
 *
 *     Are these the same person?
 *     3 Patient records look like Tyra Banks. 1 more may be.
 *
 *     [x] TYRA BANKS    1990-04-02           lab.pdf       Same health card number, name and birth date
 *     [x] Tyra Banks    1990-04-02           clinic.har    Same health card number, name and birth date
 *     [ ] Tyra Banks    no birth date        pharmacy.har  Same name only
 *
 *     Records left unticked are saved separately.
 *     [ Keep separate ]  [ Check the combined record ]
 *
 * - The lines are the combine dialog's first step's (`RecordsToTick`), with
 *   the reason of the record's best match in place of where it goes now.
 *   The dialog's warning of different people shows here for what is ticked.
 * - **Check the combined record** opens the dialog at its second step, with
 *   the JSON made from the ticked records, so their casing and the details
 *   one of them lacks come over and are seen first. Its Combine button
 *   answers the question; Cancel comes back here with nothing changed.
 *   Disabled under two ticked.
 * - **Keep separate** saves each as new, at once.
 * - With `existingRecordsOffered`, the ticked records can join a server
 *   record instead: "Use the existing record Tyra Banks", which picks it
 *   for each (`ExistingRecordPicked`), with the merge's own rules for what
 *   it takes. No check step: the sheet shows a merge's changes.
 * - Once answered the card stays, as every card does, and says the answer:
 *   "Combined into one record", with the way to its sheet, or "Kept
 *   separate"; and **Change**, which resets its records.
 *
 * Whose ticks these are: the card's own state, seeded from
 * `tickedAtFirst`. Nothing is in the plan before the answer.
 */
declare const SamePersonQuestionCard: (props: SamePersonQuestionCardProps) => JSX.Element

// SKETCH (#1470). Elsewhere on the page:
//
// - `manual-inspection-records.tsx` shows the questions first, then the
//   cards of the records that have an uncertain server match or name no
//   patient. A record suggested by a question has no card of its own.
// - `combine-records-dialog.tsx` gains `startsAtStep`. The link and the row
//   select open it as today; it lists a question's records together.
// - A Patient's or Practitioner's row, once combined or kept separate, is
//   as #2143 makes it.

export { SamePersonQuestionCard }

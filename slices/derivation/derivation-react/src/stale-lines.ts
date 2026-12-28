import { DerivationPlan } from '@wildflowerhealthio/derivation-core'

import { DerivationPlanReading, GenerateOffer, GenerateProgress } from './use-derivation-plan.ts'

/** What the notice says while Generate writes and reads the record again after: a page says it too. */
const GENERATE_SAVING_LINE = 'Saving to the server…'

/** What the notice says while the record is read again and the plan in hand may be out of date: a page says it too. */
const RECORD_READING_AGAIN_LINE = 'Reading the record again…'

/**
 * Whether the notice says {@link RECORD_READING_AGAIN_LINE} for `reading`:
 * while a plan that still has something to save is read again. Once what is
 * stored is current the notice says nothing, so a page says it alone.
 */
const saysReadingAgain = (reading: DerivationPlanReading): boolean =>
  DerivationPlanReading.$is('Read')(reading) &&
  GenerateOffer.$is('ReadingAgain')(reading.generateOffer) &&
  !DerivationPlan.isCurrent(reading.plan)

/**
 * Whether the notice for `reading` says a line that what it shows may
 * already be out of date: {@link GENERATE_SAVING_LINE} while Generate saves,
 * {@link RECORD_READING_AGAIN_LINE} while a plan with something to save is
 * read again. A page beside the notice that dims what it shows says neither
 * again while this holds, and says the line itself while it does not.
 */
const noticeSaysStaleLine = (reading: DerivationPlanReading): boolean =>
  (!DerivationPlanReading.$is('Reading')(reading) &&
    GenerateProgress.$is('Saving')(reading.generateProgress)) ||
  saysReadingAgain(reading)

export { GENERATE_SAVING_LINE, noticeSaysStaleLine, RECORD_READING_AGAIN_LINE, saysReadingAgain }

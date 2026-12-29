import { Link, useNavigate } from '@tanstack/react-router'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { useFetchEveryPage } from '@wildflowerhealthio/react-kitchen-sink'
import { ChunkBar, PartialBanner } from '@wildflowerhealthio/react-tundraish'
import {
  LoadingLine,
  PatientChoiceLine,
  ReadFailureLine,
  usePathPatientChoice,
} from '@wildflowerhealthio/smart-app-react'
import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { Walkthrough } from '@wildflowerhealthio/walkthrough-react'
import { Match } from 'effect'
import type { JSX } from 'react'

import { type MedicationRead, useMedicationRead } from './-medication-read.ts'
import {
  MEDICATIONS_WALKTHROUGH_STEPS,
  MedicationsWalkthroughAnchor,
  SHOW_WALKTHROUGH_AGAIN_SEARCH,
  useMedicationsWalkthrough,
} from './-medications-walkthrough.ts'
import styles from './-medications-page.module.css'

/** The chunk bar's copy: the generic component with this app's wording. */
const chunkBarLabels = {
  ariaIdle: (pages: number) => `${pages} pages of your medication list loaded so far`,
  ariaLoading: (pages: number) => `Loading your medication list — ${pages} pages in so far`,
  ariaLocked: 'Your full medication list is loaded',
  ariaError: (pages: number) =>
    `Loading paused after a failed page — ${pages} pages of your medication list in so far`,
  countSuffix: 'medication requests have been loaded.',
  lockedNote: 'That is all of them. Everything below is checked against the full list.',
  errorNote: 'A page of your medication list failed to load — the list is incomplete.',
  retry: 'Retry',
}

/** The chunk bar's copy once a request could not be read: it claims no full list. */
const chunkBarLabelsWithUnreadable = {
  ...chunkBarLabels,
  ariaLocked: 'Your medication list is loaded, except what could not be read',
  lockedNote: 'That is all of them, except what could not be read.',
}

/** Props for {@link MedicationsPage}. */
interface MedicationsPageProps {
  /**
   * The tab strip, its links under the page's own path, each carrying its
   * `MedicationsWalkthroughAnchor`.
   */
  readonly tabs: JSX.Element
}

/**
 * The medications page's logic: the open route's read, and the driver that
 * reads every remaining page while the reader has asked for them. The
 * driver runs here, once for the page, so it keeps going as the reader
 * changes tabs.
 */
const useMedicationsPage = (): MedicationRead => {
  const read = useMedicationRead()
  useFetchEveryPage(read.pagedQuery, { enabled: read.everyPageRequested })
  return read
}

/**
 * The medications page, one patient's or every patient's, whichever the
 * path names (`usePathPatientChoice`, as the read): the patient line
 * (whose "Change patient" pushes the picker), the chunk bar tracking the
 * paged read, and a banner counting the requests that could not be read, over
 * `tabs`, each a child route the strip links to:
 * Medications, the list; Calendar, the prescription calendar; Interactions
 * (one patient's page only), the report over the current medications;
 * Savings, the savings-program breakdown. Until the first page lands the
 * tabs wait behind a loading line, or the read's failure.
 *
 * @remarks
 * The Medications walkthrough (`useMedicationsWalkthrough`) points at the
 * patient line and the tabs on a first visit, and when the footer's Show
 * walkthrough again link asks for it, on whichever tab is open. It mounts
 * with the tabs, once the first page has landed, so it doesn't start over
 * the loading line. The page has no settings or menu, so the footer under
 * the tabs holds that link.
 */
function MedicationsPage({ tabs }: MedicationsPageProps): JSX.Element {
  const patientChoice = usePathPatientChoice()
  const navigate = useNavigate()
  const read = useMedicationsPage()
  const walkthrough = useMedicationsWalkthrough()
  const { pagedQuery, pagesReceived, unreadableCount } = read
  return (
    <>
      <div className={styles['medications-page__status']}>
        <PatientChoiceLine
          patientChoice={patientChoice}
          onPatientChange={() => {
            void navigate({ to: '/patients' })
          }}
          {...walkthroughAnchor(MedicationsWalkthroughAnchor.patientLine)}
        />
        <ChunkBar
          phase={read.barPhase}
          pagesReceived={pagesReceived}
          loadedCount={read.views.length}
          onLoadAll={read.requestEveryPage}
          labels={unreadableCount > 0 ? chunkBarLabelsWithUnreadable : chunkBarLabels}
        />
        {unreadableCount > 0 && (
          <PartialBanner>
            {formatCount(unreadableCount, 'medication request')} could not be read and{' '}
            {unreadableCount === 1 ? 'is' : 'are'} left out of everything below.
          </PartialBanner>
        )}
      </div>
      {Match.value({
        firstPageError: pagedQuery.isError && pagesReceived === 0 ? pagedQuery.error : undefined,
        hasPages: pagesReceived > 0,
      }).pipe(
        Match.when({ firstPageError: Match.defined }, ({ firstPageError }) => (
          <ReadFailureLine subject="medications" error={firstPageError} />
        )),
        Match.when({ hasPages: false }, () => <LoadingLine subject="medications" />),
        Match.orElse(() => (
          <>
            {tabs}
            <footer className={styles['medications-page__footer']}>
              <Link to="." search={SHOW_WALKTHROUGH_AGAIN_SEARCH} className="text-body-3">
                Show walkthrough again
              </Link>
            </footer>
            <Walkthrough
              steps={MEDICATIONS_WALKTHROUGH_STEPS}
              open={walkthrough.open}
              onFinish={walkthrough.finish}
              onSkip={walkthrough.skip}
              onPostpone={walkthrough.postpone}
            />
          </>
        ))
      )}
    </>
  )
}

export { MedicationsPage }

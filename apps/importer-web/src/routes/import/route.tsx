import { createFileRoute } from '@tanstack/react-router'
import { ImporterScreen } from '@wildflowerhealthio/importer-react'
import { CrashReportingBoundary } from '@wildflowerhealthio/telemetry-react'
import { Walkthrough } from '@wildflowerhealthio/walkthrough-react'
import { Schema } from 'effect'
import type { JSX } from 'react'

import {
  IMPORTER_WALKTHROUGH_STEPS,
  ImportSearch,
  useImportWalkthrough,
} from './-import-walkthrough.ts'

/**
 * The Import tab: `importer-react`'s screen, which takes no props and reads
 * its authed runner out of route context (`fhir-r4-react`'s `useRunAuthed`),
 * with the Importer's walkthrough over it.
 *
 * @remarks
 * The walkthrough (`useImportWalkthrough`) points at the screen's source
 * picker on a first visit, and when the page's Show walkthrough again link
 * asks for it. It mounts with the screen: the picker reads nothing before it
 * shows, and the uploaded source files, the one part that waits on a read,
 * are pointed at by their heading, which is there while they load.
 *
 * The screen sits in a crash-reporting boundary of its own, inside the
 * page's header and tabs. The screen's import throws what a delivery to
 * its machine died of, and resolving a plan runs in such a delivery. So
 * that throw shows the house error view in the tab panel and is reported,
 * where the router's own error component would catch it first and report
 * nothing. The walkthrough is outside the boundary: it is not what
 * crashes, and it drops the steps whose anchor is no longer on the page.
 */
function ImportTab(): JSX.Element {
  const walkthrough = useImportWalkthrough()
  return (
    <>
      <CrashReportingBoundary extraContext={{ page: 'import' }} headingLevel={2}>
        <ImporterScreen />
      </CrashReportingBoundary>
      <Walkthrough
        steps={IMPORTER_WALKTHROUGH_STEPS}
        open={walkthrough.open}
        onFinish={walkthrough.finish}
        onSkip={walkthrough.skip}
        onPostpone={walkthrough.postpone}
      />
    </>
  )
}

/** `/import`, the Import tab, whose `?walkthrough=show` shows the Importer's walkthrough again. */
const Route = createFileRoute('/import')({
  staticData: { subtitle: 'Import FHIR records from a captured browsing session.' },
  validateSearch: Schema.standardSchemaV1(ImportSearch),
  component: ImportTab,
})

export { Route }

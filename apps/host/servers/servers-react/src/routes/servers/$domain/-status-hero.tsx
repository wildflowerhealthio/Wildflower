import { cn, useCopyToClipboard, type CopyOutcome } from '@wildflowerhealthio/react-kitchen-sink'
import { StatusBadge } from '@wildflowerhealthio/react-tundraish'
import type { ListedServer } from '@wildflowerhealthio/servers-core-js'
import { type JSX, useRef } from 'react'

import { formatInstant, statusSummary } from '../../../server-status-text.ts'
import { useHiddenEnds } from './-hidden-ends.ts'
import styles from './-status-hero.module.css'

/** How long the check mark shows once the domain is copied, in milliseconds. */
const COPIED_MARK_MS = 1500

/** What the hero's live region announces for each copy outcome. */
const COPY_ANNOUNCEMENT: Readonly<Record<CopyOutcome, string>> = {
  idle: '',
  copied: 'Copied',
  refused: 'The clipboard refused. Select the domain to copy it by hand.',
}

/** A check mark, drawn in the text's colour. */
const CheckMark = (): JSX.Element => (
  <svg viewBox="0 0 16 16" width="1em" height="1em" aria-hidden="true" focusable="false">
    <path
      d="M3 8.5 6.5 12 13 4.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

/**
 * The top of a server's page, set as its title rather than in a card: its
 * domain on one line, scrolling sideways with a fade on each end with text
 * past it, which copies itself when tapped, a check mark bouncing in beside
 * it and a live region saying so; and under it, its status, merged from its
 * run state and health, with when its run started while it runs.
 */
const StatusHero = ({ server }: { readonly server: ListedServer.Type }): JSX.Element => {
  const status = statusSummary(server.status)
  const domainRef = useRef<HTMLHeadingElement>(null)
  const hiddenEnds = useHiddenEnds(domainRef)
  const { outcome, copies, copy } = useCopyToClipboard(server.domain, {
    copiedForMs: COPIED_MARK_MS,
  })
  return (
    <section className={styles['status-hero']} aria-label="Status">
      <div className={styles['status-hero__title-row']}>
        <h2
          ref={domainRef}
          className={cn(
            styles['status-hero__domain'],
            hiddenEnds.before && styles['status-hero__domain--hidden-before'],
            hiddenEnds.after && styles['status-hero__domain--hidden-after']
          )}
        >
          <button
            type="button"
            className={styles['status-hero__copy']}
            title="Copy the domain"
            onClick={() => {
              void copy()
            }}
          >
            {server.domain}
          </button>
        </h2>
        {outcome === 'copied' ? (
          <span key={copies} className={styles['status-hero__copied']}>
            <CheckMark />
          </span>
        ) : null}
      </div>
      <p
        role="status"
        className={outcome === 'refused' ? `text-body-3 ${styles['status-hero__note']}` : 'sr-only'}
      >
        {COPY_ANNOUNCEMENT[outcome]}
      </p>
      <div className={styles['status-hero__status-row']}>
        <StatusBadge tone={status.tone} pulse={status.tone === 'success'}>
          {status.label}
        </StatusBadge>
        {server.status.runState === 'running' ? (
          <span className={`text-body-3 ${styles['status-hero__note']}`}>
            Since {formatInstant(server.status.runningSince)}
          </span>
        ) : null}
      </div>
    </section>
  )
}

export { StatusHero }

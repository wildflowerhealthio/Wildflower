import { patientOptionLineOf, type PatientOption } from '@wildflowerhealthio/patients-react'
import { Array, Option, pipe } from 'effect'
import { Fragment, type JSX } from 'react'

import type { PatientAccessWidening } from './patient-access-widening.ts'
import styles from './patient-access-widening-warning.module.css'

const patientNames = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })

interface PatientAccessWideningWarningProps {
  /** The app's display name. */
  readonly appName: string
  /** The patients the card can name; anybody else the approval adds is called by id. */
  readonly namedPatients: readonly PatientOption[]
  readonly widening: PatientAccessWidening
  /** Whether the acknowledgment checkbox is currently ticked. */
  readonly acknowledged: boolean
  /** Called with the checkbox's new state when the Owner ticks or unticks it. */
  readonly onAcknowledgeChange: (acknowledged: boolean) => void
}

/**
 * The callout shown under the card's patient choice when approving would give
 * a patient more than the card says.
 *
 * @remarks
 * An app holds one set of scopes for everyone it is allowed for: there is no
 * narrower access for one patient than for another. So allowing it for new
 * patients gives it everything it already holds for them too, and a scope
 * added for some patients is added for all of them. The callout lists that access and
 * owns the acknowledgment checkbox; `OAuthConsentCard` decides when it shows
 * and gates Allow on the checkbox.
 */
const PatientAccessWideningWarning = ({
  appName,
  namedPatients,
  widening: { standingAccessForAddedPatients, addedScopesForOthers },
  acknowledged,
  onAcknowledgeChange,
}: PatientAccessWideningWarningProps): JSX.Element => (
  <div className={styles['callout']} role="note">
    <p className={styles['heading']}>
      <span aria-hidden="true" className={styles['icon']}>
        ⚠
      </span>
      {appName} has the same access for everyone it is allowed for
    </p>
    {standingAccessForAddedPatients.pipe(
      Option.map(({ patients: addedPatients, scopes }) => (
        <Fragment key="standing-access-for-added-patients">
          <p className={styles['body']}>
            {appName} was already allowed the access below. Allowing it for{' '}
            {addedPatients.kind === 'anyone'
              ? 'anyone'
              : patientNames.format(
                  addedPatients.ids.map((patientId) =>
                    pipe(
                      Array.findFirst(namedPatients, (patient) => patient.id === patientId),
                      Option.map(patientOptionLineOf),
                      Option.getOrElse(() => patientId)
                    )
                  )
                )}{' '}
            gives it all of this access to their records, whatever you choose further down.
          </p>
          <ScopeList scopes={scopes} />
        </Fragment>
      )),
      Option.getOrNull
    )}
    {addedScopesForOthers.length === 0 ? null : (
      <>
        <p className={styles['body']}>
          {appName} is already allowed for other patients. Allowing the access below gives it this
          access to their records too.
        </p>
        <ScopeList scopes={addedScopesForOthers} />
      </>
    )}
    <label className={styles['acknowledge']}>
      <input
        type="checkbox"
        className={styles['checkbox']}
        checked={acknowledged}
        onChange={(event) => {
          onAcknowledgeChange(event.target.checked)
        }}
      />
      Give {appName} all of this access
    </label>
  </div>
)

/** The scopes one part of the callout is about, as the app asked for them. */
const ScopeList = ({ scopes }: { readonly scopes: readonly string[] }): JSX.Element => (
  <ul className={styles['scope-list']}>
    {scopes.map((scope) => (
      <li key={scope}>{scope}</li>
    ))}
  </ul>
)

export { PatientAccessWideningWarning }
export type { PatientAccessWideningWarningProps }

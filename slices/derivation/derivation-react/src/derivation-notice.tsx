import type { Derivation } from '@wildflowerhealthio/derivation-core'
import type { ReactNode } from 'react'

/**
 * Offers to generate what `derivation` would make for the patient.
 *
 * Renders nothing while reading and while the stored data is current.
 *
 * ```text
 * ┌──────────────────────────────────────────────┐
 * │ Sleep each day                               │
 * │ 12 new days and 1 updated day can be worked  │
 * │ out from the watch's record.                 │
 * │                                 [ Generate ] │
 * └──────────────────────────────────────────────┘
 *
 * after:   Sleep each day: 12 new, 1 updated.
 * failed:  Sleep each day could not be saved. Nothing was changed.
 *                                              [ Try again ]
 * ```
 *
 * Whether it is generating, done or failed is the component's own state.
 */
declare const DerivationNotice: (props: {
  readonly derivation: Derivation.Type<unknown>
  readonly patientId: string
}) => ReactNode

export { DerivationNotice }

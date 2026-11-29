/**
 * The resolved plan: the plan under review, its resolution, its totals, its
 * possible merges and its write.
 *
 * @packageDocumentation
 */
import type { Review } from '@wildflowerhealthio/importer-core'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'

import { ReviewContext } from './import-state-contexts.ts'

/**
 * The plan under review (who references each record among them), its
 * resolution, the resolution's totals and write (ready, or blocked by the
 * records with no choice), and its `differences`: what merging each record
 * into each existing record it could merge into would change.
 */
type ResolvedPlan = Pick<Review, 'plan' | 'resolution' | 'totals' | 'write' | 'differences'>

/**
 * The resolved plan of the import of the surrounding `ImportStateProvider`:
 * the same object while the plan is the same, a settings change or a read
 * again under way included; a new one after each choice.
 *
 * @throws When there is no review (choosing files, reading, a read
 *   failed), or no `<ImportStateProvider>` is in the tree
 */
const useResolvedPlan = (): ResolvedPlan => useContextOrThrow(ReviewContext)

export { useResolvedPlan }
export type { ResolvedPlan }

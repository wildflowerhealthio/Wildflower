import { describe, expect, it } from 'vite-plus/test'

import { batchOf, KEPT_CHOICES, combinedPairOf, READ_AT } from '../plan.test-helpers.ts'
import * as CombinedRecordText from './combined-record-text.ts'

describe('combinedIntoTextOf', () => {
  it('names the kept record by its title and file, and says where it goes by the plan’s choice for it, for each it can have and for none', () => {
    expect(
      KEPT_CHOICES.map(([, keptChoice]) => {
        const { kept, plan } = combinedPairOf(keptChoice)
        return CombinedRecordText.combinedIntoTextOf(READ_AT, batchOf(plan), plan, kept)
      })
    ).toEqual([
      'Combined into Tyra Banks from a.har, which is saved as new',
      'Combined into Tyra Banks from a.har, which goes into the existing record Tyra Banks',
      'Combined into Tyra Banks from a.har, which is not added',
      'Combined into Tyra Banks from a.har, which needs a decision',
    ])
  })
})

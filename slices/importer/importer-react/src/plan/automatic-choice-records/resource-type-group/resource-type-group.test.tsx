import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { renderInPlanContexts } from '../../plan-contexts.test-helpers.tsx'
import { batchOf, observationPlanOf, observationRowsOf, READ_AT } from '../../plan.test-helpers.ts'
import { recordGroupHeading, recordGroupLine } from '../../wording/plan-text.ts'
import { ResourceTypeGroup } from './resource-type-group.tsx'

afterEach(cleanup)

describe('ResourceTypeGroup', () => {
  it('heads with every row, folded ones included, says its labels, and shows the menu its section passes, if any', () => {
    // Arrange — eight new Observations and two the same as stored ones
    const plan = observationPlanOf(8, 2)
    const rows = observationRowsOf(plan)

    // Act
    const { container: withMenu } = renderInPlanContexts(
      <ResourceTypeGroup
        rows={rows}
        menu={<button type="button">Menu</button>}
        now={READ_AT}
        batch={batchOf(plan)}
        plan={plan}
      />
    )
    const { container: withoutMenu } = renderInPlanContexts(
      <ResourceTypeGroup rows={rows} now={READ_AT} batch={batchOf(plan)} plan={plan} />
    )

    // Assert
    expect({
      headings: screen.getAllByRole('heading', { level: 4 }).map(({ textContent }) => textContent),
      line: within(withMenu).getByText(recordGroupLine(rows.counts)) !== null,
      menus: [withMenu, withoutMenu].map(
        (group) => within(group).queryByRole('button', { name: 'Menu' }) !== null
      ),
    }).toEqual({
      headings: [recordGroupHeading('Observation', 10), recordGroupHeading('Observation', 10)],
      line: true,
      menus: [true, false],
    })
  })
})

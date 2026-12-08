import { cleanup, render, screen } from '@testing-library/react'
import { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { asRead, referrerOf, resolvedOf, reviewOfReferenced } from '../record-sheet.test-helpers.ts'
import { StubbedReferrersSection } from './stubbed-referrers-section.tsx'

/**
 * Covers how **Referencing records** shows what it reads: each referrer
 * it lists with what it keeps in each field, how many more there are, no
 * warning while it has none, and nothing for a record that is added.
 */

afterEach(() => {
  cleanup()
})

describe('StubbedReferrersSection', () => {
  it('shows the referrers it lists, each with what it keeps in each field, how many more there are, and no warning while it has none', () => {
    const bell = reviewOfReferenced(
      'Practitioner',
      { name: [{ family: 'Bell', given: ['Bo'] }] },
      'Bo Bell',
      RecordChoice.DontAdd(),
      0
    )
    const others = asRead()

    render(
      <StubbedReferrersSection
        resolved={resolvedOf(bell, 'Bo Bell')}
        referrers={[
          referrerOf(others, 'Rx 1', 'requester', 'performer'),
          ...['Rx 2', 'Rx 3', 'Rx 4', 'Rx 5'].map((titled) =>
            referrerOf(others, titled, 'requester')
          ),
        ]}
        title="Bo Bell"
      />
    )

    expect({
      listed: screen.getAllByRole('listitem').map((item) => item.textContent),
      more: screen.getByText(/^And /u).textContent,
      warning: screen.queryByRole('note'),
    }).toEqual({
      listed: [
        'Rx 1requester.display “Bo Bell”, no referenceperformer.display “Bo Bell”, no reference',
        'Rx 2requester.display “Bo Bell”, no reference',
        'Rx 3requester.display “Bo Bell”, no reference',
      ],
      more: 'And 2 more.',
      warning: null,
    })
  })

  it('shows nothing for a record that is added', () => {
    const others = asRead()
    const { container } = render(
      <StubbedReferrersSection
        resolved={resolvedOf(others, 'Dr Bell')}
        referrers={[referrerOf(others, 'Rx 1', 'requester')]}
        title="Bo Bell"
      />
    )

    expect(container.innerHTML).toBe('')
  })
})

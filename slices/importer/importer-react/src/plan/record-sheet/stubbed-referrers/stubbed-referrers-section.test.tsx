import { cleanup, render, screen } from '@testing-library/react'
import { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import {
  asRead,
  referrerOf,
  referrersIn,
  resolvedOf,
  reviewOfReferenced,
} from '../record-sheet.test-helpers.ts'
import { StubbedReferrersSection } from './stubbed-referrers-section.tsx'

/**
 * Covers how **Referencing records** shows what it reads: each referrer
 * it lists with the display its reference keeps in each field, how many
 * more there are, no warning while it has none, and nothing for a record
 * that is added.
 */

afterEach(() => {
  cleanup()
})

describe('StubbedReferrersSection', () => {
  it('shows the referrers it lists, each with the display its reference keeps, how many more there are, and no warning while it has none', () => {
    const bell = reviewOfReferenced(
      'Practitioner',
      { name: [{ family: 'Bell', given: ['Bo'] }] },
      'Bo Bell',
      RecordChoice.DontAdd(),
      5
    )

    render(
      <StubbedReferrersSection
        resolved={resolvedOf(bell, 'Bo Bell')}
        referrers={referrersIn(bell, 'Bo Bell')}
      />
    )

    expect({
      listed: screen.getAllByRole('listitem').map((item) => item.textContent),
      more: screen.getByText(/^And /u).textContent,
      warning: screen.queryByRole('status'),
    }).toEqual({
      listed: [
        'Weight 0subject.display “Bo Bell”, no reference value',
        'Weight 1subject.display “Bo Bell”, no reference value',
        'Weight 2subject.display “Bo Bell”, no reference value',
      ],
      more: 'And 2 more.',
      warning: null,
    })
  })

  it('says a referrer keeps no display where its reference keeps none', () => {
    const clinic = reviewOfReferenced(
      'ServiceRequest',
      {
        status: 'active',
        intent: 'order',
        code: { text: 'Acme referral' },
        subject: { display: 'Someone' },
      },
      'Acme',
      RecordChoice.DontAdd(),
      1
    )

    render(
      <StubbedReferrersSection
        resolved={resolvedOf(clinic, 'Acme')}
        referrers={referrersIn(clinic, 'Acme')}
      />
    )

    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Weight 0subject: no display or reference value',
    ])
  })

  it('shows nothing for a record that is added', () => {
    const others = asRead()
    const { container } = render(
      <StubbedReferrersSection
        resolved={resolvedOf(others, 'Dr Bell')}
        referrers={[referrerOf(others, 'Rx 1', 'requester')]}
      />
    )

    expect(container.innerHTML).toBe('')
  })
})

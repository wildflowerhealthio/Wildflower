import { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { tyraWire } from '../../plan.test-helpers.ts'
import {
  asRead,
  referrerOf,
  referrersIn,
  resolvedOf,
  reviewOfReferenced,
} from '../record-sheet.test-helpers.ts'
import type { Referrer } from '../use-referrers.ts'
import { stubbedReferrersOf } from './use-stubbed-referrers.ts'

/**
 * Covers what **Referencing records** reads of a record not added: which
 * referrers it lists, how many more there are, and how many referrers it
 * warns are left with a subject that is no linked Patient record, each of
 * them only the referrers written; and that it is none while the record is
 * added.
 */

/** What Referencing records reads of `review`'s record titled `title`, given `referrers`: the warning, the titles it lists, and how many more. */
const shownOf = (
  review: Review,
  title: string,
  referrers: readonly Referrer[] = referrersIn(review, title)
): unknown =>
  Option.getOrNull(
    Option.map(
      stubbedReferrersOf(resolvedOf(review, title), referrers),
      ({ withoutLinkedPatient, listed, more }) => ({
        withoutLinkedPatient: Option.getOrNull(withoutLinkedPatient),
        listed: listed.map(({ record }) => record.title),
        more: Option.getOrNull(more),
      })
    )
  )

/** `referrer`, the plan counting its record `label`. */
const labelled = (referrer: Referrer, label: PlanResolution.Label): Referrer => ({
  ...referrer,
  record: { ...referrer.record, label },
})

describe('stubbedReferrersOf', () => {
  it('lists the first three referrers of a Patient not added, counts the rest, and warns of each subject left with no linked Patient record', () => {
    const review = reviewOfReferenced('Patient', tyraWire(), 'Tyra', RecordChoice.DontAdd(), 5)

    expect(shownOf(review, 'Tyra')).toEqual({
      withoutLinkedPatient: 5,
      listed: ['Weight 0', 'Weight 1', 'Weight 2'],
      more: 2,
    })
  })

  it('warns only of the referrers that reference the Patient as their subject', () => {
    const review = reviewOfReferenced('Patient', tyraWire(), 'Tyra', RecordChoice.DontAdd(), 0)
    const others = asRead()

    expect(
      shownOf(review, 'Tyra', [
        referrerOf(others, 'Rx 1', 'subject'),
        referrerOf(others, 'Rx 2', 'requester'),
        referrerOf(others, 'Weight 0', 'performer', 'subject'),
      ])
    ).toEqual({ withoutLinkedPatient: 2, listed: ['Rx 1', 'Rx 2', 'Weight 0'], more: null })
  })

  it('lists, counts and warns of only the referrers that are written, new or updated', () => {
    const review = reviewOfReferenced('Patient', tyraWire(), 'Tyra', RecordChoice.DontAdd(), 0)
    const others = asRead()

    expect(
      shownOf(review, 'Tyra', [
        labelled(referrerOf(others, 'Rx 1', 'subject'), 'DontAdd'),
        labelled(referrerOf(others, 'Rx 2', 'subject'), 'Update'),
        labelled(referrerOf(others, 'Rx 3', 'subject'), 'LinkToExisting'),
        referrerOf(others, 'Weight 0', 'subject'),
        labelled(referrerOf(others, 'Weight 1', 'subject'), 'Unneeded'),
      ])
    ).toEqual({ withoutLinkedPatient: 2, listed: ['Rx 2', 'Weight 0'], more: null })
  })

  it('is none for a record not added whose referrers are none of them written', () => {
    const review = reviewOfReferenced('Patient', tyraWire(), 'Tyra', RecordChoice.DontAdd(), 0)
    const others = asRead()

    expect(
      shownOf(review, 'Tyra', [
        labelled(referrerOf(others, 'Rx 1', 'subject'), 'DontAdd'),
        labelled(referrerOf(others, 'Rx 2', 'subject'), 'LinkToExisting'),
      ])
    ).toBeNull()
  })

  it('counts no more and warns of nothing for a record that is no Patient, with as many referrers as it lists', () => {
    const review = reviewOfReferenced(
      'Practitioner',
      { name: [{ family: 'Bell', given: ['Bo'] }] },
      'Dr Bell',
      RecordChoice.DontAdd(),
      3
    )

    expect(shownOf(review, 'Dr Bell')).toEqual({
      withoutLinkedPatient: null,
      listed: ['Weight 0', 'Weight 1', 'Weight 2'],
      more: null,
    })
  })

  it('is none while the record is added, and for a record not added that nothing references', () => {
    const added = reviewOfReferenced(
      'Patient',
      tyraWire(),
      'Tyra',
      RecordChoice.SaveAsNewRecord(),
      2
    )
    const unreferenced = reviewOfReferenced(
      'Patient',
      tyraWire(),
      'Tyra',
      RecordChoice.DontAdd(),
      0
    )

    expect({ added: shownOf(added, 'Tyra'), unreferenced: shownOf(unreferenced, 'Tyra') }).toEqual({
      added: null,
      unreferenced: null,
    })
  })
})

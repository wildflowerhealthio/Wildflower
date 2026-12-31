import { cleanup, render, screen, within } from '@testing-library/react'
import { ImportPlan, RecordChoice, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import {
  combineIncomingRecords,
  editOfTerminalFrom,
  recordsToCombineOf,
  synthesizedCombinationOf,
} from '@wildflowerhealthio/importer-core/review'
import { Either, Option } from 'effect'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import {
  incomingRecordOf,
  needingDecision,
  planOfEntries,
  probableMatch,
  reviewedPlanOf,
  STORED_TYRA,
  tyraFrom,
  tyraWire,
} from '../plan.test-helpers.ts'
import * as CombinedRecordText from '../wording/combined-record-text.ts'
import { NOT_USED_HEADING, SHOW_VALUES_LABEL, showAllLabel } from '../wording/plan-text.ts'
import { type ValuesSetAsideLine, valuesSetAsideLinesOf } from './values-set-aside-lines.ts'
import { ValuesSetAsideList } from './values-set-aside-list.tsx'

afterEach(cleanup)

/** The lines of the values set aside when the records of `records` in `plan` are combined, the first kept. */
const linesOfPlan = (
  plan: ImportPlan.Type,
  records: readonly RecordKeyed.Type[]
): readonly ValuesSetAsideLine[] => {
  const recordsToCombine = Option.getOrThrow(
    recordsToCombineOf(plan, records.map(RecordKeyed.keyOf))
  )
  const { valuesSetAside } = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))
  const review = reviewedPlanOf(plan)
  const whereItGoes = CombinedRecordText.whereKeptRecordGoesBy(
    review.readAt,
    ImportPlan.terminalChoiceOf(
      plan,
      Option.getOrThrow(ImportPlan.get(plan, recordsToCombine.terminal))
    )
  )
  return valuesSetAsideLinesOf(
    review,
    { terminal: recordsToCombine.terminal, whereItGoes },
    valuesSetAside
  )
}

/** The lines of the values set aside when the Tyras of `entries` are combined, the first kept. */
const linesOf = (entries: Parameters<typeof planOfEntries>[0]): readonly ValuesSetAsideLine[] =>
  linesOfPlan(planOfEntries(entries), entries)

/** `plan` once the records of `records` are combined, the first kept, with the combined record's JSON as its edit, as the dialog sends it. */
const planCombinedAsDialogDoes = (
  plan: ImportPlan.Type,
  records: readonly RecordKeyed.Type[]
): ImportPlan.Type => {
  const recordsToCombine = Option.getOrThrow(
    recordsToCombineOf(plan, records.map(RecordKeyed.keyOf))
  )
  const synthesizedCombination = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))
  return Either.getOrThrow(
    combineIncomingRecords(plan, {
      ...recordsToCombine,
      editOfTerminal: editOfTerminalFrom(
        synthesizedCombination,
        synthesizedCombination.synthesized
      ),
    })
  )
}

describe('valuesSetAsideLinesOf', () => {
  it('says one line per field and value used, naming each record, with each value whole only when one is not shown whole', () => {
    const lines = linesOf([
      tyraFrom('a.har', { gender: 'female', maritalStatus: { text: 'Married' } }),
      tyraFrom('b.har', { gender: 'male', maritalStatus: { text: 'Single' } }),
      tyraFrom('c.har', { gender: 'other' }),
    ])

    expect(
      lines.map(({ text, wholeValues }) => ({
        text,
        wholeValues: Option.map(wholeValues, (values) => values.map(({ label }) => label)),
      }))
    ).toEqual([
      {
        text: 'gender: female is used; male from Tyra Banks from b.har and other from Tyra Banks from c.har are not.',
        wholeValues: Option.none(),
      },
      {
        text: 'maritalStatus: Married is used; Single from Tyra Banks from b.har is not.',
        wholeValues: Option.some(['Used', 'From Tyra Banks from b.har']),
      },
    ])
  })

  it('says a covered name once when it is the name its record goes by, and shows names with their titles', () => {
    const lines = linesOf([
      tyraFrom('a.har'),
      tyraFrom('b.har', {
        name: [{ family: 'Banks', given: ['Tyra', 'Belle'], prefix: ['Ms'] }],
      }),
    ])

    expect(lines.map(({ text }) => text)).toEqual([
      'name: Ms Tyra Belle Banks is used, and covers Tyra Banks from a.har.',
    ])
  })

  it('names a record with records combined into it by them too, as what it states is their combined JSON', () => {
    // Arrange — u.har states no gender; v.har's male goes into u.har's combined JSON
    const fromA = tyraFrom('a.har', { gender: 'female' })
    const fromU = tyraFrom('u.har')
    const fromV = tyraFrom('v.har', { gender: 'male' })
    const plan = planCombinedAsDialogDoes(planOfEntries([fromA, fromU, fromV]), [fromU, fromV])

    // Act
    const lines = linesOfPlan(plan, [fromA, fromU])

    // Assert
    expect(lines.map(({ text }) => text)).toEqual([
      'gender: female is used; male from Tyra Banks from u.har and the records combined into it is not.',
    ])
  })

  it('names the kept record by what it writes into the existing record it goes into', () => {
    // Arrange — a.har's Tyra goes into the stored Tyra; b.har's fuller name covers hers
    const kept = needingDecision(incomingRecordOf(tyraWire(), 'Tyra Banks', 'a.har'), [
      probableMatch(STORED_TYRA),
    ])
    const fromB = tyraFrom('b.har', { name: [{ family: 'Banks', given: ['Tyra', 'Belle'] }] })
    const plan = ImportPlan.choose(
      planOfEntries([kept, fromB]),
      [RecordKeyed.keyOf(kept)],
      RecordChoice.mergeTakingNoField(STORED_TYRA)
    )

    // Act
    const lines = linesOfPlan(plan, [kept, fromB])

    // Assert
    expect(lines.map(({ text }) => text)).toEqual([
      'name: Tyra Belle Banks is used, and covers Tyra Banks from a.har as it goes into the existing record Tyra Banks.',
    ])
  })

  it('names two values one record states on one line apart under Show values, each by its own key', () => {
    const lines = linesOf([
      tyraFrom('k.har', {
        name: [{ text: 'Tyra Belle Banks', family: 'Banks', given: ['Tyra', 'Belle'] }],
      }),
      tyraFrom('l.har', {
        name: [
          { family: 'Banks', given: ['Tyra'], prefix: ['Dr'] },
          { family: 'BANKS', given: ['TYRA'] },
        ],
      }),
    ])

    expect(
      lines.map(({ text, wholeValues }) => ({
        text,
        wholeValues: Option.map(wholeValues, (values) =>
          values.map(({ key, label }) => [key, label])
        ),
      }))
    ).toEqual([
      {
        text: 'name: Dr Tyra Belle Banks is used, and covers Dr Tyra Banks from Tyra Banks from l.har and TYRA BANKS from Tyra Banks from l.har.',
        wholeValues: Option.some([
          ['used', 'Used'],
          ['set-aside-0', 'From Tyra Banks from l.har: Dr Tyra Banks'],
          ['set-aside-1', 'From Tyra Banks from l.har: TYRA BANKS'],
        ]),
      },
    ])
  })

  it('numbers two values from one record that the line shows alike under Show values', () => {
    const lines = linesOf([
      tyraFrom('k.har', { name: [{ family: 'Banks', given: ['Tyra', 'Belle'] }] }),
      tyraFrom('l.har', {
        name: [
          { family: 'Banks', given: ['Tyra'], text: 'T. Banks' },
          { family: 'Banks', given: ['Tyra'], text: 'Tyra B.' },
        ],
      }),
    ])

    expect(
      lines.flatMap(({ wholeValues }) =>
        Option.match(wholeValues, {
          onNone: () => [],
          onSome: (values) => values.map(({ label }) => label),
        })
      )
    ).toEqual([
      'Used',
      'From T. Banks from l.har: Tyra Banks (1)',
      'From T. Banks from l.har: Tyra Banks (2)',
    ])
  })

  it('says an identifier of another record that has no system is not added', () => {
    const lines = linesOf([
      tyraFrom('a.har'),
      tyraFrom('b.har', { identifier: [{ value: '12345' }] }),
    ])

    expect(lines.map(({ text }) => text)).toEqual([
      'identifier: 12345 from Tyra Banks from b.har is not added: it has no system.',
    ])
  })

  it('says nothing for records that agree', () => {
    expect(linesOf([tyraFrom('a.har'), tyraFrom('b.har')])).toEqual([])
  })
})

describe('ValuesSetAsideList', () => {
  /** `count` lines, each its own. */
  const linesCounting = (count: number): readonly ValuesSetAsideLine[] =>
    Array.from({ length: count }, (_, index) => ({
      key: String(index),
      text: `line ${index + 1}`,
      wholeValues: Option.none(),
    }))
  /** The lines shown before any disclosure is opened, and whether the rest are offered. */
  const shownLines = (): object => {
    const list = screen.getByRole('region', { name: NOT_USED_HEADING })
    return {
      shown: within(list)
        .getAllByRole('listitem')
        .filter((item) => item.closest('details') === null)
        .map((item) => item.textContent),
      rest: within(list).queryByText(/^Show all/u)?.textContent ?? null,
    }
  }

  it('shows five lines whole, and past five the first four with the rest under Show all N', () => {
    render(<ValuesSetAsideList lines={linesCounting(5)} />)
    const five = shownLines()
    cleanup()
    render(<ValuesSetAsideList lines={linesCounting(7)} />)

    expect([five, shownLines()]).toEqual([
      { shown: ['line 1', 'line 2', 'line 3', 'line 4', 'line 5'], rest: null },
      { shown: ['line 1', 'line 2', 'line 3', 'line 4'], rest: showAllLabel(7) },
    ])
  })

  it('shows each value whole under Show values for a line that cannot, and nothing when nothing is set aside', () => {
    render(
      <ValuesSetAsideList
        lines={[
          {
            key: 'a',
            text: 'maritalStatus: Married is used; Single from Tyra Banks from b.har is not.',
            wholeValues: Option.some([
              { key: 'used', label: 'Used', json: '{"text":"Married"}' },
              {
                key: 'set-aside-0',
                label: 'From Tyra Banks from b.har',
                json: '{"text":"Single"}',
              },
            ]),
          },
        ]}
      />
    )
    const values = screen.getByText(SHOW_VALUES_LABEL).closest('details')
    const whole = [...(values?.querySelectorAll('pre') ?? [])].map((pre) => pre.textContent)
    cleanup()
    const { container } = render(<ValuesSetAsideList lines={[]} />)

    expect({ whole, emptyRenders: container.innerHTML }).toEqual({
      whole: ['{"text":"Married"}', '{"text":"Single"}'],
      emptyRenders: '',
    })
  })
})

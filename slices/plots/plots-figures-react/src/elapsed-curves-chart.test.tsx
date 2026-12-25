import { cleanup, render, screen, within } from '@testing-library/react'
import type { ElapsedCurves } from '@wildflowerhealthio/plots-fundamentals'
import { Duration } from 'effect'
import { afterEach, describe, expect, test } from 'vite-plus/test'

import { ElapsedCurvesChart } from './elapsed-curves-chart.tsx'

afterEach(cleanup)

const curve = (
  memberId: string,
  values: readonly (number | null)[]
): ElapsedCurves.ElapsedCurve => ({
  memberId,
  points: values.map((value, index) => ({ elapsed: Duration.seconds(30 * index), value })),
})

const curvesOf = (panels: readonly ElapsedCurves.Panel[]): ElapsedCurves.ElapsedCurves => ({
  label: 'Heart rate',
  unit: '/min',
  members: [
    { id: '1', label: 'Set 1' },
    { id: '2', label: 'Set 2' },
    { id: '3', label: 'Set 3' },
  ],
  panels,
})

const DURING: ElapsedCurves.Panel = {
  id: 'during',
  title: 'During the set',
  curves: [curve('1', [90, 120]), curve('2', [100, 140])],
}
const AFTER: ElapsedCurves.Panel = {
  id: 'after',
  title: 'After the set',
  curves: [curve('1', [125, 110, 95]), curve('2', [145, null, 120, 104])],
}

const ticksOf = (figure: HTMLElement, axis: string): readonly (string | null)[] =>
  [...figure.querySelectorAll(`g[aria-label="${axis}-axis tick label"] text`)].map(
    ({ textContent }) => textContent
  )

const linesOf = (figure: HTMLElement): readonly Element[] => [
  ...figure.querySelectorAll('g[aria-label="line"] path'),
]

describe('ElapsedCurvesChart', () => {
  test('draws a panel for each zero, a line for each member in it, on one value scale and a clock each', () => {
    render(<ElapsedCurvesChart elapsedCurves={curvesOf([DURING, AFTER])} />)

    const during = screen.getByRole('figure', { name: 'During the set' })
    const after = screen.getByRole('figure', { name: 'After the set' })
    expect([linesOf(during).length, linesOf(after).length]).toEqual([2, 2])
    expect(ticksOf(during, 'y')).toEqual(ticksOf(after, 'y'))
    expect(ticksOf(during, 'x').at(-1)).toBe('0:30')
    expect(ticksOf(after, 'x').at(-1)).toBe('1:30')
  })

  test('breaks a line where a reading is missing', () => {
    render(<ElapsedCurvesChart elapsedCurves={curvesOf([AFTER])} />)

    // A path starts again (M) after each gap.
    const [first, second] = linesOf(screen.getByRole('figure')).map(
      (line) => (line.getAttribute('d')?.match(/M/g) ?? []).length
    )
    expect([first, second]).toEqual([1, 2])
  })

  test('names every member in the key, in order, and gives it the same colour in each panel', () => {
    render(<ElapsedCurvesChart elapsedCurves={curvesOf([DURING, AFTER])} />)

    expect(
      within(screen.getByRole('list'))
        .getAllByRole('listitem')
        .map(({ textContent }) => textContent)
    ).toEqual(['Set 1', 'Set 2', 'Set 3'])
    const [during = [], after = []] = screen
      .getAllByRole('figure')
      .map((figure) => linesOf(figure).map((line) => line.getAttribute('stroke')))
    expect(during).toEqual(after)
    expect(new Set(during).size).toBe(2)
  })

  test('leaves out a panel with no curve, and draws nothing with no reading', () => {
    const { rerender, container } = render(
      <ElapsedCurvesChart elapsedCurves={curvesOf([DURING, { ...AFTER, curves: [] }])} />
    )
    expect(screen.getAllByRole('figure')).toHaveLength(1)

    rerender(
      <ElapsedCurvesChart elapsedCurves={curvesOf([{ ...DURING, curves: [curve('1', [null])] }])} />
    )
    expect(container.childElementCount).toBe(0)
  })
})

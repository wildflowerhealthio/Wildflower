import { cleanup, render, screen, within } from '@testing-library/react'
import type { RelativeTimeSeries } from '@wildflowerhealthio/plots-fundamentals'
import { Duration } from 'effect'
import { afterEach, describe, expect, test } from 'vite-plus/test'

import { RelativeTimeChart, SeriesLegend } from '../index.ts'

afterEach(cleanup)

/** Set `setNumber`'s `values`, one every 30 seconds from zero. */
const setSeries = (
  setNumber: number,
  values: readonly (number | null)[]
): RelativeTimeSeries.RelativeTimeSeries => ({
  id: String(setNumber),
  label: `Set ${setNumber}`,
  points: values.map((value, index) => ({ elapsed: Duration.seconds(30 * index), value })),
})

/** Set 2 has nothing measured in it. */
const DURING = [setSeries(1, [90, 120]), setSeries(2, []), setSeries(3, [100, 140])]
const AFTER = [
  setSeries(1, [125, 110, 95]),
  setSeries(2, [130, 115]),
  setSeries(3, [145, null, 120, 104]),
]

const ticksOf = (figure: HTMLElement, axis: string): readonly (string | null)[] =>
  [...figure.querySelectorAll(`g[aria-label="${axis}-axis tick label"] text`)].map(
    ({ textContent }) => textContent
  )

const linesOf = (figure: HTMLElement): readonly Element[] => [
  ...figure.querySelectorAll('g[aria-label="line"] path'),
]

const strokesOf = (figure: HTMLElement): readonly (string | null)[] =>
  linesOf(figure).map((line) => line.getAttribute('stroke'))

/** `colour` as the DOM writes it back from an inline style, `rgb()` for a hex. */
const asInlineStyleColour = (colour: string | null): string => {
  const probe = document.createElement('span')
  probe.style.backgroundColor = colour ?? ''
  return probe.style.backgroundColor
}

const renderDuringAndAfter = (): { readonly during: HTMLElement; readonly after: HTMLElement } => {
  render(
    <>
      <SeriesLegend series={DURING} />
      <RelativeTimeChart title="During" series={DURING} unit="bpm" valueExtent={[60, 180]} />
      <RelativeTimeChart title="After" series={AFTER} unit="bpm" valueExtent={[60, 180]} />
    </>
  )
  return {
    during: screen.getByRole('figure', { name: 'During' }),
    after: screen.getByRole('figure', { name: 'After' }),
  }
}

describe('RelativeTimeChart', () => {
  test('draws a line for each series measured, on the value scale it is given and a clock of its own', () => {
    const { during, after } = renderDuringAndAfter()

    expect([linesOf(during).length, linesOf(after).length]).toEqual([2, 3])
    // Fitted to its own readings, neither would reach past 80 to 160.
    expect([ticksOf(during, 'y'), ticksOf(after, 'y')]).toEqual([
      ['50', '100', '150', '200'],
      ['50', '100', '150', '200'],
    ])
    expect([ticksOf(during, 'x').at(-1), ticksOf(after, 'x').at(-1)]).toEqual(['0:30', '1:30'])
  })

  test('breaks a line where a reading is missing', () => {
    const { after } = renderDuringAndAfter()

    // A path starts again (M) after each gap.
    expect(
      linesOf(after).map((line) => (line.getAttribute('d')?.match(/M/g) ?? []).length)
    ).toEqual([1, 1, 2])
  })

  test('gives a series the same colour in each chart, though one before it has nothing measured', () => {
    const { during, after } = renderDuringAndAfter()

    const [first, second, third] = strokesOf(after)
    expect(strokesOf(during)).toEqual([first, third])
    expect(new Set([first, second, third]).size).toBe(3)
  })

  test('gives six series six colours, and a seventh the first again', () => {
    const sevenSets = Array.from({ length: 7 }, (_, index) => setSeries(index + 1, [100, 120]))
    render(
      <RelativeTimeChart title="Seven" series={sevenSets} unit="bpm" valueExtent={[60, 180]} />
    )

    const strokes = strokesOf(screen.getByRole('figure', { name: 'Seven' }))
    expect([new Set(strokes.slice(0, 6)).size, strokes[6]]).toEqual([6, strokes[0]])
  })
})

describe('SeriesLegend', () => {
  test('names every series in order, one with nothing measured too', () => {
    renderDuringAndAfter()

    expect(
      within(screen.getByRole('list'))
        .getAllByRole('listitem')
        .map(({ textContent }) => textContent)
    ).toEqual(['Set 1', 'Set 2', 'Set 3'])
  })

  test("gives each series its line's colour", () => {
    const { after } = renderDuringAndAfter()

    expect(
      within(screen.getByRole('list'))
        .getAllByRole('listitem')
        .map((item) => item.querySelector('span')?.style.backgroundColor)
    ).toEqual(strokesOf(after).map(asInlineStyleColour))
  })
})

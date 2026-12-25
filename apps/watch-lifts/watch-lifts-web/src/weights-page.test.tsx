import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { LiftSettings, PhoneSettings, Session } from '@wildflowerhealthio/watch-lifts-core-js'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { readPageUrl } from './page-url.ts'
import { WeightsPage } from './weights-page.tsx'

afterEach(() => {
  cleanup()
})

describe('WeightsPage', () => {
  it('should show the default names and weights when opened without any', () => {
    // Act
    renderPage(PAGE_URL)

    // Assert
    expect(shownSettings()).toStrictEqual(LiftSettings.DEFAULT)
  })

  it('should show the defaults when what it was opened with is not the settings', () => {
    // Act
    renderPage(`${PAGE_URL}?${PhoneSettings.PARAM}=${encodeURIComponent('{"weights":[[1]]}')}`)

    // Assert
    expect(shownSettings()).toStrictEqual(LiftSettings.DEFAULT)
  })

  it('should show the names and weights it was opened with, each weight in its lifter and exercise cell', () => {
    // Act
    renderPage(PhoneSettings.configurationUrl(PAGE_URL, SAVED, []))

    // Assert
    expect(shownSettings()).toStrictEqual(SAVED)
    expect(weightInput("Chloe's Deadlift weight, lbs").value).toBe('205')
  })

  // An installed watchapp from before the lifters had names opens the page
  // so, and keeps whatever weights the page hands back.
  it('should show the weights it was opened with under the default names when it was given no names', () => {
    renderPage(
      `${PAGE_URL}?${PhoneSettings.PARAM}=${encodeURIComponent(JSON.stringify({ weights: SAVED.weights }))}`
    )

    expect(shownSettings()).toEqual({
      lifterNames: LiftSettings.DEFAULT.lifterNames,
      weights: SAVED.weights,
    })
  })

  it('should hand the edited names and weights back to return_to, with a new session id', async () => {
    // Arrange
    const user = userEvent.setup()
    const returnTo = 'pebblejs://close#'
    const navigate = renderPage(
      `${PhoneSettings.configurationUrl(PAGE_URL, SAVED, [])}&${ReturnTarget.PARAM}=${encodeURIComponent(returnTo)}`
    )
    const squat = weightInput("Ruth's Squat weight, lbs")
    const secondName = nameInput("Second lifter's name")

    // Act
    await user.clear(squat)
    await user.type(squat, '135')
    await user.clear(secondName)
    await user.type(secondName, ' Zoë ')
    await user.click(screen.getByRole('button', { name: 'Save to watch' }))

    // Assert: what the watchapp's PebbleKit JS decodes from the hand-off.
    const [url = ''] = navigate.mock.lastCall ?? []
    expect(url.startsWith(returnTo)).toBe(true)
    const handedBack = PhoneSettings.decodeResponse(url.slice(returnTo.length))
    expect(handedBack).toStrictEqual({
      lifterNames: ['Ruth', 'Zoë'],
      weights: [[135, 110, 95, 75, 185], SAVED.weights[1]],
      sessionId: handedBack.sessionId,
    })
    expect(Session.isId(handedBack.sessionId)).toBe(true)
    expect(navigate).toHaveBeenCalledOnce()
  })

  it('should mint another session id at every save', async () => {
    // Arrange
    const user = userEvent.setup()
    const navigate = renderPage(PAGE_URL)

    // Act
    await user.click(screen.getByRole('button', { name: 'Save to watch' }))
    await user.click(screen.getByRole('button', { name: 'Save to watch' }))

    // Assert
    const [first, second] = navigate.mock.calls.map(
      ([url]) => PhoneSettings.decodeResponse(url.slice(ReturnTarget.DEFAULT.length)).sessionId
    )
    expect(navigate).toHaveBeenCalledTimes(2)
    expect(first).not.toBe(second)
  })

  it("should label a lifter's weights with the name as it is typed", async () => {
    // Arrange
    const user = userEvent.setup()
    renderPage(PAGE_URL)
    const firstName = nameInput("First lifter's name")

    // Act
    await user.clear(firstName)
    await user.type(firstName, 'Ruth')

    // Assert
    expect(weightInput("Ruth's Squat weight, lbs").value).toBe('60')
  })

  it('should name every bad weight and save nothing', async () => {
    // Arrange
    const user = userEvent.setup()
    const navigate = renderPage(PhoneSettings.configurationUrl(PAGE_URL, SAVED, []))
    const bench = weightInput("Chloe's Bench Press weight, lbs")
    const deadlift = weightInput("Ruth's Deadlift weight, lbs")

    // Act
    await user.clear(bench)
    await user.type(bench, '52.5')
    await user.clear(deadlift)
    await user.type(deadlift, String(PhoneSettings.MAX_WEIGHT + 1))
    await user.click(screen.getByRole('button', { name: 'Save to watch' }))

    // Assert
    expect(navigate).not.toHaveBeenCalled()
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain("Chloe's Bench Press, Ruth's Deadlift")
    expect(bench.getAttribute('aria-invalid')).toBe('true')
    expect(deadlift.getAttribute('aria-invalid')).toBe('true')
    expect(weightInput("Ruth's Squat weight, lbs").getAttribute('aria-invalid')).toBe('false')
  })

  it('should ask for a name left blank and save nothing', async () => {
    // Arrange
    const user = userEvent.setup()
    const navigate = renderPage(PhoneSettings.configurationUrl(PAGE_URL, SAVED, []))
    const secondName = nameInput("Second lifter's name")

    // Act
    await user.clear(secondName)
    await user.type(secondName, '  ')
    await user.click(screen.getByRole('button', { name: 'Save to watch' }))

    // Assert
    expect(navigate).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('Each lifter needs a name.')
    expect(secondName.getAttribute('aria-invalid')).toBe('true')
    expect(nameInput("First lifter's name").getAttribute('aria-invalid')).toBe('false')
  })

  it('should refuse to send the weights anywhere but the Pebble app', () => {
    // Act
    renderPage(
      `${PAGE_URL}?${ReturnTarget.PARAM}=${encodeURIComponent('https://elsewhere.example/#')}`
    )

    // Assert
    expect(screen.getByText(/not the Pebble app/)).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Save to watch' })).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })
})

// Helpers

const PAGE_URL = 'https://watch-lifts.wildflowerhealth.io/'

const SAVED: LiftSettings.Type = {
  lifterNames: ['Ruth', 'Chloe'],
  weights: [
    [115, 110, 95, 75, 185],
    [120, 90, 85, 60, 205],
  ],
}

/** Renders the page as `main.tsx` does for `url`, returning its `navigate`. */
const renderPage = (url: string): ReturnType<typeof vi.fn<(url: string) => void>> => {
  const navigate = vi.fn<(url: string) => void>()
  const { settings, returnTarget } = readPageUrl(new URL(url))
  render(<WeightsPage settings={settings} returnTarget={returnTarget} navigate={navigate} />)
  return navigate
}

const weightInput = (name: string): HTMLInputElement =>
  screen.getByRole<HTMLInputElement>('textbox', { name })

const nameInput = (name: string): HTMLInputElement =>
  screen.getByRole<HTMLInputElement>('textbox', { name })

/** The names and every cell's value, each read by its label, as the settings they spell. */
const shownSettings = (): LiftSettings.Type => {
  const lifterNames = ["First lifter's name", "Second lifter's name"].map(
    (label) => nameInput(label).value
  )
  return {
    lifterNames,
    weights: lifterNames.map((lifterName) =>
      PhoneSettings.EXERCISES.map(({ name }) =>
        Number(weightInput(`${lifterName}'s ${name} weight, lbs`).value)
      )
    ),
  }
}

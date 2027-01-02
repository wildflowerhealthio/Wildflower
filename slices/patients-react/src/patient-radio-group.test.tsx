import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { JSX } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import { PatientRadioGroup, type PatientOption } from './index.ts'

const lovelace: PatientOption = { id: 'lovelace', displayName: 'Ada Lovelace' }
const hopper: PatientOption = {
  id: 'hopper',
  displayName: 'Grace Hopper',
  birthDate: '1906-12-09',
}

afterEach(() => {
  cleanup()
})

const radio = (name: string): HTMLInputElement =>
  within(screen.getByRole('radiogroup', { name: 'Open for' })).getByRole('radio', { name })

describe('PatientRadioGroup', () => {
  test('where a patient has to be chosen, none is to begin with, and a pick hands back their id', async () => {
    const onChange = vi.fn<(patientId: string) => void>()
    render(
      <PatientRadioGroup
        legend="Open for"
        patients={[lovelace, hopper]}
        value={null}
        onChange={onChange}
      />
    )

    expect(screen.getAllByRole<HTMLInputElement>('radio').map((each) => each.checked)).toEqual([
      false,
      false,
    ])
    await userEvent.setup().click(radio('Grace Hopper · born 1906-12-09'))

    expect(onChange.mock.calls).toEqual([['hopper']])
  })

  test('the chosen patient is the one checked', () => {
    render(
      <PatientRadioGroup
        legend="Open for"
        patients={[lovelace, hopper]}
        value="lovelace"
        onChange={vi.fn()}
      />
    )

    expect(radio('Ada Lovelace').checked).toBe(true)
    expect(radio('Grace Hopper · born 1906-12-09').checked).toBe(false)
  })

  test('where no patient can be chosen, "No patient" leads, checked until a patient is', async () => {
    const onChange = vi.fn<(patientId: string) => void>()
    const onChooseNoPatient = vi.fn<() => void>()
    const group = (value: string | null): JSX.Element => (
      <PatientRadioGroup
        legend="Open for"
        patients={[lovelace]}
        value={value}
        onChange={onChange}
        onChooseNoPatient={onChooseNoPatient}
      />
    )
    const user = userEvent.setup()
    const { rerender } = render(group(null))

    expect(screen.getAllByRole('radio')[0]).toBe(radio('No patient'))
    expect(radio('No patient').checked).toBe(true)

    rerender(group('lovelace'))
    expect(radio('No patient').checked).toBe(false)
    await user.click(radio('No patient'))

    expect(onChooseNoPatient).toHaveBeenCalledOnce()
    expect(onChange).not.toHaveBeenCalled()
  })
})

import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import { PatientChecklist, type PatientOption } from './index.ts'

const lovelace: PatientOption = { id: 'lovelace', displayName: 'Ada Lovelace' }
const hopper: PatientOption = {
  id: 'hopper',
  displayName: 'Grace Hopper',
  birthDate: '1906-12-09',
}
const turing: PatientOption = { id: 'turing', displayName: 'Alan Turing' }

afterEach(() => {
  cleanup()
})

const tick = (name: string): HTMLInputElement =>
  within(screen.getByRole('group', { name: 'Specific patients' })).getByRole('checkbox', { name })

const renderChecklist = (
  value: readonly string[],
  fixedPatientIds: readonly string[]
): { readonly onChange: ReturnType<typeof vi.fn<(patientIds: readonly string[]) => void>> } => {
  const onChange = vi.fn<(patientIds: readonly string[]) => void>()
  render(
    <PatientChecklist
      label="Specific patients"
      patients={[lovelace, hopper, turing]}
      value={value}
      fixedPatientIds={fixedPatientIds}
      fixedReasonOf={(patientId) =>
        patientId === 'hopper' ? 'Opened for them' : 'Already allowed for them'
      }
      onChange={onChange}
    />
  )
  return { onChange }
}

describe('PatientChecklist', () => {
  test("a tick hands back the ticked patients in the list's order, whatever order they were ticked in", async () => {
    const { onChange } = renderChecklist(['turing'], [])

    expect(tick('Alan Turing').checked).toBe(true)
    expect(tick('Ada Lovelace').checked).toBe(false)
    await userEvent.setup().click(tick('Ada Lovelace'))

    expect(onChange.mock.calls).toEqual([[['lovelace', 'turing']]])
  })

  test('taking a tick off hands back the rest', async () => {
    const { onChange } = renderChecklist(['lovelace', 'hopper'], [])

    await userEvent.setup().click(tick('Grace Hopper · born 1906-12-09'))

    expect(onChange.mock.calls).toEqual([[['lovelace']]])
  })

  test("fixed patients' ticks are on, can't be taken off, each say their own reason, and are handed back with any other", async () => {
    const { onChange } = renderChecklist(['lovelace'], ['hopper', 'lovelace'])

    for (const fixedName of ['Ada Lovelace', 'Grace Hopper · born 1906-12-09']) {
      expect(tick(fixedName).checked).toBe(true)
      expect(tick(fixedName).disabled).toBe(true)
    }
    expect(screen.getAllByTitle('Opened for them')).toHaveLength(1)
    expect(screen.getAllByTitle('Already allowed for them')).toHaveLength(1)
    expect(tick('Alan Turing').closest('[title]')).toBeNull()
    await userEvent.setup().click(tick('Alan Turing'))

    expect(onChange.mock.calls).toEqual([[['lovelace', 'hopper', 'turing']]])
  })

  test("a ticked id the list doesn't show is not handed back", async () => {
    const { onChange } = renderChecklist(['babbage', 'lovelace'], [])

    await userEvent.setup().click(tick('Alan Turing'))

    expect(onChange.mock.calls).toEqual([[['lovelace', 'turing']]])
  })
})

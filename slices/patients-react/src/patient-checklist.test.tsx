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
  fixedPatientId: string | null
): { readonly onChange: ReturnType<typeof vi.fn<(patientIds: readonly string[]) => void>> } => {
  const onChange = vi.fn<(patientIds: readonly string[]) => void>()
  render(
    <PatientChecklist
      label="Specific patients"
      patients={[lovelace, hopper, turing]}
      value={value}
      fixedPatientId={fixedPatientId}
      onChange={onChange}
    />
  )
  return { onChange }
}

describe('PatientChecklist', () => {
  test("a tick hands back the ticked patients in the list's order, whatever order they were ticked in", async () => {
    const { onChange } = renderChecklist(['turing'], null)

    expect(tick('Alan Turing').checked).toBe(true)
    expect(tick('Ada Lovelace').checked).toBe(false)
    await userEvent.setup().click(tick('Ada Lovelace'))

    expect(onChange.mock.calls).toEqual([[['lovelace', 'turing']]])
  })

  test('taking a tick off hands back the rest', async () => {
    const { onChange } = renderChecklist(['lovelace', 'hopper'], null)

    await userEvent.setup().click(tick('Grace Hopper · born 1906-12-09'))

    expect(onChange.mock.calls).toEqual([[['lovelace']]])
  })

  test("the fixed patient's tick is on, can't be taken off, and is handed back with any other", async () => {
    const { onChange } = renderChecklist([], 'hopper')

    expect(tick('Grace Hopper · born 1906-12-09').checked).toBe(true)
    expect(tick('Grace Hopper · born 1906-12-09').disabled).toBe(true)
    await userEvent.setup().click(tick('Alan Turing'))

    expect(onChange.mock.calls).toEqual([[['hopper', 'turing']]])
  })

  test("a ticked id the list doesn't show is not handed back", async () => {
    const { onChange } = renderChecklist(['babbage', 'lovelace'], null)

    await userEvent.setup().click(tick('Alan Turing'))

    expect(onChange.mock.calls).toEqual([[['lovelace', 'turing']]])
  })
})

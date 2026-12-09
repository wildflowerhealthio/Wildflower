import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Schema } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  editableJsonOf,
  ImmutableFieldChangedError,
  InvalidJsonError,
  PlaceholderEditedWarning,
  prettyPrintResource,
  restoreSubstitutions,
  TRUNCATION_THRESHOLD,
  tryKeep,
} from './resource-editor-helpers.ts'
import { ResourceEditor } from './resource-editor.tsx'

// jsdom does not implement the native <dialog> element. Patch the two
// methods `Dialog` calls per-test and restore the descriptors after so the
// patches never leak across files. Same pattern the tundraish package uses
// in `dialog.test.tsx`.
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close')

const restore = (key: 'showModal' | 'close', descriptor: PropertyDescriptor | undefined): void => {
  if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, key)
  else Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(): void {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

/**
 * The JSON editor is one dialog with two invariants: an edit is refused
 * unless it parses as JSON and decodes through
 * `Schema.decodeUnknown(FhirResource)`, and `resourceType` / `id` are
 * read-only, for a record with an id and for one not yet written, which has
 * none. `tryKeep` is exercised directly (the pure classifier); the dialog
 * is exercised as a whole to prove the UI wires them, shows the failure
 * rather than silently swallowing it, and keeps nothing for no edit.
 */

afterEach(() => {
  cleanup()
  restore('showModal', originalShowModal)
  restore('close', originalClose)
})

/** A minimal wire-shape Patient the FhirResource schema decodes. */
const validPatientJson = (id: string): string => JSON.stringify({ resourceType: 'Patient', id })

/** `wire` decoded as a FHIR resource: what the plan holds of a record. */
const decoded = (wire: unknown): FhirResource => Schema.decodeUnknownSync(FhirResourceSchema)(wire)

/** The parsed shape a preview would carry — the decoded form of the same wire. */
const parsedPatient = (id: string): unknown => ({
  resourceType: 'Patient',
  id,
  name: [{ given: [], family: 'Doe', text: '', prefix: [], suffix: [], use: null, period: null }],
})

describe('tryKeep', () => {
  it('should refuse text that is not valid JSON', () => {
    // Arrange
    const original = parsedPatient('pat-1')

    // Act
    const result = tryKeep('{ this is not json', original)

    // Assert
    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result)) expect(result.left).toBeInstanceOf(InvalidJsonError)
  })

  it('should refuse a schema-invalid edit', () => {
    // Arrange — a JSON body that does not decode as any FhirResource variant.
    const original = parsedPatient('pat-1')

    // Act — resourceType is not one of the recognised discriminants
    const result = tryKeep(JSON.stringify({ resourceType: 'NotAResource' }), original)

    // Assert
    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result)) {
      // A schema failure surfaces as a ParseError, not one of our own errors.
      expect(result.left).not.toBeInstanceOf(InvalidJsonError)
      expect(result.left).not.toBeInstanceOf(ImmutableFieldChangedError)
    }
  })

  it('should refuse a change to id', () => {
    // Arrange
    const original = parsedPatient('pat-1')

    // Act — same shape, different id
    const result = tryKeep(validPatientJson('pat-999'), original)

    // Assert
    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result) && result.left instanceof ImmutableFieldChangedError) {
      expect(result.left.field).toBe('id')
    } else {
      throw new Error('expected an ImmutableFieldChangedError for id')
    }
  })

  it('should refuse an edit that removes the id', () => {
    // Arrange
    const original = parsedPatient('pat-1')

    // Act — a valid Patient with no id at all, which could not be written
    const result = tryKeep(JSON.stringify({ resourceType: 'Patient' }), original)

    // Assert
    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result) && result.left instanceof ImmutableFieldChangedError) {
      expect(result.left.field).toBe('id')
    } else {
      throw new Error('expected an ImmutableFieldChangedError for id')
    }
  })

  it('should refuse a change to resourceType', () => {
    // Arrange — an Observation is a supported resource, but not the same type.
    const original = parsedPatient('pat-1')

    // Act
    const result = tryKeep(
      JSON.stringify({
        resourceType: 'Observation',
        id: 'pat-1',
        status: 'final',
        code: {},
      }),
      original
    )

    // Assert
    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result) && result.left instanceof ImmutableFieldChangedError) {
      expect(result.left.field).toBe('resourceType')
    } else {
      throw new Error('expected an ImmutableFieldChangedError for resourceType')
    }
  })

  it('should keep a valid edit that preserves resourceType and id', () => {
    // Arrange
    const original = parsedPatient('pat-1')

    // Act — a valid variant edit that keeps the identity
    const result = tryKeep(validPatientJson('pat-1'), original)

    // Assert — the decoded resource comes back, ready to be the record's edit
    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) {
      expect(result.right.resourceType).toBe('Patient')
      expect(result.right.id).toBe('pat-1')
    }
  })

  it('should keep an edit of a record with no id, which is not yet written', () => {
    // Arrange
    const original = editableJsonOf(decoded({ resourceType: 'Patient', gender: 'female' }))

    // Act
    const result = tryKeep(JSON.stringify({ resourceType: 'Patient', gender: 'other' }), original)

    // Assert
    expect(result).toEqual(Either.right(decoded({ resourceType: 'Patient', gender: 'other' })))
  })

  it('should refuse an edit that gives an id to a record with none', () => {
    // Arrange
    const original = editableJsonOf(decoded({ resourceType: 'Patient' }))

    // Act
    const result = tryKeep(validPatientJson('pat-1'), original)

    // Assert
    expect(
      Either.isLeft(result) && result.left instanceof ImmutableFieldChangedError
        ? [result.left.field, result.left.message]
        : null
    ).toEqual(['id', 'id cannot be changed: the record has none, and the edit says pat-1.'])
  })
})

describe('editableJsonOf', () => {
  it('should give a resource as it is written, which decodes back to the same resource', () => {
    // Arrange
    const wire = {
      resourceType: 'Patient',
      name: [{ family: 'Banks', given: ['Tyra'] }],
      birthDate: '1990-01-02',
    }
    const resource = decoded(wire)

    // Act
    const json = editableJsonOf(resource)

    // Assert
    expect(json).toMatchObject(wire)
    expect(tryKeep(JSON.stringify(json), json)).toEqual(Either.right(resource))
  })
})

describe('prettyPrintResource truncation', () => {
  it('should leave short strings intact', () => {
    const resource = { resourceType: 'Patient', id: 'p-1', text: { div: '<div>hello</div>' } }
    const { text } = prettyPrintResource(resource)
    expect(text).toContain('<div>hello</div>')
  })

  it('should truncate string values at or above the threshold', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'p-1', data: longValue }
    const { text } = prettyPrintResource(resource)
    expect(text).not.toContain(longValue)
    expect(text).toContain(`[${TRUNCATION_THRESHOLD.toLocaleString('en-US')} bytes]`)
  })

  it('should leave strings just below the threshold intact', () => {
    const justUnder = 'y'.repeat(TRUNCATION_THRESHOLD - 1)
    const resource = { resourceType: 'Patient', id: 'p-1', data: justUnder }
    const { text } = prettyPrintResource(resource)
    expect(text).toContain(justUnder)
  })

  it('should track substitutions with correct paths', () => {
    const longValue = 'z'.repeat(TRUNCATION_THRESHOLD)
    const resource = {
      resourceType: 'Patient',
      id: 'p-1',
      data: longValue,
      nested: { inner: longValue },
    }
    const { substitutions } = prettyPrintResource(resource)

    expect(substitutions).toHaveLength(2)
    expect(substitutions[0].path).toEqual(['data'])
    expect(substitutions[0].original).toBe(longValue)
    expect(substitutions[1].path).toEqual(['nested', 'inner'])
    expect(substitutions[1].original).toBe(longValue)
  })

  it('should track substitutions inside arrays', () => {
    const longValue = 'a'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'p-1', items: ['short', longValue] }
    const { substitutions } = prettyPrintResource(resource)

    expect(substitutions).toHaveLength(1)
    expect(substitutions[0].path).toEqual(['items', 1])
    expect(substitutions[0].original).toBe(longValue)
  })
})

describe('restoreSubstitutions', () => {
  it('should restore unchanged placeholders to originals', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'p-1', data: longValue }
    const { text, substitutions } = prettyPrintResource(resource)

    const parsed: unknown = JSON.parse(text)
    const { restored, editedPlaceholders } = restoreSubstitutions(parsed, substitutions)

    expect(editedPlaceholders).toHaveLength(0)
    expect(restored).toHaveProperty('data', longValue)
  })

  it('should detect when a placeholder was edited', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'p-1', data: longValue }
    const { text, substitutions } = prettyPrintResource(resource)

    const parsed: unknown = JSON.parse(text)
    if (typeof parsed === 'object' && parsed !== null)
      Reflect.set(parsed, 'data', 'user typed something')
    const { restored, editedPlaceholders } = restoreSubstitutions(parsed, substitutions)

    expect(editedPlaceholders).toHaveLength(1)
    expect(editedPlaceholders[0].path).toEqual(['data'])
    expect(restored).toHaveProperty('data', 'user typed something')
  })

  it('should handle mixed edited and unedited placeholders', () => {
    const longA = 'a'.repeat(TRUNCATION_THRESHOLD)
    const longB = 'b'.repeat(TRUNCATION_THRESHOLD + 100)
    const resource = { resourceType: 'Patient', id: 'p-1', fieldA: longA, fieldB: longB }
    const { text, substitutions } = prettyPrintResource(resource)

    const parsed: unknown = JSON.parse(text)
    if (typeof parsed === 'object' && parsed !== null)
      Reflect.set(parsed, 'fieldA', 'replaced by user')
    // fieldB placeholder left intact
    const { restored, editedPlaceholders } = restoreSubstitutions(parsed, substitutions)

    expect(editedPlaceholders).toHaveLength(1)
    expect(editedPlaceholders[0].path).toEqual(['fieldA'])
    expect(restored).toHaveProperty('fieldA', 'replaced by user')
    expect(restored).toHaveProperty('fieldB', longB)
  })

  it('should be a no-op when there are no substitutions', () => {
    const obj = { foo: 'bar' }
    const { restored, editedPlaceholders } = restoreSubstitutions(obj, [])
    expect(restored).toBe(obj)
    expect(editedPlaceholders).toHaveLength(0)
  })
})

describe('tryKeep with substitutions', () => {
  it('should restore truncated fields when text is unedited', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'pat-1', data: longValue }
    const { text, substitutions } = prettyPrintResource(resource)

    const result = tryKeep(text, resource, substitutions)

    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) {
      expect(result.right.resourceType).toBe('Patient')
      expect(result.right.id).toBe('pat-1')
    }
  })

  it('should warn when a placeholder was edited', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'pat-1', data: longValue }
    const { text, substitutions } = prettyPrintResource(resource)

    const edited = text.replace(
      `[${TRUNCATION_THRESHOLD.toLocaleString('en-US')} bytes]`,
      'replaced'
    )
    const result = tryKeep(edited, resource, substitutions)

    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result)) {
      expect(result.left).toBeInstanceOf(PlaceholderEditedWarning)
    }
  })

  it('should proceed with force when a placeholder was edited', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'pat-1', data: longValue }
    const { text, substitutions } = prettyPrintResource(resource)

    const edited = text.replace(
      `[${TRUNCATION_THRESHOLD.toLocaleString('en-US')} bytes]`,
      'replaced'
    )
    const result = tryKeep(edited, resource, substitutions, { force: true })

    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) {
      expect(result.right.resourceType).toBe('Patient')
      expect(result.right.id).toBe('pat-1')
    }
  })
})

describe('ResourceEditor dialog', () => {
  /** Tyra as decoded, not yet written: a Patient with no id. */
  const tyra = decoded({
    resourceType: 'Patient',
    name: [{ family: 'Banks', given: ['Tyra'] }],
    gender: 'female',
  })

  /** A Patient whose family name is too long to show. */
  const longFamily = 'z'.repeat(TRUNCATION_THRESHOLD + 500)
  const longNamed = decoded({
    resourceType: 'Patient',
    name: [{ family: longFamily }],
    gender: 'female',
  })

  /** The editor of `resource`, and what it kept and whether it closed. */
  const renderEditor = (
    resource: FhirResource
  ): {
    readonly onEdit: ReturnType<typeof vi.fn<(edit: FhirResource) => void>>
    readonly onClosed: ReturnType<typeof vi.fn<() => void>>
  } => {
    const onEdit = vi.fn<(edit: FhirResource) => void>()
    const onClosed = vi.fn<() => void>()
    render(
      <ResourceEditor title="Tyra Banks" resource={resource} onEdit={onEdit} onClosed={onClosed} />
    )
    return { onEdit, onClosed }
  }

  /** The editor's text field. */
  const textarea = (): HTMLTextAreaElement =>
    screen.getByLabelText<HTMLTextAreaElement>('Record JSON')

  /** Replace the editor's text with `text`, pasted: JSON is slow typed a character at a time. */
  const replaceTextWith = async (text: string): Promise<void> => {
    await userEvent.clear(textarea())
    await userEvent.click(textarea())
    await userEvent.paste(text)
  }

  it('should show the record’s title, what an edit does, and the record as it is written', () => {
    // Arrange / Act
    renderEditor(tyra)

    // Assert
    expect({
      title: screen.getByRole('heading', { level: 2 }).textContent,
      record: screen.getByRole('heading', { level: 3 }).textContent,
      line:
        screen.queryByText(
          'Written as is, in place of the decoded record. Its resourceType and id cannot be changed.'
        ) !== null,
      text: textarea().value,
    }).toEqual({
      title: 'Edit',
      record: 'Tyra Banks',
      line: true,
      text: JSON.stringify(editableJsonOf(tyra), null, 2),
    })
  })

  it('should call onEdit with the decoded resource when a valid edit is kept, and close', async () => {
    // Arrange
    const { onEdit, onClosed } = renderEditor(tyra)

    // Act
    await replaceTextWith(textarea().value.replace('"female"', '"other"'))
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert
    expect({ kept: onEdit.mock.calls, closed: onClosed.mock.calls.length }).toEqual({
      kept: [[{ ...tyra, gender: 'other' }]],
      closed: 1,
    })
  })

  it('should keep nothing and close when the text is as it was', async () => {
    // Arrange
    const { onEdit, onClosed } = renderEditor(tyra)

    // Act
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert
    expect({ kept: onEdit.mock.calls.length, closed: onClosed.mock.calls.length }).toEqual({
      kept: 0,
      closed: 1,
    })
  })

  it('should keep nothing and close on Cancel', async () => {
    // Arrange
    const { onEdit, onClosed } = renderEditor(tyra)

    // Act
    await replaceTextWith(textarea().value.replace('"female"', '"other"'))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    // Assert
    expect({ kept: onEdit.mock.calls.length, closed: onClosed.mock.calls.length }).toEqual({
      kept: 0,
      closed: 1,
    })
  })

  it('should surface text that is not JSON without calling onEdit, and stay open', async () => {
    // Arrange
    const { onEdit, onClosed } = renderEditor(tyra)

    // Act
    await replaceTextWith('{ this is not json')
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert
    expect({
      kept: onEdit.mock.calls.length,
      closed: onClosed.mock.calls.length,
      alerts: screen.getAllByRole('alert').length,
    }).toEqual({ kept: 0, closed: 0, alerts: 1 })
  })

  it('should surface a schema-invalid edit without calling onEdit', async () => {
    // Arrange
    const { onEdit } = renderEditor(tyra)

    // Act
    await replaceTextWith(JSON.stringify({ resourceType: 'Nope' }))
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert — the failure is surfaced (role="alert") and the edit was refused
    expect(onEdit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toBeDefined()
  })

  it('should say that an id cannot be changed', async () => {
    // Arrange
    const { onEdit } = renderEditor(tyra)

    // Act — try to give the record an id
    await replaceTextWith(validPatientJson('pat-2'))
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert
    expect(onEdit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain(
      'id cannot be changed: the record has none, and the edit says pat-2.'
    )
  })

  it('should show a long value as a placeholder, warn when it is edited, and keep the edit anyway when told to', async () => {
    // Arrange
    const { onEdit } = renderEditor(longNamed)
    const placeholder = `[${longFamily.length.toLocaleString('en-US')} bytes]`
    const shown = textarea().value

    // Act — replace the placeholder with typed text
    await replaceTextWith(shown.replace(`"${placeholder}"`, '"Banks"'))
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))
    const warned = {
      showsPlaceholder: shown.includes(placeholder) && !shown.includes(longFamily),
      kept: onEdit.mock.calls.length,
      warning: screen.getByRole('alert').querySelector('p')?.textContent,
    }
    await userEvent.click(screen.getByRole('button', { name: 'Keep anyway' }))

    // Assert
    expect({ warned, kept: onEdit.mock.calls }).toEqual({
      warned: {
        showsPlaceholder: true,
        kept: 0,
        warning:
          '1 shortened value (name.0.family) was edited: what is typed there replaces the whole value.',
      },
      kept: [[decoded({ resourceType: 'Patient', name: [{ family: 'Banks' }], gender: 'female' })]],
    })
  })

  it('should go back to the text from the warning, keeping nothing', async () => {
    // Arrange
    const { onEdit, onClosed } = renderEditor(longNamed)

    // Act
    await replaceTextWith(textarea().value.replace(/"\[[\d,]+ bytes\]"/u, '"Banks"'))
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }))

    // Assert
    expect({
      kept: onEdit.mock.calls.length,
      closed: onClosed.mock.calls.length,
      alerts: screen.queryAllByRole('alert').length,
    }).toEqual({ kept: 0, closed: 0, alerts: 0 })
  })

  it('should keep a long value whole when the text is edited elsewhere and its placeholder is left as it is', async () => {
    // Arrange
    const { onEdit } = renderEditor(longNamed)

    // Act — edit the gender, leave the family name's placeholder
    await replaceTextWith(textarea().value.replace('"female"', '"other"'))
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert — no warning, and the long value is back
    expect(onEdit.mock.calls).toEqual([[{ ...longNamed, gender: 'other' }]])
  })
})

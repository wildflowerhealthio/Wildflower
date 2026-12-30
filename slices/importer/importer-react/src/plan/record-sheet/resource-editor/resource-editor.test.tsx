import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Option, Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubNativeDialogPerTest } from '../../../native-dialog.test-helpers.ts'
import {
  CLOSE_AND_LOSE_LABEL,
  editNotJsonMessage,
  LOSE_TYPED_JSON_QUESTION,
  LOSE_TYPED_RECORD_JSON_LINE,
  NEW_RECORD_EDIT_CONSEQUENCE,
  SHOW_DETAILS_LABEL,
} from '../../wording/plan-text.ts'
import {
  editableJsonOf,
  parseRestoringShortenedValues,
  prettyPrintResource,
  type Substitution,
  TRUNCATION_THRESHOLD,
  tryKeep,
} from './resource-editor-helpers.ts'
import { ResourceEditor } from './resource-editor.tsx'

stubNativeDialogPerTest()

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

/** `tryKeep` as Keep edit calls it: an edited shortened value is refused. */
const tryKeepAsKeepEdit = (
  text: string,
  original: unknown,
  substitutions: readonly Substitution[] = []
): ReturnType<typeof tryKeep> =>
  tryKeep({ original, substitutions, text, keepEditedShortenedValues: false })

describe('tryKeep', () => {
  it('should refuse text that is not valid JSON', () => {
    // Arrange
    const original = parsedPatient('pat-1')

    // Act
    const result = tryKeepAsKeepEdit('{ this is not json', original)

    // Assert
    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result)) expect(result.left._tag).toBe('EditNotJson')
  })

  it('should say, of text that is not JSON, the line it stops being JSON at, and keep the parser’s words as its detail', () => {
    // Arrange — a comma missing at the end of the second line, so the third line is where it goes wrong
    const text = '{\n  "resourceType": "Patient"\n  "id": "pat-1"\n}'

    // Act
    const result = tryKeepAsKeepEdit(text, parsedPatient('pat-1'))

    // Assert
    expect(
      Either.isLeft(result) && result.left._tag === 'EditNotJson'
        ? {
            message: result.left.message,
            detailIsTheParsers:
              result.left.detail.length > 0 && result.left.detail !== result.left.message,
          }
        : null
    ).toEqual({
      message: editNotJsonMessage(Option.some(3)),
      detailIsTheParsers: true,
    })
  })

  it('should refuse a schema-invalid edit, saying where it goes wrong and nothing of the other resource types', () => {
    // Arrange
    const original = parsedPatient('pat-1')

    // Act — a gender FHIR has no code for
    const result = tryKeepAsKeepEdit(
      JSON.stringify({ resourceType: 'Patient', id: 'pat-1', gender: 'not-a-gender' }),
      original
    )

    // Assert
    expect(
      Either.isLeft(result) && result.left._tag === 'EditNotValidRecord'
        ? { message: result.left.message, detail: result.left.detail }
        : null
    ).toEqual({
      message: 'The edit is not a valid record: check gender.',
      detail:
        'Expected <enum 4 value(s): "female" | "male" | "other" | "unknown">, actual "not-a-gender"',
    })
  })

  it('should refuse a resourceType FHIR has none of as a change to resourceType', () => {
    // Arrange
    const original = parsedPatient('pat-1')

    // Act
    const result = tryKeepAsKeepEdit(
      JSON.stringify({ resourceType: 'NotAResource', id: 'pat-1' }),
      original
    )

    // Assert
    expect(
      Either.isLeft(result) && result.left._tag === 'ReadOnlyFieldChanged'
        ? result.left.message
        : null
    ).toBe("The resourceType can't be changed from Patient. The edit has NotAResource.")
  })

  it('should refuse a change to id', () => {
    // Arrange
    const original = parsedPatient('pat-1')

    // Act — same shape, different id
    const result = tryKeepAsKeepEdit(validPatientJson('pat-999'), original)

    // Assert
    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result) && result.left._tag === 'ReadOnlyFieldChanged') {
      expect(result.left.field).toBe('id')
    } else {
      throw new Error('expected a ReadOnlyFieldChanged for id')
    }
  })

  it('should refuse an edit that removes the id', () => {
    // Arrange
    const original = parsedPatient('pat-1')

    // Act — a valid Patient with no id at all, which could not be written
    const result = tryKeepAsKeepEdit(JSON.stringify({ resourceType: 'Patient' }), original)

    // Assert
    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result) && result.left._tag === 'ReadOnlyFieldChanged') {
      expect(result.left.field).toBe('id')
    } else {
      throw new Error('expected a ReadOnlyFieldChanged for id')
    }
  })

  it.each([
    {
      name: 'removes an identifier',
      identifier: [{ system: 'https://example.org/mrn', value: 'mrn-1' }],
    },
    {
      name: 'adds an identifier',
      identifier: [
        { system: 'https://example.org/mrn', value: 'mrn-1' },
        { system: 'https://example.org/mrn', value: 'mrn-2' },
        { system: 'https://example.org/other', value: 'other-1' },
      ],
    },
    {
      name: 'changes an identifier’s value',
      identifier: [
        { system: 'https://example.org/mrn', value: 'mrn-1' },
        { system: 'https://example.org/mrn', value: 'mrn-9' },
      ],
    },
  ])('should refuse an edit that $name', ({ identifier }) => {
    // Arrange
    const original = {
      resourceType: 'Patient',
      id: 'pat-1',
      identifier: [
        { system: 'https://example.org/mrn', value: 'mrn-1' },
        { system: 'https://example.org/mrn', value: 'mrn-2' },
      ],
    }

    // Act
    const result = tryKeepAsKeepEdit(JSON.stringify({ ...original, identifier }), original)

    // Assert
    expect(Either.isLeft(result) ? result.left.message : null).toBe(
      "The identifiers can't be changed. Put them back as they were."
    )
  })

  it('should keep an edit that leaves the identifiers as they were', () => {
    // Arrange
    const original = {
      resourceType: 'Patient',
      id: 'pat-1',
      identifier: [{ system: 'https://example.org/mrn', value: 'mrn-1' }],
    }

    // Act
    const result = tryKeepAsKeepEdit(JSON.stringify({ ...original, gender: 'female' }), original)

    // Assert
    expect(Either.isRight(result)).toBe(true)
  })

  it('should refuse a change to resourceType', () => {
    // Arrange — an Observation is a supported resource, but not the same type.
    const original = parsedPatient('pat-1')

    // Act
    const result = tryKeepAsKeepEdit(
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
    if (Either.isLeft(result) && result.left._tag === 'ReadOnlyFieldChanged') {
      expect(result.left.field).toBe('resourceType')
    } else {
      throw new Error('expected a ReadOnlyFieldChanged for resourceType')
    }
  })

  it('should keep a valid edit that preserves resourceType and id', () => {
    // Arrange
    const original = parsedPatient('pat-1')

    // Act — a valid variant edit that keeps the identity
    const result = tryKeepAsKeepEdit(validPatientJson('pat-1'), original)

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
    const result = tryKeepAsKeepEdit(
      JSON.stringify({ resourceType: 'Patient', gender: 'other' }),
      original
    )

    // Assert
    expect(result).toEqual(Either.right(decoded({ resourceType: 'Patient', gender: 'other' })))
  })

  it('should refuse an edit that gives an id to a record with none', () => {
    // Arrange
    const original = editableJsonOf(decoded({ resourceType: 'Patient' }))

    // Act
    const result = tryKeepAsKeepEdit(validPatientJson('pat-1'), original)

    // Assert
    expect(
      Either.isLeft(result) && result.left._tag === 'ReadOnlyFieldChanged'
        ? [result.left.field, result.left.message]
        : null
    ).toEqual(['id', "This record has no id until it's written. Take the id out of the edit."])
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
    expect(tryKeepAsKeepEdit(JSON.stringify(json), json)).toEqual(Either.right(resource))
  })

  it.each([
    {
      name: 'a Patient, empty arrays and nulls at the top and inside its name',
      wire: {
        resourceType: 'Patient',
        id: 'pat-1',
        name: [{ family: 'Banks', given: ['Tyra'] }],
        birthDate: '1990-01-02',
      },
    },
    {
      name: 'an Observation, empty arrays and nulls inside its code and value',
      wire: {
        resourceType: 'Observation',
        status: 'final',
        code: { coding: [{ system: 'http://loinc.org/', code: '718-7' }] },
        valueQuantity: { value: 13.2, unit: 'g/dL' },
      },
    },
  ])(
    'should leave out every empty array and null decoding puts back, so the untouched text is the resource: $name',
    ({ wire }) => {
      // Arrange
      const resource = decoded(wire)

      // Act
      const json = editableJsonOf(resource)

      // Assert
      expect({ json, kept: tryKeepAsKeepEdit(JSON.stringify(json), json) }).toEqual({
        json: wire,
        kept: Either.right(resource),
      })
    }
  )

  it('should keep an empty array or a null that decoding would not put back', () => {
    // Arrange — a note is passed through as it is, so what it holds is the record's
    const wire = {
      resourceType: 'ImagingStudy',
      status: 'available',
      subject: { reference: 'Patient/pat-1' },
      note: [{ text: 'Seen', authorString: null, extension: [] }],
    }
    const resource = decoded(wire)

    // Act
    const json = editableJsonOf(resource)

    // Assert
    expect({ json, kept: tryKeepAsKeepEdit(JSON.stringify(json), json) }).toEqual({
      json: wire,
      kept: Either.right(resource),
    })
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

describe('prettyPrintResource placeholders', () => {
  it('should give each long value a placeholder of its own, though two are the same length', () => {
    const longA = 'a'.repeat(TRUNCATION_THRESHOLD)
    const longB = 'b'.repeat(TRUNCATION_THRESHOLD)

    const { substitutions } = prettyPrintResource({ pages: [{ data: longA }, { data: longB }] })

    expect(substitutions).toEqual([
      { path: ['pages', 0, 'data'], placeholder: '[10,000 bytes]', original: longA },
      { path: ['pages', 1, 'data'], placeholder: '[10,000 bytes #2]', original: longB },
    ])
  })
})

describe('parseRestoringSubstitutions', () => {
  it('should restore unchanged placeholders to originals', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'p-1', data: longValue }
    const { text, substitutions } = prettyPrintResource(resource)

    const parsed = parseRestoringShortenedValues(substitutions, text)

    expect(parsed).toEqual(Either.right({ restored: resource, editedPlaceholders: [] }))
  })

  it('should detect when a placeholder was edited', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'p-1', data: longValue }
    const { text, substitutions } = prettyPrintResource(resource)

    const parsed = parseRestoringShortenedValues(
      substitutions,
      text.replace('[10,000 bytes]', 'user typed something')
    )

    expect(parsed).toEqual(
      Either.right({
        restored: { ...resource, data: 'user typed something' },
        editedPlaceholders: substitutions,
      })
    )
  })

  it('should not count a placeholder edited when the whole original is typed in its place', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'p-1', data: longValue }
    const { text, substitutions } = prettyPrintResource(resource)

    const parsed = parseRestoringShortenedValues(
      substitutions,
      text.replace('[10,000 bytes]', longValue)
    )

    expect(parsed).toEqual(Either.right({ restored: resource, editedPlaceholders: [] }))
  })

  it('should handle mixed edited and unedited placeholders', () => {
    const longA = 'a'.repeat(TRUNCATION_THRESHOLD)
    const longB = 'b'.repeat(TRUNCATION_THRESHOLD + 100)
    const resource = { resourceType: 'Patient', id: 'p-1', fieldA: longA, fieldB: longB }
    const { text, substitutions } = prettyPrintResource(resource)

    // fieldB's placeholder is left intact
    const parsed = parseRestoringShortenedValues(
      substitutions,
      text.replace('[10,000 bytes]', 'replaced by user')
    )

    expect(parsed).toEqual(
      Either.right({
        restored: { ...resource, fieldA: 'replaced by user' },
        editedPlaceholders: substitutions.filter(({ path }) => path[0] === 'fieldA'),
      })
    )
  })

  /** Two pages whose data are too long to show, and the same length. */
  const longA = 'a'.repeat(TRUNCATION_THRESHOLD)
  const longB = 'b'.repeat(TRUNCATION_THRESHOLD)
  const twoPages = { pages: [{ data: longA }, { data: longB }] }

  it('should restore a placeholder to its own original where an element removed before it moved it', () => {
    const { substitutions } = prettyPrintResource(twoPages)
    const [, pageB] = substitutions.map(({ placeholder }) => ({ data: placeholder }))

    // The first page is removed: the second page's placeholder now sits where the first's was.
    const parsed = parseRestoringShortenedValues(substitutions, JSON.stringify({ pages: [pageB] }))

    expect(parsed).toEqual(
      Either.right({
        restored: { pages: [{ data: longB }] },
        editedPlaceholders: substitutions.filter(({ original }) => original === longA),
      })
    )
  })

  it('should restore each placeholder to its own original where an element inserted before them moved them', () => {
    const { substitutions } = prettyPrintResource(twoPages)
    const [pageA, pageB] = substitutions.map(({ placeholder }) => ({ data: placeholder }))

    const parsed = parseRestoringShortenedValues(
      substitutions,
      JSON.stringify({ pages: [{ data: 'new' }, pageA, pageB] })
    )

    expect(parsed).toEqual(
      Either.right({
        restored: { pages: [{ data: 'new' }, { data: longA }, { data: longB }] },
        editedPlaceholders: [],
      })
    )
  })

  it('should restore placeholders to their own originals where the edit swaps them', () => {
    const { substitutions } = prettyPrintResource(twoPages)
    const [pageA, pageB] = substitutions.map(({ placeholder }) => ({ data: placeholder }))

    const parsed = parseRestoringShortenedValues(
      substitutions,
      JSON.stringify({ pages: [pageB, pageA] })
    )

    expect(parsed).toEqual(
      Either.right({
        restored: { pages: [{ data: longB }, { data: longA }] },
        editedPlaceholders: [],
      })
    )
  })

  it('should parse text with no substitutions as it is', () => {
    expect(parseRestoringShortenedValues([], '{"foo":"bar"}')).toEqual(
      Either.right({ restored: { foo: 'bar' }, editedPlaceholders: [] })
    )
  })

  it('should refuse text that is not JSON', () => {
    const parsed = parseRestoringShortenedValues([], '{ not json')

    expect(Either.isLeft(parsed) ? parsed.left._tag : null).toBe('EditNotJson')
  })
})

describe('tryKeep with substitutions', () => {
  it('should restore truncated fields when text is unedited', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'pat-1', name: [{ family: longValue }] }
    const { text, substitutions } = prettyPrintResource(resource)

    const result = tryKeepAsKeepEdit(text, resource, substitutions)

    expect(result).toEqual(Either.right(decoded(resource)))
  })

  it('should warn when a placeholder was edited', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'pat-1', name: [{ family: longValue }] }
    const { text, substitutions } = prettyPrintResource(resource)

    const edited = text.replace(
      `[${TRUNCATION_THRESHOLD.toLocaleString('en-US')} bytes]`,
      'replaced'
    )
    const result = tryKeepAsKeepEdit(edited, resource, substitutions)

    expect(Either.isLeft(result)).toBe(true)
    if (Either.isLeft(result)) {
      expect(result.left._tag).toBe('ShortenedValuesEdited')
    }
  })

  it('should keep an edited placeholder when told to', () => {
    const longValue = 'x'.repeat(TRUNCATION_THRESHOLD)
    const resource = { resourceType: 'Patient', id: 'pat-1', name: [{ family: longValue }] }
    const { text, substitutions } = prettyPrintResource(resource)

    const edited = text.replace(
      `[${TRUNCATION_THRESHOLD.toLocaleString('en-US')} bytes]`,
      'replaced'
    )
    const result = tryKeep({
      original: resource,
      substitutions: substitutions,
      text: edited,
      keepEditedShortenedValues: true,
    })

    expect(result).toEqual(Either.right(decoded({ ...resource, name: [{ family: 'replaced' }] })))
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
      <ResourceEditor
        title="Tyra Banks"
        consequence={NEW_RECORD_EDIT_CONSEQUENCE}
        resource={resource}
        onEdit={onEdit}
        onClosed={onClosed}
      />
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
      consequence: screen.queryByText(NEW_RECORD_EDIT_CONSEQUENCE) !== null,
      text: Schema.decodeUnknownSync(Schema.parseJson())(textarea().value),
    }).toEqual({
      title: 'Edit JSON',
      record: 'Tyra Banks',
      consequence: true,
      text: {
        resourceType: 'Patient',
        gender: 'female',
        name: [{ family: 'Banks', given: ['Tyra'] }],
      },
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

  it('should keep nothing and close when the text is only laid out another way', async () => {
    // Arrange
    const { onEdit, onClosed } = renderEditor(tyra)
    const fields = Schema.decodeUnknownSync(
      Schema.parseJson(Schema.Record({ key: Schema.String, value: Schema.Unknown }))
    )(textarea().value)

    // Act — the same fields in the reverse order, on one line
    await replaceTextWith(JSON.stringify(Object.fromEntries(Object.entries(fields).toReversed())))
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert
    expect({ kept: onEdit.mock.calls.length, closed: onClosed.mock.calls.length }).toEqual({
      kept: 0,
      closed: 1,
    })
  })

  it('should keep nothing and close when the text of a record with a long value is as it was', async () => {
    // Arrange
    const { onEdit, onClosed } = renderEditor(longNamed)

    // Act
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert
    expect({ kept: onEdit.mock.calls.length, closed: onClosed.mock.calls.length }).toEqual({
      kept: 0,
      closed: 1,
    })
  })

  it('should keep nothing and close on Cancel at once while the text is as it was', async () => {
    // Arrange
    const { onEdit, onClosed } = renderEditor(tyra)

    // Act
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    // Assert
    expect({
      kept: onEdit.mock.calls.length,
      closed: onClosed.mock.calls.length,
      asked: screen.queryByRole('dialog', { name: LOSE_TYPED_JSON_QUESTION }) !== null,
    }).toEqual({ kept: 0, closed: 1, asked: false })
  })

  it('should ask before Cancel, Escape, the × or a click outside drops typed text, go back to it on Cancel, and close keeping nothing on Close and lose changes', async () => {
    // Arrange
    const { onEdit, onClosed } = renderEditor(tyra)
    const editor = (): HTMLElement => screen.getByRole('dialog', { name: 'Edit JSON' })
    const confirm = (): HTMLElement | null =>
      screen.queryByRole('dialog', { name: LOSE_TYPED_JSON_QUESTION })
    await replaceTextWith(textarea().value.replace('"female"', '"other"'))
    const typed = textarea().value
    const ways: Record<string, () => Promise<void>> = {
      cancel: () => userEvent.click(screen.getByRole('button', { name: 'Cancel' })),
      escape: async () => {
        act(() => {
          const element = editor()
          if (
            fireEvent(element, new Event('cancel', { cancelable: true })) &&
            element instanceof HTMLDialogElement
          )
            element.close()
        })
      },
      close: () => userEvent.click(within(editor()).getByRole('button', { name: 'Close' })),
      outside: async () => {
        fireEvent.click(editor(), { target: editor() })
      },
    }
    const askedBy: Record<string, boolean> = {}

    // Act
    for (const [way, close] of Object.entries(ways)) {
      // oxlint-disable-next-line no-await-in-loop -- one way to close after another, each answered
      await close()
      askedBy[way] = confirm() !== null
      // oxlint-disable-next-line no-await-in-loop -- the reviewer goes back to the text
      await userEvent.click(
        within(confirm() ?? document.body).getByRole('button', { name: 'Cancel' })
      )
    }
    const kept = { text: textarea().value === typed, closed: onClosed.mock.calls.length }
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    const line = within(confirm() ?? document.body).getByText(LOSE_TYPED_RECORD_JSON_LINE)
    await userEvent.click(screen.getByRole('button', { name: CLOSE_AND_LOSE_LABEL }))

    // Assert
    expect({
      askedBy,
      kept,
      line: line.textContent,
      edits: onEdit.mock.calls.length,
      closed: onClosed.mock.calls.length,
    }).toEqual({
      askedBy: { cancel: true, escape: true, close: true, outside: true },
      kept: { text: true, closed: 0 },
      line: LOSE_TYPED_RECORD_JSON_LINE,
      edits: 0,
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

  it('should surface a schema-invalid edit as one short line without calling onEdit', async () => {
    // Arrange
    const { onEdit } = renderEditor(tyra)

    // Act
    await replaceTextWith(textarea().value.replace('"female"', '"not-a-gender"'))
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert — the failure is surfaced (role="alert") in the page's words, the decoder's under Show details, and the edit was refused
    const alert = screen.getByRole('alert')
    const details = within(alert).getByText(SHOW_DETAILS_LABEL).closest('details')
    expect({
      kept: onEdit.mock.calls.length,
      said: alert.textContent.includes('The edit is not a valid record: check gender.'),
      detail: details?.querySelector('pre')?.textContent,
      namesAnotherResourceType: alert.textContent.includes('Observation'),
    }).toEqual({
      kept: 0,
      said: true,
      detail:
        'Expected <enum 4 value(s): "female" | "male" | "other" | "unknown">, actual "not-a-gender"',
      namesAnotherResourceType: false,
    })
  })

  it('should say that an id cannot be changed', async () => {
    // Arrange
    const { onEdit } = renderEditor(tyra)

    // Act — try to give the record an id
    await replaceTextWith(validPatientJson('pat-2'))
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert — said in the page's words, with nothing under Show details
    expect({
      edits: onEdit.mock.calls.length,
      said: screen
        .getByRole('alert')
        .textContent.includes(
          "This record has no id until it's written. Take the id out of the edit."
        ),
      details: screen.queryByText(SHOW_DETAILS_LABEL) !== null,
    }).toEqual({ edits: 0, said: true, details: false })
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
      warning: screen.getByRole('status').querySelector('p')?.textContent,
    }
    await userEvent.click(screen.getByRole('button', { name: 'Keep anyway' }))

    // Assert
    expect({ warned, kept: onEdit.mock.calls }).toEqual({
      warned: {
        showsPlaceholder: true,
        kept: 0,
        warning:
          'Warning: You edited 1 shortened value (name.0.family). What you typed replaces the whole original value, not just what was shown.',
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
      warnings: screen.queryAllByRole('status').length,
    }).toEqual({ kept: 0, closed: 0, warnings: 0 })
  })

  it('should keep a long value whole where a name inserted before it moves its placeholder', async () => {
    // Arrange
    const { onEdit } = renderEditor(longNamed)

    // Act — another name put first, so the long family name is the second name's
    await replaceTextWith(textarea().value.replace('"name": [', '"name": [{ "family": "Banks" },'))
    await userEvent.click(screen.getByRole('button', { name: 'Keep edit' }))

    // Assert — no warning, and the long value is whole where its placeholder went
    expect({ warnings: screen.queryAllByRole('status').length, kept: onEdit.mock.calls }).toEqual({
      warnings: 0,
      kept: [
        [
          decoded({
            resourceType: 'Patient',
            name: [{ family: 'Banks' }, { family: longFamily }],
            gender: 'female',
          }),
        ],
      ],
    })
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

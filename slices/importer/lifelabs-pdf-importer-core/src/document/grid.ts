import { Array as Arr, Option } from 'effect'

import type * as Group from '../models/group.ts'
import type * as Section from '../models/section.ts'
import type * as TestTableRow from '../models/test-table-row.ts'
import * as Column from './column.ts'
import * as Table from './table.ts'

/**
 * The results grid, accumulated one page's lines at a time into a small piece
 * of mutable state, then frozen into the report's sections.
 *
 * @remarks
 * {@link create} opens an empty grid; {@link read} feeds it one page's body
 * lines — a line's kind is decided from its leftmost cell's column band
 * (section · group · row · licence · comment); {@link freeze} reads the
 * accumulated sections out as immutable {@link Section.Type}s. The `State` is
 * opaque: hold it, pass it back to `read`/`freeze`, don't reach inside.
 *
 * A section heading repeated verbatim continues the open section (a page break
 * re-prints it) so the open row stays open and a comment carried over the
 * break still lands on it; a lab license, once printed, stays in force until
 * another replaces it.
 *
 * @packageDocumentation
 */

interface RowBuilder {
  name: string
  flag: string
  result: string
  referenceRange: string
  unit: string
  labLicence: string
  readonly comments: string[]
}

interface GroupBuilder {
  readonly name: string
  readonly rows: RowBuilder[]
}

interface SectionBuilder {
  readonly name: string
  readonly comments: string[]
  readonly groups: GroupBuilder[]
}

/**
 * An in-progress grid. Opaque — make one with {@link create}, feed it to
 * {@link read}, read it out with {@link freeze}.
 */
interface State {
  readonly sections: SectionBuilder[]
  section: SectionBuilder | undefined
  group: GroupBuilder | undefined
  row: RowBuilder | undefined
  licence: string
}

/** An empty grid, before any page's lines are read. */
const create = (): State => ({
  sections: [],
  section: undefined,
  group: undefined,
  row: undefined,
  licence: '',
})

/**
 * Open a section. The same name as the open section (the heading a page break
 * repeats) continues it — the open row stays open so a comment carried over
 * the break still lands on it.
 */
const openSection = (state: State, name: string): void => {
  if (state.section?.name === name) return
  state.section = { name, comments: [], groups: [] }
  state.sections.push(state.section)
  state.group = undefined
  state.row = undefined
}

const currentSection = (state: State): SectionBuilder => {
  if (state.section === undefined) openSection(state, '')
  if (state.section === undefined) throw new Error('unreachable: openSection sets section')
  return state.section
}

const openGroup = (state: State, name: string, licence: string): void => {
  if (licence !== '') state.licence = licence
  const group: GroupBuilder = { name, rows: [] }
  currentSection(state).groups.push(group)
  state.group = group
  state.row = undefined
}

const currentGroup = (state: State): GroupBuilder => {
  if (state.group === undefined) {
    const group: GroupBuilder = { name: '', rows: [] }
    currentSection(state).groups.push(group)
    state.group = group
  }
  return state.group
}

const openRow = (state: State, cells: readonly Table.Cell[]): void => {
  const parts: Record<'name' | 'flag' | 'result' | 'range' | 'unit' | 'licence', string[]> = {
    name: [],
    flag: [],
    result: [],
    range: [],
    unit: [],
    licence: [],
  }
  cells.forEach((cell, index) => {
    // The leftmost cell is the name whatever its exact x; the rest classify.
    const column = index === 0 ? 'name' : Column.fromCell(cell)
    if (column === 'section' || column === 'group') parts.name.push(cell.text)
    else parts[column].push(cell.text)
  })
  if (parts.licence.length > 0) state.licence = parts.licence.join(' ')
  const row: RowBuilder = {
    name: parts.name.join(' '),
    flag: parts.flag.join(' '),
    result: parts.result.join(' '),
    referenceRange: parts.range.join(' '),
    unit: parts.unit.join(' '),
    labLicence: state.licence,
    comments: [],
  }
  currentGroup(state).rows.push(row)
  state.row = row
}

const comment = (state: State, text: string): void => {
  if (state.row !== undefined) state.row.comments.push(text)
  else currentSection(state).comments.push(text)
}

/**
 * What the grid reads `line` as: the column its leftmost cell falls in
 * (section · group · row at the name column · licence · comment at an inner
 * column), or `None` for a line with no cells.
 */
const lineKindOf = (line: Table.Line): Option.Option<Column.Column> =>
  Option.map(Arr.head(line.cells), Column.fromCell)

/** What the grid takes a line to be. */
type LineReading = 'section' | 'group' | 'row' | 'licence' | 'comment'

/** What the grid takes a line to be, by the column of its leftmost cell. */
const LINE_READINGS: Readonly<Record<Column.Column, LineReading>> = {
  section: 'section',
  group: 'group',
  name: 'row',
  flag: 'comment',
  result: 'comment',
  range: 'comment',
  unit: 'comment',
  licence: 'licence',
}

const lineReadingOf = (column: Column.Column): LineReading => LINE_READINGS[column]

/** A cell the grid reads by its column, and what it would be read as in any column. */
interface PlacedCell {
  readonly cell: Table.Cell
  readonly readingIn: (column: Column.Column) => string
}

/** What a cell after a row's name is read as in `column`: the name again left of the flags. */
const rowPartIn = (column: Column.Column): Column.Column =>
  column === 'section' || column === 'group' ? 'name' : column

/** What a cell after a heading's first is read as in `column`: a licence or more of the heading. */
const headingPartIn = (column: Column.Column): string =>
  column === 'licence' ? 'licence' : 'heading'

/**
 * The cells of `line` the grid reads by their column. The leftmost decides
 * what the line is; the others are read by column in a row or a heading, and
 * left out of a comment or licence line, whose text is read whole.
 */
const placedCellsOf = (line: Table.Line): readonly PlacedCell[] =>
  Arr.match(line.cells, {
    onEmpty: () => [],
    onNonEmpty: ([leftmost, ...others]) => {
      const reading = lineReadingOf(Column.fromCell(leftmost))
      const first: PlacedCell = { cell: leftmost, readingIn: lineReadingOf }
      if (reading === 'comment' || reading === 'licence') return [first]
      const readingIn = reading === 'row' ? rowPartIn : headingPartIn
      return [first, ...others.map((cell): PlacedCell => ({ cell, readingIn }))]
    },
  })

/** Feed one page's grid lines into the grid. */
const read = (state: State, body: readonly Table.Line[]): void => {
  for (const line of body) {
    const kind = lineKindOf(line)
    if (Option.isNone(kind)) continue
    switch (kind.value) {
      case 'section':
        openSection(
          state,
          Table.lineText({
            y: line.y,
            cells: line.cells.filter((c) => Column.fromCell(c) !== 'licence'),
          })
        )
        for (const cell of line.cells)
          if (Column.fromCell(cell) === 'licence') state.licence = cell.text
        break
      case 'group': {
        const named = line.cells.filter((cell) => Column.fromCell(cell) !== 'licence')
        const licence = line.cells.filter((cell) => Column.fromCell(cell) === 'licence')
        openGroup(
          state,
          named.map((cell) => cell.text).join(' '),
          licence.map((c) => c.text).join(' ')
        )
        break
      }
      case 'name':
        openRow(state, line.cells)
        break
      case 'licence':
        state.licence = Table.lineText(line)
        break
      case 'flag':
      case 'result':
      case 'range':
      case 'unit':
        // A line with no name is a comment under the open row (or, before any
        // row, under the section) — whatever inner columns its tokens land in.
        comment(state, Table.lineText(line))
        break
    }
  }
}

const freezeRow = (row: RowBuilder): TestTableRow.Type => ({
  name: row.name,
  flag: row.flag,
  result: row.result,
  referenceRange: row.referenceRange,
  unit: row.unit,
  labLicence: row.labLicence,
  comments: [...row.comments],
})

const freezeGroup = (group: GroupBuilder): Group.Type => ({
  name: group.name,
  rows: group.rows.map(freezeRow),
})

const freezeSection = (section: SectionBuilder): Section.Type => ({
  name: section.name,
  comments: [...section.comments],
  groups: section.groups.map(freezeGroup),
})

/** Read the accumulated grid out as the report's immutable sections. */
const freeze = (state: State): readonly Section.Type[] => state.sections.map(freezeSection)

export { create, freeze, lineKindOf, placedCellsOf, read }
export type { PlacedCell, State }

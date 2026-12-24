import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { SourceFileRow } from '../queries/source-files.ts'
import * as StagedBatch from './staged-batch.ts'

/** A stand-in for the hash of `content`: the batch only compares hashes. */
const contentHashOf = (content: string): string => `sha256-of-${content}`

/** A HAR file from this device, recognised, its bytes `content`, by default its name. */
const recognisedHar = (fileName: string, content: string = fileName): StagedBatch.LocalFile =>
  StagedBatch.LocalFile.Recognised({
    file: { fileName, bytes: new TextEncoder().encode(content), lastModified: Option.none() },
    format: 'har',
    contentHash: contentHashOf(content),
  })

/** A file from this device no format recognises, its bytes `content`, by default its name. */
const unrecognised = (fileName: string, content: string = fileName): StagedBatch.LocalFile =>
  StagedBatch.LocalFile.Unrecognised({ fileName, contentHash: contentHashOf(content) })

/** A HAR source file's row on the server under `id`, carrying the hash of `content` when given one. */
const rowOf = (id: string, content?: string): SourceFileRow => ({
  id,
  format: 'har',
  title: Option.some(`${id}.har`),
  contentHash: Option.map(Option.fromNullable(content), contentHashOf),
  lastUpdated: Option.none(),
  relatedReference: Option.none(),
})

/** `localFile`, as a drop or dialog that skipped it holds it. */
const skippedLocal = (localFile: StagedBatch.LocalFile): StagedBatch.SkippedFile =>
  StagedBatch.SkippedFile.Local({ localFile })

/** `row`, as a tick that left it unticked holds it. */
const skippedRow = (row: SourceFileRow): StagedBatch.SkippedFile =>
  StagedBatch.SkippedFile.Server({ row })

/** The names of the files from this device `batch` holds, in order, each with its id. */
const localFilesOf = (batch: StagedBatch.Type): readonly (readonly [number, string])[] =>
  batch.localFiles.map(({ id, localFile }) => [id, StagedBatch.fileNameOf(localFile)])

/** A file from this device a pick brings, recognised or not. */
interface BroughtLocalFile {
  readonly source: 'local'
  readonly fileName: string
  readonly content: string
  readonly isRecognised: boolean
}

/** A server row a tick brings. */
interface BroughtRow {
  readonly source: 'server'
  readonly id: string
  readonly content: string
}

/** A file brought to the batch. */
type BroughtFile = BroughtLocalFile | BroughtRow

/** A drop or dialog, or a tick of more rows: the files it brings, in order. */
type BringingStep =
  | { readonly kind: 'pick'; readonly files: readonly BroughtLocalFile[] }
  | { readonly kind: 'tick'; readonly files: readonly BroughtRow[] }

/** `step` staged into `batch`: a pick's files from this device, or a tick's rows beside those ticked. */
const stageStep = (batch: StagedBatch.Type, step: BringingStep): StagedBatch.Type =>
  step.kind === 'pick'
    ? StagedBatch.withLocalFiles(
        batch,
        step.files.map(({ fileName, content, isRecognised }) =>
          isRecognised ? recognisedHar(fileName, content) : unrecognised(fileName, content)
        )
      )
    : StagedBatch.withServerFiles(batch, [
        ...batch.serverFiles,
        ...step.files.map(({ id, content }) => rowOf(id, content)),
      ])

/** The files staged so far, by what the rule asks of them. */
interface StagedSoFar {
  /** The contents of the files staged to be read. */
  readonly readContents: ReadonlySet<string>
  /** Each unrecognised file staged, by `unreadFileKeyOf`. */
  readonly unreadFiles: ReadonlySet<string>
}

/** An unrecognised file known by its name and contents together. */
const unreadFileKeyOf = ({ fileName, content }: BroughtLocalFile): string =>
  JSON.stringify([fileName, content])

/**
 * Whether `file` is staged after the files brought before it, and what is
 * staged after it: a file is skipped when a file of its contents is read,
 * and an unrecognised file also when it is staged already under its name.
 * A row or a recognised file is read, an unrecognised file never.
 */
const withBroughtFile = (
  stagedSoFar: StagedSoFar,
  file: BroughtFile
): [stagedSoFar: StagedSoFar, isStaged: boolean] => {
  const { readContents, unreadFiles } = stagedSoFar
  if (file.source === 'server' || file.isRecognised)
    return readContents.has(file.content)
      ? [stagedSoFar, false]
      : [{ readContents: new Set([...readContents, file.content]), unreadFiles }, true]
  const unreadFileKey = unreadFileKeyOf(file)
  return readContents.has(file.content) || unreadFiles.has(unreadFileKey)
    ? [stagedSoFar, false]
    : [{ readContents, unreadFiles: new Set([...unreadFiles, unreadFileKey]) }, true]
}

describe('StagedBatch', () => {
  it('should stage files over two picks in order, and hold none skipped', () => {
    // Arrange
    const once = StagedBatch.withLocalFiles(StagedBatch.empty, [
      recognisedHar('a.har'),
      unrecognised('notes.txt'),
    ])

    // Act
    const twice = StagedBatch.withLocalFiles(once, [recognisedHar('b.har')])

    // Assert
    expect(localFilesOf(twice)).toEqual([
      [0, 'a.har'],
      [1, 'notes.txt'],
      [2, 'b.har'],
    ])
    expect(twice.skippedDuplicateFiles).toEqual([])
  })

  it('should skip and hold a file staged again, under its own name or another', () => {
    // Arrange
    const once = StagedBatch.withLocalFiles(StagedBatch.empty, [
      recognisedHar('a.har'),
      unrecognised('notes.txt'),
    ])

    // Act
    const twice = StagedBatch.withLocalFiles(once, [
      recognisedHar('a.har'),
      recognisedHar('b.har'),
      recognisedHar('a copy.har', 'a.har'),
      unrecognised('notes.txt'),
    ])

    // Assert
    expect(localFilesOf(twice)).toEqual([
      [0, 'a.har'],
      [1, 'notes.txt'],
      [2, 'b.har'],
    ])
    expect(twice.skippedDuplicateFiles).toEqual([
      skippedLocal(recognisedHar('a.har')),
      skippedLocal(recognisedHar('a copy.har', 'a.har')),
      skippedLocal(unrecognised('notes.txt')),
    ])
  })

  it('should stage a recognised file beside an unrecognised one of the same bytes, skip an unrecognised one after a recognised one, and stage an unrecognised one under another name', () => {
    // Arrange — DICOM bytes with no preamble are recognised only under a `.dcm` name
    const unnamedDicom = unrecognised('IM0001')
    const namedDicom = StagedBatch.LocalFile.Recognised({
      file: {
        fileName: 'IM0001.dcm',
        bytes: new TextEncoder().encode('IM0001'),
        lastModified: Option.none(),
      },
      format: 'dicom',
      contentHash: contentHashOf('IM0001'),
    })
    const once = StagedBatch.withLocalFiles(StagedBatch.empty, [unnamedDicom, namedDicom])

    // Act
    const twice = StagedBatch.withLocalFiles(once, [
      unnamedDicom,
      unrecognised('notes.txt'),
      unrecognised('notes copy.txt', 'notes.txt'),
    ])
    const ticked = StagedBatch.withServerFiles(
      StagedBatch.withLocalFiles(StagedBatch.empty, [unrecognised('b.har')]),
      [rowOf('s-b', 'b.har')]
    )

    // Assert
    expect(localFilesOf(once)).toEqual([
      [0, 'IM0001'],
      [1, 'IM0001.dcm'],
    ])
    expect(once.skippedDuplicateFiles).toEqual([])
    expect(StagedBatch.countToRead(once)).toBe(1)
    expect(localFilesOf(twice)).toEqual([
      [0, 'IM0001'],
      [1, 'IM0001.dcm'],
      [2, 'notes.txt'],
      [3, 'notes copy.txt'],
    ])
    expect(twice.skippedDuplicateFiles).toEqual([skippedLocal(unnamedDicom)])
    expect(ticked.serverFiles).toEqual([rowOf('s-b', 'b.har')])
  })

  it('should stage the first of two copies of a file in one pick, and skip the second', () => {
    // Act
    const batch = StagedBatch.withLocalFiles(StagedBatch.empty, [
      recognisedHar('a.har'),
      recognisedHar('b.har', 'a.har'),
    ])

    // Assert
    expect(localFilesOf(batch)).toEqual([[0, 'a.har']])
    expect(batch.skippedDuplicateFiles).toEqual([skippedLocal(recognisedHar('b.har', 'a.har'))])
  })

  it('should stage a file again once its copy is removed, and hold nothing skipped after a Remove or a tick that skips nothing', () => {
    // Arrange
    const skipped = StagedBatch.withLocalFiles(
      StagedBatch.withLocalFiles(StagedBatch.empty, [recognisedHar('a.har')]),
      [recognisedHar('a.har')]
    )

    // Act
    const removed = StagedBatch.withoutLocalFile(skipped, 0)
    const restaged = StagedBatch.withLocalFiles(removed, [recognisedHar('a.har')])
    const ticked = StagedBatch.withServerFiles(skipped, [rowOf('s-1')])

    // Assert
    expect(skipped.skippedDuplicateFiles).toEqual([skippedLocal(recognisedHar('a.har'))])
    expect(removed.skippedDuplicateFiles).toEqual([])
    expect(localFilesOf(restaged)).toEqual([[1, 'a.har']])
    expect(restaged.skippedDuplicateFiles).toEqual([])
    expect(ticked.skippedDuplicateFiles).toEqual([])
  })

  it('should leave a row unticked, and hold it, when it is the same file as one staged from this device or a row ticked before it', () => {
    // Arrange
    const local = StagedBatch.withLocalFiles(StagedBatch.empty, [recognisedHar('a.har')])
    const tickedB = StagedBatch.withServerFiles(local, [rowOf('s-b', 'b.har')])

    // Act
    const tickedCopyOfA = StagedBatch.withServerFiles(tickedB, [
      rowOf('s-b', 'b.har'),
      rowOf('s-a', 'a.har'),
    ])
    const tickedCopyOfB = StagedBatch.withServerFiles(tickedB, [
      rowOf('s-b', 'b.har'),
      rowOf('s-b2', 'b.har'),
    ])
    const tickedUnhashed = StagedBatch.withServerFiles(tickedB, [rowOf('s-b'), rowOf('s-c')])

    // Assert
    expect([tickedCopyOfA, tickedCopyOfB, tickedUnhashed]).toEqual([
      { ...tickedB, skippedDuplicateFiles: [skippedRow(rowOf('s-a', 'a.har'))] },
      { ...tickedB, skippedDuplicateFiles: [skippedRow(rowOf('s-b2', 'b.har'))] },
      { ...tickedB, serverFiles: [rowOf('s-b'), rowOf('s-c')], skippedDuplicateFiles: [] },
    ])
  })

  it('should skip a file from this device that is the same file as a ticked row', () => {
    // Arrange
    const ticked = StagedBatch.withServerFiles(StagedBatch.empty, [rowOf('s-a', 'a.har')])

    // Act
    const staged = StagedBatch.withLocalFiles(ticked, [
      recognisedHar('a.har'),
      recognisedHar('b.har'),
    ])

    // Assert
    expect(localFilesOf(staged)).toEqual([[0, 'b.har']])
    expect(staged.skippedDuplicateFiles).toEqual([skippedLocal(recognisedHar('a.har'))])
  })

  it('should read each content once over any picks and ticks, by the first recognised file or row that brought it, and stage an unrecognised file unless a file of its contents is read or it is staged already', () => {
    // Arrange — picks of files drawn from a few names and contents, and
    // ticks of rows of those contents, so copies are common. As in
    // `identifyLocalFile`, recognition depends on the name and the bytes
    // alone: here a `.har` name is recognised, whatever the bytes
    const contentArbitrary = fc.constantFrom('x', 'y', 'z')
    const localFileArbitrary = fc
      .record({ fileName: fc.constantFrom('a', 'a.har', 'b', 'b.har'), content: contentArbitrary })
      .map(({ fileName, content }): BroughtLocalFile => ({
        source: 'local',
        fileName,
        content,
        isRecognised: fileName.endsWith('.har'),
      }))
    const stepArbitrary = fc.oneof(
      fc.record({
        kind: fc.constant('pick' as const),
        files: fc.array(localFileArbitrary, { maxLength: 4 }),
      }),
      fc.record({
        kind: fc.constant('tick' as const),
        contents: fc.array(contentArbitrary, { maxLength: 3 }),
      })
    )
    const stepsArbitrary = fc.array(stepArbitrary, { maxLength: 5 }).map((steps) =>
      steps.map((step, stepIndex): BringingStep =>
        step.kind === 'pick'
          ? step
          : {
              kind: 'tick',
              files: step.contents.map((content, index): BroughtRow => ({
                source: 'server',
                id: `s-${stepIndex}-${index}`,
                content,
              })),
            }
      )
    )

    fc.assert(
      fc.property(stepsArbitrary, (steps) => {
        // Act — the batch after each step, from the empty one
        const batches = Arr.scan(steps, StagedBatch.empty, stageStep)

        // Assert — the batch stages exactly the files the rule stages, in order
        const batch = Arr.lastNonEmpty(batches)
        const brought = steps.flatMap(({ files }): readonly BroughtFile[] => files)
        const [, isStagedByRule] = Arr.mapAccum(
          brought,
          { readContents: new Set<string>(), unreadFiles: new Set<string>() },
          withBroughtFile
        )
        const stagedByRule = brought.filter((_, index) => isStagedByRule[index])
        expect(localFilesOf(batch).map(([, fileName]) => fileName)).toEqual(
          stagedByRule.flatMap((file) => (file.source === 'local' ? [file.fileName] : []))
        )
        expect(batch.serverFiles.map(({ id }) => id)).toEqual(
          stagedByRule.flatMap((file) => (file.source === 'server' ? [file.id] : []))
        )
        // and every file it sends is a different file
        const contentHashesSent = [
          ...StagedBatch.localFilesToRead(batch).map(({ bytes }) =>
            contentHashOf(new TextDecoder().decode(bytes))
          ),
          ...Arr.getSomes(batch.serverFiles.map(({ contentHash }) => contentHash)),
        ]
        expect(Arr.dedupe(contentHashesSent)).toEqual(contentHashesSent)
        // and the steps hold every other file they brought as skipped
        const skippedCount = batches.flatMap(
          ({ skippedDuplicateFiles }) => skippedDuplicateFiles
        ).length
        expect(skippedCount).toBe(brought.length - stagedByRule.length)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should remove only the file under the id named, and never give its id again', () => {
    // Arrange
    const staged = StagedBatch.withLocalFiles(StagedBatch.empty, [
      recognisedHar('a.har'),
      recognisedHar('b.har'),
    ])

    // Act
    const removed = StagedBatch.withoutLocalFile(staged, 0)
    const restaged = StagedBatch.withLocalFiles(removed, [recognisedHar('c.har')])

    // Assert
    expect(localFilesOf(restaged)).toEqual([
      [1, 'b.har'],
      [2, 'c.har'],
    ])
  })

  it('should send the recognised files from this device in the order staged, and no unrecognised one', () => {
    // Arrange
    const batch = StagedBatch.withLocalFiles(StagedBatch.empty, [
      recognisedHar('a.har'),
      unrecognised('notes.txt'),
      recognisedHar('b.har'),
    ])

    // Act
    const toRead = StagedBatch.localFilesToRead(batch)

    // Assert
    expect(toRead.map(({ fileName }) => fileName)).toEqual(['a.har', 'b.har'])
  })

  it('should count the recognised files from this device and the ticked source files, and nothing else', () => {
    // Arrange
    const local = StagedBatch.withLocalFiles(StagedBatch.empty, [
      recognisedHar('a.har'),
      unrecognised('notes.txt'),
    ])
    const ticked = [rowOf('s-1'), rowOf('s-2')]

    // Act
    const counts = [
      StagedBatch.countToRead(StagedBatch.empty),
      StagedBatch.countToRead(StagedBatch.withLocalFiles(StagedBatch.empty, [unrecognised('x')])),
      StagedBatch.countToRead(local),
      StagedBatch.countToRead(StagedBatch.withServerFiles(local, ticked)),
    ]

    // Assert
    expect(counts).toEqual([0, 0, 1, 3])
  })

  it('should replace the ticked source files, keeping the files from this device', () => {
    // Arrange
    const local = StagedBatch.withLocalFiles(StagedBatch.empty, [recognisedHar('a.har')])
    const first = StagedBatch.withServerFiles(local, [rowOf('s-1')])

    // Act
    const second = StagedBatch.withServerFiles(first, [rowOf('s-2')])

    // Assert
    expect(second.serverFiles).toEqual([rowOf('s-2')])
    expect(localFilesOf(second)).toEqual([[0, 'a.har']])
  })
})

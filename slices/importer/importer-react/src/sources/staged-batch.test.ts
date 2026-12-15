import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Option } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import type { SourceFileRow } from '../queries/source-files.ts'
import * as StagedBatch from './staged-batch.ts'

/** A stand-in for the hash of `content`: the batch only compares hashes. */
const contentHashOf = (content: string): string => `sha256-of-${content}`

/** A HAR file from this device, recognised, its bytes `content`, by default its name. */
const recognisedHar = (fileName: string, content: string = fileName): StagedBatch.LocalFile =>
  StagedBatch.LocalFile.Recognised({
    file: { fileName, bytes: new TextEncoder().encode(content) },
    format: 'har',
    contentHash: contentHashOf(content),
  })

/** A file from this device no format recognises, its bytes its name. */
const unrecognised = (fileName: string): StagedBatch.LocalFile =>
  StagedBatch.LocalFile.Unrecognised({ fileName, contentHash: contentHashOf(fileName) })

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

/** A drop or dialog of files of `content` under `fileName`, staged into `batch`. */
const stagePick = (
  batch: StagedBatch.Type,
  pick: readonly { readonly fileName: string; readonly content: string }[]
): StagedBatch.Type =>
  StagedBatch.withLocalFiles(
    batch,
    pick.map(({ fileName, content }) => recognisedHar(fileName, content))
  )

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

  it('should stage each content once over any picks, and skip every other file brought', () => {
    // Arrange — picks of files drawn from a few contents, so copies are common
    const picksArbitrary = fc.array(
      fc.array(fc.record({ fileName: fc.string(), content: fc.constantFrom('x', 'y', 'z') }), {
        maxLength: 4,
      }),
      { maxLength: 4 }
    )

    fc.assert(
      fc.property(picksArbitrary, (picks) => {
        // Act — the batch after each pick, from the empty one
        const batches = Arr.scan(picks, StagedBatch.empty, stagePick)

        // Assert — every content brought is staged once, by the first file that brought it
        const batch = Arr.lastNonEmpty(batches)
        const brought = picks.flat()
        const firstOfEachContent = Arr.dedupeWith(
          brought,
          (one, other) => one.content === other.content
        )
        expect(localFilesOf(batch).map(([, fileName]) => fileName)).toEqual(
          firstOfEachContent.map(({ fileName }) => fileName)
        )
        // and the picks hold every other file they brought as skipped
        const skippedCount = batches.flatMap(
          ({ skippedDuplicateFiles }) => skippedDuplicateFiles
        ).length
        expect(skippedCount).toBe(brought.length - firstOfEachContent.length)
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

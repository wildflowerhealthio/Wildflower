import { HashMap, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { SourceFileRow } from '../queries/source-files.ts'
import * as StagedBatch from './staged-batch.ts'

/** A HAR file from this device, recognised, its bytes its name's. */
const recognisedHar = (fileName: string): StagedBatch.LocalFileToStage => ({
  _tag: 'Recognised',
  file: { fileName, bytes: new TextEncoder().encode(fileName) },
  format: 'har',
})

/** A file from this device no format recognises. */
const unrecognised = (fileName: string): StagedBatch.LocalFileToStage => ({
  _tag: 'Unrecognised',
  fileName,
})

/** A HAR source file's row on the server under `id`. */
const rowOf = (id: string): SourceFileRow => ({
  id,
  format: 'har',
  title: Option.some(`${id}.har`),
  lastUpdated: Option.none(),
  related: Option.none(),
})

/** The names of the files from this device `batch` holds, in order, each with its id. */
const localFilesOf = (batch: StagedBatch.Type): readonly (readonly [number, string])[] =>
  batch.localFiles.map((localFile) => [
    localFile.id,
    StagedBatch.LocalFile.$match(localFile, {
      Recognised: ({ file }) => file.fileName,
      Unrecognised: (unrecognisedFile) => unrecognisedFile.fileName,
    }),
  ])

describe('StagedBatch', () => {
  it('should stage files over two picks in order, the same file twice as two files', () => {
    // Arrange
    const once = StagedBatch.withLocalFiles(StagedBatch.empty, [
      recognisedHar('a.har'),
      unrecognised('notes.txt'),
    ])

    // Act
    const twice = StagedBatch.withLocalFiles(once, [recognisedHar('a.har')])

    // Assert
    expect(localFilesOf(twice)).toEqual([
      [0, 'a.har'],
      [1, 'notes.txt'],
      [2, 'a.har'],
    ])
  })

  it('should remove only the file under the id named, and never give its id again', () => {
    // Arrange
    const staged = StagedBatch.withLocalFiles(StagedBatch.empty, [
      recognisedHar('a.har'),
      recognisedHar('a.har'),
    ])

    // Act
    const removed = StagedBatch.withoutLocalFile(staged, 0)
    const restaged = StagedBatch.withLocalFiles(removed, [recognisedHar('b.har')])

    // Assert
    expect(localFilesOf(restaged)).toEqual([
      [1, 'a.har'],
      [2, 'b.har'],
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
    const ticked = HashMap.make(['s-1', rowOf('s-1')], ['s-2', rowOf('s-2')])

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
    const first = StagedBatch.withServerFiles(local, HashMap.make(['s-1', rowOf('s-1')]))

    // Act
    const second = StagedBatch.withServerFiles(first, HashMap.make(['s-2', rowOf('s-2')]))

    // Assert
    expect(HashMap.toEntries(second.serverFiles)).toEqual([['s-2', rowOf('s-2')]])
    expect(localFilesOf(second)).toEqual([[0, 'a.har']])
  })
})

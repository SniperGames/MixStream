import { expect, test } from 'vitest'
import type { Metadata, Song } from '../src/model'
import { selectWrappedTheme } from '../src/wrapped-soundtrack'

const track = (id: string, ms: number) => ({
  song: { source: 'soundcloud', id, url: 'https://soundcloud.com/test/' + id } satisfies Song,
  ms, plays: 1,
})
const details = (labels: Record<string, string>) => (song: Song): Metadata => ({
  title: song.id, artist: 'Example', duration: 60, status: 'ok', genre: labels[song.id],
})

test('prioritizes the documented genre with the most listening time over track count', () => {
  const report = { tracks: [track('mix', 900000), track('song', 20000), track('other', 20000)],
    ms: 940000, hours: new Map([[23, 940000]]), bestSession: 900000, repeats: 0 }
  expect(selectWrappedTheme(report, details({ mix: 'Drum & Bass', song: 'Hip-hop & Rap', other: 'Hip-hop & Rap' }))).toBe('pulse')
  expect(selectWrappedTheme(report, details({ mix: 'Hip-hop & Rap', song: 'Techno' }))).toBe('transit')
})

test('uses listening patterns when genre coverage or agreement is low', () => {
  const tracks = [track('a', 50000), track('b', 50000), track('c', 5000)]
  const report = { tracks, ms: 105000, hours: new Map([[23, 90000]]), bestSession: 55000, repeats: 0 }
  expect(selectWrappedTheme(report, details({ c: 'Techno' }))).toBe('quiet')
  expect(selectWrappedTheme(report, details({ a: 'Techno', b: 'Hip-hop & Rap' }))).toBe('quiet')
  expect(selectWrappedTheme({ ...report, hours: new Map([[14, 105000]]) }, details({}))).toBe('transit')
})

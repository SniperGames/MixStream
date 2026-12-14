import { expect, it } from 'vitest'
import { blankSession } from '../src/model'
import { createListeningRecorder, type ListeningEvent } from '../src/listening'
import { localMidnight, report, yearRange } from '../src/listening-report'

function fixture() {
  let clock = Date.parse('2026-12-31T22:59:50Z')
  let number = 0
  const sound = { source: 'soundcloud', id: '31', url: 'https://soundcloud.com/artist/track' } as const
  const session = (entry = 'a') => ({
    ...blankSession, playlistId: 'original', shuffle: true, current: { id: entry, song: sound },
  })
  const events: ListeningEvent[] = []
  const recorder = createListeningRecorder('android', event => events.push(event), () => clock, () => String(++number))
  return { recorder, session, events, pass: (delta: number) => { clock += delta }, clock: () => clock }
}

it('records automatic SoundCloud queue playback, preserves pauses and excludes seeking and buffer time', () => {
  const { recorder, session, events, pass } = fixture()
  recorder.playSound(session())
  recorder.progress('a', 0, 60)
  pass(11000)
  recorder.progress('a', 11, 60)
  recorder.stop()
  pass(600000)
  recorder.playSound(session())
  recorder.progress('a', 11, 60)
  pass(1000)
  recorder.progress('a', 40, 60)
  pass(1000)
  recorder.progress('a', 40, 60)
  pass(10000)
  recorder.progress('a', 50, 60)
  recorder.stop('skip')
  recorder.playSound(session('b'))
  recorder.progress('b', 0, 12)
  pass(12000)
  recorder.progress('b', 12, 12)
  recorder.stop('end')

  const stats = report([...events, ...events], 'Europe/Warsaw')
  expect(stats.ms).toBe(33000)
  expect(stats.started).toBe(2)
  expect(stats.counted).toBe(1)
  expect(stats.finished).toBe(1)
  expect(stats.skipped).toBe(1)
  expect(stats.history[0]).toMatchObject({ playlist: 'original', shuffled: true, device: 'android' })
  expect(stats.days.get('2026-12-31')).toBeCloseTo(10000)
  expect(stats.days.get('2027-01-01')).toBeCloseTo(23000)
  expect(report(events, 'Europe/Warsaw', yearRange(2026, 'Europe/Warsaw')).ms).toBeCloseTo(10000)
  expect(report(events, 'Europe/Warsaw', yearRange(2027, 'Europe/Warsaw')).ms).toBeCloseTo(23000)
})

it('counts two completed repeats separately and only counts distinct media positions toward completion', () => {
  const { recorder, session, events, pass } = fixture()
  for (let n = 0; n < 3; n++) {
    recorder.playSound(session())
    for (let loop = 0; loop < (n === 2 ? 3 : 1); loop++) {
      recorder.progress('a', 0, 15)
      pass(n === 2 ? 8000 : 15000)
      recorder.progress('a', n === 2 ? 8 : 15, 15)
      recorder.breakSpan()
    }
    recorder.stop('end')
  }
  expect(report(events, 'UTC')).toMatchObject({ started: 3, finished: 2, counted: 3, repeats: 2, ms: 54000 })
})

it('does not count unsupported sources, long observation gaps or samples from a replaced iframe', () => {
  const { recorder, session, events, pass } = fixture()
  const context = session()
  recorder.playSound({ ...context, current: { ...context.current, song: { ...context.current.song, source: 'youtube' } } })
  recorder.progress('a', 0, 60)
  pass(9000)
  recorder.progress('a', 9, 60)
  recorder.playSound(context)
  recorder.progress('a', 0, 60)
  pass(30000)
  recorder.progress('a', 30, 60)
  pass(9000)
  recorder.progress('other', 39, 60)
  recorder.stop()
  expect(events).toEqual([])
})

it('constructs date boundaries across both daylight saving changes', () => {
  const zone = 'Europe/Warsaw'
  const minutes = (a: string, b: string) => (localMidnight(b, zone) - localMidnight(a, zone)) / 60000
  expect(minutes('2026-03-29', '2026-03-30')).toBe(1380)
  expect(minutes('2026-10-25', '2026-10-26')).toBe(1500)
})

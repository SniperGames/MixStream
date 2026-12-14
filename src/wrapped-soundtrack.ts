import type { Report } from './listening-report'
import type { Metadata, Song } from './model'

const themes = {
  pulse: 'Pulse Circuit',
  transit: 'Night Transit',
  quiet: 'After Hours',
} as const

export type WrappedTheme = keyof typeof themes
export const wrappedThemeTitle = (theme: WrappedTheme) => themes[theme]

function themeForGenre(genre: string | undefined): WrappedTheme | undefined {
  const name = typeof genre === 'string' ? genre.toLowerCase().replace(/[-_–]/g, ' ') : ''
  if (!name) return
  if (/\b(ambient|lo\s?fi|downtempo|chillout|chillhop|acoustic|jazz)\b/.test(name)) return 'quiet'
  if (/\b(hip\s?hop|rap|trap|grime|drill|boom bap)\b/.test(name)) return 'transit'
  if (/\b(dance|electronic|techno|house|trance|edm|dubstep|dnb|drum\s*(?:&|and|n)\s*bass|hardstyle|uk garage)\b/.test(name)) return 'pulse'
}

export function selectWrappedTheme(
  report: Pick<Report, 'tracks' | 'hours' | 'bestSession' | 'ms' | 'repeats'>,
  metadata: (song: Song) => Metadata | undefined,
): WrappedTheme {
  const scores = { pulse: 0, transit: 0, quiet: 0 }
  for (const track of report.tracks) {
    const theme = themeForGenre(metadata(track.song)?.genre)
    if (theme) scores[theme] += track.ms
  }
  const matchedTime = scores.pulse + scores.transit + scores.quiet
  const winner = (Object.keys(scores) as WrappedTheme[]).sort((a, b) => scores[b] - scores[a])[0]
  if (scores[winner] > 0 && scores[winner] >= report.ms * 0.4 && scores[winner] >= matchedTime * 0.6) return winner

  const lateMs = [...report.hours].reduce((total, [hour, duration]) => hour >= 22 || hour < 5 ? total + duration : total, 0)
  if (lateMs > report.ms / 2 || report.bestSession >= 3600000) return 'quiet'
  if (report.tracks.length >= 15 && report.tracks.length >= report.repeats * 2) return 'pulse'
  return 'transit'
}

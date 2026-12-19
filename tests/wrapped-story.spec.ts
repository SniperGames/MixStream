import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'

const { wrappedHistory } = createRequire(import.meta.url)('./wrapped-history.cjs')
const api = 'https://mixstream-test.supabase.co'
const account = 'de03e235-a33f-47b6-aed3-f2995fcbd493'

test('Wrapped starts automatically and pauses for sharing or when the visitor pauses the story', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const testTime = new Date('2026-07-14T13:00:00Z')
  const history = wrappedHistory(testTime.getUTCFullYear())
  await page.addInitScript(({ account, trackKey, metadata, now }) => {
    localStorage.setItem('sb-mixstream-test-auth-token', JSON.stringify({
      access_token: 'fixture', refresh_token: 'fixture-refresh', token_type: 'bearer',
      expires_at: Math.floor(now / 1000) + 3600, expires_in: 3600,
      user: { id: account, email: 'test@example.invalid', aud: 'authenticated' },
    }))
    localStorage.setItem('mixstream.track-details.v1.' + account, JSON.stringify({
      [trackKey]: { value: metadata, savedAt: now },
    }))

    const NativeAudio = window.Audio
    window.Audio = class extends NativeAudio {
      constructor(...args: ConstructorParameters<typeof Audio>) {
        super(...args)
        for (const event of ['playing', 'pause']) {
          this.addEventListener(event, () => { document.documentElement.dataset.soundtrack = event })
        }
      }
    }
  }, { account, trackKey: history.trackKey, metadata: history.metadata, now: testTime.getTime() })
  await page.route(api + '/**', async route => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }
    const request = route.request()
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    const send = (json: unknown) => route.fulfill({ status: 200, json, headers })
    switch (new URL(request.url()).pathname) {
      case '/functions/v1/music': await send({ youtube: false, sound: false }); break
      case '/rest/v1/music_state': await send([{ version: 1, state: {} }]); break
      case '/rest/v1/listening_preferences': await send([history.preferences]); break
      case '/rest/v1/listening_events': await send(history.events); break
      default: await route.abort()
    }
  })
  await page.clock.install({ time: testTime })
  await page.goto('/?view=stats')
  await page.getByRole('button', { name: 'Odkryj swój Wrapped', exact: true }).click()
  const story = page.getByRole('dialog')
  const active = story.locator('[aria-current="step"]')
  await expect(active).toHaveAccessibleName('Twoja historia słuchania')
  await expect(story.getByRole('button', { name: 'Wycisz muzykę tła. Pulse Circuit' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-soundtrack', 'playing')
  await page.clock.runFor(5400)
  await expect(active).toHaveAccessibleName('Czas słuchania')
  await expect(story.getByRole('heading', { name: '45 s', exact: true })).toBeVisible()
  await story.getByRole('button', { name: 'Wycisz muzykę tła. Pulse Circuit' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-soundtrack', 'pause')
  await expect(story.getByRole('button', { name: 'Włącz muzykę tła. Pulse Circuit' })).toBeVisible()
  await story.getByRole('button', { name: 'Wstrzymaj plansze' }).click()
  await page.clock.runFor(15000)
  await expect(active).toHaveAccessibleName('Czas słuchania')
  await story.getByRole('button', { name: 'Odtwarzaj plansze' }).click()
  await story.getByRole('button', { name: 'Udostępnij', exact: true }).click()
  await page.clock.runFor(15000)
  await expect(active).toHaveAccessibleName('Czas słuchania')
  await story.getByRole('button', { name: 'Udostępnij', exact: true }).click()
  await page.clock.runFor(8100)
  await expect(active).toHaveAccessibleName('Zaliczone odtworzenia')
  await story.getByRole('button', { name: 'Twoje podsumowanie' }).click()
  await page.clock.runFor(15000)
  await expect(active).toHaveAccessibleName('Twoje podsumowanie')
  await expect(story.getByRole('button', { name: 'Zapisz moje TOP 100' })).toBeVisible()
  await story.getByRole('button', { name: 'Obejrzyj ponownie' }).click()
  await expect(active).toHaveAccessibleName('Twoja historia słuchania')
  await story.getByRole('button', { name: 'Zamknij', exact: true }).click()
  await expect(story).toHaveCount(0)
  await page.getByRole('button', { name: 'Odkryj swój Wrapped', exact: true }).click()
  const music = story.getByRole('button', { name: 'Włącz muzykę tła. Pulse Circuit' })
  await expect(music).toBeVisible()
  await music.click()
  await expect(page.locator('html')).toHaveAttribute('data-soundtrack', 'playing')
  await story.getByRole('button', { name: 'Zamknij', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-soundtrack', 'pause')
})

import { test, expect } from '@playwright/test'

test('Wrapped starts automatically and pauses for sharing or when the visitor pauses the story', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    const NativeAudio = window.Audio
    window.Audio = class extends NativeAudio {
      constructor(...args: ConstructorParameters<typeof Audio>) {
        super(...args)
        for (const event of ['playing', 'pause']) {
          this.addEventListener(event, () => { document.documentElement.dataset.soundtrack = event })
        }
      }
    }
  })
  await page.clock.install()
  await page.goto('/?view=stats')
  await page.getByRole('button', { name: 'Zobacz demonstrację' }).click()
  const story = page.getByRole('dialog')
  const active = story.locator('[aria-current="step"]')
  await expect(active).toHaveAccessibleName('Twoja historia słuchania')
  await expect(story.getByRole('button', { name: 'Wycisz muzykę tła. Pulse Circuit' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-soundtrack', 'playing')
  await page.clock.runFor(5400)
  await expect(active).toHaveAccessibleName('Czas słuchania')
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
  await story.getByRole('button', { name: 'Obejrzyj ponownie' }).click()
  await expect(active).toHaveAccessibleName('Twoja historia słuchania')
  await story.getByRole('button', { name: 'Zamknij', exact: true }).click()
  await expect(story).toHaveCount(0)
  await page.getByRole('button', { name: 'Zobacz demonstrację' }).click()
  const music = story.getByRole('button', { name: 'Włącz muzykę tła. Pulse Circuit' })
  await expect(music).toBeVisible()
  await music.click()
  await expect(page.locator('html')).toHaveAttribute('data-soundtrack', 'playing')
  await story.getByRole('button', { name: 'Zamknij', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-soundtrack', 'pause')
})

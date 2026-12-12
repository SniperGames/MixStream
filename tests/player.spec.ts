import { test, expect, type Page } from '@playwright/test'

const rows = Array.from({ length: 114 }, (_, index) => ({
  id: index + 10, title: 'Test ' + String(index + 1).padStart(3, '0'),
  user: { username: 'Test Artist' }, duration: 310000,
  permalink_url: 'https://soundcloud.com/mixstream-test/track-' + (index + 1),
}))

async function fakeSource(page: Page) {
  await page.route('https://w.soundcloud.com/player/?**', route =>
    route.fulfill({ contentType: 'text/html', body: '<title>SoundCloud test embed</title>' }))
  await page.route('https://w.soundcloud.com/player/api.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      const rows = ${JSON.stringify(rows)};
      const views = new WeakMap();
      const names = ['READY','ERROR','PLAY','PAUSE','PLAY_PROGRESS','SEEK','FINISH'];
      function widget(frame) {
        const callbacks = {};
        const url = new URL(frame.src).searchParams.get('url');
        const items = url.includes('/sets/') ? rows : rows.filter(row => row.permalink_url === url);
        let position = 0;
        const instance = {
          bind(name, next) { callbacks[name] = next; if (name === 'READY') setTimeout(next, 20); },
          unbind(name) { delete callbacks[name]; },
          getSounds(cb) { cb(items); },
          getCurrentSound(cb) { cb(items[0]); },
          getPosition(cb) { cb(position); },
          getDuration(cb) { cb(310000); },
          play() { callbacks.PLAY?.(); callbacks.PLAY_PROGRESS?.({ currentPosition: position }); },
          pause() { callbacks.PAUSE?.(); },
          seekTo(ms) { position = ms; callbacks.SEEK?.({ currentPosition: position }); callbacks.PLAY_PROGRESS?.({ currentPosition: position }); },
          setVolume(value) { frame.dataset.volume = value; }
        };
        views.set(frame, instance);
        return instance;
      }
      widget.Events = Object.fromEntries(names.map(name => [name, name]));
      window.SC = { Widget: widget };
    `,
  }))
}

test('imports 114 ordered entries and keeps playlist independent from queue changes and reload', async ({ page }) => {
  await fakeSource(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Importuj playlistę', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('https://soundcloud.com/mixstream-test/sets/long')
  await dialog.getByRole('button', { name: 'Importuj', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('Dodano: 114')
  await dialog.getByRole('button', { name: 'Zamknij', exact: true }).last().click()
  await expect(page.locator('.track-row')).toHaveCount(114)
  await page.locator('.track-row').first().getByRole('button', { name: /Test 001/ }).click()
  await expect(page.getByRole('button', { name: 'Wstrzymaj', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Kolejka odtwarzania', exact: true }).click()
  const queue = page.getByRole('region', { name: 'Kolejka odtwarzania' })
  await expect(queue.locator('.queue-row')).toHaveCount(114)
  const third = queue.locator('.queue-row').filter({ hasText: 'Test 003' })
  await third.locator('.drag-handle').dragTo(queue.locator('.queue-row').filter({ hasText: 'Test 002' }))
  await expect(queue.locator('.queue-row').nth(1)).toContainText('Test 003')
  await third.getByLabel('Opcje w kolejce').click()
  await third.getByRole('button', { name: 'Usuń z kolejki' }).click()
  await expect(queue.locator('.queue-row')).toHaveCount(113)
  await expect(page.locator('.track-row').nth(2)).toContainText('Test 003')
  await page.getByRole('slider', { name: 'Pozycja odtwarzania' }).fill('157')
  await expect(page.locator('.timeline time').first()).toHaveText('2:37')
  await queue.getByRole('button', { name: 'Zamknij kolejkę' }).click()
  await expect(page.getByRole('button', { name: 'Wstrzymaj', exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Kolejka odtwarzania', exact: true }).click()
  await expect(queue.locator('.queue-row')).toHaveCount(113)
  await expect(page.locator('.timeline time').first()).toHaveText('2:37')
  await queue.getByRole('button', { name: 'Wyczyść', exact: true }).click()
  await expect(queue.locator('.queue-row')).toHaveCount(1)
  await page.getByRole('button', { name: 'Zamknij kolejkę' }).click()
  await page.locator('.sidebar-library').getByRole('button', { name: 'Moja playlista' }).click()
  await expect(page.locator('.track-row')).toHaveCount(114)
})

test('creates a playlist and opens queue on a narrow touch viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Nowa playlista', exact: true }).last().click()
  await page.getByLabel('Nazwa', { exact: true }).fill('Mobilna')
  await page.getByRole('button', { name: 'Zapisz', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Mobilna' })).toBeVisible()
  await page.getByRole('button', { name: 'Kolejka odtwarzania', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Kolejka odtwarzania' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

import { test, expect, devices, type Page } from '@playwright/test'

const rows = Array.from({ length: 114 }, (_, index) => ({
  id: index + 10, title: 'Test ' + String(index + 1).padStart(3, '0'),
  user: { username: 'Test Artist' }, duration: 310000,
  permalink_url: 'https://soundcloud.com/mixstream-test/track-' + (index + 1),
}))

async function fakeSource(page: Page, sparse = false, initialCount = rows.length) {
  await page.route('https://w.soundcloud.com/player/?**', route =>
    route.fulfill({ contentType: 'text/html', body: '<title>SoundCloud test embed</title>' }))
  await page.route('https://w.soundcloud.com/player/api.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      const rows = ${JSON.stringify(rows)};
      let playlistCount = Number(sessionStorage.getItem('mixstream-fixture-count') ?? ${initialCount});
      window.addEventListener('mixstream-test-count', event => {
        playlistCount = event.detail;
        sessionStorage.setItem('mixstream-fixture-count', String(playlistCount));
      });
      const views = new WeakMap();
      window.addEventListener('mixstream-fixture-sound-finished', () => {
        views.get(document.querySelector('.source-frame.soundcloud iframe'))?.finish();
      });
      window.addEventListener('mixstream-fixture-sound-progress', event => {
        views.get(document.querySelector('.source-frame.soundcloud iframe'))?.progress(event.detail);
      });
      const names = ['READY','ERROR','PLAY','PAUSE','PLAY_PROGRESS','SEEK','FINISH'];
      function widget(frame) {
        const callbacks = {};
        const url = new URL(frame.src).searchParams.get('url');
        const isPlaylist = url.includes('/sets/');
        const trackId = url.startsWith('https://api.soundcloud.com/tracks/') ? url.split('/').at(-1) : null;
        const full = isPlaylist ? rows.slice(0, playlistCount) : rows.filter(row => trackId ? String(row.id) === trackId : row.permalink_url === url);
        const items = isPlaylist && ${sparse} ? full.map((row, index) => index < 2 ? row : { id: row.id, policy: 'ALLOW' }) : full;
        let position = 0;
        const instance = {
          bind(name, next) {
            callbacks[name] = next;
            if (name !== 'READY') return;
            if (trackId && sessionStorage.getItem('mixstream-delay-sound-tracks')) {
              window.addEventListener('mixstream-release-sound-tracks', () => callbacks[name]?.(), { once: true });
            } else setTimeout(next, 20);
          },
          unbind(name) { delete callbacks[name]; },
          getSounds(cb) { cb(items); },
          getCurrentSound(cb) { cb(items[0]); },
          getPosition(cb) { cb(position); },
          getDuration(cb) { cb(310000); },
          play() { callbacks.PLAY?.(); callbacks.PLAY_PROGRESS?.({ currentPosition: position }); },
          pause() { callbacks.PAUSE?.(); },
          finish() { callbacks.FINISH?.(); },
          progress(ms) { position = ms; callbacks.PLAY_PROGRESS?.({ currentPosition: ms }); },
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

async function switchTab(page: Page, hidden: boolean) {
  await page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { value, configurable: true })
    Object.defineProperty(document, 'visibilityState', { value: value ? 'hidden' : 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

test('updates a linked playlist without restoring deleted entries or modifying its current queue', async ({ page }) => {
  await fakeSource(page, false, 2)
  const soundCover = 'https://i1.sndcdn.com/artworks-playlist-test-t500x500.jpg'
  await page.route('https://soundcloud.com/oembed?**', route =>
    route.fulfill({ json: { thumbnail_url: soundCover } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Importuj z linku', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('https://soundcloud.com/mixstream-test/sets/long')
  await dialog.getByRole('button', { name: 'Importuj', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('Dodano: 2')
  await dialog.getByRole('button', { name: 'Zamknij', exact: true }).last().click()
  await page.locator('.track-row').first().getByRole('button', { name: /Test 001/ }).click()
  await expect(page.getByRole('button', { name: 'Wstrzymaj', exact: true })).toBeVisible()
  await switchTab(page, true)
  await expect(page.getByRole('button', { name: 'Wstrzymaj', exact: true })).toBeVisible()
  await switchTab(page, false)
  const removed = page.locator('.track-row').filter({ hasText: 'Test 002' })
  await removed.getByLabel('Opcje utworu').click()
  await removed.getByRole('button', { name: 'Usuń z playlisty', exact: true }).click()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mixstream-test-count', { detail: 3 })))
  await page.getByRole('button', { name: 'Odśwież ze źródeł', exact: true }).click()
  await expect(page.locator('.track-row strong')).toHaveText(['Test 001', 'Test 003'])
  await page.getByRole('button', { name: 'Kolejka odtwarzania', exact: true }).click()
  await expect(page.locator('.queue-row strong')).toHaveText(['Test 001', 'Test 002'])
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mixstream-test-count', { detail: 4 })))
  await page.reload()
  await page.locator('.sidebar-library').getByRole('button', { name: 'Moja playlista' }).click()
  await expect(page.locator('.track-row strong')).toHaveText(['Test 001', 'Test 003', 'Test 004'])
  await page.getByLabel('Opcje playlisty').click()
  await page.getByRole('button', { name: 'Edytuj playlistę' }).click()
  await dialog.getByLabel('Okładka z zaimportowanej playlisty').selectOption('https://soundcloud.com/mixstream-test/sets/long')
  await expect(dialog.locator('.cover-preview img')).toHaveAttribute('src', soundCover)
  await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click()
  await page.reload()
  await page.locator('.sidebar-library').getByRole('button', { name: 'Moja playlista' }).click()
  await expect(page.locator('.playlist-cover img')).toHaveAttribute('src', soundCover)
})

test('imports 114 ordered entries and keeps playlist independent from queue changes and reload', async ({ page }) => {
  await fakeSource(page, true)
  await page.goto('/')
  await page.getByRole('button', { name: 'Importuj z linku', exact: true }).click()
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

test('shows ready SoundCloud titles while other tracks load, then reuses details after reload', async ({ browser }) => {
  const page = await browser.newPage(devices['Pixel 7'])
  try {
    await fakeSource(page, true, 4)
    await page.goto('/')
    await page.getByRole('button', { name: 'Importuj z linku', exact: true }).tap()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('https://soundcloud.com/mixstream-test/sets/long')
    await dialog.getByRole('button', { name: 'Importuj', exact: true }).tap()
    await expect(dialog.getByRole('status')).toContainText('Dodano: 4')
    await dialog.getByRole('button', { name: 'Zamknij', exact: true }).last().tap()
    await page.addInitScript(() => {
      if (sessionStorage.getItem('mixstream-fixture-cold-cache')) localStorage.removeItem('mixstream.track-details.v1.guest')
    })
    await page.evaluate(() => {
      sessionStorage.setItem('mixstream-fixture-cold-cache', 'true')
      sessionStorage.setItem('mixstream-delay-sound-tracks', 'true')
    })
    const names = page.locator('.track-row strong')
    const openPlaylist = () => page.getByRole('button', { name: 'Moja playlista 4 utwory', exact: true }).tap()
    await page.reload()
    await openPlaylist()
    await expect(names).toHaveText(['Test 001', 'Test 002', 'track 3', 'track 4'])
    await expect(page.locator('.metadata-probe iframe')).toHaveCount(2)
    await page.evaluate(() => {
      sessionStorage.removeItem('mixstream-fixture-cold-cache')
      window.dispatchEvent(new Event('mixstream-release-sound-tracks'))
    })
    await expect(names).toHaveText(['Test 001', 'Test 002', 'Test 003', 'Test 004'])
    await page.reload()
    await openPlaylist()
    await expect(names).toHaveText(['Test 001', 'Test 002', 'Test 003', 'Test 004'])
  } finally { await page.close() }
})

test('creates a playlist and opens queue on a narrow touch viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Stwórz playlistę', exact: true }).click()
  await page.getByLabel('Nazwa', { exact: true }).fill('Mobilna')
  await page.getByRole('button', { name: 'Zapisz', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Mobilna' })).toBeVisible()
  await page.getByRole('button', { name: 'Kolejka odtwarzania', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Kolejka odtwarzania' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('keeps phone-sized controls when the browser requests a desktop viewport', async ({ browser }) => {
  const page = await browser.newPage({
    ...devices['Pixel 7'],
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/144.0.0.0 Safari/537.36',
  })
  try {
    await fakeSource(page, false, 2)
    // Android's desktop mode ignores the viewport tag and uses a wide layout viewport.
    await page.route(/localhost:4173\/$/, async route => {
      const response = await route.fetch()
      const body = (await response.text()).replace(/<meta name="viewport"[^>]*>/, '')
      await route.fulfill({ response, body })
    })
    await page.goto('/')
    expect(await page.evaluate(() => document.documentElement.clientWidth)).toBeGreaterThan(900)
    await expect(page.locator('.sidebar-library')).toBeHidden()
    const queueButton = page.getByRole('button', { name: 'Kolejka odtwarzania', exact: true })
    await queueButton.tap()
    const panel = page.getByRole('region', { name: 'Kolejka odtwarzania' })
    await expect(panel).toBeVisible()
    const sizes = await queueButton.evaluate(button => {
      const viewport = window.visualViewport!
      const buttonRect = button.getBoundingClientRect()
      const shell = document.querySelector('.shell')!.getBoundingClientRect()
      return {
        tapHeight: buttonRect.height * viewport.scale,
        tapBottom: buttonRect.bottom,
        visibleBottom: viewport.height,
        appWidth: shell.width * viewport.scale,
      }
    })
    expect(sizes.tapHeight).toBeGreaterThanOrEqual(39)
    expect(sizes.tapBottom).toBeLessThanOrEqual(sizes.visibleBottom)
    expect(sizes.appWidth).toBeCloseTo(412, 0)
    await panel.getByRole('button', { name: 'Zamknij kolejkę' }).tap()
    await page.getByRole('button', { name: 'Nowa playlista', exact: true }).tap()
    await page.getByLabel('Nazwa', { exact: true }).fill('Tryb komputerowy')
    await page.getByRole('button', { name: 'Zapisz', exact: true }).tap()
    await expect(page.getByRole('heading', { name: 'Tryb komputerowy' })).toBeVisible()
    await page.getByRole('button', { name: 'Importuj', exact: true }).tap()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('https://soundcloud.com/mixstream-test/sets/long')
    await dialog.getByRole('button', { name: 'Importuj', exact: true }).tap()
    await expect(dialog.getByRole('status')).toContainText('Dodano: 2')
    await dialog.getByRole('button', { name: 'Zamknij', exact: true }).last().tap()
    await page.getByRole('button', { name: 'Test 001 Test Artist', exact: true }).tap()
    const pause = page.getByRole('button', { name: 'Wstrzymaj', exact: true })
    await expect(pause).toBeInViewport()
    await queueButton.tap()
    await expect(panel.locator('.current strong')).toHaveText('Test 001')
    await expect(pause).toBeInViewport()
  } finally { await page.close() }
})

test('plays across providers and restores a reordered account queue in a second browser context', async ({ browser }) => {
  const account = 'de03e235-a33f-47b6-aed3-f2995fcbd493'
  const publicId = 'c41b29ce-36aa-4ba8-a245-5cc1dcc4ae12'
  const youtubeCover = 'https://i.ytimg.com/s_p/PL_test_playlist/cover.jpg'
  const firstSong = {
    song: { source: 'youtube', id: '0123456789a', url: 'https://www.youtube.com/watch?v=0123456789a' },
    metadata: { title: 'Video A', artist: 'Producer', duration: 300, status: 'ok', madeForKids: false },
  }
  const lastSong = {
    song: { source: 'youtube', id: '0123456789b', url: 'https://www.youtube.com/watch?v=0123456789b' },
    metadata: { ...firstSong.metadata, title: 'Video B' },
  }
  const singleSong = {
    song: { source: 'youtube', id: '0123456789c', url: 'https://www.youtube.com/watch?v=0123456789c' },
    metadata: { ...firstSong.metadata, title: 'Video C' },
  }
  let saved: { version: number; state: { playlists: Array<{
    id: string; name: string; description: string; cover: string; tracks: unknown[]; isPublic?: boolean
  }> } } | undefined
  const windows = await Promise.all([browser.newContext(), browser.newContext(devices['Pixel 7']), browser.newContext(devices['Pixel 7'])])
  try {
    async function open(index: number, authenticated = true) {
      const page = await windows[index].newPage()
      await fakeSource(page)
      if (authenticated) await page.addInitScript(id => {
        if (!localStorage.getItem('sb-mixstream-test-auth-token')) localStorage.setItem('sb-mixstream-test-auth-token', JSON.stringify({
          access_token: 'fixture', refresh_token: 'fixture-refresh', token_type: 'bearer',
          expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600,
          user: { id, email: 'test@example.invalid', aud: 'authenticated' },
        }))
      }, account)
      await page.route('https://mixstream-test.supabase.co/**', async route => {
        const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }
        const request = route.request()
        if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
        const path = new URL(request.url()).pathname
        const send = (json: unknown) => route.fulfill({ status: 200, json, headers })
        if (path === '/functions/v1/music') {
          const body = request.postDataJSON()
          if (body.action === 'capabilities') { await send({ youtube: true, sound: false }); return }
          if (body.action === 'youtubeList') {
            await send(body.next ? { items: [lastSong], total: 2 } : { items: [firstSong], next: 'page-two', total: 2 })
            return
          }
          if (body.action === 'youtubeVideos') {
            expect(authenticated).toBe(true)
            await send({ items: [firstSong, lastSong, singleSong].filter(item => body.ids.includes(item.song.id)) })
            return
          }
          if (body.action === 'publicPlaylistVideos') {
            expect(authenticated).toBe(false)
            expect(body.playlist).toBe(publicId)
            await send({ items: [firstSong, lastSong, singleSong].filter(item => body.ids.includes(item.song.id)) })
            return
          }
          if (body.action === 'youtubePlaylistCover') { await send({ cover: youtubeCover }); return }
        }
        if (path === '/rest/v1/public_playlists') {
          const playlist = saved?.state.playlists.find(item => item.isPublic)
          await send(playlist ? [{ ...playlist, id: publicId, track_count: playlist.tracks.length }] : [])
          return
        }
        if (path === '/rest/v1/music_state') { await send(saved ? [saved] : []); return }
        if (path === '/rest/v1/rpc/save_music_state') {
          const body = request.postDataJSON()
          if (body.expected_version !== (saved?.version ?? 0)) { await send(null); return }
          saved = { version: body.expected_version + 1, state: body.snapshot }
          await send(saved.version)
          return
        }
        await route.abort()
      })
      await page.route('https://www.youtube-nocookie.com/embed/**', route =>
        route.fulfill({ contentType: 'text/html', body: '<title>YouTube test embed</title>' }))
      await page.route('https://www.youtube.com/iframe_api', route => route.fulfill({
        contentType: 'application/javascript',
        body: `
          let blockNextHiddenPlay = false;
          let failedPlaylistLoads = 0;
          window.addEventListener('mixstream-fixture-block-autoplay', () => { blockNextHiddenPlay = true; });
          window.addEventListener('mixstream-fixture-fail-load', event => { failedPlaylistLoads = event.detail; });
          window.YT = { Player: class {
            constructor(element, configuration) {
              this.element = element;
              this.events = configuration.events;
              this.time = 0;
              this.ids = [];
              this.index = 0;
              this.loads = 0;
              this.finish = () => {
                this.events.onStateChange({ data: 0 });
                if (this.index + 1 >= this.ids.length) return;
                this.index++;
                this.time = 0;
                this.events.onStateChange({ data: 1 });
              };
              window.addEventListener('mixstream-fixture-video-finished', this.finish);
              setTimeout(() => this.events.onReady({ target: this }), 30);
            }
            cueVideoById(args) {
              this.ids = [];
              this.time = args.startSeconds;
              this.element.dataset.loads = String(++this.loads);
            }
            loadVideoById(args) { this.cueVideoById(args); this.playVideo(); }
            cuePlaylist(ids, index, startSeconds) {
              this.time = startSeconds;
              this.ids = ids;
              this.index = index;
              this.element.dataset.loads = String(++this.loads);
            }
            loadPlaylist(ids, index, startSeconds) {
              if (failedPlaylistLoads > 0) {
                failedPlaylistLoads--;
                throw new DOMException('The embedded player lost its frame', 'InvalidStateError');
              }
              this.cuePlaylist(ids, index, startSeconds);
              this.playVideo();
            }
            getPlaylist() { return this.ids; }
            getPlaylistIndex() { return this.index; }
            playVideo() {
              const errors = Number(sessionStorage.getItem('mixstream-fixture-restore-error'));
              if (this.time > 0 && errors > 0) {
                sessionStorage.setItem('mixstream-fixture-restore-error', String(errors - 1));
                this.element.dataset.resumeError = 'true';
                this.events.onError({ data: 5 });
                return;
              }
              if (document.hidden && blockNextHiddenPlay) {
                blockNextHiddenPlay = false;
                this.events.onAutoplayBlocked();
                return;
              }
              this.events.onStateChange({ data: 1 });
            }
            pauseVideo() { this.events.onStateChange({ data: 2 }); }
            setVolume() {}
            getCurrentTime() { return this.time; }
            getDuration() { return 300; }
            seekTo(seconds) { this.time = seconds; }
            destroy() {
              window.removeEventListener('mixstream-fixture-video-finished', this.finish);
              this.element.remove();
            }
          }}
        `,
      }))
      await page.goto('/')
      await expect(page.locator('.sync-status')).toHaveAttribute('data-status', authenticated ? 'synced' : 'local')
      return page
    }
    const desktop = await open(0)
    await desktop.getByRole('button', { name: 'Importuj z linku', exact: true }).click()
    const dialog = desktop.getByRole('dialog')
    await dialog.getByRole('textbox').fill('https://www.youtube.com/playlist?list=PL_test_playlist')
    await dialog.getByRole('button', { name: 'Importuj', exact: true }).click()
    await expect(dialog.getByRole('status')).toContainText('Dodano: 2')
    await dialog.getByRole('button', { name: 'Zamknij', exact: true }).last().click()
    await desktop.locator('main').getByRole('button', { name: 'Importuj', exact: true }).click()
    await dialog.getByRole('textbox').fill(rows[0].permalink_url)
    await dialog.getByRole('button', { name: 'Importuj', exact: true }).click()
    await expect(dialog.getByRole('status')).toContainText('Dodano: 1')
    await dialog.getByRole('button', { name: 'Zamknij', exact: true }).last().click()
    await expect(desktop.locator('.track-row strong')).toHaveText(['Video A','Video B','Test 001'])
    await desktop.getByLabel('Opcje playlisty').click()
    await desktop.getByRole('button', { name: 'Edytuj playlistę' }).click()
    await dialog.getByLabel('Okładka z zaimportowanej playlisty').selectOption('https://www.youtube.com/playlist?list=PL_test_playlist')
    await expect(dialog.locator('.cover-preview img')).toHaveAttribute('src', youtubeCover)
    await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click()
    await expect(desktop.locator('.playlist-cover img')).toHaveAttribute('src', youtubeCover)
    await desktop.getByRole('button', { name: 'Video A Producer', exact: true }).click()
    const pause = desktop.getByRole('button', { name: 'Wstrzymaj', exact: true })
    await expect(pause).toBeVisible()
    await desktop.getByRole('slider', { name: 'Pozycja odtwarzania' }).fill('107')
    await switchTab(desktop, true)
    await expect(pause).toBeVisible()
    await switchTab(desktop, false)
    await expect(pause).toBeVisible()
    await expect(desktop.locator('.timeline time').first()).toHaveText('1:47')
    await pause.click()
    await expect(pause).toBeHidden()
    await switchTab(desktop, true)
    await switchTab(desktop, false)
    await expect(pause).toBeHidden()
    await expect(desktop.getByText('Zsynchronizowano', { exact: true })).toBeVisible()
    await desktop.evaluate(() => sessionStorage.setItem('mixstream-fixture-restore-error', '1'))
    await desktop.reload()
    const frame = desktop.locator('.source-frame.youtube iframe')
    const controls = desktop.getByRole('contentinfo')
    const play = controls.getByRole('button', { name: 'Odtwórz', exact: true })
    await expect(frame).toHaveAttribute('data-loads', '1')
    await expect(desktop.locator('.timeline time').first()).toHaveText('1:47')
    await play.click()
    await expect(frame).toHaveAttribute('data-resume-error', 'true')
    await expect(pause).toBeVisible()
    await expect(desktop.locator('.player-song strong')).toHaveText('Video A')
    await expect(desktop.locator('.timeline time').first()).toHaveText('1:47')
    await expect(desktop.getByText('Utwór jest niedostępny w odtwarzaczu źródłowym.')).toHaveCount(0)

    await pause.click()
    await desktop.evaluate(() => sessionStorage.setItem('mixstream-fixture-restore-error', '2'))
    await desktop.reload()
    await expect(frame).toHaveAttribute('data-loads', '1')
    await play.click()
    const resume = controls.getByRole('button', { name: 'Wznów odtwarzanie', exact: true })
    await expect(resume).toBeVisible()
    await expect(desktop.locator('.player-song strong')).toHaveText('Video A')
    await expect(desktop.locator('.timeline time').first()).toHaveText('1:47')
    await resume.click()
    await expect(pause).toBeVisible()

    const nativeLoads = await frame.getAttribute('data-loads')
    await switchTab(desktop, true)
    await desktop.evaluate(() => window.dispatchEvent(new Event('mixstream-fixture-video-finished')))
    await expect(desktop.locator('.player-song strong')).toHaveText('Video B')
    await expect(pause).toBeVisible()
    await expect(frame).toHaveAttribute('data-loads', nativeLoads!)
    await switchTab(desktop, false)
    await desktop.locator('.sidebar-library').getByRole('button', { name: 'Moja playlista', exact: true }).click()
    await desktop.getByRole('main').getByRole('button', { name: 'Video A Producer', exact: true }).click()
    await desktop.getByRole('button', { name: 'Kolejka odtwarzania', exact: true }).click()
    const queue = desktop.getByRole('region', { name: 'Kolejka odtwarzania' })
    const sound = queue.locator('.queue-row').filter({ hasText: 'Test 001' })
    await sound.getByLabel('Opcje w kolejce').click()
    await sound.getByRole('button', { name: 'Odtwórz jako następny' }).click()
    await desktop.getByRole('button', { name: 'Następny utwór', exact: true }).click()
    await expect(queue.locator('.current strong')).toHaveText('Test 001')
    await expect(desktop.locator('.source-frame.soundcloud iframe')).toBeVisible()
    await desktop.getByRole('slider', { name: 'Pozycja odtwarzania' }).fill('157')
    await expect(desktop.getByText('Zsynchronizowano', { exact: true })).toBeVisible()
    const mobile = await open(1)
    await mobile.getByRole('button', { name: 'Kolejka odtwarzania', exact: true }).click()
    const synced = mobile.getByRole('region', { name: 'Kolejka odtwarzania' })
    await expect(synced.locator('.queue-row strong')).toHaveText(['Video A', 'Video B', 'Video A', 'Test 001', 'Video B'])
    await expect(mobile.locator('.timeline time').first()).toHaveText('2:37')
    const mobilePause = mobile.getByRole('button', { name: 'Wstrzymaj', exact: true })
    await mobile.getByRole('contentinfo').getByRole('button', { name: 'Odtwórz', exact: true }).click()
    await expect(mobilePause).toBeVisible()
    await expect.poll(() => mobile.evaluate(() => navigator.mediaSession.playbackState)).toBe('playing')
    const preparedYouTube = mobile.locator('.source-frame.youtube iframe')
    await expect(preparedYouTube).toHaveAttribute('data-loads', '1')
    await expect(preparedYouTube).toBeHidden()
    await preparedYouTube.evaluate(element => element.setAttribute('data-fixture-prepared', 'true'))
    const finishSound = () => mobile.evaluate(() => window.dispatchEvent(new Event('mixstream-fixture-sound-finished')))
    await switchTab(mobile, true)
    await finishSound()
    await expect(synced.locator('.current strong')).toHaveText('Video B')
    await expect(mobile.locator('.source-frame.youtube')).toBeVisible()
    await expect(mobilePause).toBeVisible()
    await expect.poll(() => mobile.evaluate(() => navigator.mediaSession.playbackState)).toBe('none')
    await expect(preparedYouTube).toHaveAttribute('data-fixture-prepared', 'true')
    await expect(preparedYouTube).toHaveAttribute('data-loads', '1')

    await mobile.getByRole('button', { name: 'Poprzedni utwór', exact: true }).click()
    await expect(synced.locator('.current strong')).toHaveText('Test 001')
    await expect(mobilePause).toBeVisible()
    await mobile.evaluate(() => window.dispatchEvent(new Event('mixstream-fixture-block-autoplay')))
    await finishSound()
    await expect(synced.locator('.current strong')).toHaveText('Video B')
    await expect(mobile.locator('.now-card').getByRole('button', { name: 'Wznów odtwarzanie', exact: true })).toBeVisible()
    await switchTab(mobile, false)
    await expect(mobilePause).toBeVisible()

    await synced.getByRole('button', { name: 'Zamknij kolejkę' }).tap()
    await mobile.getByRole('button', { name: 'Biblioteka', exact: true }).tap()
    await mobile.getByRole('button', { name: 'Moja playlista 3 utwory' }).tap()
    await expect(mobile.locator('.playlist-cover img')).toHaveAttribute('src', youtubeCover)
    const trackA = mobile.getByRole('button', { name: 'Video A Producer', exact: true })
    const failLoads = (count: number) => mobile.evaluate(detail =>
      window.dispatchEvent(new CustomEvent('mixstream-fixture-fail-load', { detail })), count)
    await preparedYouTube.evaluate(element => element.setAttribute('data-before-reconnect', 'true'))
    await failLoads(1)
    await trackA.tap()
    await expect(preparedYouTube).not.toHaveAttribute('data-before-reconnect', 'true')
    await expect(mobilePause).toBeVisible()
    await expect(mobile.locator('.player-song strong')).toHaveText('Video A')
    await expect(preparedYouTube).toHaveAttribute('allow', /autoplay/)
    await failLoads(2)
    await trackA.tap()
    await expect(mobile.getByRole('heading', { name: 'Moja playlista', exact: true })).toBeVisible()
    await expect(mobile.locator('.player-song strong')).toHaveText('Video A')
    await mobile.locator('.now-card').getByRole('button', { name: 'Spróbuj ponownie', exact: true }).tap()
    await expect(mobilePause).toBeVisible()
    await expect(mobile.locator('.player-song strong')).toHaveText('Video A')

    await mobile.getByLabel('Opcje playlisty').tap()
    await mobile.getByRole('button', { name: 'Edytuj playlistę' }).tap()
    const coverDialog = mobile.getByRole('dialog', { name: 'Edytuj playlistę' })
    const png = await mobile.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 32
      const context = canvas.getContext('2d')!
      context.fillStyle = '#ff9166'
      context.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/png').split(',')[1]
    })
    await coverDialog.getByLabel('Wgraj własną okładkę').setInputFiles({
      name: 'okladka.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
    })
    const preview = coverDialog.locator('.cover-preview img')
    await expect(preview).toHaveAttribute('src', /^data:image\/webp;base64,/)
    const uploaded = (await preview.getAttribute('src'))!
    await coverDialog.getByRole('button', { name: 'Zapisz', exact: true }).tap()
    await expect(mobile.locator('.playlist-cover img')).toHaveAttribute('src', uploaded)
    await expect(mobile.locator('.sync-status')).toHaveAttribute('data-status', 'synced')
    await desktop.reload()
    await expect(desktop.locator('.sync-status')).toHaveAttribute('data-status', 'synced')
    await desktop.locator('.sidebar-library').getByRole('button', { name: 'Moja playlista', exact: true }).click()
    await expect(desktop.locator('.playlist-cover img')).toHaveAttribute('src', uploaded)
    await desktop.locator('main').getByRole('button', { name: 'Importuj', exact: true }).click()
    await dialog.getByRole('textbox').fill(singleSong.song.url)
    await dialog.getByRole('button', { name: 'Importuj', exact: true }).click()
    await expect(dialog.getByRole('status')).toContainText('Dodano: 1')
    await dialog.getByRole('button', { name: 'Zamknij', exact: true }).last().click()
    await expect(desktop.locator('.track-row strong')).toHaveText(['Video A','Video B','Test 001','Video C'])
    const guest = await open(2, false)
    const guestCatalog = guest.getByRole('navigation').getByRole('button', { name: 'Publiczne playlisty', exact: true })
    await guestCatalog.tap()
    await expect(guest.getByText('Nie ma jeszcze publicznych playlist.')).toBeVisible()

    await desktop.getByRole('button', { name: 'Ustaw jako publiczną' }).click()
    await desktop.getByRole('dialog', { name: 'Opublikować playlistę?' }).getByRole('button', { name: 'Opublikuj' }).click()
    await expect(desktop.locator('.sync-status')).toHaveAttribute('data-status', 'synced')
    await guest.reload()
    await guest.getByRole('button', { name: 'Moja playlista 4 utwory' }).tap()
    await expect(guest.getByRole('heading', { name: 'Moja playlista', exact: true })).toBeVisible()
    await expect(guest.getByRole('button', { name: 'Importuj', exact: true })).toHaveCount(0)
    await expect(guest.getByRole('button', { name: 'Ustaw jako prywatną' })).toHaveCount(0)
    await guest.getByRole('main').getByRole('button', { name: 'Odtwórz', exact: true }).tap()
    await expect(guest.getByRole('button', { name: 'Wstrzymaj', exact: true })).toBeVisible()
    await expect(guest.locator('.player-song strong')).toHaveText('Video A')
    await guest.getByRole('button', { name: 'Test 001 Test Artist', exact: true }).tap()
    await expect(guest.locator('.source-frame.soundcloud iframe')).toBeVisible()
    await expect(guest.locator('.player-song strong')).toHaveText('Test 001')

    await desktop.getByRole('button', { name: 'Ustaw jako prywatną' }).click()
    await expect(desktop.locator('.sync-status')).toHaveAttribute('data-status', 'synced')
    await guest.reload()
    await expect(guest.getByText('Ta playlista publiczna jest niedostępna.')).toBeVisible()
    await guestCatalog.tap()
    await expect(guest.getByText('Nie ma jeszcze publicznych playlist.')).toBeVisible()
  } finally { await Promise.all(windows.map(window => window.close())) }
})

test('previews Spotify matches independently and imports only confirmed tracks in playlist order', async ({ page }) => {
  const account = 'de03e235-a33f-47b6-aed3-f2995fcbd493'
  const playlist = { id: 'list-1', name: 'Playlista odtwarzana', tracks: rows.slice(0, 3).map(row => ({
    id: 'track-' + row.id, song: { source: 'soundcloud', id: 'soundcloud:tracks:' + row.id, url: row.permalink_url },
  })) }
  const match = (id: string, title: string) => ({
    song: { source: 'youtube', id, url: 'https://www.youtube.com/watch?v=' + id },
    metadata: { title, artist: 'Kanał testowy', duration: 123, status: 'ok' },
  })
  const first = match('0123456789a', 'Pierwsze nagranie')
  const second = match('0123456789b', 'Drugie nagranie')
  const wrong = match('0123456789c', 'Wersja koncertowa')
  let saved: { version: number; state: unknown } = { version: 1, state: { playlists: [playlist] } }
  await page.setViewportSize({ width: 390, height: 844 })
  await fakeSource(page, false, 3)
  await page.addInitScript(id => localStorage.setItem('sb-mixstream-test-auth-token', JSON.stringify({
    access_token: 'fixture', refresh_token: 'fixture-refresh', token_type: 'bearer',
    expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600,
    user: { id, email: 'test@example.invalid', aud: 'authenticated' },
  })), account)
  await page.route('https://mixstream-test.supabase.co/**', async route => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }
    const request = route.request()
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    const send = (json: unknown) => route.fulfill({ status: 200, json, headers })
    switch (new URL(request.url()).pathname) {
      case '/functions/v1/music': {
        const body = request.postDataJSON()
        if (body.action === 'capabilities') { await send({ youtube: true, sound: false }); break }
        if (body.action === 'spotifyTrack') { await send({ title: 'Pierwszy utwór' }); break }
        if (body.action === 'searchYouTube') {
          await send({ items: body.query.includes('Drugi') ? [wrong, second] : [wrong, first] })
          break
        }
        if (body.action === 'youtubeVideos') { await send({ items: [first, second, wrong] }); break }
        await route.abort()
        break
      }
      case '/rest/v1/music_state': await send([saved]); break
      case '/rest/v1/rpc/save_music_state': {
        saved = { version: saved.version + 1, state: request.postDataJSON().snapshot }
        await send(saved.version)
        break
      }
      case '/rest/v1/listening_preferences': await send([]); break
      default: await route.abort()
    }
  })
  await page.route('https://www.youtube-nocookie.com/embed/**', route =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<button onclick="this.textContent=\'Odtwarzam podgląd\'">Odtwórz podgląd</button>' }))

  await page.goto('/')
  await page.getByRole('button', { name: /^Playlista odtwarzana/ }).first().click()
  await page.locator('.track-row').first().getByRole('button', { name: /Test 001/ }).click()
  const pause = page.locator('footer').locator('[aria-label="Wstrzymaj"]')
  await expect(pause).toBeVisible()
  await page.locator('main').getByRole('button', { name: 'Importuj', exact: true }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl?si=test')
  await page.getByRole('dialog').getByRole('button', { name: 'Importuj', exact: true }).click()
  const review = page.getByRole('dialog', { name: 'Importuj ze Spotify' })
  await review.getByRole('button', { name: 'Znajdź wersje na YouTube' }).click()
  await expect(review.getByRole('button', { name: 'Dodaj wybrane (0)' })).toBeDisabled()
  await review.getByRole('button', { name: 'Odsłuchaj Pierwsze nagranie' }).click()
  await expect(review.locator('iframe')).toHaveAttribute('src', /[?&]origin=http%3A%2F%2Flocalhost%3A4173/)
  const preview = review.frameLocator('iframe')
  await preview.getByRole('button', { name: 'Odtwórz podgląd' }).click()
  await expect(preview.getByRole('button', { name: 'Odtwarzam podgląd' })).toBeVisible()
  await expect(pause).toBeVisible()
  await expect(page.locator('.queue-peek')).toContainText('Test 002')
  await page.evaluate(() => window.dispatchEvent(new Event('mixstream-fixture-sound-finished')))
  await expect(page.locator('footer')).toContainText('Test 002')
  await expect(pause).toBeVisible()
  await review.getByRole('button', { name: 'Anuluj', exact: true }).click()
  await expect(review).toHaveCount(0)
  await expect(page.locator('.track-row strong')).toHaveText(['Test 001', 'Test 002', 'Test 003'])

  await page.locator('main').getByRole('button', { name: 'Importuj', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Importuj ze Spotify', exact: true }).click()
  await review.getByLabel('Playlista z eksportu danych Spotify').setInputFiles({
    name: 'Playlist1.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ playlists: [{ name: 'Playlista Spotify', items: [
      { track: { trackName: 'Pierwszy utwór', artistName: 'Wykonawca' } },
      null, { track: null },
      { track: { trackName: 'Drugi utwór', artistName: 'Wykonawca' } },
    ] }] })),
  })
  await review.getByRole('button', { name: 'Przejdź do wyboru utworów' }).click()
  await review.getByRole('button', { name: 'Odsłuchaj Wersja koncertowa' }).click()
  await expect(review.locator('iframe')).toHaveCount(1)
  await review.getByRole('button', { name: 'Następny utwór do dopasowania' }).click()
  await expect(review.locator('iframe')).toHaveCount(0)
  await review.getByRole('button', { name: 'Wybierz Drugie nagranie' }).click()
  await review.getByRole('button', { name: 'Poprzedni utwór do dopasowania' }).click()
  await review.getByRole('button', { name: 'Wybierz Pierwsze nagranie' }).click()
  await expect(page.locator('.track-row')).toHaveCount(3)
  await review.getByRole('button', { name: 'Dodaj wybrane (2)' }).click()
  await expect(review.getByRole('status')).toContainText('Dodano utwory · 2')
  await review.getByRole('button', { name: 'Gotowe' }).click()
  await expect(page.locator('.track-row strong')).toHaveText(['Test 001', 'Test 002', 'Test 003', 'Pierwsze nagranie', 'Drugie nagranie'])
  await expect(page.locator('.queue-peek .queue-track strong')).toHaveText(['Test 003'])
  await expect(pause).toBeVisible()
})

test('counts queued and shuffled SoundCloud tracks and presents the synchronized listens in Wrapped', async ({ page }) => {
  const account = 'de03e235-a33f-47b6-aed3-f2995fcbd493'
  const generation = '6b9b8cb9-aeb3-4f66-990e-65af17e592cc'
  const playlist = { id: 'list-1', name: 'Mix testowy', cover: '', description: '', tracks: rows.slice(0, 3).map(row => ({
    id: 'track-' + row.id, song: { source: 'soundcloud', id: 'soundcloud:tracks:' + row.id, url: row.permalink_url },
  })) }
  let saved: { version: number; state: unknown } = { version: 1, state: { playlists: [playlist] } }
  const history = new Map<string, { event_id: string; kind: string; track_url: string; playlist_id: string; heard_ms: number; shuffled: boolean }>()
  let enabled = false
  let consentTimestamp: string | null = null
  let watchClock = Date.parse('2026-12-14T17:00:00Z')
  const prefs = () => ({ enabled, generation, reminders: true, time_zone: 'Europe/Warsaw', recording_since: consentTimestamp })
  await fakeSource(page)
  await page.addInitScript(id => {
    const realDate = Date.now
    let simulatedTime = Date.parse('2026-12-14T17:00:00Z')
    Date.now = () => simulatedTime
    window.addEventListener('mixstream-advance-clock', event => { simulatedTime = (event as CustomEvent<number>).detail })
    localStorage.setItem('sb-mixstream-test-auth-token', JSON.stringify({
      access_token: 'fixture', refresh_token: 'fixture-refresh', token_type: 'bearer',
      expires_at: Math.floor(realDate() / 1000) + 3600, expires_in: 3600,
      user: { id, email: 'test@example.invalid', aud: 'authenticated' },
    }))
  }, account)
  await page.route('https://mixstream-test.supabase.co/**', async route => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }
    const request = route.request()
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    const send = (json: unknown) => route.fulfill({ status: 200, json, headers })
    switch (new URL(request.url()).pathname) {
      case '/functions/v1/music': await send({ youtube: false, sound: false }); break
      case '/rest/v1/music_state': await send([saved]); break
      case '/rest/v1/rpc/save_music_state': {
        const body = request.postDataJSON()
        saved = { version: saved.version + 1, state: body.snapshot }
        await send(saved.version)
        break
      }
      case '/rest/v1/listening_preferences': await send(enabled ? [prefs()] : []); break
      case '/rest/v1/rpc/save_listening_preferences': {
        enabled = request.postDataJSON().collect
        consentTimestamp = new Date(watchClock).toISOString()
        await send(prefs())
        break
      }
      case '/rest/v1/rpc/record_listening_events': {
        const body = request.postDataJSON()
        expect(body.expected_generation).toBe(generation)
        for (const event of body.batch) history.set(event.event_id, event)
        await send(true)
        break
      }
      case '/rest/v1/listening_events': await send([...history.values()]); break
      default: await route.abort()
    }
  })
  const advance = (delta: number, position: number) => {
    watchClock += delta
    return page.evaluate(({ at, position }) => {
      window.dispatchEvent(new CustomEvent('mixstream-advance-clock', { detail: at }))
      window.dispatchEvent(new CustomEvent('mixstream-fixture-sound-progress', { detail: position }))
    }, { at: watchClock, position })
  }
  await page.goto('/')
  await page.getByRole('button', { name: 'Ustawienia', exact: true }).click()
  const consent = page.getByRole('checkbox', { name: 'Zapisuj historię i statystyki słuchania' })
  await expect(consent).not.toBeChecked()
  await consent.click()
  await expect(consent).toBeChecked()
  await page.getByRole('button', { name: 'Mix testowy', exact: true }).click()
  await page.locator('.track-row').first().getByRole('button', { name: /Test 001/ }).click()
  await expect(page.getByRole('button', { name: 'Wstrzymaj', exact: true })).toBeVisible()
  await advance(11000, 11000)
  await page.evaluate(() => window.dispatchEvent(new Event('mixstream-fixture-sound-finished')))
  await expect(page.locator('.now-meta')).toContainText('Test 002')
  await expect(page.getByRole('button', { name: 'Wstrzymaj', exact: true })).toBeVisible()
  await advance(11000, 11000)
  await page.locator('main').getByRole('button', { name: 'Losowo', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Wstrzymaj', exact: true })).toBeVisible()
  await advance(11000, 11000)
  await page.getByRole('button', { name: 'Statystyki', exact: true }).click()
  await expect.poll(() => [...history.values()].filter(item => item.kind === 'progress').length).toBe(3)
  await expect(page.getByRole('heading', { name: 'Historia słuchania' })).toBeVisible()
  expect([...history.values()].filter(item => item.kind === 'progress')).toEqual(expect.arrayContaining([
    expect.objectContaining({ playlist_id: 'list-1', track_url: rows[0].permalink_url, heard_ms: 11000, shuffled: false }),
    expect.objectContaining({ playlist_id: 'list-1', track_url: rows[1].permalink_url, heard_ms: 11000, shuffled: false }),
    expect.objectContaining({ playlist_id: 'list-1', heard_ms: 11000, shuffled: true }),
  ]))
  const before = history.size
  await expect(page.getByRole('button', { name: 'Zobacz demonstrację' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Odkryj swój Wrapped', exact: true }).click()
  const story = page.getByRole('dialog')
  await expect(story.getByText('Podgląd na żywo')).toBeVisible()
  await expect(story.getByRole('button', { name: 'Trwa odtwarzanie utworu z kolejki' })).toBeDisabled()
  await story.getByRole('button', { name: 'Następna plansza' }).click()
  await expect(story.getByRole('heading', { name: '33 s' })).toBeVisible()
  await story.getByRole('button', { name: 'Udostępnij', exact: true }).click()
  await expect(story.getByRole('img', { name: 'Podgląd karty do udostępnienia' })).toBeVisible()
  await expect(story.getByRole('link', { name: 'PNG' })).toHaveAttribute('download', 'MixStream-Wrapped-2026.png')
  expect(history.size).toBe(before)
})

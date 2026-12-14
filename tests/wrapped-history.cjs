function wrappedHistory(year = new Date().getUTCFullYear()) {
  const started = Date.UTC(year, 0, 1, 12)
  const trackId = 'soundcloud:tracks:99'
  return {
    preferences: {
      enabled: true,
      reminders: true,
      generation: 'c3e429fc-8f91-45ec-8d76-40d78c89f1a7',
      time_zone: 'UTC',
      recording_since: new Date(started).toISOString(),
    },
    events: [{
      event_id: '9893fca9-a8d1-463b-b75f-cb8ef48a5fc6',
      play_id: 'cb134b63-f9e2-49f6-818a-6c9023335875',
      session_id: '031d5c34-b9da-4aeb-9315-0d2f4471bb65',
      device: 'web', source: 'soundcloud', kind: 'progress', track_id: trackId,
      track_url: 'https://soundcloud.com/mixstream-test/wrapped-track', playlist_id: null, shuffled: false,
      started_at: new Date(started).toISOString(), ended_at: new Date(started + 45000).toISOString(),
      media_start_ms: 0, media_end_ms: 45000, duration_ms: 180000, heard_ms: 45000,
    }],
    trackKey: 'soundcloud:' + trackId,
    metadata: { title: 'Wrapped test track', artist: 'Wrap Test Artist', genre: 'Techno', duration: 180, status: 'ok' },
  }
}

module.exports = { wrappedHistory }

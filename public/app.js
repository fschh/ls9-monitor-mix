const params = new URLSearchParams(location.search);
const slug = params.get('mix');
const statusEl = document.getElementById('status');
const titleEl = document.getElementById('title');
const stripsEl = document.getElementById('strips');
const clockEl = document.getElementById('clock');
const announcementEl = document.getElementById('announcement');
const resetBtn = document.getElementById('reset-btn');

if (!slug) {
  document.body.innerHTML = '<p style="padding:20px">No mix specified. Back to <a href="/">the list</a>.</p>';
  throw new Error('no slug');
}

// Clock, so musicians can keep an eye on the time without pulling out their phone.
function updateClock() {
  clockEl.textContent = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
updateClock();
setInterval(updateClock, 1000);

// Prevents the screen from locking during use (re-requested if the
// browser releases it, e.g. after switching tabs).
let wakeLock = null;
async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    // Silently ignore (not critical, just a convenience)
  }
}
requestWakeLock();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') requestWakeLock();
});

let ws;
const strips = new Map(); // channelId -> { fillEl, handleEl, valueEl, muteBtn, value, muted }

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}?mix=${encodeURIComponent(slug)}`);

  ws.onopen = () => {
    statusEl.textContent = 'connected';
    statusEl.classList.add('connected');
  };
  ws.onclose = () => {
    statusEl.textContent = 'disconnected - reconnecting...';
    statusEl.classList.remove('connected');
    setTimeout(connect, 1500);
  };
  ws.onerror = () => ws.close();
  ws.onmessage = (evt) => {
    const msg = JSON.parse(evt.data);
    if (msg.type === 'reload') {
      location.reload();
      return;
    }
    if (msg.type === 'announcement') {
      setAnnouncement(msg.text);
      return;
    }
    const strip = strips.get(msg.channelId);
    if (!strip) return;
    if (msg.type === 'fader') setFaderVisual(strip, msg.value, false);
    if (msg.type === 'mute') setMuteVisual(strip, msg.muted, false);
  };
}

function setAnnouncement(text) {
  if (text && text.trim()) {
    announcementEl.textContent = text;
    announcementEl.hidden = false;
  } else {
    announcementEl.hidden = true;
  }
}

function send(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function setFaderVisual(strip, value, isLocal) {
  strip.value = value;
  const pct = value / 127;
  strip.fillEl.style.height = `${pct * 100}%`;
  strip.handleEl.style.bottom = `calc(${pct * 100}% - 11px)`;
  strip.valueEl.textContent = value;
}

function setMuteVisual(strip, muted, isLocal) {
  strip.muted = muted;
  strip.muteBtn.classList.toggle('muted', muted);
  strip.muteBtn.textContent = muted ? 'MUTED' : 'ON';
}

function buildFaderDrag(track, channelId) {
  const strip = strips.get(channelId);
  let dragging = false;

  function valueFromEvent(evt) {
    const rect = track.getBoundingClientRect();
    const y = (evt.touches ? evt.touches[0].clientY : evt.clientY);
    const ratio = 1 - Math.max(0, Math.min(1, (y - rect.top) / rect.height));
    return Math.round(ratio * 127);
  }

  function onMove(evt) {
    if (!dragging) return;
    evt.preventDefault();
    const value = valueFromEvent(evt);
    setFaderVisual(strip, value, true);
    send({ type: 'fader', channelId, value });
  }
  function onEnd() {
    dragging = false;
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onEnd);
    window.removeEventListener('touchmove', onMove);
    window.removeEventListener('touchend', onEnd);
  }
  function onStart(evt) {
    dragging = true;
    onMove(evt);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd);
  }
  track.addEventListener('mousedown', onStart);
  track.addEventListener('touchstart', onStart, { passive: false });
}

async function init() {
  const res = await fetch(`/api/mixes/${encodeURIComponent(slug)}`);
  if (!res.ok) {
    document.body.innerHTML = '<p style="padding:20px">Mix not found.</p>';
    return;
  }
  const data = await res.json();
  titleEl.textContent = data.musicianName;

  data.channels.forEach((ch) => {
    const strip = document.createElement('div');
    strip.className = 'strip';
    strip.style.setProperty('--accent', ch.color || '#3d7ede');

    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = ch.label;

    const track = document.createElement('div');
    track.className = 'fader-track';
    const fill = document.createElement('div');
    fill.className = 'fader-fill';
    const handle = document.createElement('div');
    handle.className = 'fader-handle';
    track.appendChild(fill);
    track.appendChild(handle);

    const value = document.createElement('div');
    value.className = 'value';
    value.textContent = '0';

    strip.appendChild(label);
    strip.appendChild(track);
    strip.appendChild(value);

    let muteBtn = null;
    if (ch.hasMute) {
      muteBtn = document.createElement('button');
      muteBtn.className = 'mute-btn';
      muteBtn.textContent = 'ON';
      strip.appendChild(muteBtn);
    }

    stripsEl.appendChild(strip);

    strips.set(ch.id, { fillEl: fill, handleEl: handle, valueEl: value, muteBtn, value: 0, muted: false });
    setFaderVisual(strips.get(ch.id), 0, true);

    buildFaderDrag(track, ch.id);

    if (muteBtn) {
      muteBtn.addEventListener('click', () => {
        const strip2 = strips.get(ch.id);
        const muted = !strip2.muted;
        setMuteVisual(strip2, muted, true);
        send({ type: 'mute', channelId: ch.id, muted });
      });
    }
  });

  resetBtn.addEventListener('click', () => {
    if (!confirm('Reset all your faders to 50%?')) return;
    const DEFAULT_VALUE = 64;
    strips.forEach((strip, channelId) => {
      setFaderVisual(strip, DEFAULT_VALUE, true);
      if (strip.muted) {
        setMuteVisual(strip, false, true);
        send({ type: 'mute', channelId, muted: false });
      }
      send({ type: 'fader', channelId, value: DEFAULT_VALUE });
    });
  });

  connect();
}

init();

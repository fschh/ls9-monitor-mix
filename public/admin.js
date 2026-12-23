const midiPortInput = document.getElementById('midi-port');
const midiIntervalInput = document.getElementById('midi-interval');
const midiMidioxLogInput = document.getElementById('midi-midiox-log');
const midiListenPortInput = document.getElementById('midi-listen-port');
const mixesContainer = document.getElementById('mixes-container');
const mixTemplate = document.getElementById('mix-template');
const channelRowTemplate = document.getElementById('channel-row-template');
const saveStatus = document.getElementById('save-status');
const quickMixCountInput = document.getElementById('quick-mix-count');
const quickChannelCountInput = document.getElementById('quick-channel-count');

let channelIdCounter = 0;
function nextChannelId() {
  channelIdCounter += 1;
  return `ch${Date.now()}${channelIdCounter}`;
}

// Cyclic palette so auto-generated channels are already visually
// distinguishable, instead of all being the same color.
const DEFAULT_PALETTE = [
  '#e05252', '#e0954f', '#dbc94a', '#7fbf5f', '#4fbf9f',
  '#4f9fe0', '#6f7fe0', '#9f5fd0', '#d05fa0', '#8a8a8a',
];
function defaultColorFor(index) {
  return DEFAULT_PALETTE[(index - 1) % DEFAULT_PALETTE.length];
}

function addChannelRow(tbody, channel, indexForColor) {
  const row = channelRowTemplate.content.cloneNode(true);
  const tr = row.querySelector('tr');
  tr.dataset.id = channel && channel.id ? channel.id : nextChannelId();
  row.querySelector('.ch-color').value = (channel && channel.color) || defaultColorFor(indexForColor || 1);
  row.querySelector('.ch-visible').checked = channel ? channel.visible !== false : true;
  row.querySelector('.ch-label').value = channel ? channel.label : '';
  row.querySelector('.ch-channelNumber').value = channel ? channel.channelNumber : '';
  row.querySelector('.remove-channel-btn').addEventListener('click', () => tr.remove());
  tbody.appendChild(row);
}

function makeChannelScaffold(count) {
  const channels = [];
  for (let n = 1; n <= count; n++) {
    channels.push({ id: `ch${n}`, label: `Channel ${n}`, channelNumber: n, visible: true, color: defaultColorFor(n) });
  }
  return channels;
}

function addMixPanel(mix) {
  const node = mixTemplate.content.cloneNode(true);
  const panel = node.querySelector('.mix-panel');
  panel.dataset.slug = mix ? mix.slug : '';

  panel.querySelector('.mix-musicianName').value = mix ? mix.musicianName : '';
  panel.querySelector('.mix-slug').value = mix ? mix.slug : '';
  panel.querySelector('.mix-mixNumber').value = mix ? mix.mixNumber : '';
  panel.querySelector('.mix-busOverride').value = mix && mix.busOverride !== undefined ? mix.busOverride : '';

  const tbody = panel.querySelector('.channels-body');
  if (mix && mix.channels) {
    mix.channels.forEach((ch, i) => addChannelRow(tbody, ch, i + 1));
  }

  panel.querySelector('.add-channel-btn').addEventListener('click', () => {
    const count = tbody.querySelectorAll('tr').length;
    addChannelRow(tbody, null, count + 1);
  });
  panel.querySelector('.remove-mix-btn').addEventListener('click', () => {
    if (confirm('Delete this mix and all its channels?')) panel.remove();
  });

  mixesContainer.appendChild(node);
  return panel;
}

async function load() {
  const res = await fetch('/api/admin/config');
  const data = await res.json();
  midiPortInput.value = data.midi.outputPortName;
  midiIntervalInput.value = data.midi.minSendIntervalMs;
  midiMidioxLogInput.value = data.midi.midioxLogPath || '';
  midiListenPortInput.value = data.midi.consoleListenPortName || '';
  data.mixes.forEach(addMixPanel);
  renderLinksList(data.mixes);
}

function renderLinksList(mixes) {
  const container = document.getElementById('links-list');
  container.innerHTML = '';
  const base = `${location.protocol}//${location.host}`;
  mixes.forEach((mix) => {
    const url = `${base}/mix.html?mix=${encodeURIComponent(mix.slug)}`;
    const row = document.createElement('div');
    row.className = 'link-row';
    row.innerHTML = `
      <span class="link-name">${mix.musicianName || mix.slug}</span>
      <span class="link-url">${url}</span>
      <button type="button" class="secondary-btn copy-link-btn">Copy</button>
    `;
    row.querySelector('.copy-link-btn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(url);
        row.querySelector('.copy-link-btn').textContent = 'Copied!';
        setTimeout(() => { row.querySelector('.copy-link-btn').textContent = 'Copy'; }, 1500);
      } catch {
        prompt('Copy manually:', url);
      }
    });
    container.appendChild(row);
  });
}

document.getElementById('add-mix-btn').addEventListener('click', () => {
  addMixPanel({ slug: '', musicianName: '', mixNumber: '', channels: makeChannelScaffold(Number(quickChannelCountInput.value) || 32) });
});

document.getElementById('quick-add-mixes-btn').addEventListener('click', () => {
  const target = Math.max(1, Math.min(16, Number(quickMixCountInput.value) || 1));
  const current = mixesContainer.querySelectorAll('.mix-panel').length;
  const channelCount = Number(quickChannelCountInput.value) || 32;
  for (let i = current + 1; i <= target; i++) {
    addMixPanel({
      slug: `musician-${i}`,
      musicianName: `Musician ${i}`,
      mixNumber: i,
      channels: makeChannelScaffold(channelCount),
    });
  }
});

document.getElementById('quick-add-channels-btn').addEventListener('click', () => {
  const target = Math.max(1, Math.min(64, Number(quickChannelCountInput.value) || 1));
  mixesContainer.querySelectorAll('.mix-panel').forEach((panel) => {
    const tbody = panel.querySelector('.channels-body');
    const existingNumbers = new Set(
      Array.from(tbody.querySelectorAll('.ch-channelNumber')).map((input) => Number(input.value))
    );
    for (let n = 1; n <= target; n++) {
      if (!existingNumbers.has(n)) {
        addChannelRow(tbody, { label: `Channel ${n}`, channelNumber: n, visible: true, color: defaultColorFor(n) }, n);
      }
    }
  });
});

function collectPayload() {
  const mixes = Array.from(mixesContainer.querySelectorAll('.mix-panel')).map((panel) => {
    const channels = Array.from(panel.querySelectorAll('.channels-body tr')).map((tr) => ({
      id: tr.dataset.id,
      color: tr.querySelector('.ch-color').value,
      visible: tr.querySelector('.ch-visible').checked,
      label: tr.querySelector('.ch-label').value.trim(),
      channelNumber: Number(tr.querySelector('.ch-channelNumber').value),
    }));

    const busOverrideRaw = panel.querySelector('.mix-busOverride').value.trim();

    return {
      slug: panel.querySelector('.mix-slug').value.trim(),
      musicianName: panel.querySelector('.mix-musicianName').value.trim(),
      mixNumber: Number(panel.querySelector('.mix-mixNumber').value),
      ...(busOverrideRaw !== '' ? { busOverride: Number(busOverrideRaw) } : {}),
      channels,
    };
  });

  return {
    midi: {
      outputPortName: midiPortInput.value.trim(),
      minSendIntervalMs: Number(midiIntervalInput.value),
      midioxLogPath: midiMidioxLogInput.value.trim(),
      consoleListenPortName: midiListenPortInput.value.trim(),
    },
    mixes,
  };
}

document.getElementById('save-btn').addEventListener('click', async () => {
  saveStatus.textContent = 'Saving...';
  saveStatus.className = '';

  const payload = collectPayload();
  try {
    const res = await fetch('/api/admin/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.ok) {
      saveStatus.textContent = 'Saved. Changes are applied immediately.';
      saveStatus.className = 'ok';
      renderLinksList(payload.mixes);
    } else {
      saveStatus.textContent = (data.errors || ['Unknown error.']).join('\n');
      saveStatus.className = 'error';
    }
  } catch (err) {
    saveStatus.textContent = `Network error: ${err.message}`;
    saveStatus.className = 'error';
  }
});

load();

document.getElementById('send-announcement-btn').addEventListener('click', async () => {
  const statusEl = document.getElementById('announcement-status');
  const text = document.getElementById('announcement-text').value;
  statusEl.textContent = 'Sending...';
  try {
    const res = await fetch('/api/admin/announcement', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    const data = await res.json();
    statusEl.textContent = data.ok ? 'Sent.' : 'Error.';
  } catch (err) {
    statusEl.textContent = `Network error: ${err.message}`;
  }
});

document.getElementById('export-btn').addEventListener('click', async () => {
  const res = await fetch('/api/admin/config');
  const data = await res.json();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ls9-config-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById('import-input').addEventListener('change', async (evt) => {
  const file = evt.target.files[0];
  const statusEl = document.getElementById('backup-status');
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!data.midi || !Array.isArray(data.mixes)) throw new Error('Unexpected format (missing midi/mixes).');

    const res = await fetch('/api/admin/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const result = await res.json();
    if (result.ok) {
      statusEl.textContent = 'Config imported. Reloading...';
      setTimeout(() => location.reload(), 800);
    } else {
      statusEl.textContent = (result.errors || ['Unknown error.']).join(' / ');
    }
  } catch (err) {
    statusEl.textContent = `Invalid file: ${err.message}`;
  } finally {
    evt.target.value = '';
  }
});

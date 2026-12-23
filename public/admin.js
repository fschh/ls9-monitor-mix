const midiPortInput = document.getElementById('midi-port');
const midiIntervalInput = document.getElementById('midi-interval');
const midiMidioxLogInput = document.getElementById('midi-midiox-log');
const midiListenPortInput = document.getElementById('midi-listen-port');
const mixesContainer = document.getElementById('mixes-container');
const channelsBody = document.getElementById('channels-body');
const mixTemplate = document.getElementById('mix-template');
const channelRowTemplate = document.getElementById('channel-row-template');
const saveStatus = document.getElementById('save-status');
const quickMixCountInput = document.getElementById('quick-mix-count');
const migrationWarning = document.getElementById('migration-warning');

const DEFAULT_PALETTE = [
  '#e05252', '#e0954f', '#dbc94a', '#7fbf5f', '#4fbf9f',
  '#4f9fe0', '#6f7fe0', '#9f5fd0', '#d05fa0', '#8a8a8a',
];
function defaultColorFor(index) {
  return DEFAULT_PALETTE[(index - 1) % DEFAULT_PALETTE.length];
}

function addChannelRow(channel, channelNumber) {
  const row = channelRowTemplate.content.cloneNode(true);
  const tr = row.querySelector('tr');
  tr.dataset.id = `ch${channelNumber}`;
  row.querySelector('.ch-color').value = channel.color || defaultColorFor(channelNumber);
  row.querySelector('.ch-visible').checked = channel.visible === true;
  row.querySelector('.ch-label').value = channel.label || `Channel ${channelNumber}`;
  row.querySelector('.ch-channel-number').textContent = channelNumber;
  channelsBody.appendChild(row);
}

function addMixPanel(mix) {
  const node = mixTemplate.content.cloneNode(true);
  const panel = node.querySelector('.mix-panel');
  panel.dataset.slug = mix ? mix.slug : '';

  panel.querySelector('.mix-musicianName').value = mix ? mix.musicianName : '';
  panel.querySelector('.mix-slug').value = mix ? mix.slug : '';
  panel.querySelector('.mix-mixNumber').value = mix ? mix.mixNumber : '';
  panel.querySelector('.mix-busOverride').value = mix && mix.busOverride !== undefined ? mix.busOverride : '';

  panel.querySelector('.remove-mix-btn').addEventListener('click', () => {
    if (confirm('Delete this mix?')) panel.remove();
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
  data.channels.forEach((channel) => addChannelRow(channel, channel.channelNumber));
  data.mixes.forEach(addMixPanel);
  if (data.migrationWarnings && data.migrationWarnings.length) {
    migrationWarning.textContent = `Legacy config needs review: ${data.migrationWarnings.join(' ')}`;
    migrationWarning.hidden = false;
  }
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
  addMixPanel({ slug: '', musicianName: '', mixNumber: '' });
});

document.getElementById('quick-add-mixes-btn').addEventListener('click', () => {
  const target = Math.max(1, Math.min(16, Number(quickMixCountInput.value) || 1));
  const current = mixesContainer.querySelectorAll('.mix-panel').length;
  for (let i = current + 1; i <= target; i++) {
    addMixPanel({
      slug: `musician-${i}`,
      musicianName: `Musician ${i}`,
      mixNumber: i,
    });
  }
});

function collectPayload() {
  const channels = Array.from(channelsBody.querySelectorAll('tr')).map((tr, index) => ({
    id: tr.dataset.id,
    color: tr.querySelector('.ch-color').value,
    visible: tr.querySelector('.ch-visible').checked,
    label: tr.querySelector('.ch-label').value.trim(),
    channelNumber: index + 1,
  }));

  const mixes = Array.from(mixesContainer.querySelectorAll('.mix-panel')).map((panel) => {
    const busOverrideRaw = panel.querySelector('.mix-busOverride').value.trim();

    return {
      slug: panel.querySelector('.mix-slug').value.trim(),
      musicianName: panel.querySelector('.mix-musicianName').value.trim(),
      mixNumber: Number(panel.querySelector('.mix-mixNumber').value),
      ...(busOverrideRaw !== '' ? { busOverride: Number(busOverrideRaw) } : {}),
    };
  });

  return {
    midi: {
      outputPortName: midiPortInput.value.trim(),
      minSendIntervalMs: Number(midiIntervalInput.value),
      midioxLogPath: midiMidioxLogInput.value.trim(),
      consoleListenPortName: midiListenPortInput.value.trim(),
    },
    channels,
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
      saveStatus.textContent = 'Saved. Open musician pages are reloading with the updated configuration.';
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
      const warnings = result.migrationWarnings || [];
      statusEl.textContent = warnings.length
        ? `Config imported with migration notes: ${warnings.join(' ')} Reloading...`
        : 'Config imported. Reloading...';
      setTimeout(() => location.reload(), warnings.length ? 3500 : 800);
    } else {
      statusEl.textContent = (result.errors || ['Unknown error.']).join(' / ');
    }
  } catch (err) {
    statusEl.textContent = `Invalid file: ${err.message}`;
  } finally {
    evt.target.value = '';
  }
});

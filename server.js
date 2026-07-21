const fs = require('fs');
const path = require('path');
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const easymidi = require('easymidi');
const { watchMidiOxLog } = require('./midiox-log-watcher');

const CONFIG_PATH = path.join(__dirname, 'config.json');

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

let config = loadConfig();
const DEBUG = process.env.LS9_DEBUG === '1';

// ---------------------------------------------------------------------------
// LS9 protocol (reverse-engineered by MIDI-OX capture, see README)
//
// Every level change is an 18-byte SysEx message:
//   F0 43 10 3E 12 01 00 [PARAM] 00 [BUS] 00 [CH] 00 00 00 [MSB] [LSB] F7
//
//   PARAM = 0x33 for a channel's main fader
//   PARAM = 0x43 for a channel's send level to a MIX bus
//   BUS   = 3 * mix_number + 2   (verified: MIX1->5, MIX5->17)
//   CH    = channel_number - 1 (0-based)
//   MSB/LSB = 14-bit level, but the console appears to use an effective
//             range of 0 to 1023 (10 bits) based on our captures
// ---------------------------------------------------------------------------

const SYSEX_HEADER = [0xF0, 0x43, 0x10, 0x3E, 0x12, 0x01, 0x00];
const PARAM_SEND_LEVEL = 0x43;
const MAX_LEVEL = 1023; // 0 to 1023, upper bound observed in captures

function busByteForMix(mix) {
  if (typeof mix.busOverride === 'number') return mix.busOverride & 0x7F;
  // Formula confirmed by MIDI-OX capture across all 16 MIX buses (linked
  // or not): BUS = 3 * mix_number + 2. This formula applies as-is even
  // to a bus that's part of a linked (stereo link) pair - a broader test
  // across all 16 buses confirmed this with no exceptions.
  return (3 * mix.mixNumber + 2) & 0x7F;
}

function buildSendLevelSysex(mix, channelNumber, value) {
  const bus = busByteForMix(mix);
  const ch = (channelNumber - 1) & 0x7F;
  const v = Math.max(0, Math.min(MAX_LEVEL, Math.round(value)));
  const msb = (v >> 7) & 0x7F;
  const lsb = v & 0x7F;
  return [
    ...SYSEX_HEADER,
    PARAM_SEND_LEVEL,
    0x00,
    bus,
    0x00,
    ch,
    0x00, 0x00, 0x00,
    msb, lsb,
    0xF7,
  ];
}

// ---------------------------------------------------------------------------
// MIDI setup (output only - we don't need to listen to the console)
// ---------------------------------------------------------------------------
function findPort(names, substring) {
  return names.find((n) => n.toLowerCase().includes(substring.toLowerCase()));
}

let midiOutPortName = null;

function connectMidi() {
  try {
    const outputs = easymidi.getOutputs();
    const outName = findPort(outputs, config.midi.outputPortName);
    if (!outName) {
      console.warn(
        `[MIDI] No output port matching "${config.midi.outputPortName}" found. ` +
        `Available outputs: ${outputs.join(', ') || '(none)'}. ` +
        `Run "npm run list-midi" to check. Fader moves will be logged but not sent.`
      );
    } else {
      midiOutPortName = outName;
      console.log(`[MIDI] Will send to output port: ${outName}`);
    }
  } catch (err) {
    console.warn(
      `[MIDI] Could not access the system MIDI backend (${err.message}). ` +
      `The web UI will still run; fader moves will be logged but not sent.`
    );
  }
}

// Throttle per (mix, channel) to avoid saturating the console's MIDI buffer.
const lastSentValueByKey = new Map(); // "slug:channelNumber" -> last value 0-1023 sent (deduplication)
const MIN_VALUE_DELTA = 8; // ignore changes smaller than this (on a 0-1023 scale)

// GLOBAL, serialized send queue: only one MIDI port open at a time for the
// whole server. Without this, two musicians moving a fader at the same
// time would trigger two parallel "new easymidi.Output(...)" calls on the
// same port, which Windows/WinMM refuses ("error creating Windows MM MIDI
// output port"). We also coalesce: if several values arrive for the same
// channel before it could be sent, only the latest one is kept.
const pendingByKey = new Map(); // key -> { mix, channelNumber, value }
const queuedKeys = [];
let sendLoopRunning = false;
const INTER_SEND_DELAY_MS = 15; // small margin to let Windows release the handle

function sendLevel(mix, channelNumber, value) {
  const sendKey = `${mix.slug}:${channelNumber}`;
  const prevSent = lastSentValueByKey.get(sendKey);
  const isEdge = value === 0 || value === MAX_LEVEL; // always let min/max through
  if (prevSent !== undefined && !isEdge && Math.abs(value - prevSent) < MIN_VALUE_DELTA) {
    return;
  }
  lastSentValueByKey.set(sendKey, value);
  enqueueSend(sendKey, mix, channelNumber, value);
}

function enqueueSend(sendKey, mix, channelNumber, value) {
  const alreadyQueued = pendingByKey.has(sendKey);
  pendingByKey.set(sendKey, { mix, channelNumber, value });
  if (!alreadyQueued) queuedKeys.push(sendKey);
  if (!sendLoopRunning) runSendLoop();
}

async function runSendLoop() {
  sendLoopRunning = true;
  const minInterval = config.midi.minSendIntervalMs || 40;
  while (queuedKeys.length > 0) {
    const key = queuedKeys.shift();
    const item = pendingByKey.get(key);
    pendingByKey.delete(key);
    if (!item) continue;

    await sendOne(item.mix, item.channelNumber, item.value);

    // Space out sends: both for the console (MIDI buffer) and to let
    // Windows properly release the handle before the next open.
    await new Promise((r) => setTimeout(r, Math.max(minInterval, INTER_SEND_DELAY_MS)));
  }
  sendLoopRunning = false;
}

const SEND_RETRY_COUNT = 2;
const SEND_RETRY_DELAY_MS = 20;

const REDUNDANT_SEND_COUNT = 3; // how many times to send the same value, guarding against silent network packet loss
const REDUNDANT_SEND_GAP_MS = 12; // small gap between duplicate sends

async function sendOne(mix, channelNumber, value, attempt = 0) {
  const bytes = buildSendLevelSysex(mix, channelNumber, value);
  const t0 = Date.now();
  if (DEBUG) console.log(`[DEBUG ${t0}] sending SysEx (attempt ${attempt + 1}): ${bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);
  if (!midiOutPortName) {
    console.log(`[MIDI] (no output port configured) would send the above`);
    return;
  }
  try {
    const out = new easymidi.Output(midiOutPortName);
    // Send the same value more than once, with a small gap. This isn't
    // about retrying on a JS-level error (see catch block below) - it's a
    // guard against the console's network transport silently dropping an
    // individual packet, which we have no way to detect or verify after
    // the fact (no reliable read-back from the console). Since these are
    // absolute values, sending duplicates is harmless.
    for (let i = 0; i < REDUNDANT_SEND_COUNT; i++) {
      out.send('sysex', bytes);
      if (i < REDUNDANT_SEND_COUNT - 1) {
        await new Promise((r) => setTimeout(r, REDUNDANT_SEND_GAP_MS));
      }
    }
    out.close();
    if (DEBUG) console.log(`[DEBUG ${Date.now()}] send OK, ${REDUNDANT_SEND_COUNT}x (${Date.now() - t0}ms)`);
  } catch (err) {
    console.warn(`[MIDI] send failed (attempt ${attempt + 1}/${SEND_RETRY_COUNT + 1}): ${err.message}`);
    if (attempt < SEND_RETRY_COUNT) {
      await new Promise((r) => setTimeout(r, SEND_RETRY_DELAY_MS));
      await sendOne(mix, channelNumber, value, attempt + 1);
    } else {
      console.warn(`[MIDI] giving up on this message after ${SEND_RETRY_COUNT + 1} attempts - channel ${channelNumber} on mix "${mix.slug}" may be out of sync with the app.`);
    }
  }
}

// In-memory state to emulate mute (we don't cut via a dedicated address,
// we simply bring the level down to 0 and restore the previous value on
// unmute).
const lastValueByChannel = new Map(); // "slug:channelId" -> value 0-1023

// ---------------------------------------------------------------------------
// Web server
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/mixes', (req, res) => {
  res.json(config.mixes.map((m) => ({ slug: m.slug, musicianName: m.musicianName })));
});

app.get('/api/mixes/:slug', (req, res) => {
  const mix = config.mixes.find((m) => m.slug === req.params.slug);
  if (!mix) return res.status(404).json({ error: 'Unknown mix' });
  res.json({
    slug: mix.slug,
    musicianName: mix.musicianName,
    channels: mix.channels
      .filter((c) => c.visible !== false)
      .map((c) => ({ id: c.id, label: c.label, color: c.color || '#3d7ede', hasMute: true })),
  });
});

// ---------------------------------------------------------------------------
// Admin - read/edit the config without touching the file by hand
// ---------------------------------------------------------------------------
app.get('/api/admin/config', (req, res) => {
  res.json({
    midi: {
      outputPortName: config.midi.outputPortName,
      minSendIntervalMs: config.midi.minSendIntervalMs,
      midioxLogPath: config.midi.midioxLogPath || '',
      consoleListenPortName: config.midi.consoleListenPortName || '',
    },
    mixes: config.mixes,
  });
});

function validateConfigPayload(payload) {
  const errors = [];
  if (!payload || typeof payload !== 'object') return ['Invalid request body.'];

  const midi = payload.midi || {};
  if (!midi.outputPortName || typeof midi.outputPortName !== 'string' || !midi.outputPortName.trim()) {
    errors.push('The output MIDI port name is required.');
  }
  const minSend = Number(midi.minSendIntervalMs);
  if (!Number.isFinite(minSend) || minSend < 0) {
    errors.push('minSendIntervalMs must be a number >= 0.');
  }

  const mixes = payload.mixes;
  if (!Array.isArray(mixes) || mixes.length === 0) {
    errors.push('At least one mix is required.');
    return errors;
  }

  const seenSlugs = new Set();
  for (const mix of mixes) {
    if (!mix.slug || typeof mix.slug !== 'string' || !/^[a-z0-9-]+$/.test(mix.slug)) {
      errors.push(`Invalid slug: "${mix.slug}" (lowercase letters, digits, hyphens only).`);
      continue;
    }
    if (seenSlugs.has(mix.slug)) {
      errors.push(`Duplicate slug: "${mix.slug}".`);
    }
    seenSlugs.add(mix.slug);

    if (!mix.musicianName || typeof mix.musicianName !== 'string' || !mix.musicianName.trim()) {
      errors.push(`Missing name for mix "${mix.slug}".`);
    }
    const mixNumber = Number(mix.mixNumber);
    if (!Number.isInteger(mixNumber) || mixNumber < 1) {
      errors.push(`Invalid mixNumber for "${mix.slug}" (must be an integer >= 1).`);
    }
    if (mix.busOverride !== undefined && mix.busOverride !== null && mix.busOverride !== '') {
      const bo = Number(mix.busOverride);
      if (!Number.isInteger(bo) || bo < 0 || bo > 127) {
        errors.push(`Invalid busOverride for "${mix.slug}" (0-127).`);
      }
    }

    if (!Array.isArray(mix.channels) || mix.channels.length === 0) {
      errors.push(`Mix "${mix.slug}" must have at least one channel.`);
      continue;
    }
    const seenChannelIds = new Set();
    for (const ch of mix.channels) {
      if (!ch.id || typeof ch.id !== 'string' || !ch.id.trim()) {
        errors.push(`Missing channel id in "${mix.slug}".`);
        continue;
      }
      if (seenChannelIds.has(ch.id)) {
        errors.push(`Duplicate channel id "${ch.id}" in "${mix.slug}".`);
      }
      seenChannelIds.add(ch.id);
      if (!ch.label || typeof ch.label !== 'string' || !ch.label.trim()) {
        errors.push(`Missing channel name (${ch.id}) in "${mix.slug}".`);
      }
      const channelNumber = Number(ch.channelNumber);
      if (!Number.isInteger(channelNumber) || channelNumber < 1) {
        errors.push(`Invalid channelNumber for channel "${ch.id}" in "${mix.slug}".`);
      }
    }
  }
  return errors;
}

app.post('/api/admin/config', (req, res) => {
  const errors = validateConfigPayload(req.body);
  if (errors.length > 0) {
    return res.status(400).json({ ok: false, errors });
  }

  const cleaned = {
    midi: {
      outputPortName: req.body.midi.outputPortName.trim(),
      minSendIntervalMs: Number(req.body.midi.minSendIntervalMs),
      ...(req.body.midi.midioxLogPath && req.body.midi.midioxLogPath.trim()
        ? { midioxLogPath: req.body.midi.midioxLogPath.trim() }
        : {}),
      ...(req.body.midi.consoleListenPortName && req.body.midi.consoleListenPortName.trim()
        ? { consoleListenPortName: req.body.midi.consoleListenPortName.trim() }
        : {}),
    },
    mixes: req.body.mixes.map((mix) => {
      const cleanMix = {
        slug: mix.slug.trim(),
        musicianName: mix.musicianName.trim(),
        mixNumber: Number(mix.mixNumber),
        channels: mix.channels.map((ch) => ({
          id: ch.id.trim(),
          label: ch.label.trim(),
          channelNumber: Number(ch.channelNumber),
          visible: ch.visible !== false,
          color: /^#[0-9a-fA-F]{6}$/.test(ch.color) ? ch.color : '#3d7ede',
        })),
      };
      if (mix.busOverride !== undefined && mix.busOverride !== null && mix.busOverride !== '') {
        cleanMix.busOverride = Number(mix.busOverride);
      }
      return cleanMix;
    }),
  };

  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cleaned, null, 2));
  } catch (err) {
    return res.status(500).json({ ok: false, errors: [`Could not write file: ${err.message}`] });
  }

  // Apply immediately, no server restart needed.
  config.midi.outputPortName = cleaned.midi.outputPortName;
  config.midi.minSendIntervalMs = cleaned.midi.minSendIntervalMs;
  config.midi.midioxLogPath = cleaned.midi.midioxLogPath;
  config.midi.consoleListenPortName = cleaned.midi.consoleListenPortName;
  config.mixes = cleaned.mixes;
  midiOutPortName = null; // force a reconnect on the next send, with the new port name
  connectMidi();
  startMidiOxWatcherIfConfigured();

  res.json({ ok: true });
});

app.post('/api/admin/announcement', (req, res) => {
  const text = (req.body && typeof req.body.text === 'string' ? req.body.text : '').slice(0, 200);
  currentAnnouncement = text;
  for (const slug of clientsBySlug.keys()) {
    broadcast(slug, { type: 'announcement', text: currentAnnouncement });
  }
  res.json({ ok: true });
});

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const clientsBySlug = new Map();

function broadcast(slug, payload, exceptWs) {
  const set = clientsBySlug.get(slug);
  if (!set) return;
  const data = JSON.stringify(payload);
  for (const ws of set) {
    if (ws !== exceptWs && ws.readyState === WebSocket.OPEN) ws.send(data);
  }
}

let currentAnnouncement = '';

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const slug = url.searchParams.get('mix');
  const mix = config.mixes.find((m) => m.slug === slug);
  if (!mix) {
    ws.close(1008, 'Unknown mix');
    return;
  }
  if (!clientsBySlug.has(slug)) clientsBySlug.set(slug, new Set());
  clientsBySlug.get(slug).add(ws);

  if (currentAnnouncement) {
    ws.send(JSON.stringify({ type: 'announcement', text: currentAnnouncement }));
  }

  ws.on('close', () => clientsBySlug.get(slug).delete(ws));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    const channel = mix.channels.find((c) => c.id === msg.channelId);
    if (!channel) return;
    const stateKey = `${slug}:${channel.id}`;

    if (msg.type === 'fader' && typeof msg.value === 'number') {
      // msg.value comes from the web slider as 0-127 (7 bits); rescale it
      // to 0-1023 (10 bits), the range actually used by the console.
      const value1023 = Math.round((msg.value / 127) * MAX_LEVEL);
      if (DEBUG) console.log(`[DEBUG] fader received: slug=${slug} channel=${channel.id} (channelNumber=${channel.channelNumber}) mixNumber=${mix.mixNumber} value7=${msg.value} -> value1023=${value1023}`);
      lastValueByChannel.set(stateKey, value1023);
      sendLevel(mix, channel.channelNumber, value1023);
      broadcast(slug, { type: 'fader', channelId: channel.id, value: msg.value }, ws);
    } else if (msg.type === 'mute' && typeof msg.muted === 'boolean') {
      if (msg.muted) {
        sendLevel(mix, channel.channelNumber, 0);
      } else {
        const restore = lastValueByChannel.get(stateKey) || 0;
        sendLevel(mix, channel.channelNumber, restore);
      }
      broadcast(slug, { type: 'mute', channelId: channel.id, muted: msg.muted }, ws);
    }
  });
});

// ---------------------------------------------------------------------------
// Listening to the console (optional): two possible methods to sync web
// pages when someone touches a fader/send directly on the console. We
// avoid retrying programmatic MIDI reception directly on the Yamaha
// driver's port, which turned out to be unreliable with this specific
// driver (see README):
//
//   A) "midioxLogPath"         : MIDI-OX logs to a text file, which we
//                                 re-read as it grows.
//   B) "consoleListenPortName"  : MIDI-OX routes (Pass SysEx) to a virtual
//                                 MIDI cable (e.g. loopMIDI), which we
//                                 listen to directly as a normal MIDI port
//                                 - more reactive, no growing file, but
//                                 LESS TESTED (verify in real conditions).
//
// If both are configured, B (more reactive) takes priority over A.
// ---------------------------------------------------------------------------
let stopMidiOxWatcher = null;
let consoleListenInput = null;
let busToMixLookup = new Map();

function rebuildBusLookup() {
  busToMixLookup = new Map();
  for (const mix of config.mixes) {
    busToMixLookup.set(busByteForMix(mix), mix);
  }
}

function handleIncomingSysexFrame(bytes) {
  // Expected format (send level): F0 43 10 3E 12 01 00 43 00 BUS 00 CH 00 00 00 MSB LSB F7
  if (bytes.length !== 18) return;
  if (bytes[0] !== 0xf0 || bytes[1] !== 0x43 || bytes[4] !== 0x12) return;
  if (bytes[5] !== 0x01 || bytes[6] !== 0x00 || bytes[7] !== 0x43) return; // PARAM = send level only for now

  const bus = bytes[9];
  const ch = bytes[11];
  const value1023 = bytes[15] * 128 + bytes[16];

  const mix = busToMixLookup.get(bus);
  if (!mix) return;
  const channel = mix.channels.find((c) => c.channelNumber - 1 === ch);
  if (!channel) return;

  const stateKey = `${mix.slug}:${channel.id}`;
  lastValueByChannel.set(stateKey, value1023);
  // Output-side deduplication: avoids sending a value back to the console
  // that we just received from it.
  lastSentValueByKey.set(`${mix.slug}:${channel.channelNumber}`, value1023);

  const value7 = Math.round((value1023 / MAX_LEVEL) * 127);
  if (DEBUG) console.log(`[DEBUG][console] received: mix=${mix.slug} ch=${channel.id} value1023=${value1023} -> value7=${value7}`);
  broadcast(mix.slug, { type: 'fader', channelId: channel.id, value: value7 });
}

function stopConsoleListening() {
  if (stopMidiOxWatcher) { stopMidiOxWatcher(); stopMidiOxWatcher = null; }
  if (consoleListenInput) {
    try { consoleListenInput.close(); } catch { /* ignore */ }
    consoleListenInput = null;
  }
}

function startMidiOxWatcherIfConfigured() {
  stopConsoleListening();
  rebuildBusLookup();

  const listenPortSubstring = config.midi.consoleListenPortName;
  if (listenPortSubstring) {
    console.warn(
      `[Console] WARNING: "consoleListenPortName" is configured, but a known ` +
      `conflict has been observed (opening a MIDI input port in this process can ` +
      `cause outgoing sends to fail afterwards). If sends to the console start ` +
      `failing after this message, clear this field and use "midioxLogPath" instead - see README.`
    );
    try {
      const inputs = easymidi.getInputs();
      const inName = findPort(inputs, listenPortSubstring);
      if (!inName) {
        console.warn(`[Console] Listen port "${listenPortSubstring}" not found among: ${inputs.join(', ') || '(none)'}`);
      } else {
        consoleListenInput = new easymidi.Input(inName);
        consoleListenInput.on('sysex', (msg) => handleIncomingSysexFrame(msg.bytes));
        console.log(`[Console] Listening directly on port: ${inName} (virtual cable)`);
        return;
      }
    } catch (err) {
      console.warn(`[Console] Could not listen on the virtual port (${err.message}). Falling back to the log file if configured.`);
    }
  }

  const logPath = config.midi.midioxLogPath;
  if (!logPath) return;
  console.log(`[Console] Watching MIDI-OX log file: ${logPath}`);
  stopMidiOxWatcher = watchMidiOxLog(logPath, handleIncomingSysexFrame);
}

connectMidi();
startMidiOxWatcherIfConfigured();

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`\nLS9 headphone mix server running:`);
  console.log(`  Local:   http://localhost:${PORT}`);
  console.log(`  Network: http://<this-PC-IP>:${PORT}  (reachable by musicians on the same network)`);
  console.log(`\nMusician pages:`);
  for (const mix of config.mixes) {
    console.log(`  http://<this-PC-IP>:${PORT}/mix.html?mix=${mix.slug}   (${mix.musicianName}, MIX${mix.mixNumber})`);
  }
  console.log(`\nCtrl+C to stop cleanly.`);
});

function shutdown() {
  console.log('\nShutting down...');
  // Clear the send queue so nothing lingers.
  queuedKeys.length = 0;
  pendingByKey.clear();
  wss.clients.forEach((ws) => ws.close());
  server.close(() => {
    console.log('Server stopped, ports released.');
    process.exit(0);
  });
  // Safety net if server.close() hangs (connections that don't close).
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

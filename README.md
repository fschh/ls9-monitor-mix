# LS9 Headphone Monitor Mixer

*[Lire en français](README.fr.md)*

A free, open-source, self-hosted web app that lets every musician control
their own personal headphone monitor mix from their phone or tablet — for
the Yamaha LS9 (tested on LS9-16 and LS9-32). The M7CL has a similar MIDI implementation and may work, but it is **untested**: SysEx captures from an M7CL are welcome (see Contributing).

Each musician opens a page on their own device and adjusts the send level
of every input channel into their dedicated MIX bus, plus mute — no app
install, no license fee, works over your existing local network.

> **Not affiliated with or endorsed by Yamaha Corporation.** "Yamaha" and
> "LS9" are trademarks of Yamaha Corporation, mentioned here only to
> describe compatibility. This is an independent, community project.

## Why this exists

The LS9's own **StageMix** app is free but limited to a single connected
device at a time — not great when several musicians each want their own
monitor mix simultaneously. Commercial alternatives like AirFader Server
solve that, but at a real cost. This project exists to provide a free,
open alternative for the specific "personal monitor mix" use case.

## Features

- One simple web page per musician — fader + mute per channel, works on
  any phone/tablet browser, no app to install
- Multiple musicians can be connected and mixing at the same time
- Web-based admin page: add/edit musicians and channels, no need to touch
  JSON by hand
  - Configure the shared 1-48 channel list once; names, colors, and channel
    visibility are the same for every musician
  - Quick-start scaffolding: pre-fills 6 musicians and 48 named channels
  - Per-channel color coding (accent bar + tinted fader) for quick visual
    identification
  - One-click "add missing mixes" helper
  - Export/import the whole configuration as a JSON file
  - Quick copy-to-clipboard links per musician
  - Broadcast a short announcement banner to every connected page in
    real time (shift changes, breaks, or just messing with the band)
- On-screen clock, so musicians don't need to reach for their phone's lock
  screen just to check the time
- Screen Wake Lock (keeps the phone screen on during use, where supported)
- "Reset my mix" button (brings all visible faders back to a safe default)
- No console-side MIDI configuration needed at all — addresses are computed
  directly from the mix/channel numbers (see [Protocol](#protocol) below)
- Double-click desktop launcher (Windows) — no command line needed once
  set up

## How it works

```
[Musician's phone/tablet]  <--WebSocket-->  [Node.js server]  --MIDI (SysEx)-->  [Yamaha Network-MIDI Driver]  --Ethernet-->  [LS9]
```

The server runs on the machine that already has the **Yamaha Network-MIDI
Driver** installed and connected to the console (the same driver used by
StudioManager/LS9 Editor). It translates fader/mute actions from the web
pages into MIDI SysEx messages sent directly to the console — no
Control Change Table or NRPN setup required on the console itself.

## Requirements

- A Yamaha LS9 (tested on LS9-16 and LS9-32) with the Network-MIDI Driver
  installed and connected
- A Windows PC on the same network as the console, with
  [Node.js](https://nodejs.org) installed (LTS version)
- **Important:** the Yamaha Network-MIDI Driver only exposes its MIDI port
  to **32-bit processes**. A 32-bit build of Node.js is required for this
  to work (see [Troubleshooting](#troubleshooting)).
- All musicians' devices on the same local network as that PC (a simple
  Wi-Fi router bridged to the console's network works fine)

## Installation

```bash
git clone <https://github.com/nicoampli/ls9-monitor-mix>
cd ls9-monitor-mixer
npm install
npm run list-midi     # confirms the LS9's MIDI output port is visible
```

Then either double-click `Start Server.bat` (Windows), or run:

```bash
node server.js
```

The server prints the URLs to use on startup:

```
Local:   http://localhost:8080
Network: http://<this-PC-IP>:8080
Musician pages:
  http://<this-PC-IP>:8080/mix.html?mix=musicien-1   (Musicien 1, MIX1)
  ...
```

Give each musician the URL for their page (or just
`http://<this-PC-IP>:8080/`, which lists every configured mix).

## Configuration

Open `http://localhost:8080/admin.html` (or from another device on the
network, `http://<this-PC-IP>:8080/admin.html`). The shipped config already has 6 musicians and channels 1-32 visible by
default (channels 33-48 are available but hidden). Older per-mix channel
settings are combined on load; if their channel settings differ, the admin
page shows a migration note before you save the shared list.

1. Adjust each musician's name, URL slug, and MIX bus number
2. In **Shared channels**, rename the channels (`Channel 5` → `Kick drum`)
   and uncheck **Show** for channels that should not appear on any page
3. Hit **Save** — names and channel selection apply to every mix, and open
   musician pages reload automatically

Use **quick settings** at the top to add missing mixes. Pick a color per
channel if you like. See [`README.fr.md`](README.fr.md) or the inline
`config.json` fields for the full reference if you'd rather edit the file
directly.

## Known limitations

- No live sync *from* the physical console back to the web pages - see the
  note below, this hasn't worked reliably in testing so far.
- The web slider is 0–127, internally rescaled to 0–1023 (the real range
  observed on the console) — no precise dB readout.
- No authentication — anyone on the local network with the link can touch
  that mix. Fine for a trusted studio/stage network, not meant for
  anything more exposed.
- Pan is not implemented. If your send pans are linked to the main pan
  (common when the console is only used for monitor mixes and the rest
  happens in your DAW), it wouldn't be safe to expose independently anyway.
- Not tested with more than a couple of musicians actively dragging faders
  at the same time — see the note on `minSendIntervalMs` in `config.json`.
  Sending a batch of updates (e.g. the "reset my mix" button) has been
  tested up to 64 channels on a single mix without any missed updates,
  thanks to sending each value redundantly (see `REDUNDANT_SEND_COUNT` in
  `server.js`) to guard against occasional silent packet loss on the
  console's network transport.

## Optional: syncing back from the console (not currently reliable)

By default this app only sends to the console, which is the reliable,
tested path. There's code for an opt-in feature that would sync web pages
with changes made directly on the physical console (via MIDI-OX relaying
into a log file or a virtual MIDI cable), but **neither method has proven
reliable in real testing** - MIDI-OX itself doesn't seem to release the
console's MIDI port as cleanly as this app's own code does, which likely
causes the same kind of driver-level flakiness documented throughout this
README for the Yamaha Network-MIDI Driver. Left disabled by default (both
fields blank in the admin page); the app works exactly as documented above
without it. Full details on both methods and why they were tried are in
[`README.fr.md`](README.fr.md#synchronisation-depuis-la-console-optionnelle-non-fiable-en-pratique)
if you want to experiment further.

## Protocol

Discovered by capturing real MIDI traffic from the console with MIDI-OX
while operating physical faders (no official Yamaha documentation was
used or reproduced — see [`LICENSE`](LICENSE) and the note on
reverse-engineering below). 18-byte SysEx message:

```
F0 43 10 3E 12 01 00 [PARAM] 00 [BUS] 00 [CH] 00 00 00 [MSB] [LSB] F7
```

- `PARAM` = `0x33` for a channel's main fader, `0x43` for a channel's send
  level to a MIX bus (the one this app uses)
- `BUS` = `3 * mix_number + 2` — verified against all 16 MIX buses,
  including ones with stereo link enabled (the formula holds regardless)
- `CH` = channel number − 1 (0-based)
- `MSB`/`LSB` = 14-bit level, effective range observed is 0–1023

Mute is simulated in software (remember the last level, send 0, restore on
unmute) rather than using a separate address — this matches what the
physical mute button does for a non-linked bus, and avoids a quirky
different address that only appears for the mute button on linked buses.
See `server.js` and [`README.fr.md`](README.fr.md#mute-dun-envoi) for the
full story if you're curious.

## Troubleshooting

**"Cannot find module 'express'"** — run `npm install` in the project
folder first (only needed once).

**MIDI port not found / errors opening the port** — the Yamaha
Network-MIDI Driver only exposes its port to 32-bit processes. Check with:

```powershell
node -e "console.log(process.arch)"
```

If this prints `x64`, install a 32-bit (x86) build of Node.js instead —
see [nodejs.org/download](https://nodejs.org/en/download) and pick the
Windows x86 installer.

**Port stays stuck between runs** — run `node server.js` directly instead
of `npm start` (on Windows, `npm start` can leave an orphaned `node.exe`
process holding the port after `Ctrl+C`). Check Task Manager for a
lingering `node.exe` if it happens anyway.

**Erratic behavior with multiple musicians connected at once** — this was
tracked down to Windows refusing simultaneous MIDI port opens; the server
now serializes all sends through a single queue. If you still see issues
at higher musician counts, try lowering `minSendIntervalMs` in
`config.json` — see the comment next to it for why.

## A note on reverse-engineering

This project's protocol documentation was derived entirely from observing
MIDI traffic that the console itself transmits on the user's own network,
using a third-party MIDI monitoring tool (MIDI-OX). No Yamaha
documentation, software, or confidential material was used, copied, or
reproduced. Protocols and interoperability information generally aren't
copyrightable — only the specific expression (code, text) is — and
reverse-engineering for interoperability is explicitly permitted under EU
law (Directive 2009/24/EC) and similarly recognized elsewhere. If you're
building on this project commercially or in a different jurisdiction,
it's worth getting your own legal advice, but this repo itself makes no
use of any Yamaha-owned material.

## Contributing

Issues and pull requests welcome — especially additional protocol data
points (other consoles, other parameters), or reports of what does/doesn't
work on your specific hardware combination.

## License

MIT — see [`LICENSE`](LICENSE). Provided as-is, no warranty; test
thoroughly before relying on this for a live show.

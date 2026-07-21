const fs = require('fs');

// Watches a MIDI-OX log file (Options > Logging, with automatic startup)
// and calls onSysex(bytes) for every complete SysEx frame that appears in
// the file as it grows.
//
// We only look for lines like:
//   SYSX: F0 43 10 3E 12 01 00 43 00 11 00 00 00 00 00 03 7F F7
// (MIDI-OX's exact format for its "Monitor - Input").
//
// Polling approach (fs.watchFile) rather than fs.watch: slower but much
// more reliable on Windows, where fs.watch has inconsistent behavior
// depending on the filesystem.

function watchMidiOxLog(logPath, onSysex, options = {}) {
  const pollIntervalMs = options.pollIntervalMs || 200;
  let lastSize = 0;
  let leftover = '';

  function readNewData() {
    fs.stat(logPath, (err, stats) => {
      if (err) {
        // File doesn't exist yet (MIDI-OX not started yet) - we'll retry.
        return;
      }
      if (stats.size < lastSize) {
        // The file was cleared/recreated (e.g. MIDI-OX restarted) - start over.
        lastSize = 0;
        leftover = '';
      }
      if (stats.size === lastSize) return;

      const stream = fs.createReadStream(logPath, { start: lastSize, end: stats.size - 1, encoding: 'utf8' });
      let chunk = '';
      stream.on('data', (d) => { chunk += d; });
      stream.on('end', () => {
        lastSize = stats.size;
        const text = leftover + chunk;
        const lines = text.split(/\r?\n/);
        leftover = lines.pop() || ''; // last line might be incomplete

        for (const line of lines) {
          const match = line.match(/SYSX:\s*((?:[0-9A-Fa-f]{2}\s*)+)/);
          if (!match) continue;
          const bytes = match[1].trim().split(/\s+/).map((h) => parseInt(h, 16));
          if (bytes.length > 0 && bytes[0] === 0xf0) {
            onSysex(bytes);
          }
        }
      });
      stream.on('error', () => { /* ignore, will retry on the next poll */ });
    });
  }

  const timer = setInterval(readNewData, pollIntervalMs);
  readNewData(); // read immediately the first time

  return () => clearInterval(timer); // function to stop watching
}

module.exports = { watchMidiOxLog };

// Run with: npm run list-midi
// Prints every MIDI input/output port visible on this machine, so you can
// copy the exact (or a distinctive substring of the) name of the port
// created by the Yamaha Network-MIDI Driver into config.json.
const easymidi = require('easymidi');

console.log('MIDI OUTPUT ports (used to SEND to the LS9):');
easymidi.getOutputs().forEach((name, i) => console.log(`  [${i}] ${name}`));

console.log('\nMIDI INPUT ports (used to READ fader/mute changes made on the console):');
easymidi.getInputs().forEach((name, i) => console.log(`  [${i}] ${name}`));

if (easymidi.getOutputs().length === 0) {
  console.log('\nNo MIDI output ports found. Make sure the Yamaha Network-MIDI Driver');
  console.log('is installed and configured with the LS9\'s IP address, and that the');
  console.log('driver shows the port as connected before starting this app.');
}

// "Jingle Bells" (a public-domain tune, 1857) played by the browser itself
// (Web Audio): a music-box melody, soft bass and sleigh bells, looping.
// No audio file (nothing to license or download). Starts only when the
// visitor presses Play (browsers do not allow sound before a tap/click).

// [note, beats]  note: 'C5', 'E5', … or null for a rest
const MELODY = [
  // Jingle bells, jingle bells, jingle all the way
  ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['E5', 1], ['E5', 2],
  ['E5', 1], ['G5', 1], ['C5', 1.5], ['D5', 0.5], ['E5', 4],
  // Oh what fun it is to ride in a one-horse open sleigh, hey!
  ['F5', 1], ['F5', 1], ['F5', 1.5], ['F5', 0.5], ['F5', 1], ['E5', 1], ['E5', 1], ['E5', 0.5], ['E5', 0.5],
  ['E5', 1], ['D5', 1], ['D5', 1], ['E5', 1], ['D5', 2], ['G5', 2],
  // Jingle bells, jingle bells, jingle all the way
  ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['E5', 1], ['E5', 2],
  ['E5', 1], ['G5', 1], ['C5', 1.5], ['D5', 0.5], ['E5', 4],
  // Oh what fun it is to ride in a one-horse open sleigh!
  ['F5', 1], ['F5', 1], ['F5', 1.5], ['F5', 0.5], ['F5', 1], ['E5', 1], ['E5', 1], ['E5', 0.5], ['E5', 0.5],
  ['G5', 1], ['G5', 1], ['F5', 1], ['D5', 1], ['C5', 4],
  // Dashing through the snow, in a one-horse open sleigh
  ['G4', 1], ['E5', 1], ['D5', 1], ['C5', 1], ['G4', 3], ['G4', 0.5], ['G4', 0.5],
  ['G4', 1], ['E5', 1], ['D5', 1], ['C5', 1], ['A4', 4],
  // O'er the fields we go, laughing all the way
  ['A4', 1], ['F5', 1], ['E5', 1], ['D5', 1], ['B4', 4],
  ['G5', 1], ['G5', 1], ['F5', 1], ['D5', 1], ['E5', 4],
  // Bells on bob-tail ring, making spirits bright
  ['G4', 1], ['E5', 1], ['D5', 1], ['C5', 1], ['G4', 4],
  ['G4', 1], ['E5', 1], ['D5', 1], ['C5', 1], ['A4', 4],
  // What fun it is to ride and sing a sleighing song tonight!
  ['A4', 1], ['F5', 1], ['E5', 1], ['D5', 1], ['G5', 1], ['G5', 1], ['G5', 1], ['G5', 1],
  ['A5', 1], ['G5', 1], ['F5', 1], ['D5', 1], ['C5', 2], [null, 2],
];
// One bass note per bar (4 beats), following the tune's chords
const BASS = [
  'C3', 'C3', 'C3', 'C3', 'F2', 'C3', 'D3', 'G2',
  'C3', 'C3', 'C3', 'C3', 'F2', 'C3', 'G2', 'C3',
  'C3', 'C3', 'C3', 'F2', 'F2', 'G2', 'G2', 'C3',
  'C3', 'C3', 'C3', 'F2', 'F2', 'G2', 'G2', 'C3',
];

const BPM = 132;
const NAMES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const hz = (note) => {
  const m = /^([A-G])(#?)(\d)$/.exec(note);
  const midi = 12 * (Number(m[3]) + 1) + NAMES[m[1]] + (m[2] ? 1 : 0);
  return 440 * 2 ** ((midi - 69) / 12);
};

export function createJingleMusic() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;

  let ctx = null;
  let master = null;
  let noise = null;
  let timer = null;
  let playing = false;
  let loopStart = 0; // audio time when the current loop began
  let nextIndex = 0; // next melody note to schedule
  let nextBeat = 0; // its beat within the loop
  let nextBar = 0; // next bass bar
  const beat = 60 / BPM;
  const loopBeats = MELODY.reduce((s, [, b]) => s + b, 0);

  const setup = () => {
    ctx = new AudioCtx();
    master = ctx.createGain();
    master.gain.value = 0;
    // a little room: a soft echo
    const echo = ctx.createDelay();
    echo.delayTime.value = 0.22;
    const echoGain = ctx.createGain();
    echoGain.gain.value = 0.18;
    master.connect(ctx.destination);
    master.connect(echo);
    echo.connect(echoGain);
    echoGain.connect(ctx.destination);
    // white noise for the sleigh bells
    noise = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  };

  // Music box: a bright tone that rings and fades
  const bell = (freq, at, length) => {
    [[1, 0.5, 'sine'], [2, 0.16, 'sine'], [3, 0.06, 'triangle']].forEach(([mult, vol, type]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq * mult;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(vol, at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(0.5, length * 1.6));
      osc.connect(gain).connect(master);
      osc.start(at);
      osc.stop(at + Math.max(0.6, length * 1.7));
    });
  };
  // Soft bass
  const bass = (freq, at, length) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.22, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(master);
    osc.start(at);
    osc.stop(at + length + 0.05);
  };
  // Sleigh bells: a short bright shake
  const jingle = (at, vol) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 7500;
    band.Q.value = 1.2;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(vol, at + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
    src.connect(band).connect(gain).connect(master);
    src.start(at);
    src.stop(at + 0.15);
  };

  // Plans the next ~0.4 s of music, again and again (smooth, no gaps)
  const schedule = () => {
    const ahead = ctx.currentTime + 0.4;
    for (;;) {
      if (nextIndex >= MELODY.length) {
        loopStart += loopBeats * beat;
        nextIndex = 0;
        nextBeat = 0;
        nextBar = 0;
      }
      const at = loopStart + nextBeat * beat;
      if (at > ahead) break;
      const [note, beats] = MELODY[nextIndex];
      if (note) bell(hz(note), at, beats * beat);
      // bass on each bar, sleigh bells on every beat (a little louder on 1 and 3)
      while (nextBar * 4 <= nextBeat && nextBar * 4 < loopBeats) {
        const barAt = loopStart + nextBar * 4 * beat;
        const name = BASS[nextBar % BASS.length];
        bass(hz(name), barAt, 4 * beat * 0.95);
        for (let b = 0; b < 4; b += 1) jingle(barAt + b * beat, b % 2 ? 0.05 : 0.09);
        nextBar += 1;
      }
      nextBeat += beats;
      nextIndex += 1;
    }
  };

  return {
    get playing() { return playing; },
    // true = playing; false = the browser wants a tap / click first
    async play() {
      if (playing) return true;
      if (!ctx) setup();
      try {
        await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
      } catch { /* not allowed yet */ }
      if (ctx.state !== 'running') return false;
      playing = true;
      loopStart = ctx.currentTime + 0.08;
      nextIndex = 0;
      nextBeat = 0;
      nextBar = 0;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
      master.gain.linearRampToValueAtTime(0.32, ctx.currentTime + 0.6); // soft, fades in
      schedule();
      timer = window.setInterval(schedule, 120);
      return true;
    },
    pause() {
      if (!playing || !ctx) return;
      playing = false;
      window.clearInterval(timer);
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0, now + 0.35); // fades out
      window.setTimeout(() => { if (!playing) ctx.suspend(); }, 400);
    },
    // tab hidden / shown: quiet in the background
    background(hidden) {
      if (!ctx || !playing) return;
      if (hidden) ctx.suspend(); else ctx.resume();
    },
    close() {
      window.clearInterval(timer);
      playing = false;
      ctx?.close();
    },
  };
}

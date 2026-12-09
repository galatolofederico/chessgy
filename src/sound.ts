// Sound effects, synthesized with the Web Audio API (no audio files to ship).

export type MoveLike = { san: string; flags: string; captured?: string };
type Cue = 'move' | 'capture' | 'castle' | 'check' | 'start' | 'win' | 'lose' | 'draw' | 'warn';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let enabled = true;

export function setSoundEnabled(on: boolean) {
  enabled = on;
}

/** Browsers start audio suspended until a user gesture: resume on the first one. */
export function unlockAudio() {
  const resume = () => void audio();
  document.addEventListener('pointerdown', resume, { once: true, capture: true });
  document.addEventListener('keydown', resume, { once: true, capture: true });
}

function audio(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.6;
    master.connect(ctx.destination);
    noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.1), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** A short wooden knock: a falling sine body plus a filtered click. */
function knock(t: number, freq: number, vol: number) {
  const ac = ctx!;
  const body = ac.createOscillator();
  const bodyGain = ac.createGain();
  body.type = 'sine';
  body.frequency.setValueAtTime(freq * 1.6, t);
  body.frequency.exponentialRampToValueAtTime(freq, t + 0.03);
  bodyGain.gain.setValueAtTime(0.0001, t);
  bodyGain.gain.exponentialRampToValueAtTime(vol, t + 0.004);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  body.connect(bodyGain).connect(master!);
  body.start(t);
  body.stop(t + 0.13);

  const click = ac.createBufferSource();
  const filter = ac.createBiquadFilter();
  const clickGain = ac.createGain();
  click.buffer = noise;
  filter.type = 'bandpass';
  filter.frequency.value = freq * 6;
  filter.Q.value = 1.5;
  clickGain.gain.setValueAtTime(vol * 0.7, t);
  clickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
  click.connect(filter).connect(clickGain).connect(master!);
  click.start(t);
  click.stop(t + 0.04);
}

/** A soft bell-like note. */
function tone(t: number, freq: number, vol: number, dur: number, type: OscillatorType = 'triangle') {
  const ac = ctx!;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(master!);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

export function play(cue: Cue) {
  if (!enabled) return;
  // Before any gesture the browser would refuse to start audio (and warn): stay silent.
  if (!ctx && navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  const ac = audio();
  if (ac.state !== 'running') return; // no gesture yet: stay silent rather than queue sounds
  const t = ac.currentTime + 0.01;
  switch (cue) {
    case 'move':
      knock(t, 220, 0.5);
      break;
    case 'capture':
      knock(t, 170, 0.7);
      knock(t + 0.045, 260, 0.45);
      break;
    case 'castle':
      knock(t, 230, 0.45);
      knock(t + 0.09, 200, 0.45);
      break;
    case 'check':
      knock(t, 220, 0.5);
      tone(t + 0.02, 880, 0.12, 0.25);
      break;
    case 'start':
      tone(t, 523.25, 0.12, 0.3);
      tone(t + 0.12, 783.99, 0.12, 0.45);
      break;
    case 'win':
      tone(t, 523.25, 0.13, 0.3);
      tone(t + 0.12, 659.25, 0.13, 0.3);
      tone(t + 0.24, 1046.5, 0.13, 0.7);
      break;
    case 'lose':
      tone(t, 392, 0.13, 0.35);
      tone(t + 0.16, 311.13, 0.13, 0.7);
      break;
    case 'draw':
      tone(t, 440, 0.12, 0.35);
      tone(t + 0.16, 440, 0.1, 0.5);
      break;
    case 'warn':
      tone(t, 196, 0.12, 0.18, 'square');
      tone(t + 0.12, 185, 0.1, 0.25, 'square');
      break;
  }
}

/** The sound for a move: check beats capture beats castle beats a plain move. */
export function playMove(m: MoveLike) {
  if (/[+#]$/.test(m.san)) play('check');
  else if (m.captured) play('capture');
  else if (/[kq]/.test(m.flags)) play('castle');
  else play('move');
}

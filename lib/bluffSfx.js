// Zero-dependency Web Audio synthesized sound effects for Bluff.

let audioCtx = null;

function ctx() {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { audioCtx = new AC(); } catch { return null; }
  }
  if (audioCtx.state === 'suspended') {
    try { audioCtx.resume(); } catch {}
  }
  return audioCtx;
}

function tone(freq, dur, type = 'triangle', gainPeak = 0.08, delay = 0, freqEnd = null) {
  const c = ctx();
  if (!c) return;
  const now = c.currentTime + delay;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (freqEnd !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + dur);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(now);
  osc.stop(now + dur + 0.02);
}

export function playSfx(kind, enabled = true) {
  if (!enabled) return;
  switch (kind) {
    case 'play':
      tone(220, 0.09, 'triangle', 0.1, 0, 110);
      break;
    case 'pass':
      tone(340, 0.07, 'sine', 0.045, 0, 260);
      break;
    case 'bluff':
      tone(520, 0.12, 'sawtooth', 0.07, 0, 680);
      tone(740, 0.18, 'triangle', 0.09, 0.08, 420);
      break;
    case 'flip':
      tone(420, 0.06, 'triangle', 0.06, 0, 620);
      break;
    case 'caught':
      tone(280, 0.16, 'sawtooth', 0.08, 0, 180);
      tone(190, 0.28, 'sawtooth', 0.09, 0.14, 95);
      break;
    case 'truth':
      tone(523, 0.14, 'triangle', 0.07, 0);
      tone(659, 0.14, 'triangle', 0.07, 0.09);
      tone(784, 0.24, 'triangle', 0.08, 0.18);
      break;
    case 'win':
      tone(523, 0.16, 'triangle', 0.08, 0);
      tone(659, 0.16, 'triangle', 0.08, 0.1);
      tone(784, 0.16, 'triangle', 0.08, 0.2);
      tone(1047, 0.38, 'triangle', 0.1, 0.3);
      break;
    case 'fx':
      tone(600, 0.07, 'sine', 0.04, 0, 880);
      break;
    default:
      break;
  }
}

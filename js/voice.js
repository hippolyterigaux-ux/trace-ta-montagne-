// Annonces vocales, bips et vibrations.

let audioCtx = null;
let frVoice = null;
let enabled = true;

function pickVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  frVoice =
    voices.find((v) => v.lang === 'fr-FR' && v.localService) ||
    voices.find((v) => v.lang?.startsWith('fr')) ||
    null;
}

export function setVoiceEnabled(on) {
  enabled = on;
  if (!on) window.speechSynthesis?.cancel();
}

/**
 * À appeler depuis un appui de l'utilisateur : les navigateurs mobiles ne
 * laissent parler ou sonner une page qu'après un premier geste.
 */
export function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch {}
  if (window.speechSynthesis) {
    pickVoice();
    window.speechSynthesis.onvoiceschanged = pickVoice;
  }
}

/** Prononce une phrase. urgent : coupe l'annonce en cours. */
export function speak(text, urgent = false) {
  if (!enabled || !window.speechSynthesis) return;
  try {
    if (urgent) window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'fr-FR';
    if (frVoice) u.voice = frVoice;
    u.rate = 1;
    window.speechSynthesis.speak(u);
  } catch {}
}

/** Série de bips : [[fréquence Hz, durée s], ...]. Sonne même si la voix est coupée. */
export function beep(pattern) {
  if (!audioCtx) return;
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    let t = audioCtx.currentTime + 0.02;
    for (const [freq, dur] of pattern) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'square';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.5, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
      t += dur + 0.08;
    }
  } catch {}
}

export function vibrate(pattern) {
  try {
    navigator.vibrate?.(pattern);
  } catch {}
}

/** « 1,2 kilomètre », « 350 mètres » : distance arrondie, prête à être lue. */
export function sayDistance(m) {
  if (m >= 950) {
    const km = Math.round(m / 100) / 10;
    return `${String(km).replace('.', ',')} kilomètre${km >= 2 ? 's' : ''}`;
  }
  const r = m >= 100 ? Math.round(m / 50) * 50 : Math.max(10, Math.round(m / 10) * 10);
  return `${r} mètres`;
}

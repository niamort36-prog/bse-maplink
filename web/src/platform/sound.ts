/**
 * Bips d'alerte (Battle Royale hors zone, D99). WebAudio : rien à télécharger,
 * marche hors ligne. Les navigateurs n'autorisent le son qu'après un geste de
 * l'utilisateur : le contexte se débloque au premier toucher sur la page.
 */
let ctx: AudioContext | null = null;

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  ctx ??= new Ctor();
  return ctx;
}

if (typeof window !== 'undefined') {
  const unlock = () => {
    void context()?.resume().catch(() => {});
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

/** Un bip (fréquence en Hz, durée en ms). `urgent` : deux bips plus aigus. */
export function beep(urgent = false): void {
  const c = context();
  if (!c) return;
  if (c.state === 'suspended') void c.resume().catch(() => {});
  const tones = urgent ? [[1320, 0], [1320, 0.18]] : [[880, 0]];
  for (const [freq, delay] of tones) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'square';
    osc.frequency.value = freq!;
    const at = c.currentTime + delay!;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.25, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);
    osc.connect(gain).connect(c.destination);
    osc.start(at);
    osc.stop(at + 0.15);
  }
}

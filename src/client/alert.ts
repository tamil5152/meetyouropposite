let audio: AudioContext | undefined;

/** Browsers only allow sound after a tap, so call this from a click. */
export function unlockSound() {
  audio ??= new AudioContext();
  void audio.resume();
}

function chime() {
  if (audio?.state !== "running") return;
  for (const [i, hz] of [523, 784].entries()) {
    const at = audio.currentTime + i * 0.14;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.16, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.32);
  }
}

const TITLE = document.title;
let flashing: number | undefined;

function stop() {
  clearInterval(flashing);
  flashing = undefined;
  document.title = TITLE;
}
document.addEventListener("visibilitychange", () => !document.hidden && stop());

/** Ring, and flash the tab title if the person is looking at another tab. */
export function ring(title: string) {
  chime();
  if (!document.hidden) return;
  stop();
  let on = false;
  document.title = title;
  flashing = window.setInterval(() => (document.title = (on = !on) ? TITLE : title), 1_000);
}

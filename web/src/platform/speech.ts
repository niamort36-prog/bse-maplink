import { Capacitor, registerPlugin } from '@capacitor/core';
import { isIos, isNative } from './native';

/**
 * Voix de l'appareil (D170). Navigateur et iPhone : celle du système, par `speechSynthesis`. Android ne la donne pas aux
 * pages d'une app : module propre `Speech` (versionCode 7), absent des apps plus anciennes.
 */
const Speech = registerPlugin<{ speak(o: { text: string; lang: string }): Promise<void> }>('Speech');
const nativeSpeech = isNative && Capacitor.isPluginAvailable('Speech');
const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
// La liste des voix se charge au premier appel dans Chrome : demandée tout de suite.
synth?.getVoices();

export const speechSupported = nativeSpeech || synth !== null;

/** Voix installée sur l'appareil seulement : Chrome en propose d'autres qui enverraient le texte à Google. */
const localVoice = (lang: string) => synth?.getVoices().find((v) => v.localService && v.lang.toLowerCase().startsWith(lang));

/** Lit un texte à la suite des précédents. Faux : pas de voix pour cette langue. */
export async function speak(text: string, lang: string): Promise<boolean> {
  if (nativeSpeech) return Speech.speak({ text, lang }).then(() => true, () => false);
  const voice = localVoice(lang);
  if (!synth || !voice) return false;
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  synth.speak(u);
  return true;
}

/** L'iPhone ne parle qu'après une première lecture lancée par un toucher : une phrase muette au premier. */
export function unlockSpeech(): () => void {
  if (!isIos && !/iPhone|iPad|Macintosh/.test(navigator.userAgent)) return () => {};
  const unlock = () => {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    synth?.speak(u);
  };
  window.addEventListener('click', unlock, { once: true, capture: true });
  return () => window.removeEventListener('click', unlock, { capture: true });
}

/**
 * Toucher la carte ferme la fenêtre ouverte (D169), sauf si le joueur y a écrit un texte
 * pas encore envoyé : un doigt à côté ne doit pas l'effacer. La croix, elle, ferme toujours.
 */
const touched = new WeakSet<EventTarget>();
if (typeof document !== 'undefined') document.addEventListener('input', (e) => void (e.target && touched.add(e.target)), true);

type Field = Pick<HTMLInputElement, 'type' | 'value'>;

export const isDraft = (el: Field, edited: boolean) => edited && (el.type === 'text' || el.type === 'textarea') && el.value.trim() !== '';

export const hasTypedText = () =>
  [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.player-panel :is(input, textarea)')].some((el) => isDraft(el, touched.has(el)));

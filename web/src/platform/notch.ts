/**
 * iPhone couché : il annonce la même marge des deux côtés, alors que l'encoche n'est que d'un seul (D139). On note
 * lequel sur la page (`data-notch`) et map.css rapproche les boutons de l'autre bord. Android ne marge que le bon côté.
 */
export function watchNotch() {
  if (!/iPhone/.test(navigator.userAgent)) return;
  const update = () => {
    // 90 : haut du téléphone à gauche. Déprécié, mais toujours là et sans ambiguïté sur iPhone.
    const side = window.orientation === 90 ? 'left' : window.orientation === -90 ? 'right' : '';
    document.documentElement.dataset.notch = side;
  };
  update();
  window.addEventListener('orientationchange', update);
  window.addEventListener('resize', update);
}

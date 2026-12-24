import logo from './m-pwrd.svg';

/**
 * Logo « M-PWRD » (github.com/meshtastic/design), fait pour les projets compatibles et utilisable sans accord écrit,
 * au contraire du logo officiel Meshtastic : ne pas le recolorer ni n'en garder que le haut.
 */
export const MeshLogo = ({ size }: { size: number }) => <img src={logo} width={size} height={size} alt="" />;

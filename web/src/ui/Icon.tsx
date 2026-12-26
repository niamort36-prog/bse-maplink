import type { ReactNode } from 'react';

/*
 * Icônes au trait de l'interface (D61) : sobres, de la couleur du texte, à la
 * place des emoji en couleur que chaque téléphone dessine à sa façon. Tracés
 * maison sur une grille de 24, épaisseur 2.
 */
const PATHS = {
  /** Zone de Battle Royale (cercle et cercle suivant). */
  ring: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4.5" strokeDasharray="2 2" />
    </>
  ),
  /** Retour à l'accueil (maison). */
  home: <path d="M3.5 11.5 12 4l8.5 7.5M6 9.5V20h4.5v-5.5h3V20H18V9.5" strokeLinejoin="round" />,
  /** Récents (horloge qui revient en arrière). */
  history: (
    <>
      <path d="M4.5 12a7.5 7.5 0 107.5-7.5 7.6 7.6 0 00-6 3" />
      <path d="M5.5 3.8v3.9h3.9" />
      <path d="M12 8v4.3l3 1.8" />
    </>
  ),
  /** Messagerie. */
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="1.5" />
      <path d="M3.5 6l8.5 7 8.5-7" />
    </>
  ),
  /** Sortie rapide, groupe. */
  group: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 19c0-3.3 2.7-6 6-6s6 2.7 6 6" />
      <circle cx="17" cy="9" r="2.4" />
      <path d="M16.5 13.2c2.6.2 4.5 2.6 4.5 5.8" />
    </>
  ),
  /** Position jointe ou à montrer. */
  pin: (
    <>
      <path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0113 0c0 4.8-6.5 11-6.5 11z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  /** Fréquence radio. */
  eye: (
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  radio: (
    <>
      <rect x="4" y="9" width="16" height="11" rx="1.5" />
      <path d="M7 9l10-5" />
      <circle cx="15" cy="14.5" r="2.3" />
      <path d="M7.5 13h3M7.5 16h3" />
    </>
  ),
  /** Prise : liaison avec le serveur (D134). */
  plug: <path fill="currentColor" stroke="none" d="M16.01 7 16 3h-2v4h-4V3H8v4h-.01C7 6.99 6 7.99 6 8.99v5.49L9.5 18v3h5v-3l3.5-3.51v-5.5c0-1-1-2-1.99-1.99z" />,
  compass: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M15.5 8.5l-2 5-5 2 2-5z" />
    </>
  ),
  /** Disposition en bandeaux (D163) : réseau, nuit, tactique, économie, état du joueur, bulles. */
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.8 2.6 4 5.6 4 9s-1.2 6.4-4 9c-2.8-2.6-4-5.6-4-9s1.2-6.4 4-9z" />
    </>
  ),
  moon: <path d="M19.5 14.5A8 8 0 019.5 4.5a8 8 0 1010 10z" />,
  tactics: (
    <>
      <path d="M3.5 4l4 4M7.5 4l-4 4M3.5 16l4 4M7.5 16l-4 4M12 6h6M15.5 3.5L18 6l-2.5 2.5" />
      <circle cx="17" cy="17" r="2.5" />
    </>
  ),
  coin: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M15 9.2c-.5-1-1.6-1.6-3-1.6-1.7 0-3 .8-3 2.1 0 3 6 1.5 6 4.5 0 1.3-1.3 2.2-3 2.2-1.5 0-2.7-.7-3.1-1.8M12 5.8v12.4" />
    </>
  ),
  pulse: <path d="M2.5 12.5H7l2.5-7 5 13 2.5-6h4.5" />,
  chat: <path d="M3.5 4.5h12V13H9l-3 2.8V13H3.5zM18.5 8.5h2V17H18v2.8L15 17h-4" />,
  battery: (
    <>
      <rect x="2.5" y="7.5" width="17" height="9" rx="1.5" />
      <path d="M21.5 10.5v3M5.5 10.5v3" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />
      <path d="M10 11v5M14 11v5" />
    </>
  ),
  /** Réglages : roue dentée (8 dents), à ne pas confondre avec un soleil à côté du mode nuit. */
  gear: (
    <>
      <path d="M10.29 5.01 L10.39 2.64 L13.61 2.64 L13.71 5.01 L15.74 5.84 L17.48 4.24 L19.76 6.52 L18.16 8.26 L18.99 10.29 L21.36 10.39 L21.36 13.61 L18.99 13.71 L18.16 15.74 L19.76 17.48 L17.48 19.76 L15.74 18.16 L13.71 18.99 L13.61 21.36 L10.39 21.36 L10.29 18.99 L8.26 18.16 L6.52 19.76 L4.24 17.48 L5.84 15.74 L5.01 13.71 L2.64 13.61 L2.64 10.39 L5.01 10.29 L5.84 8.26 L4.24 6.52 L6.52 4.24 L8.26 5.84Z" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  /** Déclencheurs de zone. */
  image: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="1.5" />
      <path d="M3.5 16l5-5 4 4 3-3 5 5" />
      <circle cx="15.5" cy="9" r="1.5" />
    </>
  ),
  bolt: <path d="M13 2.5L5 13.5h6l-1 8 8-11h-6l1-8z" />,
  fullscreen: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  /** Photo sur la carte (D64). */
  camera: (
    <>
      <path d="M3 8.5A1.5 1.5 0 014.5 7h3l1.5-2.5h6L16.5 7h3A1.5 1.5 0 0121 8.5v9a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 17.5z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  /** Enregistrer sur l'appareil. */
  download: <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />,
  /** Vidéo en direct (D65). */
  video: (
    <>
      <rect x="3" y="7" width="12.5" height="10" rx="1.5" />
      <path d="M15.5 10.5L21 7.5v9l-5.5-3" />
    </>
  ),
  /** Son coupé / activé (vidéo). */
  muted: <path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4zM16 9.5l5 5M21 9.5l-5 5" />,
  sound: <path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4zM16 9a4.2 4.2 0 010 6M18.5 6.5a7.8 7.8 0 010 11" />,
  /** Copier un lien ou un code. */
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="1.5" />
      <path d="M16 8V5.5A1.5 1.5 0 0014.5 4h-9A1.5 1.5 0 004 5.5v9A1.5 1.5 0 005.5 16H8" />
    </>
  ),
  /** Sifflet : arbitrage du Marshall (D93). */
  /** BSE Médical (D103) : la croix dans son cadre, comme l'icône de l'app, au trait. */
  medic: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="0.5" />
      <path d="M10 7h4v3h3v4h-3v3h-4v-3H7v-4h3z" />
    </>
  ),
  whistle: (
    <>
      <path d="M3.5 10.5h9.5l3-3h4.5v4h-2.5a6 6 0 11-11-1z" />
      <circle cx="10" cy="14.5" r="1.6" />
    </>
  ),
  /** Perks (entrée de la roue). */
  perks: <path d="M12 3l2.2 6.8H21l-5.5 4 2.1 6.7L12 16.4l-5.6 4.1 2.1-6.7L3 9.8h6.8z" />,
  drone: (
    <>
      <path d="M8 8l8 8M16 8l-8 8" />
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
    </>
  ),
  /** Brouilleur : ondes coupées. */
  jammer: (
    <>
      <path d="M12 12v9" />
      <path d="M8.5 8.5a5 5 0 000 7M15.5 8.5a5 5 0 010 7M5.5 5.5a9.2 9.2 0 000 13M18.5 5.5a9.2 9.2 0 010 13" />
      <path d="M4 20L20 4" />
    </>
  ),
  /** Satellite et prise : Material Icons (Google, licence Apache 2.0), pleines pour rester lisibles à 18 px (D135). */
  satellite: <path fill="currentColor" stroke="none" d="m15.44.59-3.18 3.18c-.78.78-.78 2.05 0 2.83l1.24 1.24-.71.71-1.24-1.25c-.78-.78-2.05-.78-2.83 0L7.3 8.72c-.78.78-.78 2.05 0 2.83l1.24 1.24-.71.71-1.23-1.25c-.78-.78-2.05-.78-2.83 0L.59 15.43c-.78.78-.78 2.05 0 2.83l3.54 3.54c.78.78 2.05.78 2.83 0l3.18-3.18c.78-.78.78-2.05 0-2.83L8.9 14.55l.71-.71 1.24 1.24c.78.78 2.05.78 2.83 0l1.41-1.41c.78-.78.78-2.05 0-2.83L13.84 9.6l.71-.71 1.24 1.24c.78.78 2.05.78 2.83 0l3.18-3.18c.78-.78.78-2.05 0-2.83L18.26.58c-.78-.78-2.04-.78-2.82.01zM6.6 19.32l-1.06 1.06L2 16.85l1.06-1.06 3.54 3.53zm2.12-2.12-1.06 1.06-3.54-3.54 1.06-1.06 3.54 3.54zm9.54-9.54L17.2 8.72l-3.54-3.54 1.06-1.06 3.54 3.54zm2.12-2.12L19.32 6.6l-3.54-3.54L16.85 2l3.53 3.54zM14 21v2a9 9 0 0 0 9-9h-2c0 3.87-3.13 7-7 7zm0-4v2c2.76 0 5-2.24 5-5h-2c0 1.66-1.34 3-3 3z" />,
  /** Capture de drapeaux (D71). */
  chevrons: <path d="M5 10l7-5 7 5M5 15l7-5 7 5M5 20l7-5 7 5" />,
  flag: (
    <>
      <path d="M6 21V3.5" />
      <path d="M6 4l12 4.5L6 13" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="1.5" />
      <path d="M8 10.5V7.5a4 4 0 018 0v3" />
    </>
  ),
  alarm: (
    <>
      <path d="M6 17V11a6 6 0 0112 0v6" />
      <path d="M4 17h16M10 20.5h4" />
      <path d="M12 2.5v2M3.5 6l1.5 1.2M20.5 6L19 7.2" />
    </>
  ),
  /** Module radio Meshtastic (D73) : antenne et ondes. */
  mesh: (
    <>
      <path d="M12 21V9" />
      <circle cx="12" cy="7.5" r="1.5" />
      <path d="M8.5 4a5 5 0 000 7M15.5 4a5 5 0 010 7M5.5 2a9 9 0 000 11M18.5 2a9 9 0 010 11" />
      <path d="M9 21h6" />
    </>
  ),
  qr: (
    <>
      <rect x="3.5" y="3.5" width="6.5" height="6.5" />
      <rect x="14" y="3.5" width="6.5" height="6.5" />
      <rect x="3.5" y="14" width="6.5" height="6.5" />
      <path d="M14 14h2.5v2.5M20.5 14v6.5H14M17.5 17.5v3" />
    </>
  ),
  /** Console orga (D118) : menu et actions. */
  live: (
    <>
      <path d="M5 5a10 10 0 000 14M19 5a10 10 0 010 14M8 8a5.7 5.7 0 000 8M16 8a5.7 5.7 0 010 8" />
      <circle cx="12" cy="12" r="1.4" />
    </>
  ),
  orbat: <path d="M9 3.5h6v5H9zM2.5 15.5h6v5h-6zM15.5 15.5h6v5h-6zM12 8.5V12M5.5 15.5V12h13v3.5" />,
  list: <path d="M8.5 6H20M8.5 12H20M8.5 18H20M4 6h.1M4 12h.1M4 18h.1" />,
  link: <path d="M10 14a4 4 0 006 .5l3-3a4 4 0 00-5.7-5.7L12 7.2M14 10a4 4 0 00-6-.5l-3 3a4 4 0 005.7 5.7l1.3-1.4" />,
  play: <path d="M7 4.5l12 7.5-12 7.5z" />,
  ranks: <path d="M5 10l7-5 7 5M5 15l7-5 7 5M5 20l7-5 7 5" />,
  pencil: <path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3" />,
  plus: <path d="M12 5v14M5 12h14" />,
  sector: <path d="M12 20L4.5 7.5a14.6 14.6 0 0115 0zM12 20V5.5" />,
  turnLeft: <path d="M5 5v5h5M5.6 10a7.5 7.5 0 11-.8 5" />,
  turnRight: <path d="M19 5v5h-5M18.4 10a7.5 7.5 0 10.8 5" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  logout: <path d="M14 4H5v16h9M10 12h10M16.5 8.5L20 12l-3.5 3.5" />,
  key: (
    <>
      <circle cx="8" cy="15.5" r="4" />
      <path d="M11 12.5l8.5-8.5M16 7.5l3 3M13.5 10l2 2" />
    </>
  ),
  ruler: <path d="M3 16L16 3l5 5L8 21zM7 12l2 2M10 9l2 2M13 6l2 2" />,
  grid: <path d="M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16" />,
  alert: <path d="M12 4l9 16H3zM12 10v4.5M12 17.3h.1" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = '1.15em' }: { name: IconName; size?: string | number }) {
  return (
    <svg className="ui-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
      {PATHS[name]}
    </svg>
  );
}

/** Icône d'un perk (roue, bandeau des perks en cours). */
const PERK_ICONS: Record<string, IconName> = { drone: 'drone', satellite: 'satellite', jammer: 'jammer', flagLock: 'lock', flagAlarm: 'alarm', radioIntercept: 'radio' };
export const perkIcon = (perkId: string): IconName => PERK_ICONS[perkId] ?? 'perks';

import { useTranslation } from 'react-i18next';
import bseLogo from '../app/assets/bse-logo-gold.png';

/*
 * Réseaux de Bravo Sierra Events (D98), dessinés ici plutôt que chargés : rien à télécharger, net à toute taille,
 * hors ligne. Aux couleurs de MapLink, jaune sur noir (D112).
 */
/** Contact de l'éditeur (règles de confidentialité, réglages ; règles Apple 1.2 et 1.5). */
export const CONTACT_URL = 'https://bravosierraevents.com/';

export const SOCIAL_LINKS = [
  { id: 'site', href: CONTACT_URL },
  { id: 'discord', href: 'https://discord.gg/Fgh28MbmXf' },
  { id: 'instagram', href: 'https://www.instagram.com/bravosierraevents/' },
  { id: 'youtube', href: 'https://www.youtube.com/@BattleSquad-Events' },
  { id: 'facebook', href: 'https://www.facebook.com/profile.php?id=61559566045813' },
] as const;

function Glyph({ id }: { id: (typeof SOCIAL_LINKS)[number]['id'] }) {
  switch (id) {
    case 'site': // Logo fourni par le propriétaire, passé en jaune sans son ombre.
      return (
        <svg viewBox="0 0 32 32" className="social-ico" aria-hidden="true">
          <rect x="0.5" y="0.5" width="31" height="31" rx="7" fill="#000" stroke="var(--line)" />
          <image href={bseLogo} x="3" y="3" width="26" height="26" />
        </svg>
      );
    case 'discord':
      return (
        <svg viewBox="0 0 32 32" className="social-ico" aria-hidden="true">
          <rect x="0.5" y="0.5" width="31" height="31" rx="7" fill="#000" stroke="var(--line)" />
          <path
            fill="var(--gold)"
            transform="translate(5.8 5.6) scale(0.85)"
            d="M20.317 4.369a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.009c.12.099.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.891.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.331c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"
          />
        </svg>
      );
    case 'instagram':
      return (
        <svg viewBox="0 0 32 32" className="social-ico" aria-hidden="true">
          <rect x="0.5" y="0.5" width="31" height="31" rx="7" fill="#000" stroke="var(--line)" />
          <rect x="8.6" y="8.6" width="14.8" height="14.8" rx="4.6" fill="none" stroke="var(--gold)" strokeWidth="2.1" />
          <circle cx="16" cy="16" r="3.9" fill="none" stroke="var(--gold)" strokeWidth="2.1" />
          <circle cx="21.4" cy="10.6" r="1.35" fill="var(--gold)" />
        </svg>
      );
    case 'youtube':
      return (
        <svg viewBox="0 0 32 32" className="social-ico" aria-hidden="true">
          <rect x="0.5" y="0.5" width="31" height="31" rx="7" fill="#000" stroke="var(--line)" />
          <path fill="var(--gold)" fillRule="evenodd" d="M9 9h14a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4v-6a4 4 0 0 1 4-4zm4.8 3.6v6.8l5.8-3.4z" />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 32 32" className="social-ico" aria-hidden="true">
          <rect x="0.5" y="0.5" width="31" height="31" rx="7" fill="#000" stroke="var(--line)" />
          <path fill="var(--gold)" d="M17.6 27v-9.5h3.2l.6-3.8h-3.8v-2.4c0-1.1.4-1.9 1.9-1.9h2V5.9c-.4-.05-1.6-.15-3-.15-2.9 0-4.9 1.8-4.9 5.05v2.9h-3.2v3.8h3.2V27z" />
        </svg>
      );
  }
}

/** Rangée d'icônes vers le site et les réseaux de Bravo Sierra Events (accueil). */
export function SocialLinks() {
  const { t } = useTranslation();
  return (
    <nav className="social-links" aria-label={t('social.title')}>
      {SOCIAL_LINKS.map((s) => (
        <a key={s.id} className="social-link" href={s.href} target="_blank" rel="noopener noreferrer" title={t(`social.${s.id}`)} aria-label={t(`social.${s.id}`)}>
          <Glyph id={s.id} />
        </a>
      ))}
    </nav>
  );
}

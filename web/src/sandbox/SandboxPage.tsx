import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import { QuickGamePanel } from '../player/QuickGamePanel';
import { usePlayerSession } from '../state/playerSession';

/** Accueil → « Sandbox » (D125) : revient au sandbox déjà ouvert, sinon en crée un. */
export function SandboxPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { profile, other, show } = usePlayerSession();
  useEffect(() => show(true), [show]);
  if (profile?.game.sandbox) return <Navigate to="/app" replace />;
  if (other) return null; // le sandbox en attente reprend la main
  return (
    <main className="page" style={{ maxWidth: 520 }}>
      <QuickGamePanel sandbox onClose={() => navigate('/')} />
      {/* Joueur d'une partie : elle l'attend (state/playerSession.ts). */}
      {profile && <p className="hint">{t('sandbox.gameKept', { name: profile.game.name })}</p>}
    </main>
  );
}

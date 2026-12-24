import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate } from 'react-router';
import { OpenList } from '../games/GamesPage';
import { QuickGamePanel } from '../player/QuickGamePanel';
import { MAX_OPEN, slotsOf, usePlayerSession } from '../state/playerSession';

/** Accueil → « Sandbox » (D125, D128) : revient à l'un des sandbox ouverts, ou en crée un. */
export function SandboxPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const session = usePlayerSession();
  const slots = slotsOf(session);
  const [created, setCreated] = useState(false);
  if (created) return <Navigate to="/app" replace />;
  const game = slots.find((s) => !s.profile.game.sandbox)?.profile.game;
  const any = slots.some((s) => s.profile.game.sandbox);
  return (
    <main className="page" style={{ maxWidth: 520 }}>
      {any && (
        <>
          <div className="topbar">
            <h1 style={{ margin: 0 }}>{t('sandbox.title')}</h1>
            <Link className="btn" to="/">{t('common.back')}</Link>
          </div>
          <section className="panel" style={{ marginBottom: '1rem' }}>
            <h2>{t('games.openSandboxes')}</h2>
            <OpenList sandbox />
            <p className="hint">{t('games.sandboxMax', { max: MAX_OPEN })}</p>
          </section>
        </>
      )}
      <QuickGamePanel sandbox onClose={() => navigate('/')} onCreated={() => setCreated(true)} />
      {/* Joueur d'une partie : elle l'attend (state/playerSession.ts). */}
      {game && <p className="hint">{t('sandbox.gameKept', { name: game.name })}</p>}
    </main>
  );
}

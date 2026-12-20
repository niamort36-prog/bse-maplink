import { Component, type ErrorInfo, type ReactNode } from 'react';
import i18n from 'i18next';

const RELOAD_KEY = 'bse.chunkReloadAt';

/** Morceau de l'app introuvable : une nouvelle version a été publiée depuis l'ouverture de la page. */
export function isChunkError(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|error loading dynamically/i.test(text);
}

interface State {
  error: Error | null;
}

/**
 * Filet de sécurité (D109) : un plantage d'affichage ne laisse plus un écran blanc. Un morceau introuvable
 * (nouvelle version publiée) recharge la page une fois ; toute autre erreur propose de recharger ou de revenir
 * à l'accueil. Les données de la partie restent sur l'appareil.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Plantage de l’affichage', error, info.componentStack);
    if (isChunkError(error)) {
      const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
      if (Date.now() - last > 30_000) {
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
        window.location.reload();
      }
    }
  }

  override render() {
    if (!this.state.error) return this.props.children;
    const t = i18n.t.bind(i18n);
    return (
      <main className="page" role="alert">
        <section className="panel stack" style={{ maxWidth: 520, margin: '2rem auto' }}>
          <h1>{t('crash.title')}</h1>
          <p>{t('crash.body')}</p>
          <p className="hint data">{this.state.error.message.slice(0, 200)}</p>
          <div className="row" style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="btn btn-primary" onClick={() => window.location.reload()}>{t('crash.reload')}</button>
            <button
              className="btn"
              onClick={() => {
                window.location.href = import.meta.env.BASE_URL;
              }}
            >
              {t('crash.home')}
            </button>
          </div>
        </section>
      </main>
    );
  }
}

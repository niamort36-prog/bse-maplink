import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { COVER_MAX_BYTES, type GameListItem } from '@bse/shared';
import { api, apiBase } from '../api/client';
import { fitWithin } from '../objects/photos';
import { useSession } from '../state/session';
import { Icon } from '../ui/Icon';

/** Photo choisie → JPEG base64 de 1280 px de côté au plus, sous la limite du serveur. */
async function prepareCover(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const canvas = document.createElement('canvas');
    const { w, h } = fitWithin(bitmap.width, bitmap.height, 1280);
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
    for (const q of [0.8, 0.6, 0.4]) {
      const base64 = canvas.toDataURL('image/jpeg', q).split(',')[1]!;
      if (base64.length * 0.75 <= COVER_MAX_BYTES) return base64;
    }
    throw new Error('Image trop lourde');
  } finally {
    bitmap.close();
  }
}

/** Haut de la carte d'une partie (D118) : la photo choisie par l'orga, sinon le terrain dessiné du fond. */
export function GameCover({ game, onChanged, onError }: { game: GameListItem; onChanged: () => void; onError: (e: unknown) => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!game.coverAt) return;
    let made: string | null = null;
    let alive = true;
    void fetch(`${apiBase()}/api/v1/games/${game.id}/cover`, { headers: { authorization: `Bearer ${useSession.getState().token}` } })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b && alive) setUrl((made = URL.createObjectURL(b)));
      })
      .catch(() => {});
    return () => {
      alive = false;
      setUrl(null);
      if (made) URL.revokeObjectURL(made);
    };
  }, [game.id, game.coverAt]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      onChanged();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const label = t(game.coverAt ? 'console.coverChange' : 'console.coverAdd');
  return (
    <div className="game-cover" aria-busy={busy} style={url ? { backgroundImage: `url(${url})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { backgroundPosition: `${parseInt(game.id.slice(0, 4), 16) % 100}% ${parseInt(game.id.slice(4, 8), 16) % 100}%` }}>
      {/* Un serveur pas encore à jour n'envoie pas `coverAt` : pas de bouton qui échouerait. */}
      {game.coverAt !== undefined && game.status !== 'archived' && (
        <div className="cover-actions">
          <label className="btn btn-icon" title={label}>
            <Icon name="camera" />
            <input
              type="file"
              accept="image/*"
              aria-label={`${label} : ${game.name}`}
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void act(async () => api(`/games/${game.id}/cover`, { method: 'PUT', body: { image: await prepareCover(f) } }));
              }}
            />
          </label>
          {game.coverAt && (
            <button type="button" className="btn btn-icon" disabled={busy} title={t('console.coverRemove')} aria-label={`${t('console.coverRemove')} : ${game.name}`} onClick={() => void act(() => api(`/games/${game.id}/cover`, { method: 'DELETE' }))}>
              <Icon name="trash" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

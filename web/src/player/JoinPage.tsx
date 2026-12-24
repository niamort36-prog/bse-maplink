import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { INDIVIDUAL_ROLES, LEVEL, type AcceptInviteResponse, type InvitePreview } from '@bse/shared';
import { api, ApiRequestError, tokenFromText } from '../api/client';
import { startQrScan } from '../platform/qrScanner';
import { confirmOverflow, enter, refreshGames } from '../games/sessions';
import { useSession } from '../state/session';
import { errorMessage } from '../ui/errors';

/** Arrivée par QR (§4.1) : scan → aperçu → pseudo, indicatif, rôle → carte. */
export function JoinPage() {
  const { token } = useParams();
  return token ? <JoinForm token={token} /> : <Scanner />;
}

function Scanner() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const video = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => stopRef.current?.(), []);

  const go = (text: string) => {
    const tok = tokenFromText(text);
    if (tok) navigate(`/join/${tok}`);
    else setError(t('errors.INVITE_INVALID'));
  };

  const scan = async () => {
    setError(null);
    if (!video.current) return;
    try {
      setScanning(true);
      stopRef.current = await startQrScan(video.current, (text) => {
        setScanning(false);
        go(text);
      });
    } catch {
      setScanning(false);
      setError(t('join.cameraError'));
    }
  };

  const stop = () => {
    stopRef.current?.();
    setScanning(false);
  };

  const paste = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    go(String(new FormData(e.currentTarget).get('link') ?? ''));
  };

  return (
    <main className="page" style={{ maxWidth: 520 }}>
      <div className="topbar">
        <h1 style={{ margin: 0 }}>{t('join.title')}</h1>
        <Link className="btn" to="/">{t('common.back')}</Link>
      </div>
      <div className="panel stack">
        <video ref={video} muted style={{ width: '100%', borderRadius: 4, background: '#000', display: scanning ? 'block' : 'none' }} />
        {scanning ? (
          <button className="btn" onClick={stop}>{t('join.stopScan')}</button>
        ) : (
          <button className="btn btn-primary" onClick={() => void scan()}>{t('join.scan')}</button>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <form onSubmit={paste}>
          <div className="field">
            <label htmlFor="link">{t('join.pasteLabel')}</label>
            <input id="link" name="link" className="data" autoComplete="off" />
          </div>
          <button className="btn" type="submit">{t('join.open')}</button>
        </form>
      </div>
    </main>
  );
}

function JoinForm({ token }: { token: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const orgaToken = useSession((s) => s.token);
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<InvitePreview>(`/invites/${token}/preview`, { as: 'none' })
      .then(setPreview)
      .catch((err: unknown) => setError(errorMessage(err, t, i18n.language)));
  }, [token, t, i18n.language]);

  // Une partie finie depuis ne compte plus parmi celles où l'on est connecté.
  useEffect(() => void refreshGames(), []);

  const accept = async (body: object, as: 'none' | 'orga') => {
    if (as === 'none' && !confirmOverflow(false, t)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<AcceptInviteResponse>(`/invites/${token}/accept`, { as, method: 'POST', body });
      if (res.kind === 'player') {
        enter(res);
        navigate('/app', { replace: true });
      } else {
        navigate(`/console/games/${res.gameId}`, { replace: true });
      }
    } catch (err) {
      setError(err instanceof ApiRequestError && err.code === 'GAME_NOT_JOINABLE' ? t('join.notOpen') : errorMessage(err, t, i18n.language));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void accept(
      { nickname: f.get('nickname'), callsign: String(f.get('callsign') ?? '') || null, individualRole: f.get('individualRole') },
      'none',
    );
  };

  return (
    <main className="page" style={{ maxWidth: 520 }}>
      <div className="topbar">
        <h1 style={{ margin: 0 }}>{t('join.title')}</h1>
        <Link className="btn" to="/">{t('common.back')}</Link>
      </div>
      {error && <p className="error panel" role="alert">{error}</p>}
      {preview && (
        <div className="panel">
          <p className="dim" style={{ margin: 0 }}>{t('join.youJoin')}</p>
          <h2 style={{ color: 'var(--gold)' }}>{preview.gameName}</h2>
          <ul className="rows">
            {preview.teamName && <li className="row"><span className="dim">{t('join.inTeam')}</span><strong>{preview.teamName}</strong></li>}
            <li className="row"><span className="dim">{t('join.asRank')}</span><strong>{preview.rankLabel}</strong></li>
            {preview.unitName && <li className="row"><span className="dim">{t('join.inUnit')}</span><strong>{preview.unitName}</strong></li>}
          </ul>

          {preview.level === LEVEL.orga ? (
            <div className="stack" style={{ marginTop: '1rem' }}>
              <p>{t('join.orgaInvite')}</p>
              {orgaToken ? (
                <button className="btn btn-primary" disabled={busy} onClick={() => void accept({}, 'orga')}>{t('join.orgaAccept')}</button>
              ) : (
                <>
                  <p className="dim">{t('join.orgaLogin')}</p>
                  <Link className="btn btn-primary" to="/console/login">{t('auth.login')}</Link>
                </>
              )}
            </div>
          ) : (
            <form onSubmit={submit} style={{ marginTop: '1rem' }}>
              <div className="field">
                <label htmlFor="nickname">{t('join.nickname')}</label>
                <input id="nickname" name="nickname" required minLength={2} maxLength={30} autoComplete="nickname" />
              </div>
              <div className="field">
                <label htmlFor="callsign">{t('join.callsign')}</label>
                <input id="callsign" name="callsign" maxLength={20} className="data" autoCapitalize="characters" />
              </div>
              <div className="field">
                <label htmlFor="role">{t('join.role')}</label>
                <select id="role" name="individualRole" defaultValue="rifleman">
                  {INDIVIDUAL_ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
                </select>
              </div>
              <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: '100%' }}>{t('join.submit')}</button>
            </form>
          )}
        </div>
      )}
    </main>
  );
}

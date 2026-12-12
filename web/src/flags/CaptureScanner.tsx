import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { startQrScan } from '../platform/qrScanner';

/**
 * Scan du QR d'un drapeau (D71) : caméra, ou code tapé à la main si la caméra
 * manque. Le texte lu part tel quel au serveur, qui seul juge s'il est bon.
 */
export function CaptureScanner({ busy, onCode, onCancel }: { busy: boolean; onCode: (text: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const [cameraError, setCameraError] = useState(false);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    let cancelled = false;
    if (!video.current) return;
    startQrScan(video.current, (text) => onCodeRef.current(text)).then(
      (stop) => {
        if (cancelled) stop();
        else stopRef.current = stop;
      },
      () => !cancelled && setCameraError(true),
    );
    return () => {
      cancelled = true;
      stopRef.current?.();
    };
  }, []);

  const typed = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
    if (code) onCode(code);
  };

  return (
    <div className="stack">
      <video ref={video} muted className="flag-scan-video" style={{ display: cameraError ? 'none' : 'block' }} />
      <p className="hint">{cameraError ? t('flags.cameraError') : t('flags.scanHint')}</p>
      <form onSubmit={typed} className="field-row">
        <input name="code" className="data" autoComplete="off" autoCapitalize="characters" placeholder={t('flags.codePlaceholder')} aria-label={t('flags.code')} />
        <button className="btn" type="submit" disabled={busy}>{t('flags.captureTyped')}</button>
      </form>
      <button className="btn" type="button" onClick={onCancel}>{t('common.cancel')}</button>
    </div>
  );
}

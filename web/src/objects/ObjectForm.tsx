import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ARROW_STYLES, FILL_PATTERNS, MARKER_AFFILIATIONS, type ArrowStyle, type FillPattern, type LinePattern, type MapObjectKind, type MapObjectStyle, type ShareScope } from '@bse/shared';
import { IconPicker } from './IconPicker';
import { iconEntry, iconFile } from './render';
import { iconLabel, iconUrl, isColorable } from '../icons';
import type { ShareValue } from './many';

/** Couleurs proposées : les 4 affiliations OTAN, puis des couleurs libres (§4.5). */
export const PALETTE = ['#4DA3FF', '#FF4D4D', '#4DCC66', '#FFD24D', '#FFFFFF', '#FF9F1C', '#B07CFF', '#0A0F0F'];
export const AFFILIATION_COLOR: Record<string, string> = { friend: '#4DA3FF', hostile: '#FF4D4D', neutral: '#4DCC66', unknown: '#FFD24D' };

/** Trait : plein, pointillés, ou un motif (barbelés, fortification). */
export const STROKES = ['solid', 'dashed', 'barbed', 'fortified'] as const;
export type Stroke = (typeof STROKES)[number];
export const strokeOf = (s: { dashed?: boolean; pattern?: LinePattern }): Stroke =>
  s.pattern && s.pattern !== 'none' ? s.pattern : s.dashed ? 'dashed' : 'solid';
export const strokeStyle = (s: Stroke): { dashed: boolean; pattern: LinePattern } =>
  s === 'barbed' || s === 'fortified' ? { dashed: false, pattern: s } : { dashed: s === 'dashed', pattern: 'none' };

export interface FormValue {
  style: Partial<MapObjectStyle>;
  label: string;
  comment: string;
  shareScope: ShareScope;
  recipientMembershipId: string | null;
  /** Équipe destinataire d'un objet de l'orga (portée `team`). */
  teamId?: string | null;
}

interface Props {
  kind: MapObjectKind;
  initial: FormValue;
  /** Coéquipiers à qui l'on peut envoyer l'objet (§4.5 : un destinataire). */
  teammates: Array<{ id: string; name: string }>;
  hasUnit: boolean;
  /** L'orga modifie mais ne choisit pas la portée à la place du joueur. */
  showShare?: boolean;
  /** Mode orga : partage à toutes les équipes, à l'une d'elles, ou aux orgas seulement. */
  orgaTeams?: Array<{ id: string; name: string }>;
  submitLabel: string;
  /** Aperçu d'une photo avant l'envoi (D64). */
  preview?: string;
  onSubmit: (v: FormValue) => void;
  onCancel: () => void;
}

/** Formulaire commun pose / modification : faction ou couleur, trait, étiquette, partage. */
export function ObjectForm({ kind, initial, teammates, hasUnit, showShare = true, orgaTeams, submitLabel, preview, onSubmit, onCancel }: Props) {
  const { t } = useTranslation();
  const [v, setV] = useState<FormValue>(initial);
  const [picking, setPicking] = useState(false);
  const set = (patch: Partial<FormValue>) => setV((cur) => ({ ...cur, ...patch }));
  const setStyle = (patch: Partial<MapObjectStyle>) => setV((cur) => ({ ...cur, style: { ...cur.style, ...patch } }));
  const entry = kind === 'marker' ? iconEntry(v.style.iconKey ?? null) : undefined;
  const variants = entry ? MARKER_AFFILIATIONS.filter((a) => (entry.files as Record<string, string | undefined>)[a]) : [];
  const isShape = kind !== 'marker' && kind !== 'photo';
  const isZone = kind === 'polygon' || kind === 'rectangle' || kind === 'circle';

  // Changer d'icône (D133) : la liste remplace le formulaire, qui garde ses réglages.
  if (picking) {
    return (
      <IconPicker
        start={entry?.category ?? undefined}
        onCancel={() => setPicking(false)}
        onPick={(iconKey) => {
          setStyle({ iconKey });
          setPicking(false);
        }}
      />
    );
  }

  return (
    <form
      className="player-panel object-form"
      aria-label={submitLabel}
      onSubmit={(e) => {
        e.preventDefault();
        if (v.shareScope === 'player' && !v.recipientMembershipId) return;
        if (v.shareScope === 'team' && orgaTeams && !v.teamId) return;
        onSubmit(v);
      }}
    >
      {entry && (
        <div className="object-form-head">
          <img src={iconUrl(iconFile(entry, v.style.affiliation ?? 'friend') ?? '')} alt="" />
          <strong style={{ flex: 1 }}>{iconLabel(entry, t)}</strong>
          <button type="button" className="btn" onClick={() => setPicking(true)}>{t('objects.changeIcon')}</button>
        </div>
      )}

      {/* Faction : seulement si le fichier existe pour cette affiliation (on n'invente pas d'icône). */}
      {variants.length > 1 && (
        <div className="field">
          <span className="field-label">{t('objects.faction')}</span>
          <div className="choice-row" role="radiogroup">
            {variants.map((a) => (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={v.style.affiliation === a}
                className="btn choice"
                style={{ borderColor: AFFILIATION_COLOR[a] }}
                onClick={() => setStyle({ affiliation: a })}
              >
                {t(`objects.affiliation.${a}`)}
              </button>
            ))}
          </div>
        </div>
      )}

      {kind === 'photo' && preview && (
        <div className="object-form-head">
          <img className="photo-preview" src={preview} alt="" style={{ borderColor: v.style.color }} />
          <strong>{t('objects.photo')}</strong>
        </div>
      )}

      {(isShape || kind === 'photo' || isColorable(entry)) && (
        <div className="field">
          <span className="field-label">{t('objects.color')}</span>
          <div className="choice-row" role="radiogroup">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-label={c}
                aria-checked={v.style.color?.toUpperCase() === c}
                className="color-dot"
                style={{ background: c }}
                onClick={() => setStyle({ color: c })}
              />
            ))}
          </div>
        </div>
      )}

      {isShape && (
        <div className="field-grid">
          <div className="field">
            <label htmlFor="o-width">{t('objects.width')}</label>
            <input id="o-width" type="range" min={1} max={10} value={v.style.width ?? 3} onChange={(e) => setStyle({ width: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label htmlFor="o-stroke">{t('objects.lineStyle')}</label>
            <select id="o-stroke" value={strokeOf(v.style)} onChange={(e) => setStyle(strokeStyle(e.target.value as Stroke))}>
              {STROKES.map((s) => <option key={s} value={s}>{t(`objects.stroke.${s}`)}</option>)}
            </select>
          </div>
          {kind === 'arrow' && (
            <div className="field">
              <label htmlFor="o-arrow">{t('objects.arrowStyle')}</label>
              <select id="o-arrow" value={v.style.arrowStyle ?? 'line'} onChange={(e) => setStyle({ arrowStyle: e.target.value as ArrowStyle })}>
                {ARROW_STYLES.map((a) => <option key={a} value={a}>{t(`objects.arrowStyles.${a}`)}</option>)}
              </select>
            </div>
          )}
          {isZone && (
            <div className="field">
              <label htmlFor="o-fill">{t('objects.fill')}</label>
              <select
                id="o-fill"
                value={v.style.fill ? (v.style.fillPattern ?? 'solid') : 'none'}
                onChange={(e) => setStyle(e.target.value === 'none' ? { fill: false } : { fill: true, fillPattern: e.target.value as FillPattern })}
              >
                <option value="none">{t('objects.fillKind.none')}</option>
                {FILL_PATTERNS.map((f) => <option key={f} value={f}>{t(`objects.fillKind.${f}`)}</option>)}
              </select>
            </div>
          )}
          {isZone && v.style.fill && (
            <div className="field">
              <label htmlFor="o-opacity">{t('objects.opacity')}</label>
              <input id="o-opacity" type="range" min={0.05} max={0.8} step={0.05} value={v.style.fillOpacity ?? 0.2} onChange={(e) => setStyle({ fillOpacity: Number(e.target.value) })} />
            </div>
          )}
        </div>
      )}

      <div className="field">
        <label htmlFor="o-label">{t('objects.label')}</label>
        <input id="o-label" maxLength={60} value={v.label} onChange={(e) => set({ label: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="o-comment">{t('objects.comment')}</label>
        <input id="o-comment" maxLength={500} value={v.comment} onChange={(e) => set({ comment: e.target.value })} />
      </div>
      {/* Orga : l'heure de pose n'est écrite sur la carte que si elle le demande (D70). */}
      {orgaTeams && (
        <label className="field-row">
          <input type="checkbox" checked={v.style.showTime !== false} onChange={(e) => setStyle({ showTime: e.target.checked })} /> {t('objects.showTime')}
        </label>
      )}

      {showShare && <ShareField value={v} onChange={(share) => share && set(share)} teammates={teammates} hasUnit={hasUnit} orgaTeams={orgaTeams} />}

      <div className="row-actions">
        <button type="submit" className="btn btn-primary">{submitLabel}</button>
        <button type="button" className="btn" onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}

interface ShareProps extends Pick<Props, 'teammates' | 'hasUnit' | 'orgaTeams'> {
  /** `null` : plusieurs objets à la fois (D168), chacun garde son partage. */
  value: ShareValue | null;
  onChange: (v: ShareValue | null) => void;
}

/** Choix du partage, pour un objet ou pour plusieurs. */
export function ShareField({ value, onChange, teammates, hasUnit, orgaTeams }: ShareProps) {
  const { t } = useTranslation();
  const [canKeep] = useState(value === null);
  const scope = value?.shareScope ?? '';
  return (
    <div className="field">
      <label htmlFor="o-share">{t('objects.share')}</label>
      <select
        id="o-share"
        value={orgaTeams && scope === 'team' ? `team:${value?.teamId ?? ''}` : scope}
        onChange={(e) => {
          const [shareScope, teamId] = e.target.value.split(':') as [ShareScope | '', string | undefined];
          onChange(shareScope ? { shareScope, recipientMembershipId: null, ...(orgaTeams ? { teamId: teamId || null } : {}) } : null);
        }}
      >
        {canKeep && <option value="">{t('objects.many.keepShare')}</option>}
        {orgaTeams ? (
          <>
            <option value="all">{t('objects.scope.all')}</option>
            {orgaTeams.map((tm) => (
              <option key={tm.id} value={`team:${tm.id}`}>{t('objects.scope.teamNamed', { name: tm.name })}</option>
            ))}
            <option value="self">{t('objects.scope.orga')}</option>
          </>
        ) : (
          <>
            <option value="team">{t('objects.scope.team')}</option>
            {hasUnit && <option value="unit">{t('objects.scope.unit')}</option>}
            <option value="player">{t('objects.scope.player')}</option>
            <option value="self">{t('objects.scope.self')}</option>
          </>
        )}
      </select>
      {!orgaTeams && scope === 'player' && (
        <select aria-label={t('objects.recipient')} value={value?.recipientMembershipId ?? ''} required onChange={(e) => onChange({ shareScope: 'player', recipientMembershipId: e.target.value || null })}>
          <option value="">{t('objects.recipient')}</option>
          {teammates.map((m) => (
            <option key={m.id} value={m.id}>{m.name}</option>
          ))}
        </select>
      )}
    </div>
  );
}

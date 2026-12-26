import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type * as maplibregl from 'maplibre-gl';
import type { CreateMapObject, MapGeometry, MapObjectKind, UpdateMapObject } from '@bse/shared';
import { useObjectsLayer } from '../map/objectsLayer';
import { whenStyleReady } from '../map/whenReady';
import { useSettings } from '../state/settings';
import { formatCoords } from '../tools/coords';
import { bearing, circlePolygon, distance, formatBearing, formatDistance, rectangle, simplify } from './geometry';
import { changeFor, movedWith, objectAnchor as anchor } from './many';
import { ManyForm } from './ManyForm';
import type { ShownObject } from './outbox';
import { hhmm } from './render';
import { IconPicker } from './IconPicker';
import { ObjectForm, type FormValue } from './ObjectForm';
import { RadialMenu, type WheelItem } from './RadialMenu';
import { ICON_CATALOG, ICON_CATEGORIES, type IconCategory } from '../icons';
import { iconUrl } from '../icons/catalog';
import { Icon } from '../ui/Icon';
import { hasTypedText } from '../ui/typed';
import { newId } from './outbox';
import { preparePhoto, uploadPhoto, type PreparedPhoto } from './photos';
import { PhotoViewer } from './PhotoViewer';
import { ReportForm } from '../moderation/ReportForm';
import { MAX_POINTS, thin } from '../mapimport/kml';

/** Pose rapide depuis la roue : infanterie ennemie, modifiable ensuite. */
const ENEMY_FILE = ICON_CATALOG.find((e) => e.key === 'infantry')?.files.hostile ?? null;
/** Symbole qui montre chaque catégorie de marqueurs dans la roue (D132). */
const CATEGORY_SAMPLE: Record<IconCategory, string> = {
  units: 'infantry', vehicles: 'nato-truck', equipment: 'nato-heavy-mg', bases: 'structure-fob', points: 'rally-point', missions: 'task-seize',
};
const categoryImage = (c: IconCategory) => iconUrl(ICON_CATALOG.find((e) => e.key === CATEGORY_SAMPLE[c])?.files.friend ?? '');

type LonLat = [number, number];
type Mode =
  | { kind: 'idle' }
  | { kind: 'wheel'; at: LonLat; x: number; y: number }
  | { kind: 'icons'; at: LonLat; start?: IconCategory }
  | { kind: 'create'; objectKind: MapObjectKind; geometry: MapGeometry; style: FormValue['style'] }
  | { kind: 'draw'; objectKind: Exclude<MapObjectKind, 'marker' | 'photo'>; points: LonLat[] }
  | { kind: 'photo'; id: string }
  | { kind: 'selected'; id: string; x: number; y: number }
  | { kind: 'info'; id: string }
  | { kind: 'edit'; id: string }
  | { kind: 'move'; id: string }
  /** Plusieurs objets choisis un par un (D168) ; le premier sert de repère au déplacement. */
  | { kind: 'many'; ids: string[]; step: 'pick' | 'move' | 'edit' };

interface Props {
  map: maplibregl.Map | null;
  objects: ShownObject[];
  create: (body: Omit<CreateMapObject, 'id'>) => unknown;
  update: (id: string, body: UpdateMapObject) => void;
  remove: (id: string) => void;
  canEdit: (o: ShownObject) => boolean;
  /** Peut poser des objets (et donc choisir leur partage). */
  canCreate: boolean;
  /** Mode orga (préparation de la carte) : équipes proposées au partage. */
  orgaTeams?: Array<{ id: string; name: string }>;
  myPosition: LonLat | null;
  teammates: Array<{ id: string; name: string }>;
  hasUnit: boolean;
  /** Défaut de partage des nouveaux objets. */
  defaultScope?: FormValue['shareScope'];
  /** Outils (§4.7) : mesure depuis la roue, suivi « bloodhound » d'un objet. */
  onMeasure?: (at: LonLat) => void;
  /** Cheminement par points de passage depuis le point touché. */
  onRoute?: (at: LonLat) => void;
  onTrack?: (o: ShownObject) => void;
  /** Ligne de vue (D86) depuis un point touché ou un objet. */
  onSight?: (at: LonLat, name: string) => void;
  /** Entrées de la roue retirées par l'orga (profils d'options, D95) : 'markers', 'photos', 'measure'. */
  hidden?: readonly string[];
  /** Perks de l'équipe (§5), lancés depuis la roue sur le point touché. */
  perks?: Array<{ id: string; label: string; icon: ReactNode; disabled: boolean; onLaunch: (at: LonLat) => void }>;
  /** Un autre outil occupe les touches sur la carte (mesure en cours). */
  paused?: boolean;
  /** Partie courante : permet de poser des photos (D64). */
  gameId?: string | null;
  /** App joueur : signaler un élément d'un autre joueur, bloquer son auteur (D108). */
  reportAs?: { membershipId: string };
  /**
   * Appui long ou clic droit sur un élément d'une autre couche (drapeau) : s'il le prend
   * en charge (renvoie vrai), la roue ne s'ouvre pas. Un appui un peu long sur un drapeau
   * l'ouvre donc au lieu de proposer d'ajouter un élément.
   */
  onPressFeature?: (point: { x: number; y: number }) => boolean;
  /** Joueur sous le doigt (D121) : sa roue passe avant celle d'un objet au même endroit. */
  memberAt?: (point: { x: number; y: number }) => boolean;
  /** Un tracé, un déplacement ou une roue est en cours : les touches sur la carte lui reviennent. */
  onBusy?: (busy: boolean) => void;
}

const LONG_PRESS_MS = 550;
const DRAFT = 'draw-draft';
const DEFAULT_STYLE = { color: '#FFD24D', width: 3, dashed: false, fill: false, fillOpacity: 0.2 };

function draftGeometry(kind: Exclude<MapObjectKind, 'marker' | 'photo'>, pts: LonLat[]): MapGeometry | null {
  if (kind === 'line' || kind === 'arrow') return pts.length >= 2 ? { type: 'LineString', coordinates: pts } : null;
  if (kind === 'rectangle') return pts.length >= 2 ? { type: 'Polygon', coordinates: [rectangle(pts[0]!, pts[1]!)] } : null;
  if (kind === 'circle') return pts.length >= 2 ? { type: 'Point', coordinates: pts[0]! } : null;
  return pts.length >= 3 ? { type: 'Polygon', coordinates: [[...pts, pts[0]!]] } : null;
}

/** Nombre de points qui termine le tracé de lui-même (rectangle, cercle). */
const AUTO_FINISH: Partial<Record<MapObjectKind, number>> = { rectangle: 2, circle: 2 };

/**
 * Outils de carte (§4.5, §4.6) : appui long → roue ; Marqueurs → icône →
 * faction et partage ; Traits / Zones → tracé par touches successives ; tap
 * sur un objet → roue d'édition.
 */
export function MapObjectTools(props: Props) {
  const { map, objects, canEdit, canCreate, myPosition } = props;
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>({ kind: 'idle' });
  const [reporting, setReporting] = useState(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const objectsRef = useRef(objects);
  objectsRef.current = objects;
  const pausedRef = useRef(props.paused);
  pausedRef.current = props.paused;
  const pressFeatureRef = useRef(props.onPressFeature);
  pressFeatureRef.current = props.onPressFeature;
  const memberAtRef = useRef(props.memberAt);
  memberAtRef.current = props.memberAt;
  const { onBusy } = props;
  const busy = mode.kind !== 'idle';
  useEffect(() => onBusy?.(busy), [onBusy, busy]);
  const [toast, setToast] = useState<string | null>(null);
  // Tracé à main levée (D116) : le choix reste d'un tracé à l'autre.
  const [free, setFree] = useState(false);
  const freehand = free && mode.kind === 'draw' && !AUTO_FINISH[mode.objectKind];
  // Photo (D64) : point visé, puis image réduite en attendant la validation du formulaire.
  const fileInput = useRef<HTMLInputElement>(null);
  const photoAt = useRef<LonLat | null>(null);
  const photo = useRef<PreparedPhoto | null>(null);

  const selectedId = mode.kind === 'selected' || mode.kind === 'info' || mode.kind === 'edit' || mode.kind === 'move' || mode.kind === 'photo' ? mode.id : null;
  const selected = selectedId ? objects.find((o) => o.id === selectedId) : undefined;
  useEffect(() => setReporting(false), [selectedId]);
  const manyIds = mode.kind === 'many' ? mode.ids : null;
  // Un objet choisi qui disparaît (supprimé par un autre, plus partagé) sort du groupe.
  const chosen = manyIds ? manyIds.flatMap((id) => objects.find((o) => o.id === id && canEdit(o)) ?? []) : [];
  const highlighted = useMemo(() => manyIds ?? (selectedId ? [selectedId] : []), [manyIds, selectedId]);

  /** Point de la carte → coordonnées écran (la roue est en position fixe ; la carte peut ne pas remplir l'écran). */
  const toScreen = (p: { x: number; y: number }) => {
    const rect = map?.getContainer().getBoundingClientRect();
    return { x: p.x + (rect?.left ?? 0), y: p.y + (rect?.top ?? 0) };
  };

  useObjectsLayer(map, objects, highlighted, (id, at) => {
    const m = modeRef.current.kind;
    if (pausedRef.current) return;
    if (modeRef.current.kind === 'many') {
      const { ids, step } = modeRef.current;
      const o = objectsRef.current.find((x) => x.id === id);
      if (step !== 'pick' || !o) return;
      if (!canEdit(o)) return flash(t('objects.many.notYours'));
      return setMode({ kind: 'many', step, ids: ids.includes(o.id) ? ids.filter((x) => x !== o.id) : [...ids, o.id] });
    }
    if (m === 'draw' || m === 'move' || m === 'wheel') return;
    if ((m === 'create' || m === 'edit' || m === 'info') && hasTypedText()) return;
    if (id && memberAtRef.current?.(at)) return;
    // Toucher une photo l'agrandit ; ses actions sont dans la visionneuse.
    const o = id ? objectsRef.current.find((x) => x.id === id) : undefined;
    if (o?.kind === 'photo') return setMode({ kind: 'photo', id: o.id });
    setMode(id ? { kind: 'selected', id, ...toScreen(at) } : { kind: 'idle' });
  });

  // Un objet sélectionné qui disparaît (supprimé, plus partagé) ferme la roue.
  useEffect(() => {
    if (selectedId && !selected) setMode({ kind: 'idle' });
  }, [selectedId, selected]);

  // Appui long (doigt) ou clic droit (souris) → roue.
  useEffect(() => {
    if (!map || !canCreate) return;
    let timer = 0;
    let start: { x: number; y: number } | null = null;
    const open = (e: { lngLat: maplibregl.LngLat; point: maplibregl.Point }) => {
      if (pausedRef.current || (modeRef.current.kind !== 'idle' && modeRef.current.kind !== 'selected')) return;
      if (pressFeatureRef.current?.(e.point)) return;
      navigator.vibrate?.(15);
      const rect = map.getContainer().getBoundingClientRect();
      setMode({ kind: 'wheel', at: [e.lngLat.lng, e.lngLat.lat], x: e.point.x + rect.left, y: e.point.y + rect.top });
    };
    const touchStart = (e: maplibregl.MapTouchEvent) => {
      if (e.points.length !== 1) return;
      start = { x: e.point.x, y: e.point.y };
      window.clearTimeout(timer);
      timer = window.setTimeout(() => open(e), LONG_PRESS_MS);
    };
    const touchMove = (e: maplibregl.MapTouchEvent) => {
      if (start && Math.hypot(e.point.x - start.x, e.point.y - start.y) > 10) window.clearTimeout(timer);
    };
    const cancel = () => window.clearTimeout(timer);
    const context = (e: maplibregl.MapMouseEvent) => {
      e.preventDefault();
      // Sur mobile, l'appui long déclenche aussi contextmenu : la minuterie a déjà ouvert la roue.
      if (modeRef.current.kind === 'wheel') return;
      window.clearTimeout(timer);
      open(e);
    };
    map.on('touchstart', touchStart);
    map.on('touchmove', touchMove);
    map.on('touchend', cancel);
    map.on('touchcancel', cancel);
    map.on('dragstart', cancel);
    map.on('contextmenu', context);
    return () => {
      window.clearTimeout(timer);
      map.off('touchstart', touchStart);
      map.off('touchmove', touchMove);
      map.off('touchend', cancel);
      map.off('touchcancel', cancel);
      map.off('dragstart', cancel);
      map.off('contextmenu', context);
    };
  }, [map, canCreate]);

  // Touches sur la carte pendant un tracé ou un déplacement.
  useEffect(() => {
    if (!map) return;
    const click = (e: maplibregl.MapMouseEvent) => {
      const m = modeRef.current;
      const p: LonLat = [e.lngLat.lng, e.lngLat.lat];
      if (m.kind === 'draw') {
        if (freehand) return;
        const points = [...m.points, p];
        const auto = AUTO_FINISH[m.objectKind];
        if (auto && points.length >= auto) finishDraw({ ...m, points });
        else setMode({ ...m, points });
      } else if (m.kind === 'move') {
        const o = objects.find((x) => x.id === m.id);
        if (o) props.update(o.id, { geometry: movedWith(o, [o], p)[0]!.geometry });
        setMode({ kind: 'idle' });
      } else if (m.kind === 'many' && m.step === 'move') {
        if (chosen[0]) for (const { id, geometry } of movedWith(chosen[0], chosen, p)) props.update(id, { geometry });
        setMode({ kind: 'idle' });
      }
    };
    map.on('click', click);
    return () => {
      map.off('click', click);
    };
  });

  // Main levée : un doigt (ou la souris) dessine, deux doigts déplacent et zooment la carte.
  useEffect(() => {
    if (!map || !freehand) return;
    let stroke: Array<{ x: number; y: number; at: LonLat }> | null = null;
    let before: LonLat[] = [];
    const show = (points: LonLat[]) => setMode((m) => (m.kind === 'draw' ? { ...m, points } : m));
    const point = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => ({ x: e.point.x, y: e.point.y, at: [e.lngLat.lng, e.lngLat.lat] as LonLat });
    const start = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      if ('points' in e ? e.points.length > 1 : e.originalEvent.button !== 0) {
        if (stroke) show(before);
        stroke = null;
        return;
      }
      e.preventDefault(); // la carte ne bouge pas sous le doigt
      const m = modeRef.current;
      // Un point seul est celui de l'appui long : le tracé part du doigt. Sinon il continue le précédent.
      before = m.kind === 'draw' && m.points.length > 1 ? m.points : [];
      stroke = [point(e)];
    };
    const move = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      if (!stroke) return;
      const p = point(e);
      const last = stroke[stroke.length - 1]!;
      if (Math.hypot(p.x - last.x, p.y - last.y) < 4) return;
      stroke.push(p);
      show([...before, ...stroke.map((s) => s.at)]);
    };
    const end = () => {
      if (stroke && stroke.length > 1) show([...before, ...simplify(stroke, 2).map((s) => s.at)]);
      stroke = null;
    };
    // Deux doigts côte à côte qui montent inclinent la carte (3D) : ici ils doivent la déplacer.
    const pitch = map.touchPitch.isEnabled();
    map.touchPitch.disable();
    map.on('mousedown', start);
    map.on('touchstart', start);
    map.on('mousemove', move);
    map.on('touchmove', move);
    // Sur la fenêtre : le doigt ou la souris peut finir hors de la carte.
    window.addEventListener('mouseup', end);
    window.addEventListener('touchend', end);
    window.addEventListener('touchcancel', end);
    return () => {
      if (pitch) map.touchPitch.enable();
      map.off('mousedown', start);
      map.off('touchstart', start);
      map.off('mousemove', move);
      map.off('touchmove', move);
      window.removeEventListener('mouseup', end);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    };
  }, [map, freehand]);

  // Aperçu du tracé en cours.
  useEffect(() => {
    if (!map) return;
    const pts = mode.kind === 'draw' ? mode.points : [];
    const features: Array<Record<string, unknown>> = (freehand ? [] : pts).map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } }));
    if (mode.kind === 'draw' && pts.length >= 2) {
      const line: LonLat[] =
        mode.objectKind === 'rectangle'
          ? rectangle(pts[0]!, pts[1]!)
          : mode.objectKind === 'circle'
            ? circlePolygon(pts[0]!, distance(pts[0]!, pts[1]!))
            : mode.objectKind === 'polygon'
              ? [...pts, pts[0]!]
              : pts;
      features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
    }
    const data = { type: 'FeatureCollection', features } as maplibregl.GeoJSONSourceSpecification['data'];
    const draw = () => {
      if (!whenStyleReady(map, draw)) return;
      const src = map.getSource(DRAFT) as maplibregl.GeoJSONSource | undefined;
      if (src) return src.setData(data);
      map.addSource(DRAFT, { type: 'geojson', data });
      map.addLayer({ id: `${DRAFT}-line`, type: 'line', source: DRAFT, paint: { 'line-color': '#FFFFFF', 'line-width': 2, 'line-dasharray': [1, 1] } });
      map.addLayer({ id: `${DRAFT}-pts`, type: 'circle', source: DRAFT, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': '#C9A23A', 'circle-stroke-color': '#0A0F0F', 'circle-stroke-width': 2 } });
    };
    draw();
    map.on('style.load', draw);
    return () => {
      map.off('style.load', draw);
    };
  }, [map, mode, freehand]);

  function finishDraw(m: Extract<Mode, { kind: 'draw' }>) {
    const geometry = draftGeometry(m.objectKind, thin(m.points, MAX_POINTS - 1));
    if (!geometry) return;
    const style = m.objectKind === 'circle' ? { ...DEFAULT_STYLE, radius: Math.max(1, Math.round(distance(m.points[0]!, m.points[1]!))) } : DEFAULT_STYLE;
    setMode({ kind: 'create', objectKind: m.objectKind, geometry, style });
  }

  const coordFormat = useSettings((st) => st.coordFormat);
  const markerMenu = useSettings((st) => st.markerMenu);
  const flash = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((cur) => (cur === text ? null : cur)), 6000);
  };

  const close = () => setMode({ kind: 'idle' });

  async function pickPhoto(file: File | undefined) {
    const at = photoAt.current;
    if (!file || !at) return;
    try {
      photo.current = await preparePhoto(file);
    } catch {
      return flash(t('objects.photoUnreadable'));
    }
    setMode({ kind: 'create', objectKind: 'photo', geometry: { type: 'Point', coordinates: at }, style: { color: '#FFD24D', photoId: newId() } });
  }

  /** L'image part d'abord (il faut du réseau), puis l'objet passe par la file comme les autres. */
  async function submitPhoto(v: FormValue, geometry: MapGeometry, style: FormValue['style']) {
    const prepared = photo.current;
    const gameId = props.gameId;
    if (!prepared || !gameId || !style.photoId) return;
    close();
    flash(t('objects.photoSending'));
    try {
      await uploadPhoto(gameId, style.photoId, prepared);
    } catch {
      return flash(t('objects.photoFailed'));
    }
    photo.current = null;
    props.create({
      kind: 'photo',
      geometry,
      style: { ...v.style, photoId: style.photoId },
      label: v.label,
      comment: v.comment,
      shareScope: v.shareScope,
      recipientMembershipId: v.recipientMembershipId,
      ...(props.orgaTeams ? { teamId: v.shareScope === 'team' ? (v.teamId ?? null) : null } : {}),
    });
    flash(t('objects.photoPlaced'));
  }
  const scopeLabel = (o: ShownObject) => {
    if (o.ownerMembershipId === null && o.shareScope === 'self') return t('objects.scope.orga');
    if (o.shareScope === 'team' && props.orgaTeams) {
      return t('objects.scope.teamNamed', { name: props.orgaTeams.find((tm) => tm.id === o.teamId)?.name ?? '?' });
    }
    return t(`objects.scope.${o.shareScope}`);
  };
  const defaults: FormValue = { style: {}, label: '', comment: '', shareScope: props.defaultScope ?? 'team', recipientMembershipId: null };

  let wheel: WheelItem[] = [];
  // Profils d'options (D95) : sans marqueurs, ni marqueurs, ni tracés, ni zones, ni ennemi d'un geste.
  const hiddenIds = new Set<string>([
    ...(props.hidden?.includes('markers') ? ['markers', 'lines', 'zones', 'enemy'] : []),
    // Sandbox (D125) : icônes et tracés se bloquent séparément.
    ...(props.hidden?.includes('icons') ? ['markers', 'enemy'] : []),
    ...(props.hidden?.includes('drawings') ? ['lines', 'zones'] : []),
    ...(props.hidden?.includes('photos') ? ['photo'] : []),
    ...(props.hidden?.includes('measure') ? ['measure'] : []),
  ]);
  if (mode.kind === 'wheel') {
    const shapes = (kinds: Array<[Exclude<MapObjectKind, 'marker' | 'photo'>, string]>): WheelItem[] =>
      kinds.map(([k, icon]) => ({ id: k, label: t(`objects.kind.${k}`), icon, onSelect: () => setMode({ kind: 'draw', objectKind: k, points: [mode.at] }) }));
    wheel = [
      {
        id: 'markers',
        label: t('objects.markers'),
        icon: '⌖',
        ...(markerMenu === 'wheel'
          ? { children: ICON_CATEGORIES.map((c) => ({ id: c, label: t(`objects.iconCategory.${c}`), icon: '⌖', image: categoryImage(c), onSelect: () => setMode({ kind: 'icons' as const, at: mode.at, start: c }) })) }
          : { onSelect: () => setMode({ kind: 'icons', at: mode.at }) }),
      },
      { id: 'lines', label: t('objects.lines'), icon: '↗', children: shapes([['line', '╱'], ['arrow', '↗']]) },
      { id: 'zones', label: t('objects.zones'), icon: '⬠', children: shapes([['polygon', '⬠'], ['rectangle', '▭'], ['circle', '◯']]) },
      {
        id: 'measure',
        label: t('tools.measure'),
        icon: '⟷',
        disabled: !props.onMeasure,
        onSelect: () => {
          props.onMeasure?.(mode.at);
          close();
        },
      },
      ...(props.onRoute
        ? [
            {
              id: 'route',
              label: t('route.title'),
              icon: '⋯',
              onSelect: () => {
                props.onRoute?.(mode.at);
                close();
              },
            },
          ]
        : []),
      ...(props.onSight
        ? [
            {
              id: 'sight',
              label: t('tools.sight'),
              icon: <Icon name="eye" />,
              onSelect: () => {
                props.onSight?.(mode.at, t('tools.sightPoint'));
                close();
              },
            },
          ]
        : []),
      // Sans perks du tout (console, sortie rapide D59) : l'entrée disparaît de la roue.
      ...(props.perks
        ? [
            {
              id: 'perks',
              label: t('perks.title'),
              icon: <Icon name="perks" />,
              disabled: !props.perks.length,
              children: props.perks.map((p) => ({
                id: p.id,
                label: p.label,
                icon: p.icon,
                disabled: p.disabled,
                onSelect: () => {
                  p.onLaunch(mode.at);
                  close();
                },
              })),
            },
          ]
        : []),
      ...(props.gameId
        ? [
            {
              id: 'photo',
              label: t('objects.photo'),
              icon: <Icon name="camera" />,
              onSelect: () => {
                // Le sélecteur s'ouvre dans le geste du doigt (sinon le navigateur le bloque) : appareil photo ou galerie.
                photoAt.current = mode.at;
                fileInput.current?.click();
                close();
              },
            },
          ]
        : []),
      // Un geste : un ennemi signalé là où on a appuyé, avec le partage par défaut. On le modifie ensuite comme tout marqueur.
      ...(ENEMY_FILE
        ? [
            {
              id: 'enemy',
              label: t('objects.enemy'),
              icon: '◆',
              image: iconUrl(ENEMY_FILE),
              hostile: true,
              pinLeft: true,
              onSelect: () => {
                props.create({
                  kind: 'marker',
                  geometry: { type: 'Point', coordinates: mode.at },
                  // Orga : sans heure sur la carte (D70) ; elle peut l'afficher en modifiant l'objet.
                  style: { iconKey: 'infantry', affiliation: 'hostile', color: '#FFD24D', ...(props.orgaTeams ? { showTime: false } : {}) },
                  label: '',
                  comment: '',
                  shareScope: defaults.shareScope,
                  recipientMembershipId: null,
                  ...(props.orgaTeams ? { teamId: null } : {}),
                });
                close();
                flash(t('objects.enemyPlaced'));
              },
            },
          ]
        : []),
    ];
  } else if (mode.kind === 'selected' && selected) {
    const editable = canEdit(selected);
    wheel = [
      ...(editable
        ? [
            { id: 'edit', label: t('objects.edit'), icon: '✎', onSelect: () => setMode({ kind: 'edit', id: selected.id }) },
            {
              id: 'move',
              label: t('objects.move'),
              icon: '✥',
              onSelect: () => {
                setMode({ kind: 'move', id: selected.id });
                flash(t('objects.moveHint'));
              },
            },
            { id: 'many', label: t('objects.many.start'), icon: <Icon name="copy" />, onSelect: () => setMode({ kind: 'many', ids: [selected.id], step: 'pick' }) },
          ]
        : []),
      { id: 'info', label: t('objects.info'), icon: 'ℹ', onSelect: () => setMode({ kind: 'info', id: selected.id }) },
      {
        id: 'distance',
        label: t('objects.distance'),
        icon: '⟷',
        disabled: !myPosition,
        onSelect: () => {
          if (!myPosition) return;
          const target = anchor(selected);
          const b = bearing(myPosition, target);
          const { distanceUnit, angleUnit } = useSettings.getState();
          flash(t('objects.distanceResult', { d: formatDistance(distance(myPosition, target), distanceUnit), az: formatBearing(b, angleUnit) }));
          close();
        },
      },
      ...(props.onSight
        ? [
            {
              id: 'sight',
              label: t('tools.sight'),
              icon: <Icon name="eye" />,
              onSelect: () => {
                props.onSight?.(anchor(selected), selected.label || t(`objects.kind.${selected.kind}`));
                close();
              },
            },
          ]
        : []),
      ...(props.onTrack
        ? [
            {
              id: 'track',
              label: t('tools.track'),
              icon: '⟶',
              onSelect: () => {
                props.onTrack?.(selected);
                close();
              },
            },
          ]
        : []),
      ...(editable
        ? [
            {
              id: 'delete',
              label: t('objects.delete'),
              icon: <Icon name="trash" />,
              danger: true,
              onSelect: () => {
                if (!confirm(t('objects.deleteConfirm'))) return;
                props.remove(selected.id);
                close();
              },
            },
          ]
        : []),
    ];
  }

  const shownWheel = mode.kind === 'wheel' ? wheel.filter((w) => !hiddenIds.has(w.id)) : wheel;
  return (
    <>
      {wheel.length > 0 && (mode.kind === 'wheel' || mode.kind === 'selected') && <RadialMenu x={mode.x} y={mode.y} items={shownWheel} onClose={close} />}

      {mode.kind === 'icons' && (
        <IconPicker
          start={mode.start}
          onCancel={close}
          onPick={(iconKey) =>
            setMode({ kind: 'create', objectKind: 'marker', geometry: { type: 'Point', coordinates: mode.at }, style: { iconKey, affiliation: 'hostile', color: '#FFD24D' } })
          }
        />
      )}

      {mode.kind === 'create' && (
        <ObjectForm
          kind={mode.objectKind}
          // Objets de l'orga : sans heure sur la carte, sauf si elle coche « Afficher l'heure » (D70).
          initial={{ ...defaults, style: props.orgaTeams ? { ...mode.style, showTime: false } : mode.style }}
          teammates={props.teammates}
          hasUnit={props.hasUnit}
          orgaTeams={props.orgaTeams}
          submitLabel={t('objects.place')}
          onCancel={close}
          preview={mode.objectKind === 'photo' ? photo.current?.preview : undefined}
          onSubmit={(v) => {
            if (mode.objectKind === 'photo') return void submitPhoto(v, mode.geometry, mode.style);
            props.create({
              kind: mode.objectKind,
              geometry: mode.geometry,
              style: v.style,
              label: v.label,
              comment: v.comment,
              shareScope: v.shareScope,
              recipientMembershipId: v.recipientMembershipId,
              ...(props.orgaTeams ? { teamId: v.shareScope === 'team' ? (v.teamId ?? null) : null } : {}),
            });
            close();
          }}
        />
      )}

      {mode.kind === 'edit' && selected && (
        <ObjectForm
          kind={selected.kind}
          initial={{ style: selected.style, label: selected.label, comment: selected.comment, shareScope: selected.shareScope, recipientMembershipId: selected.recipientMembershipId, teamId: selected.teamId }}
          teammates={props.teammates}
          hasUnit={props.hasUnit || selected.unitId !== null}
          // L'orga ne repartage que ses propres objets ; ceux des joueurs gardent leur portée.
          showShare={canCreate && (!props.orgaTeams || selected.ownerMembershipId === null)}
          orgaTeams={props.orgaTeams}
          submitLabel={t('common.save')}
          onCancel={close}
          onSubmit={(v) => {
            const body: UpdateMapObject = { style: v.style, label: v.label, comment: v.comment };
            if (canCreate && !props.orgaTeams) Object.assign(body, { shareScope: v.shareScope, recipientMembershipId: v.recipientMembershipId });
            if (props.orgaTeams && selected.ownerMembershipId === null) {
              Object.assign(body, { shareScope: v.shareScope, teamId: v.shareScope === 'team' ? (v.teamId ?? null) : null });
            }
            props.update(selected.id, body);
            close();
          }}
        />
      )}

      {mode.kind === 'info' && selected && (
        <div className="player-panel" role="dialog" aria-label={t('objects.info')}>
          <div className="topbar" style={{ marginBottom: '0.5rem' }}>
            <h2 style={{ margin: 0, color: 'var(--gold)' }}>{selected.label || t(`objects.kind.${selected.kind}`)}</h2>
            <button className="btn btn-icon" onClick={close} aria-label={t('common.close')}>✕</button>
          </div>
          <ul className="rows">
            <li className="row"><span className="dim">{t('objects.author')}</span><strong>{selected.ownerName}</strong></li>
            <li className="row"><span className="dim">{t('objects.placedAt')}</span><strong className="data">{hhmm(selected.createdAt)}</strong></li>
            {selected.updatedAt !== selected.createdAt && <li className="row"><span className="dim">{t('objects.updatedAt')}</span><strong className="data">{hhmm(selected.updatedAt)}</strong></li>}
            <li className="row"><span className="dim">{t('objects.share')}</span><strong>{scopeLabel(selected)}</strong></li>
            <li className="row">
              <span className="dim">{selected.geometry.type === 'Point' ? t('tools.coords') : t('objects.coordsCenter')}</span>
              <button
                className="link-button data"
                title={t(`tools.formats.${coordFormat}`)}
                onClick={() => {
                  const [lon, lat] = anchor(selected);
                  void navigator.clipboard?.writeText(formatCoords(lon, lat, coordFormat)).then(() => flash(t('objects.coordsCopied')), () => {});
                }}
              >
                {formatCoords(anchor(selected)[0], anchor(selected)[1], coordFormat)}
              </button>
            </li>
            {selected.comment && <li className="row"><span>{selected.comment}</span></li>}
            {selected.pending && <li className="row hint">{t('objects.pending')}</li>}
          </ul>
          {props.reportAs && props.gameId && !selected.pending && selected.ownerMembershipId !== props.reportAs.membershipId && (
            reporting ? (
              <ReportForm
                gameId={props.gameId}
                kind="object"
                targetId={selected.id}
                author={selected.ownerMembershipId ? { membershipId: selected.ownerMembershipId, name: selected.ownerName } : null}
                onDone={() => setReporting(false)}
              />
            ) : (
              <button className="link-button" onClick={() => setReporting(true)}><Icon name="flag" /> {t('moderation.reportObject')}</button>
            )
          )}
        </div>
      )}

      {mode.kind === 'draw' && (
        <div className={`draw-bar${mode.points.length > 1 ? ' started' : ''}`} role="toolbar" aria-label={t(`objects.kind.${mode.objectKind}`)}>
          <span className="hint">{t(freehand ? 'objects.freehandHint' : `objects.drawHint.${mode.objectKind}`)}</span>
          <div className="row-actions">
            {!AUTO_FINISH[mode.objectKind] && (
              <button className="btn choice" role="switch" aria-checked={free} onClick={() => setFree(!free)}><span aria-hidden>✎</span> {t('objects.freehand')}</button>
            )}
            {freehand
              ? <button className="btn" disabled={mode.points.length <= 1} onClick={() => setMode({ ...mode, points: [] })}>{t('objects.eraseDraft')}</button>
              : <button className="btn" disabled={mode.points.length <= 1} onClick={() => setMode({ ...mode, points: mode.points.slice(0, -1) })}>{t('objects.undo')}</button>}
            {!AUTO_FINISH[mode.objectKind] && (
              <button className="btn btn-primary" disabled={!draftGeometry(mode.objectKind, mode.points)} onClick={() => finishDraw(mode)}>{t('objects.finish')}</button>
            )}
            <button className="btn" onClick={close}>{t('common.cancel')}</button>
          </div>
        </div>
      )}

      {mode.kind === 'move' && (
        <div className="draw-bar" role="status">
          <span className="hint">{t('objects.moveHint')}</span>
          <button className="btn" onClick={close}>{t('common.cancel')}</button>
        </div>
      )}

      {mode.kind === 'many' && mode.step !== 'edit' && (
        <div className="draw-bar many-bar" role="toolbar" aria-label={t('objects.many.start')}>
          <span className="hint" aria-live="polite">{mode.step === 'move' ? t('objects.many.moveHint') : t('objects.many.pickHint', { n: chosen.length })}</span>
          <div className="row-actions">
            {mode.step === 'pick' && (
              <>
                <button className="btn" disabled={!chosen.length} onClick={() => setMode({ ...mode, step: 'move' })}>{t('objects.move')}</button>
                <button className="btn" disabled={!chosen.length} onClick={() => setMode({ ...mode, step: 'edit' })}>{t('objects.edit')}</button>
                <button
                  className="btn btn-danger"
                  disabled={!chosen.length}
                  onClick={() => {
                    if (!confirm(t('objects.many.deleteConfirm', { n: chosen.length }))) return;
                    for (const o of chosen) props.remove(o.id);
                    close();
                  }}
                >
                  {t('objects.delete')}
                </button>
              </>
            )}
            <button className="btn" onClick={() => (mode.step === 'move' ? setMode({ ...mode, step: 'pick' }) : close())}>{t('common.cancel')}</button>
          </div>
        </div>
      )}

      {mode.kind === 'many' && mode.step === 'edit' && (
        <ManyForm
          count={chosen.length}
          teammates={props.teammates}
          hasUnit={props.hasUnit}
          orgaTeams={props.orgaTeams}
          onCancel={() => setMode({ ...mode, step: 'pick' })}
          onSubmit={(c) => {
            for (const o of chosen) {
              const body = changeFor(o, c, !!props.orgaTeams);
              if (body) props.update(o.id, body);
            }
            close();
          }}
        />
      )}

      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void pickPhoto(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {mode.kind === 'photo' && selected && (
        <PhotoViewer
          object={selected}
          onClose={close}
          onActions={() => setMode({ kind: 'selected', id: selected.id, x: window.innerWidth / 2, y: window.innerHeight / 2 })}
        />
      )}

      {toast && <div className="map-toast" role="status" onClick={() => setToast(null)}>{toast}</div>}
    </>
  );
}

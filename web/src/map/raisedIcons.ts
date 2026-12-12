import type * as maplibregl from 'maplibre-gl';

/*
 * Icônes surélevées en 3D (D78), à la manière de map.army : quand le relief 3D
 * est activé et la carte inclinée, les symboles (joueurs, escouades, marqueurs,
 * photos, drapeaux, drones) montent au-dessus du sol, reliés à leur point par
 * un mât, avec un pied au sol. Mortiers BSM compris (D79). Les traits, flèches, zones et étiquettes de
 * dessin restent posés sur le terrain.
 *
 * MapLibre ne sait pas élever un symbole : on le décale vers le haut de l'écran
 * (`icon-offset`, en pixels d'écran ; `icon-translate` serait raccourci par la
 * perspective et ne tomberait plus en haut du mât) et on dessine le mât comme un
 * symbole ancré en bas sur le point. La hauteur suit l'inclinaison (rien vue de
 * dessus), par paliers pour ne pas recalculer les symboles à chaque image.
 */

/** Calques qui montent ensemble ; le mât et le pied partent des points du premier. */
const RAISED: ReadonlyArray<{ stem: string; lift: readonly string[] }> = [
  { stem: 'live-members-symbols', lift: ['live-members-symbols'] },
  { stem: 'map-objects-markers', lift: ['map-objects-markers'] },
  { stem: 'flags-icon', lift: ['flags-icon'] },
  { stem: 'drones-icon', lift: ['drones-icon', 'drones-label', 'drones-heading'] },
  { stem: 'mortars-icon', lift: ['mortars-icon'] },
];
/** Hauteur du mât (px) carte inclinée au maximum. */
const MAX_HEIGHT = 70;
/** En dessous de cette inclinaison, la carte reste « à plat ». */
const MIN_PITCH = 8;
const mast = (id: string) => `${id}-mast`;
const foot = (id: string) => `${id}-foot`;

/** Hauteur du mât pour une inclinaison donnée (0 vue de dessus ou sans relief). Pur. */
export function raisedHeight(terrain: boolean, pitch: number): number {
  if (!terrain || pitch < MIN_PITCH) return 0;
  return Math.round((MAX_HEIGHT * Math.sin((pitch * Math.PI) / 180)) / 8) * 8;
}

/** Le mât s'arrête sous le centre de l'icône : il ne traverse pas un symbole à demi transparent (position ancienne). */
const STEM_GAP = 12;

/** Image du mât : trait sombre liseré de clair, de la hauteur voulue. */
function stemImage(height: number, ratio: number): ImageData {
  const w = Math.ceil(4 * ratio);
  const h = Math.max(1, Math.round(Math.max(4, height - STEM_GAP) * ratio));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(232,228,216,0.7)';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#0A0F0F';
  ctx.fillRect(Math.round(ratio), 0, Math.max(1, w - 2 * Math.round(ratio)), h);
  return ctx.getImageData(0, 0, w, h);
}

type Offset = [number, number];
/** Décalage d'origine de chaque calque (tel que son crochet l'a posé), par instance de calque. */
const baseOffsets = new WeakMap<object, Offset>();

/**
 * Branche les icônes surélevées sur une carte. Idempotent : se recale à chaque
 * changement d'inclinaison, de relief ou de style (les calques sont retracés
 * par leurs propres crochets après un changement de fond).
 */
export function enableRaisedIcons(map: maplibregl.Map): () => void {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  // Un calque retiré emporte son mât et son pied, sinon sa source ne pourrait plus être retirée.
  const removeLayer = map.removeLayer.bind(map);
  map.removeLayer = (id: string) => {
    for (const extra of [mast(id), foot(id)]) if (map.getLayer(extra)) removeLayer(extra);
    return removeLayer(id);
  };

  const sync = () => {
    if (!map.getStyle()) return;
    const height = raisedHeight(Boolean(map.getTerrain()), map.getPitch());
    const image = `raised-stem-${height}`;
    if (height > 0 && !map.hasImage(image)) map.addImage(image, stemImage(height, ratio), { pixelRatio: ratio });
    for (const group of RAISED) {
      const base = map.getLayer(group.stem) as (maplibregl.StyleLayer & { source: string }) | undefined;
      if (!base) continue;
      for (const id of group.lift) {
        const layer = map.getLayer(id);
        if (!layer) continue;
        let base = baseOffsets.get(layer);
        if (!base) {
          base = ((map.getLayoutProperty(id, 'icon-offset') as Offset | undefined) ?? [0, 0]) as Offset;
          baseOffsets.set(layer, base);
        }
        const offset: Offset = [base[0], base[1] - height];
        const current = (map.getLayoutProperty(id, 'icon-offset') as Offset | undefined) ?? [0, 0];
        if (current[0] !== offset[0] || current[1] !== offset[1]) map.setLayoutProperty(id, 'icon-offset', offset);
      }
      if (height === 0) {
        for (const extra of [mast(group.stem), foot(group.stem)]) if (map.getLayer(extra)) removeLayer(extra);
        continue;
      }
      const filter = map.getFilter(group.stem) ?? undefined;
      if (!map.getLayer(foot(group.stem))) {
        map.addLayer(
          {
            id: foot(group.stem),
            type: 'circle',
            source: base.source,
            ...(filter ? { filter } : {}),
            paint: { 'circle-radius': 3, 'circle-color': '#0A0F0F', 'circle-stroke-color': '#E8E4D8', 'circle-stroke-width': 1, 'circle-pitch-alignment': 'map' },
          },
          group.stem,
        );
      }
      if (!map.getLayer(mast(group.stem))) {
        map.addLayer(
          {
            id: mast(group.stem),
            type: 'symbol',
            source: base.source,
            ...(filter ? { filter } : {}),
            layout: { 'icon-image': image, 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport' },
          },
          group.stem,
        );
      } else if (map.getLayoutProperty(mast(group.stem), 'icon-image') !== image) {
        map.setLayoutProperty(mast(group.stem), 'icon-image', image);
      }
    }
  };

  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      sync();
    });
  };
  map.on('pitch', schedule);
  map.on('styledata', schedule);
  map.on('terrain', schedule);
  schedule();
  return () => {
    cancelAnimationFrame(frame);
    map.off('pitch', schedule);
    map.off('styledata', schedule);
    map.off('terrain', schedule);
  };
}

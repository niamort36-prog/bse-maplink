import type * as maplibregl from 'maplibre-gl';
import type { BasemapId } from '@bse/shared';

export const NIGHT_LAYER = 'night-red';

/**
 * Mode nuit de la carte du joueur (D164) : ne garde que le rouge du fond de carte et des images superposées. Posée sous les
 * couches métier, elle laisse leurs couleurs aux unités, marqueurs, zones et drapeaux ; le voile sombre de la page les atténue.
 * Couche « custom » : MapLibre n'a pas de mélange « multiplier » pour ses propres couches.
 */
function nightLayer(red: number): maplibregl.CustomLayerInterface {
  let program: WebGLProgram | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  return {
    id: NIGHT_LAYER,
    type: 'custom',
    onAdd(_map, context) {
      const gl = context as WebGL2RenderingContext;
      program = gl.createProgram()!;
      for (const [type, source] of [
        // Un seul triangle, plus grand que l'écran : aucune géométrie à fournir.
        [gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }'],
        [gl.FRAGMENT_SHADER, `#version 300 es\nprecision mediump float;\nout vec4 color;\nvoid main() { color = vec4(${red.toFixed(2)}, 0.0, 0.0, 1.0); }`],
      ] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(program);
      vao = gl.createVertexArray();
    },
    render(context) {
      const gl = context as WebGL2RenderingContext;
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.DST_COLOR, gl.ZERO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    },
    onRemove(_map, context) {
      const gl = context as WebGL2RenderingContext;
      gl.deleteProgram(program);
      gl.deleteVertexArray(vao);
    },
  };
}

/** Première couche métier (donc hors fond, relief en couleur et images superposées). */
export function firstBusinessLayer(map: maplibregl.Map): string | undefined {
  return map.getStyle().layers.find((l) => l.type !== 'background' && l.type !== 'raster' && l.type !== 'color-relief')?.id;
}

export function applyNight(map: maplibregl.Map, on: boolean, basemap: BasemapId) {
  if (!on === !map.getLayer(NIGHT_LAYER)) return;
  // Fonds clairs (plans) : assombris de moitié, sinon un ennemi rouge s'y perd. La photo aérienne est déjà sombre.
  if (on) map.addLayer(nightLayer(basemap === 'ign-ortho' ? 1 : 0.45), firstBusinessLayer(map));
  else map.removeLayer(NIGHT_LAYER);
}

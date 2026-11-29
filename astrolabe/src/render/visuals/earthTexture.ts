/**
 * Earth's land mask, rasterised at start-up from the public-domain Natural Earth 1:50m land
 * polygons (shipped in the `world-atlas` package). Red = land, green = a heavily blurred copy used
 * as a "distance from the coast" proxy for shallow seas, continental interiors and city placement.
 */
import * as THREE from 'three';
import { feature } from 'topojson-client';
import land50 from 'world-atlas/land-50m.json';

let cached: THREE.Texture | null = null;

export function landTexture(maxSize = 4096): THREE.Texture {
  if (cached) return cached;
  const W = maxSize, H = maxSize / 2;
  const sharp = document.createElement('canvas');
  sharp.width = W; sharp.height = H;
  const g = sharp.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff';
  const topo = land50 as any;
  const geo = feature(topo, topo.objects.land) as any;
  const feats = geo.type === 'FeatureCollection' ? geo.features : [geo];
  const X = (lon: number) => (lon + 180) / 360 * W, Y = (lat: number) => (90 - lat) / 180 * H;
  for (const f of feats) {
    const gm = f.geometry;
    const polys: number[][][][] = gm.type === 'Polygon' ? [gm.coordinates] : gm.coordinates;
    for (const poly of polys) {
      g.beginPath();
      for (const ring of poly) {
        for (let k = 0; k < ring.length; k++) {
          const [lon, lat] = ring[k];
          if (k === 0) g.moveTo(X(lon), Y(lat)); else g.lineTo(X(lon), Y(lat));
        }
        g.closePath();
      }
      g.fill('evenodd');
    }
  }
  // Blur by resampling through a tiny canvas (portable: no canvas filter support needed).
  const small = document.createElement('canvas');
  small.width = 128; small.height = 64;
  const sg = small.getContext('2d')!;
  sg.imageSmoothingEnabled = true; sg.imageSmoothingQuality = 'high';
  const mid = document.createElement('canvas');
  mid.width = 512; mid.height = 256;
  const mg = mid.getContext('2d')!;
  mg.imageSmoothingEnabled = true; mg.imageSmoothingQuality = 'high';
  mg.drawImage(sharp, 0, 0, 512, 256);
  sg.drawImage(mid, 0, 0, 128, 64);
  const blur = document.createElement('canvas');
  blur.width = W; blur.height = H;
  const bg = blur.getContext('2d', { willReadFrequently: true })!;
  bg.imageSmoothingEnabled = true; bg.imageSmoothingQuality = 'high';
  bg.drawImage(small, 0, 0, W, H);
  const a = g.getImageData(0, 0, W, H), b = bg.getImageData(0, 0, W, H);
  const ad = a.data, bd = b.data;
  for (let k = 0; k < ad.length; k += 4) { ad[k + 1] = bd[k]; ad[k + 2] = 0; ad[k + 3] = 255; }
  g.putImageData(a, 0, 0);
  const tex = new THREE.CanvasTexture(sharp);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  cached = tex;
  return tex;
}

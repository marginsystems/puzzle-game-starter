import * as THREE from 'three';
import type { ThemePalette } from './config';

export interface ProceduralTextures {
  floorMap: THREE.CanvasTexture;
  floorBump: THREE.CanvasTexture;
  wallMap: THREE.CanvasTexture;
  wallBump: THREE.CanvasTexture;
  iceMap: THREE.CanvasTexture;
  moteSprite: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D context for procedural texture');
  }
  return [canvas, ctx];
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createFloorTextures(palette: ThemePalette): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const [bCanvas, bCtx] = makeCanvas(size);
  const rand = seededRand(4207);

  // Base warm stone fill
  ctx.fillStyle = palette.floorTop;
  ctx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#c8c8c8';
  bCtx.fillRect(0, 0, size, size);

  // Subtle organic travertine speckles
  for (let i = 0; i < 650; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1 + rand() * 3.5;
    const light = rand() > 0.5;
    ctx.fillStyle = light ? 'rgba(255,255,255,0.08)' : 'rgba(55,48,65,0.06)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    bCtx.fillStyle = light ? 'rgba(255,255,255,0.09)' : 'rgba(90,90,90,0.08)';
    bCtx.fillRect(x, y, r, r);
  }

  // Outer bevel frame
  ctx.strokeStyle = palette.floorTrim;
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, size - 10, size - 10);

  bCtx.strokeStyle = '#5a5a5a';
  bCtx.lineWidth = 10;
  bCtx.strokeRect(5, 5, size - 10, size - 10);

  // Inner carved geometric inlay border
  ctx.strokeStyle = 'rgba(130, 120, 110, 0.45)';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(24, 24, size - 48, size - 48);

  bCtx.strokeStyle = '#707070';
  bCtx.lineWidth = 4;
  bCtx.strokeRect(24, 24, size - 48, size - 48);

  // Corner notches
  const corner = 34;
  ctx.fillStyle = 'rgba(165, 146, 108, 0.32)';
  for (const [cx, cy] of [
    [24, 24],
    [size - corner, 24],
    [24, size - corner],
    [size - corner, size - corner],
  ]) {
    ctx.fillRect(cx, cy, 10, 10);
  }

  // Subtle center diamond engraving
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.rotate(Math.PI / 4);
  ctx.strokeStyle = 'rgba(145, 132, 115, 0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(-26, -26, 52, 52);
  ctx.restore();

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bump = new THREE.CanvasTexture(bCanvas);
  bump.anisotropy = 4;

  return { map, bump };
}

function createWallTextures(palette: ThemePalette): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const [bCanvas, bCtx] = makeCanvas(size);
  const rand = seededRand(9012);

  // Deep obsidian slate gradient
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, palette.wallTop);
  grad.addColorStop(1, palette.wallSide);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#b4b4b4';
  bCtx.fillRect(0, 0, size, size);

  // Fine mineral grain
  for (let i = 0; i < 480; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 3;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.09)';
    ctx.fillRect(x, y, w, w);
    bCtx.fillStyle = rand() > 0.5 ? 'rgba(235,235,235,0.08)' : 'rgba(70,70,70,0.08)';
    bCtx.fillRect(x, y, w, w);
  }

  // Horizontal masonry seams
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 3;
  bCtx.strokeStyle = '#383838';
  bCtx.lineWidth = 5;
  for (const y of [64, 148, 212]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(size, y);
    bCtx.stroke();
  }

  // Recessed bronze/gold architectural trim line
  ctx.strokeStyle = palette.wallGold;
  ctx.globalAlpha = 0.65;
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, size - 36, size - 36);
  ctx.globalAlpha = 1;

  // Inner geometric motif
  ctx.strokeStyle = 'rgba(200, 166, 104, 0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, size - 72, size - 72);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bump = new THREE.CanvasTexture(bCanvas);
  bump.anisotropy = 4;

  return { map, bump };
}

function createIceTexture(palette: ThemePalette): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = seededRand(1337);

  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#e3f7ff');
  grad.addColorStop(0.5, palette.iceTop);
  grad.addColorStop(1, '#92d8f8');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Diagonal crystal sheen bands
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.beginPath();
  ctx.moveTo(0, 48);
  ctx.lineTo(150, 0);
  ctx.lineTo(195, 0);
  ctx.lineTo(0, 95);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(80, size);
  ctx.lineTo(size, 95);
  ctx.lineTo(size, 130);
  ctx.lineTo(120, size);
  ctx.closePath();
  ctx.fill();

  // Subtle crystalline fracture lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 16; i += 1) {
    const x0 = 20 + rand() * (size - 40);
    const y0 = 20 + rand() * (size - 40);
    const angle = rand() * Math.PI * 2;
    const len = 18 + rand() * 44;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + Math.cos(angle) * len, y0 + Math.sin(angle) * len);
    ctx.stroke();
  }

  // Border frame
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, size - 8, size - 8);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function createMoteSprite(): THREE.CanvasTexture {
  const size = 64;
  const [canvas, ctx] = makeCanvas(size);
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 252, 232, 1)');
  grad.addColorStop(0.35, 'rgba(180, 240, 255, 0.65)');
  grad.addColorStop(1, 'rgba(120, 200, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createProceduralTextures(palette: ThemePalette): ProceduralTextures {
  const floor = createFloorTextures(palette);
  const wall = createWallTextures(palette);
  const iceMap = createIceTexture(palette);
  const moteSprite = createMoteSprite();

  return {
    floorMap: floor.map,
    floorBump: floor.bump,
    wallMap: wall.map,
    wallBump: wall.bump,
    iceMap,
    moteSprite,
    dispose: () => {
      floor.map.dispose();
      floor.bump.dispose();
      wall.map.dispose();
      wall.bump.dispose();
      iceMap.dispose();
      moteSprite.dispose();
    },
  };
}

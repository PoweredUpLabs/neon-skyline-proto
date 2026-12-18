import * as THREE from 'three';

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export interface SkyscraperSkinTextures {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface RooftopPadSkinTextures {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface CanyonRockSkinTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export interface BridgePanelSkinTextures {
  map: THREE.CanvasTexture;
}

/**
 * Generates procedural cyber-skyscraper glass/concrete curtain-wall PBR textures
 * (albedo + window emissive + glass/mullion roughness) with zero external image files.
 */
export function createSkyscraperSkin(): SkyscraperSkinTextures | null {
  const size = 512;
  const mapCanvas = makeCanvas(size, size);
  const emCanvas = makeCanvas(size, size);
  const roughCanvas = makeCanvas(size, size);
  if (!mapCanvas || !emCanvas || !roughCanvas) return null;

  const mapCtx = mapCanvas.getContext('2d');
  const emCtx = emCanvas.getContext('2d');
  const roughCtx = roughCanvas.getContext('2d');
  if (!mapCtx || !emCtx || !roughCtx) return null;

  const rand = createRng(90210);

  // Dark brushed concrete structural shell + matte roughness base
  mapCtx.fillStyle = '#1b263b';
  mapCtx.fillRect(0, 0, size, size);

  emCtx.fillStyle = '#000000';
  emCtx.fillRect(0, 0, size, size);

  roughCtx.fillStyle = '#d4d4d4';
  roughCtx.fillRect(0, 0, size, size);

  const cols = 16;
  const rows = 24;
  const cellW = size / cols;
  const cellH = size / rows;

  // Subtle concrete panel shading per structural floor
  for (let r = 0; r < rows; r++) {
    const shade = 24 + Math.floor(rand() * 14);
    mapCtx.fillStyle = `rgb(${shade}, ${shade + 11}, ${shade + 28})`;
    mapCtx.fillRect(0, r * cellH, size, cellH);

    // Mechanical equipment / refuge floor bands every 8 floors
    const isMechFloor = r % 8 === 0;
    if (isMechFloor) {
      mapCtx.fillStyle = '#141d2f';
      mapCtx.fillRect(0, r * cellH, size, cellH);
      for (let x = 2; x < size; x += 6) {
        mapCtx.fillStyle = '#0b111e';
        mapCtx.fillRect(x, r * cellH + 4, 3, cellH - 8);
      }
      // Subtle neon architectural cornice line on every 8th floor
      const bandColor = r === 0 ? '#22d3ee' : r === 8 ? '#a855f7' : '#38bdf8';
      emCtx.fillStyle = bandColor;
      emCtx.fillRect(0, r * cellH + cellH - 3, size, 2);
      continue;
    }

    const rowLitBias = 0.25 + rand() * 0.42;
    const suiteWarm = rand() < 0.55;

    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + 4;
      const wy = r * cellH + 4;
      const ww = cellW - 8;
      const wh = cellH - 7;

      // Reflective tinted curtain-wall window bay
      mapCtx.fillStyle = '#25395a';
      mapCtx.fillRect(wx, wy, ww, wh);
      roughCtx.fillStyle = '#2b2b2b'; // glossy architectural glass
      roughCtx.fillRect(wx, wy, ww, wh);

      // Horizontal steel transom reflection line
      mapCtx.fillStyle = '#324b73';
      mapCtx.fillRect(wx, wy + 1, ww, 2);

      // Window illumination in emissiveMap
      const roll = rand();
      if (roll < rowLitBias) {
        const pal = rand();
        let lightHex: string;
        if (suiteWarm && pal < 0.62) {
          lightHex = pal < 0.25 ? '#fef08a' : '#f59e0b';
        } else if (pal < 0.88) {
          lightHex = pal < 0.45 ? '#67e8f9' : '#38bdf8';
        } else {
          lightHex = '#f472b6';
        }
        const alpha = 0.42 + rand() * 0.55;
        emCtx.fillStyle = lightHex;
        emCtx.globalAlpha = alpha;
        emCtx.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
        emCtx.globalAlpha = 1;

        mapCtx.fillStyle = lightHex;
        mapCtx.globalAlpha = alpha * 0.45;
        mapCtx.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
        mapCtx.globalAlpha = 1;
      }
    }
  }

  // Crisp structural mullions & vertical panel joints
  mapCtx.fillStyle = '#0e1525';
  for (let c = 0; c < cols; c++) {
    mapCtx.fillRect(c * cellW, 0, 3, size);
  }
  for (let r = 0; r < rows; r++) {
    mapCtx.fillRect(0, r * cellH, size, 2.5);
  }

  const map = new THREE.CanvasTexture(mapCanvas);
  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);

  for (const tex of [map, emissiveMap, roughnessMap]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
  }
  map.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  return { map, emissiveMap, roughnessMap };
}

/**
 * Generates weathered concrete helipad slabs with expansion seams, hazard caution border,
 * crisp circular landing pad ring, and directional H markings.
 */
export function createRooftopPadSkin(): RooftopPadSkinTextures | null {
  const size = 512;
  const mapCanvas = makeCanvas(size, size);
  const roughCanvas = makeCanvas(size, size);
  if (!mapCanvas || !roughCanvas) return null;

  const mapCtx = mapCanvas.getContext('2d');
  const roughCtx = roughCanvas.getContext('2d');
  if (!mapCtx || !roughCtx) return null;

  const rand = createRng(42077);

  mapCtx.fillStyle = '#253147';
  mapCtx.fillRect(0, 0, size, size);

  roughCtx.fillStyle = '#b8b8b8';
  roughCtx.fillRect(0, 0, size, size);

  // Subtle concrete aggregate noise & expansion panel grid
  const tiles = 8;
  const tileW = size / tiles;
  for (let gx = 0; gx < tiles; gx++) {
    for (let gy = 0; gy < tiles; gy++) {
      const v = 34 + Math.floor(rand() * 14);
      mapCtx.fillStyle = `rgb(${v}, ${v + 12}, ${v + 30})`;
      mapCtx.fillRect(gx * tileW + 2, gy * tileW + 2, tileW - 4, tileW - 4);
      const rv = 155 + Math.floor(rand() * 55);
      roughCtx.fillStyle = `rgb(${rv}, ${rv}, ${rv})`;
      roughCtx.fillRect(gx * tileW + 2, gy * tileW + 2, tileW - 4, tileW - 4);
    }
  }

  // Hazard yellow-black caution perimeter border
  mapCtx.save();
  mapCtx.strokeStyle = '#f59e0b';
  mapCtx.lineWidth = 10;
  mapCtx.setLineDash([18, 14]);
  mapCtx.strokeRect(20, 20, size - 40, size - 40);
  mapCtx.restore();

  // Touchdown ring & illuminated tactical markings
  const cx = size * 0.5;
  const cy = size * 0.5;
  mapCtx.strokeStyle = '#38bdf8';
  mapCtx.lineWidth = 10;
  mapCtx.beginPath();
  mapCtx.arc(cx, cy, 152, 0, Math.PI * 2);
  mapCtx.stroke();

  mapCtx.strokeStyle = '#cbd5e1';
  mapCtx.lineWidth = 4;
  mapCtx.beginPath();
  mapCtx.arc(cx, cy, 128, 0, Math.PI * 2);
  mapCtx.stroke();

  // Outer 'H' landing bars
  mapCtx.fillStyle = '#e2e8f0';
  mapCtx.fillRect(cx - 58, cy - 64, 18, 128);
  mapCtx.fillRect(cx + 40, cy - 64, 18, 128);
  mapCtx.fillRect(cx - 44, cy - 10, 88, 20);

  // Subtle booster scorch wear around center
  const scorch = mapCtx.createRadialGradient(cx, cy, 12, cx, cy, 110);
  scorch.addColorStop(0, 'rgba(6, 10, 18, 0.45)');
  scorch.addColorStop(1, 'rgba(6, 10, 18, 0)');
  mapCtx.fillStyle = scorch;
  mapCtx.beginPath();
  mapCtx.arc(cx, cy, 110, 0, Math.PI * 2);
  mapCtx.fill();

  const map = new THREE.CanvasTexture(mapCanvas);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  for (const tex of [map, roughnessMap]) {
    tex.anisotropy = 4;
  }
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, roughnessMap };
}

/**
 * Generates stratified red-ochre/basalt sedimentary rock canyon textures + matching height bumpMap.
 */
export function createCanyonRockSkin(): CanyonRockSkinTextures | null {
  const size = 512;
  const mapCanvas = makeCanvas(size, size);
  const bumpCanvas = makeCanvas(size, size);
  if (!mapCanvas || !bumpCanvas) return null;

  const mapCtx = mapCanvas.getContext('2d');
  const bumpCtx = bumpCanvas.getContext('2d');
  if (!mapCtx || !bumpCtx) return null;

  const rand = createRng(77123);

  // Stratified sedimentary strata bands
  const palette = [
    [98, 52, 40],
    [126, 70, 48],
    [76, 44, 38],
    [144, 88, 58],
    [58, 36, 34],
  ] as const;

  let y = 0;
  while (y < size) {
    const bandH = 8 + Math.floor(rand() * 22);
    const col = palette[Math.floor(rand() * palette.length)]!;
    const lum = 105 + Math.floor(rand() * 115);

    mapCtx.fillStyle = `rgb(${col[0]}, ${col[1]}, ${col[2]})`;
    bumpCtx.fillStyle = `rgb(${lum}, ${lum}, ${lum})`;

    mapCtx.beginPath();
    bumpCtx.beginPath();
    mapCtx.moveTo(0, y);
    bumpCtx.moveTo(0, y);
    for (let x = 0; x <= size; x += 32) {
      const wave = Math.sin(x * 0.025 + y * 0.04) * 5 + (rand() - 0.5) * 4;
      mapCtx.lineTo(x, y + wave);
      bumpCtx.lineTo(x, y + wave);
    }
    mapCtx.lineTo(size, y + bandH + 8);
    mapCtx.lineTo(0, y + bandH + 8);
    mapCtx.closePath();
    mapCtx.fill();

    bumpCtx.lineTo(size, y + bandH + 8);
    bumpCtx.lineTo(0, y + bandH + 8);
    bumpCtx.closePath();
    bumpCtx.fill();

    // Mineral ledge shadow seam between strata
    mapCtx.fillStyle = 'rgba(20, 12, 14, 0.35)';
    mapCtx.fillRect(0, y + bandH - 1, size, 2);
    bumpCtx.fillStyle = 'rgb(36, 36, 36)';
    bumpCtx.fillRect(0, y + bandH - 1, size, 2);

    y += bandH;
  }

  // Vertical canyon cliff fracture crevices & eroded grit
  for (let i = 0; i < 42; i++) {
    const fx = rand() * size;
    const fy = rand() * size;
    const fh = 36 + rand() * 120;
    const fw = 2 + rand() * 3;
    mapCtx.fillStyle = 'rgba(24, 15, 16, 0.42)';
    bumpCtx.fillStyle = 'rgb(28, 28, 28)';
    mapCtx.fillRect(fx, fy, fw, fh);
    bumpCtx.fillRect(fx, fy, fw, fh);
  }

  const map = new THREE.CanvasTexture(mapCanvas);
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  for (const tex of [map, bumpMap]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
  }
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, bumpMap };
}

/**
 * Generates dark metallic panel decking with glowing guide trim for sky-bridges & viaducts.
 */
export function createBridgePanelSkin(): BridgePanelSkinTextures | null {
  const size = 256;
  const canvas = makeCanvas(size, size);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#1b273e';
  ctx.fillRect(0, 0, size, size);

  // Steel roadway panels & truss joints
  const step = 32;
  for (let x = 0; x < size; x += step) {
    for (let y = 0; y < size; y += step) {
      ctx.strokeStyle = '#0e1626';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 1, step - 2, step - 2);
    }
  }

  // Center lane chevrons / dashed technical strip
  ctx.fillStyle = '#38bdf8';
  for (let z = 8; z < size; z += 32) {
    ctx.fillRect(size * 0.5 - 3, z, 6, 16);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  map.colorSpace = THREE.SRGBColorSpace;
  return { map };
}

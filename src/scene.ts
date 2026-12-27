import * as THREE from 'three';
import { ACTIVE_PALETTE, GAME_CONFIG } from './config';
import type { GridPos, ParsedLevel } from './levels';
import { disposeObjectTree, disposeWebGLRenderer } from './lifecycle';
import { clampPixelRatio, resolveRenderTier, type RenderTier } from './mobile-tier';
import {
  type Direction,
  type MoveResult,
  type SimState,
  isGoalTile,
  isSwitchPressed,
} from './sim';
import { createProceduralTextures, type ProceduralTextures } from './textures';

const TILE = 1.15;

interface TweenPath {
  points: THREE.Vector3[];
  elapsed: number;
  duration: number;
  hopHeight: number;
}

interface PrismVisual {
  id: number;
  group: THREE.Group;
  crystal: THREE.Mesh;
  crystalMat: THREE.MeshStandardMaterial;
  cradle: THREE.Group;
  beam: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  glowLight: THREE.PointLight;
  litAmount: number;
  targetLit: number;
  gridPos: GridPos;
  tween: TweenPath | null;
}

interface GoalVisual {
  x: number;
  y: number;
  ring: THREE.Mesh;
  ringMat: THREE.MeshStandardMaterial;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  coreDisc: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  litAmount: number;
}

interface SwitchVisual {
  x: number;
  y: number;
  pad: THREE.Mesh;
  padMat: THREE.MeshStandardMaterial;
  pressedAmount: number;
}

interface BridgeVisual {
  x: number;
  y: number;
  group: THREE.Group;
  deckMat: THREE.MeshStandardMaterial;
  railMat: THREE.MeshStandardMaterial;
  activeAmount: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  age: number;
  life: number;
  active: boolean;
}

function easeOutCubic(t: number): number {
  const inv = 1 - Math.max(0, Math.min(1, t));
  return 1 - inv * inv * inv;
}

function samplePath(points: THREE.Vector3[], t: number, out: THREE.Vector3): THREE.Vector3 {
  if (points.length === 0) return out;
  if (points.length === 1 || t <= 0) return out.copy(points[0]);
  if (t >= 1) return out.copy(points[points.length - 1]);

  const segCount = points.length - 1;
  const scaled = t * segCount;
  const idx = Math.min(segCount - 1, Math.floor(scaled));
  const localT = scaled - idx;
  return out.lerpVectors(points[idx], points[idx + 1], localT);
}

function facingToYaw(dir: Direction): number {
  switch (dir) {
    case 'down':
      return 0;
    case 'right':
      return Math.PI / 2;
    case 'up':
      return Math.PI;
    case 'left':
      return -Math.PI / 2;
  }
}

function shortestAngleLerp(current: number, target: number, alpha: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

export class PuzzleScene {
  private readonly renderTier: RenderTier;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly textures: ProceduralTextures;
  private readonly proceduralTextureSet: ReadonlySet<THREE.Texture>;
  private disposed = false;

  private readonly levelGroup = new THREE.Group();
  private readonly ambientGroup = new THREE.Group();
  private readonly particleGroup = new THREE.Group();

  private readonly prismVisuals = new Map<number, PrismVisual>();
  private goalVisuals: GoalVisual[] = [];
  private switchVisuals: SwitchVisual[] = [];
  private bridgeVisuals: BridgeVisual[] = [];

  private playerGroup: THREE.Group | null = null;
  private playerBody: THREE.Mesh | null = null;
  private playerHalo: THREE.Mesh | null = null;
  private playerTween: TweenPath | null = null;
  private playerBump = { dir: new THREE.Vector3(), timer: 0 };
  private playerYaw = Math.PI / 2;
  private playerTargetYaw = Math.PI / 2;

  private currentLevel: ParsedLevel | null = null;
  private levelCenter = new THREE.Vector3();
  private cameraTargetPos = new THREE.Vector3(0, 11, 10);
  private cameraLookAt = new THREE.Vector3(0, 0, 0);
  private levelRadius = 6;

  private celebrationTimer = 0;
  private elapsed = 0;

  private motes: THREE.Points | null = null;
  private moteBasePositions: Float32Array | null = null;
  private bgSpires: { mesh: THREE.Object3D; baseY: number; phase: number }[] = [];
  private sparks: SparkParticle[] = [];

  private readonly colorIdle = new THREE.Color(ACTIVE_PALETTE.prismIdle);
  private readonly colorIdleEmissive = new THREE.Color(ACTIVE_PALETTE.prismIdleEmissive);
  private readonly colorLit = new THREE.Color(ACTIVE_PALETTE.prismLit);
  private readonly colorLitEmissive = new THREE.Color(ACTIVE_PALETTE.prismLitEmissive);
  private readonly colorGoalIdle = new THREE.Color('#4d7fb8');
  private readonly colorGoalLit = new THREE.Color(ACTIVE_PALETTE.prismLit);
  private readonly colorBridgeActive = new THREE.Color(ACTIVE_PALETTE.bridgeActive);
  private readonly colorBridgeGhost = new THREE.Color(ACTIVE_PALETTE.bridgeGhost);

  private readonly tmpVec = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, renderTier: RenderTier = resolveRenderTier()) {
    this.renderTier = renderTier;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.renderTier.antialias,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(
      clampPixelRatio(window.devicePixelRatio, this.renderTier.maxPixelRatio)
    );
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = this.renderTier.shadowMapType;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#262856', 0.013);

    this.camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
      0.2,
      140
    );

    this.textures = createProceduralTextures(ACTIVE_PALETTE);
    this.proceduralTextureSet = new Set<THREE.Texture>([
      this.textures.floorMap,
      this.textures.floorBump,
      this.textures.wallMap,
      this.textures.wallBump,
      this.textures.iceMap,
      this.textures.moteSprite,
    ]);

    this.buildSkyAndLights();
    this.buildAmbientEnvironment();
    this.buildSparkPool();

    this.scene.add(this.ambientGroup);
    this.scene.add(this.levelGroup);
    this.scene.add(this.particleGroup);
  }

  private buildSkyAndLights(): void {
    // Procedural dusk gradient sky dome (zero external assets)
    const skyGeo = new THREE.SphereGeometry(75, 32, 24);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: new THREE.Color(ACTIVE_PALETTE.skyZenith) },
        uMid: { value: new THREE.Color(ACTIVE_PALETTE.skyMid) },
        uHorizon: { value: new THREE.Color(ACTIVE_PALETTE.skyHorizon) },
        uAbyss: { value: new THREE.Color(ACTIVE_PALETTE.skyAbyss) },
        uSunDir: { value: new THREE.Vector3(0.45, 0.24, -0.86).normalize() },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uZenith;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uAbyss;
        uniform vec3 uSunDir;
        varying vec3 vWorldDir;
        void main() {
          vec3 dir = normalize(vWorldDir);
          // Shift the dusk horizon gradient into the downward isometric view band
          float h = clamp(dir.y + 0.42, -1.0, 1.0);
          vec3 col;
          if (h >= 0.0) {
            float midMix = smoothstep(0.0, 0.36, h);
            float topMix = smoothstep(0.30, 0.92, h);
            col = mix(uHorizon, uMid, midMix);
            col = mix(col, uZenith, topMix);
          } else {
            float downMix = smoothstep(0.0, -0.58, h);
            col = mix(uHorizon * 0.85, uAbyss * 1.45 + vec3(0.06, 0.07, 0.16), downMix);
          }
          vec3 glowDir = normalize(vec3(0.28, -0.18, -0.94));
          float sunAmt = max(0.0, dot(dir, glowDir));
          col += vec3(0.98, 0.62, 0.52) * pow(sunAmt, 5.0) * 0.34;
          col += vec3(0.52, 0.68, 1.0) * pow(max(0.0, dot(dir, normalize(vec3(-0.5, -0.25, -0.82)))), 4.0) * 0.2;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));

    // Twilight hemisphere fill
    const hemi = new THREE.HemisphereLight(
      ACTIVE_PALETTE.hemiSky,
      ACTIVE_PALETTE.hemiGround,
      1.05
    );
    this.scene.add(hemi);

    // Warm golden key sunlight casting crisp architectural shadows
    const sun = new THREE.DirectionalLight(ACTIVE_PALETTE.sunColor, 2.25);
    sun.position.set(11, 18, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(this.renderTier.shadowMapSize, this.renderTier.shadowMapSize);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 48;
    sun.shadow.camera.left = -13;
    sun.shadow.camera.right = 13;
    sun.shadow.camera.top = 13;
    sun.shadow.camera.bottom = -13;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.025;
    this.scene.add(sun);

    // Cool cyan rim light from rear-left for crystal facet contrast
    const rim = new THREE.DirectionalLight(ACTIVE_PALETTE.rimColor, 0.85);
    rim.position.set(-12, 8, -11);
    this.scene.add(rim);
  }

  private buildAmbientEnvironment(): void {
    // Distant silhouetted floating sanctuary monoliths for atmospheric depth
    const spireMat = new THREE.MeshStandardMaterial({
      color: '#1b1e36',
      roughness: 0.9,
      metalness: 0.1,
    });
    const spireTrimMat = new THREE.MeshStandardMaterial({
      color: ACTIVE_PALETTE.wallGold,
      emissive: '#59421d',
      emissiveIntensity: 0.4,
      roughness: 0.4,
      metalness: 0.6,
    });

    const placements: [number, number, number, number, number][] = [
      [-15, -3.5, -14, 1.6, 8.5],
      [16, -2.5, -16, 2.1, 10.2],
      [-21, -5.0, -4, 1.4, 7.0],
      [21, -4.5, -2, 1.5, 6.8],
      [-12, -6.5, -24, 2.6, 12.5],
      [10, -5.8, -26, 2.2, 11.4],
    ];

    placements.forEach(([x, y, z, w, h], idx) => {
      const group = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), spireMat);
      group.add(body);

      const band = new THREE.Mesh(new THREE.BoxGeometry(w * 1.04, 0.18, w * 1.04), spireTrimMat);
      band.position.y = h * 0.32;
      group.add(band);

      group.position.set(x, y, z);
      group.rotation.y = idx * 0.55;
      this.ambientGroup.add(group);
      this.bgSpires.push({ mesh: group, baseY: y, phase: idx * 1.3 });
    });

    // Subtle drifting luminous dust motes
    const moteCount = 96;
    const positions = new Float32Array(moteCount * 3);
    const colors = new Float32Array(moteCount * 3);
    const cGold = new THREE.Color('#ffe6a3');
    const cCyan = new THREE.Color('#8eeeff');
    const cEmerald = new THREE.Color(ACTIVE_PALETTE.prismLit);

    for (let i = 0; i < moteCount; i += 1) {
      const a = (i / moteCount) * Math.PI * 2 + (i % 7) * 0.37;
      const r = 3.5 + ((i * 19) % 130) * 0.13;
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = -2.5 + ((i * 31) % 100) * 0.1;
      positions[i * 3 + 2] = Math.sin(a) * r;

      const pick = i % 3 === 0 ? cGold : i % 3 === 1 ? cCyan : cEmerald;
      colors[i * 3] = pick.r;
      colors[i * 3 + 1] = pick.g;
      colors[i * 3 + 2] = pick.b;
    }

    this.moteBasePositions = new Float32Array(positions);
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    moteGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const moteMat = new THREE.PointsMaterial({
      size: 0.36,
      map: this.textures.moteSprite,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.motes = new THREE.Points(moteGeo, moteMat);
    this.ambientGroup.add(this.motes);
  }

  private buildSparkPool(): void {
    const geo = new THREE.OctahedronGeometry(0.085, 0);
    for (let i = 0; i < 42; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.particleGroup.add(mesh);
      this.sparks.push({
        mesh,
        mat,
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.6,
        active: false,
      });
    }
  }

  private emitSparks(origin: THREE.Vector3, colorHex: string, count: number, speed = 2.6): void {
    const col = new THREE.Color(colorHex);
    let spawned = 0;
    for (const s of this.sparks) {
      if (s.active) continue;
      s.active = true;
      s.age = 0;
      s.life = 0.45 + Math.random() * 0.45;
      s.mesh.visible = true;
      s.mesh.position.copy(origin);
      s.mesh.scale.setScalar(0.75 + Math.random() * 0.8);
      s.mat.color.copy(col);
      s.mat.opacity = 1;

      const angle = Math.random() * Math.PI * 2;
      const radial = (0.35 + Math.random() * 0.85) * speed;
      s.vel.set(
        Math.cos(angle) * radial,
        (0.7 + Math.random() * 1.1) * speed,
        Math.sin(angle) * radial
      );

      spawned += 1;
      if (spawned >= count) break;
    }
  }

  private gridToWorld(x: number, y: number, elev = 0): THREE.Vector3 {
    if (!this.currentLevel) return new THREE.Vector3(x * TILE, elev, y * TILE);
    const ox = (this.currentLevel.width - 1) * 0.5;
    const oz = (this.currentLevel.height - 1) * 0.5;
    return new THREE.Vector3((x - ox) * TILE, elev, (y - oz) * TILE);
  }

  private clearLevelGroup(): void {
    disposeObjectTree(this.levelGroup, {
      disposeTextures: true,
      excludeTextures: this.proceduralTextureSet,
    });
    this.levelGroup.clear();
    this.prismVisuals.clear();
    this.goalVisuals = [];
    this.switchVisuals = [];
    this.bridgeVisuals = [];
    this.playerGroup = null;
    this.playerBody = null;
    this.playerHalo = null;
    this.playerTween = null;
    this.celebrationTimer = 0;
  }

  public loadState(sim: SimState): void {
    if (this.disposed) return;
    this.clearLevelGroup();
    const { level } = sim;
    this.currentLevel = level;

    // Shared materials for the static sanctuary geometry (disposed on clear)
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.textures.floorMap,
      bumpMap: this.textures.floorBump,
      bumpScale: 0.035,
      roughness: 0.62,
      metalness: 0.06,
    });
    const plinthMat = new THREE.MeshStandardMaterial({
      color: ACTIVE_PALETTE.plinthDark,
      roughness: 0.82,
      metalness: 0.14,
    });
    const plinthTrimMat = new THREE.MeshStandardMaterial({
      color: ACTIVE_PALETTE.wallGold,
      roughness: 0.42,
      metalness: 0.65,
    });
    const wallMat = new THREE.MeshStandardMaterial({
      map: this.textures.wallMap,
      bumpMap: this.textures.wallBump,
      bumpScale: 0.04,
      roughness: 0.55,
      metalness: 0.18,
    });
    const wallCapMat = new THREE.MeshStandardMaterial({
      color: '#343952',
      roughness: 0.45,
      metalness: 0.22,
    });
    const iceMat = new THREE.MeshStandardMaterial({
      map: this.textures.iceMap,
      color: ACTIVE_PALETTE.iceTop,
      emissive: '#1e5b7a',
      emissiveIntensity: 0.28,
      roughness: 0.12,
      metalness: 0.12,
    });
    const socketMat = new THREE.MeshStandardMaterial({
      color: '#181c2e',
      roughness: 0.45,
      metalness: 0.35,
    });

    const floorSlabGeo = new THREE.BoxGeometry(TILE * 0.96, 0.22, TILE * 0.96);
    const iceSlabGeo = new THREE.BoxGeometry(TILE * 0.96, 0.22, TILE * 0.96);
    const wallBodyGeo = new THREE.BoxGeometry(TILE * 0.94, 0.56, TILE * 0.94);
    const wallCapGeo = new THREE.BoxGeometry(TILE * 0.98, 0.085, TILE * 0.98);
    const wallBandGeo = new THREE.BoxGeometry(TILE * 0.965, 0.05, TILE * 0.965);

    const cx = (level.width - 1) * 0.5;
    const cz = (level.height - 1) * 0.5;
    const maxDist = Math.hypot(cx, cz) || 1;

    for (let y = 0; y < level.height; y += 1) {
      for (let x = 0; x < level.width; x += 1) {
        const kind = level.tiles[y][x];
        if (kind === 'void') continue;

        const world = this.gridToWorld(x, y, 0);

        if (kind === 'bridge') {
          this.createBridgeTile(x, y, world);
          continue;
        }

        // Floating architectural underside stone plinth (tapered deeper near center)
        const distNorm = Math.hypot(x - cx, y - cz) / maxDist;
        const hash = ((x * 73 + y * 137) % 11) / 11;
        const depth = Math.max(0.85, (1.15 - distNorm * 0.55) * 2.4 + hash * 0.55);

        const plinth = new THREE.Mesh(
          new THREE.BoxGeometry(TILE * 0.91, depth, TILE * 0.91),
          plinthMat
        );
        plinth.position.set(world.x, -0.22 - depth * 0.5, world.z);
        plinth.receiveShadow = true;
        this.levelGroup.add(plinth);

        // Subtle gilded lip just beneath the top slab
        const lip = new THREE.Mesh(
          new THREE.BoxGeometry(TILE * 0.93, 0.045, TILE * 0.93),
          plinthTrimMat
        );
        lip.position.set(world.x, -0.23, world.z);
        this.levelGroup.add(lip);

        if (kind === 'wall') {
          const wallSlab = new THREE.Mesh(floorSlabGeo, floorMat);
          wallSlab.position.set(world.x, -0.11, world.z);
          wallSlab.receiveShadow = true;
          this.levelGroup.add(wallSlab);

          const body = new THREE.Mesh(wallBodyGeo, wallMat);
          body.position.set(world.x, 0.28, world.z);
          body.castShadow = true;
          body.receiveShadow = true;
          this.levelGroup.add(body);

          const band = new THREE.Mesh(wallBandGeo, plinthTrimMat);
          band.position.set(world.x, 0.48, world.z);
          this.levelGroup.add(band);

          const cap = new THREE.Mesh(wallCapGeo, wallCapMat);
          cap.position.set(world.x, 0.59, world.z);
          cap.castShadow = true;
          cap.receiveShadow = true;
          this.levelGroup.add(cap);
          continue;
        }

        if (kind === 'ice') {
          const iceSlab = new THREE.Mesh(iceSlabGeo, iceMat);
          iceSlab.position.set(world.x, -0.11, world.z);
          iceSlab.receiveShadow = true;
          this.levelGroup.add(iceSlab);
          continue;
        }

        // Standard floor, goal, or switch base slab
        const slab = new THREE.Mesh(floorSlabGeo, floorMat);
        slab.position.set(world.x, -0.11, world.z);
        slab.receiveShadow = true;
        this.levelGroup.add(slab);

        if (kind === 'goal') {
          this.createGoalPlate(x, y, world, socketMat);
        } else if (kind === 'switch') {
          this.createSwitchPad(x, y, world, socketMat);
        }
      }
    }

    // Build crystal prisms
    for (const prism of sim.prisms) {
      const lit = isGoalTile(level, prism.x, prism.y);
      this.createPrismVisual(prism.id, prism.x, prism.y, lit);
    }

    // Build player totem
    this.createPlayerTotem(sim.player, sim.facing);

    // Sync initial switch/bridge state
    this.syncStaticIndicators(sim, true);

    // Compute camera framing cleanly for this level
    this.computeCameraFraming(level);
  }

  private createGoalPlate(
    x: number,
    y: number,
    world: THREE.Vector3,
    socketMat: THREE.MeshStandardMaterial
  ): void {
    const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.06, 24), socketMat);
    socket.position.set(world.x, 0.015, world.z);
    socket.receiveShadow = true;
    this.levelGroup.add(socket);

    const ringMat = new THREE.MeshStandardMaterial({
      color: this.colorGoalIdle.clone(),
      emissive: this.colorGoalIdle.clone(),
      emissiveIntensity: 0.75,
      roughness: 0.25,
      metalness: 0.5,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.042, 12, 32), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(world.x, 0.055, world.z);
    this.levelGroup.add(ring);

    const haloMat = new THREE.MeshBasicMaterial({
      color: this.colorGoalIdle.clone(),
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.31, 24), haloMat);
    halo.rotation.x = -Math.PI / 2;
    halo.position.set(world.x, 0.062, world.z);
    this.levelGroup.add(halo);

    const coreMat = new THREE.MeshBasicMaterial({
      color: this.colorGoalIdle.clone(),
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreDisc = new THREE.Mesh(new THREE.CircleGeometry(0.2, 24), coreMat);
    coreDisc.rotation.x = -Math.PI / 2;
    coreDisc.position.set(world.x, 0.052, world.z);
    this.levelGroup.add(coreDisc);

    this.goalVisuals.push({
      x,
      y,
      ring,
      ringMat,
      halo,
      haloMat,
      coreDisc,
      coreMat,
      litAmount: 0,
    });
  }

  private createSwitchPad(
    x: number,
    y: number,
    world: THREE.Vector3,
    socketMat: THREE.MeshStandardMaterial
  ): void {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.47, 0.06, 8), socketMat);
    base.position.set(world.x, 0.02, world.z);
    base.receiveShadow = true;
    this.levelGroup.add(base);

    const padMat = new THREE.MeshStandardMaterial({
      color: ACTIVE_PALETTE.switchAmber,
      emissive: ACTIVE_PALETTE.switchAmber,
      emissiveIntensity: 0.55,
      roughness: 0.3,
      metalness: 0.4,
    });
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.11, 8), padMat);
    pad.position.set(world.x, 0.09, world.z);
    pad.castShadow = true;
    pad.receiveShadow = true;
    this.levelGroup.add(pad);

    this.switchVisuals.push({
      x,
      y,
      pad,
      padMat,
      pressedAmount: 0,
    });
  }

  private createBridgeTile(x: number, y: number, world: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.set(world.x, -0.25, world.z);

    const deckMat = new THREE.MeshStandardMaterial({
      color: this.colorBridgeGhost.clone(),
      emissive: this.colorBridgeGhost.clone(),
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.25,
      roughness: 0.22,
      metalness: 0.3,
    });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(TILE * 0.94, 0.14, TILE * 0.88), deckMat);
    deck.receiveShadow = true;
    group.add(deck);

    const railMat = new THREE.MeshStandardMaterial({
      color: ACTIVE_PALETTE.wallGold,
      emissive: this.colorBridgeGhost.clone(),
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.5,
      roughness: 0.3,
      metalness: 0.65,
    });
    const railGeo = new THREE.BoxGeometry(TILE * 0.96, 0.06, 0.07);
    const railN = new THREE.Mesh(railGeo, railMat);
    railN.position.set(0, 0.06, -TILE * 0.42);
    const railS = new THREE.Mesh(railGeo, railMat);
    railS.position.set(0, 0.06, TILE * 0.42);
    group.add(railN, railS);

    this.levelGroup.add(group);
    this.bridgeVisuals.push({
      x,
      y,
      group,
      deckMat,
      railMat,
      activeAmount: 0,
    });
  }

  private createPrismVisual(id: number, x: number, y: number, lit: boolean): void {
    const group = new THREE.Group();
    const world = this.gridToWorld(x, y, 0);
    group.position.set(world.x, 0, world.z);

    // Ornate gilded levitation cradle at base
    const cradle = new THREE.Group();
    const cradleMat = new THREE.MeshStandardMaterial({
      color: ACTIVE_PALETTE.prismCradle,
      emissive: '#4d3612',
      emissiveIntensity: 0.22,
      roughness: 0.32,
      metalness: 0.78,
    });
    const baseRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.036, 10, 24), cradleMat);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.14;
    baseRing.castShadow = true;
    cradle.add(baseRing);

    const prongGeo = new THREE.BoxGeometry(0.055, 0.22, 0.055);
    for (let i = 0; i < 4; i += 1) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const prong = new THREE.Mesh(prongGeo, cradleMat);
      prong.position.set(Math.cos(a) * 0.3, 0.24, Math.sin(a) * 0.3);
      prong.rotation.z = -Math.cos(a) * 0.24;
      prong.rotation.x = Math.sin(a) * 0.24;
      cradle.add(prong);
    }
    group.add(cradle);

    // Faceted luminous crystal octahedron
    const crystalMat = new THREE.MeshStandardMaterial({
      color: lit ? this.colorLit.clone() : this.colorIdle.clone(),
      emissive: lit ? this.colorLitEmissive.clone() : this.colorIdleEmissive.clone(),
      emissiveIntensity: lit ? 1.15 : 0.45,
      roughness: 0.14,
      metalness: 0.22,
      flatShading: true,
    });
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.37, 0), crystalMat);
    crystal.scale.set(0.95, 1.32, 0.95);
    crystal.position.y = 0.62;
    crystal.castShadow = true;
    group.add(crystal);

    // Translucent vertical light column (illuminates when locked on goal!)
    const beamMat = new THREE.MeshBasicMaterial({
      color: this.colorLit.clone(),
      transparent: true,
      opacity: lit ? 0.28 : 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.32, 4.4, 16, 1, true), beamMat);
    beam.position.y = 2.25;
    beam.visible = lit;
    group.add(beam);

    // Local soft point light for real specular/diffuse prism radiance on nearby tiles
    const glowLight = new THREE.PointLight(
      lit ? ACTIVE_PALETTE.prismLit : ACTIVE_PALETTE.prismIdle,
      lit ? 2.4 : 0.7,
      3.8
    );
    glowLight.position.set(0, 0.72, 0);
    group.add(glowLight);

    this.levelGroup.add(group);
    this.prismVisuals.set(id, {
      id,
      group,
      crystal,
      crystalMat,
      cradle,
      beam,
      beamMat,
      glowLight,
      litAmount: lit ? 1 : 0,
      targetLit: lit ? 1 : 0,
      gridPos: { x, y },
      tween: null,
    });
  }

  private createPlayerTotem(pos: GridPos, facing: Direction): void {
    const group = new THREE.Group();
    const world = this.gridToWorld(pos.x, pos.y, 0);
    group.position.set(world.x, 0, world.z);

    // Sculpted ivory sentinel monolith
    const bodyMat = new THREE.MeshStandardMaterial({
      color: ACTIVE_PALETTE.playerBody,
      roughness: 0.34,
      metalness: 0.08,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: ACTIVE_PALETTE.playerGold,
      emissive: '#593e12',
      emissiveIntensity: 0.25,
      roughness: 0.28,
      metalness: 0.75,
    });
    const coreMat = new THREE.MeshStandardMaterial({
      color: ACTIVE_PALETTE.playerCore,
      emissive: ACTIVE_PALETTE.playerCore,
      emissiveIntensity: 1.5,
      roughness: 0.15,
      metalness: 0.2,
    });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.66, 0.56), bodyMat);
    body.position.y = 0.42;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    // Gilded base foot and crown trim
    const baseTrim = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.09, 0.62), goldMat);
    baseTrim.position.y = 0.1;
    baseTrim.castShadow = true;
    group.add(baseTrim);

    const crownTrim = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.07, 0.6), goldMat);
    crownTrim.position.y = 0.72;
    group.add(crownTrim);

    // Glowing directional amber eye/visor on +Z face
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.11, 0.07), coreMat);
    visor.position.set(0, 0.5, 0.27);
    group.add(visor);

    // Floating gilded crown diamond
    const halo = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), goldMat);
    halo.position.y = 0.98;
    halo.castShadow = true;
    group.add(halo);

    // Warm sentinel glow
    const playerLight = new THREE.PointLight(ACTIVE_PALETTE.playerCore, 1.35, 3.2);
    playerLight.position.set(0, 0.65, 0.3);
    group.add(playerLight);

    this.playerYaw = facingToYaw(facing);
    this.playerTargetYaw = this.playerYaw;
    group.rotation.y = this.playerYaw;

    this.levelGroup.add(group);
    this.playerGroup = group;
    this.playerBody = body;
    this.playerHalo = halo;
  }

  private computeCameraFraming(level: ParsedLevel): void {
    const worldW = level.width * TILE;
    const worldH = level.height * TILE;
    this.levelCenter.set(0, 0.2, 0);
    this.levelRadius = Math.max(worldW, worldH) * 0.55;

    const aspect = Math.max(0.5, this.camera.aspect);
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const tanHalfV = Math.tan(fovRad * 0.5);
    const tanHalfH = tanHalfV * aspect;

    // Fit both width and depth cleanly inside viewport with HUD breathing room
    const fitH = (worldH * 0.66) / tanHalfV;
    const fitW = (worldW * 0.62) / tanHalfH;
    const dist = Math.max(fitH, fitW, 9.0) * 1.02;

    // Classic elevated 3/4 sanctuary perspective aligned cleanly with cardinal directions
    const elevAngle = THREE.MathUtils.degToRad(40);
    const azimAngle = THREE.MathUtils.degToRad(10);

    const camY = Math.sin(elevAngle) * dist;
    const horiz = Math.cos(elevAngle) * dist;
    const camX = Math.sin(azimAngle) * horiz;
    const camZ = Math.cos(azimAngle) * horiz;

    this.cameraTargetPos.set(camX, camY, camZ);
    this.cameraLookAt.set(0, -0.15, 0.15);

    this.camera.position.copy(this.cameraTargetPos);
    this.camera.lookAt(this.cameraLookAt);
  }

  public resize(width: number, height: number): void {
    if (this.disposed) return;
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(
      clampPixelRatio(window.devicePixelRatio, this.renderTier.maxPixelRatio)
    );
    this.renderer.setSize(w, h, false);
    if (this.currentLevel) {
      this.computeCameraFraming(this.currentLevel);
    }
  }

  public applyMove(sim: SimState, result: MoveResult): void {
    this.playerTargetYaw = facingToYaw(sim.facing);

    if (result.blocked) {
      const vx = sim.facing === 'right' ? 1 : sim.facing === 'left' ? -1 : 0;
      const vz = sim.facing === 'down' ? 1 : sim.facing === 'up' ? -1 : 0;
      this.playerBump.dir.set(vx, 0, vz);
      this.playerBump.timer = 0.14;
      return;
    }

    const baseDur = GAME_CONFIG.moveDurationMs / 1000;

    // Animate player path
    if (this.playerGroup && result.playerPath.length >= 2) {
      const pts = result.playerPath.map((p) => this.gridToWorld(p.x, p.y, 0));
      const segs = pts.length - 1;
      const duration = baseDur * (1 + Math.min(segs - 1, 4) * 0.32);
      this.playerTween = {
        points: pts,
        elapsed: 0,
        duration,
        hopHeight: result.slidOnIce && result.pushedPrismId === null ? 0.08 : 0.24,
      };
      this.emitSparks(pts[0].clone().add(new THREE.Vector3(0, 0.12, 0)), '#ffe8b0', 4, 1.3);
    }

    // Animate pushed prism
    if (result.pushedPrismId !== null && result.prismPath.length >= 2) {
      const pv = this.prismVisuals.get(result.pushedPrismId);
      if (pv) {
        const pts = result.prismPath.map((p) => this.gridToWorld(p.x, p.y, 0));
        const segs = pts.length - 1;
        const duration = baseDur * (1 + Math.min(segs - 1, 5) * 0.35);
        pv.tween = {
          points: pts,
          elapsed: 0,
          duration,
          hopHeight: result.slidOnIce ? 0.05 : 0.1,
        };
        const endGrid = result.prismPath[result.prismPath.length - 1];
        pv.gridPos = { ...endGrid };
        if (result.slidOnIce) {
          this.emitSparks(
            pts[pts.length - 1].clone().add(new THREE.Vector3(0, 0.25, 0)),
            ACTIVE_PALETTE.iceGlow,
            8,
            2.0
          );
        }
      }
    }

    // Newly lit prism celebration particles
    if (result.newlyLitPrismId !== null) {
      const pv = this.prismVisuals.get(result.newlyLitPrismId);
      if (pv) {
        const dest = this.gridToWorld(pv.gridPos.x, pv.gridPos.y, 0.55);
        this.emitSparks(dest, ACTIVE_PALETTE.prismLit, 14, 3.1);
      }
    }

    if (result.solved) {
      this.celebrationTimer = 2.4;
      for (const pv of this.prismVisuals.values()) {
        const dest = this.gridToWorld(pv.gridPos.x, pv.gridPos.y, 0.7);
        this.emitSparks(dest, '#ffe082', 12, 3.8);
      }
    }

    this.syncStaticIndicators(sim, false);
  }

  public syncInstant(sim: SimState): void {
    this.playerTargetYaw = facingToYaw(sim.facing);
    if (this.playerGroup) {
      const dest = this.gridToWorld(sim.player.x, sim.player.y, 0);
      this.playerTween = {
        points: [this.playerGroup.position.clone().setY(0), dest],
        elapsed: 0,
        duration: 0.11,
        hopHeight: 0.14,
      };
    }

    for (const p of sim.prisms) {
      const pv = this.prismVisuals.get(p.id);
      if (!pv) continue;
      const dest = this.gridToWorld(p.x, p.y, 0);
      pv.gridPos = { x: p.x, y: p.y };
      pv.tween = {
        points: [pv.group.position.clone().setY(0), dest],
        elapsed: 0,
        duration: 0.11,
        hopHeight: 0.08,
      };
    }

    this.celebrationTimer = sim.solved ? 1.5 : 0;
    this.syncStaticIndicators(sim, false);
  }

  private syncStaticIndicators(sim: SimState, immediate: boolean): void {
    const { level, prisms } = sim;
    for (const p of prisms) {
      const pv = this.prismVisuals.get(p.id);
      if (!pv) continue;
      pv.targetLit = isGoalTile(level, p.x, p.y) ? 1 : 0;
      if (immediate) pv.litAmount = pv.targetLit;
    }

    const bridgesOn = isSwitchPressed(level, prisms);
    for (const bv of this.bridgeVisuals) {
      if (immediate) {
        bv.activeAmount = bridgesOn ? 1 : 0;
      }
    }
    for (const sv of this.switchVisuals) {
      const pressed = prisms.some((p) => p.x === sv.x && p.y === sv.y);
      if (immediate) {
        sv.pressedAmount = pressed ? 1 : 0;
      }
    }
    for (const gv of this.goalVisuals) {
      const lit = prisms.some((p) => p.x === gv.x && p.y === gv.y);
      if (immediate) {
        gv.litAmount = lit ? 1 : 0;
      }
    }
  }

  public update(dt: number, sim: SimState): void {
    if (this.disposed) return;
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    this.elapsed += safeDt;

    if (this.celebrationTimer > 0) {
      this.celebrationTimer = Math.max(0, this.celebrationTimer - safeDt);
    }

    // Subtle camera breathing drift
    const swayX = Math.sin(this.elapsed * 0.42) * 0.18;
    const swayY = Math.cos(this.elapsed * 0.35) * 0.1;
    this.camera.position.set(
      this.cameraTargetPos.x + swayX,
      this.cameraTargetPos.y + swayY,
      this.cameraTargetPos.z
    );
    this.camera.lookAt(this.cameraLookAt);

    // Distant spires float softly
    for (const s of this.bgSpires) {
      s.mesh.position.y = s.baseY + Math.sin(this.elapsed * 0.45 + s.phase) * 0.35;
    }

    // Drifting ambient light motes
    if (this.motes && this.moteBasePositions) {
      const attr = this.motes.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        const idx = i / 3;
        const bx = this.moteBasePositions[i];
        const by = this.moteBasePositions[i + 1];
        const bz = this.moteBasePositions[i + 2];
        arr[i] = bx + Math.sin(this.elapsed * 0.5 + idx) * 0.32;
        arr[i + 1] = ((by + this.elapsed * 0.28 + 3) % 10) - 2.5;
        arr[i + 2] = bz + Math.cos(this.elapsed * 0.45 + idx * 0.7) * 0.32;
      }
      attr.needsUpdate = true;
    }

    // Update player totem tween + breathing + facing rotation
    if (this.playerGroup) {
      this.playerYaw = shortestAngleLerp(this.playerYaw, this.playerTargetYaw, Math.min(1, safeDt * 18));
      this.playerGroup.rotation.y = this.playerYaw;

      if (this.playerTween) {
        this.playerTween.elapsed += safeDt;
        const rawT = Math.min(1, this.playerTween.elapsed / this.playerTween.duration);
        const eased = easeOutCubic(rawT);
        samplePath(this.playerTween.points, eased, this.tmpVec);
        const hop = Math.sin(rawT * Math.PI) * this.playerTween.hopHeight;
        this.playerGroup.position.set(this.tmpVec.x, hop, this.tmpVec.z);

        if (this.playerBody) {
          const stretch = 1 + Math.sin(rawT * Math.PI) * 0.14;
          this.playerBody.scale.set(1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch));
        }

        if (rawT >= 1) {
          this.playerTween = null;
          if (this.playerBody) this.playerBody.scale.set(1, 1, 1);
        }
      } else {
        const base = this.gridToWorld(sim.player.x, sim.player.y, 0);
        let bumpX = 0;
        let bumpZ = 0;
        if (this.playerBump.timer > 0) {
          this.playerBump.timer = Math.max(0, this.playerBump.timer - safeDt);
          const mag = Math.sin((this.playerBump.timer / 0.14) * Math.PI) * 0.14;
          bumpX = this.playerBump.dir.x * mag;
          bumpZ = this.playerBump.dir.z * mag;
        }
        this.playerGroup.position.set(
          base.x + bumpX,
          Math.sin(this.elapsed * 3.1) * 0.03,
          base.z + bumpZ
        );
      }

      if (this.playerHalo) {
        this.playerHalo.rotation.y = this.elapsed * 2.1;
        this.playerHalo.position.y = 0.98 + Math.sin(this.elapsed * 3.8) * 0.05;
      }
    }

    // Update crystal prisms
    const celebrateBoost = this.celebrationTimer > 0 ? 1 + Math.sin(this.elapsed * 14) * 0.25 : 0;
    for (const pv of this.prismVisuals.values()) {
      if (pv.tween) {
        pv.tween.elapsed += safeDt;
        const rawT = Math.min(1, pv.tween.elapsed / pv.tween.duration);
        const eased = easeOutCubic(rawT);
        samplePath(pv.tween.points, eased, this.tmpVec);
        const hop = Math.sin(rawT * Math.PI) * pv.tween.hopHeight;
        pv.group.position.set(this.tmpVec.x, hop, this.tmpVec.z);
        if (rawT >= 1) {
          pv.tween = null;
        }
      }

      pv.litAmount += (pv.targetLit - pv.litAmount) * Math.min(1, safeDt * 8.5);
      const tLit = pv.litAmount;

      pv.crystalMat.color.copy(this.colorIdle).lerp(this.colorLit, tLit);
      pv.crystalMat.emissive.copy(this.colorIdleEmissive).lerp(this.colorLitEmissive, tLit);
      pv.crystalMat.emissiveIntensity =
        0.48 + tLit * 0.92 + Math.sin(this.elapsed * 4 + pv.id) * 0.12 + celebrateBoost * 0.35;

      const spinSpeed = 0.65 + tLit * 1.45;
      pv.crystal.rotation.y += safeDt * spinSpeed;
      pv.crystal.position.y = 0.6 + Math.sin(this.elapsed * 2.6 + pv.id * 1.4) * (0.045 + tLit * 0.03);
      pv.cradle.rotation.y -= safeDt * (0.4 + tLit * 0.7);

      pv.glowLight.color.copy(this.colorIdle).lerp(this.colorLit, tLit);
      pv.glowLight.intensity = 0.7 + tLit * 2.3 + celebrateBoost * 0.9;

      const beamAlpha = Math.max(0, tLit * (0.28 + celebrateBoost * 0.28));
      pv.beam.visible = beamAlpha > 0.01;
      pv.beamMat.opacity = beamAlpha;
      const beamScaleY = 0.75 + tLit * 0.55 + (this.celebrationTimer > 0 ? 1.55 : 0);
      pv.beam.scale.set(1 + tLit * 0.18, beamScaleY, 1 + tLit * 0.18);
      pv.beam.position.y = 2.1 * beamScaleY;
    }

    // Update recessed goal laser rings
    for (const gv of this.goalVisuals) {
      const lit = sim.prisms.some((p) => p.x === gv.x && p.y === gv.y);
      const target = lit ? 1 : 0;
      gv.litAmount += (target - gv.litAmount) * Math.min(1, safeDt * 9);
      const t = gv.litAmount;

      gv.ringMat.color.copy(this.colorGoalIdle).lerp(this.colorGoalLit, t);
      gv.ringMat.emissive.copy(this.colorGoalIdle).lerp(this.colorGoalLit, t);
      gv.ringMat.emissiveIntensity = 0.65 + t * 1.4 + Math.sin(this.elapsed * 3.5) * 0.14;

      gv.haloMat.color.copy(this.colorGoalIdle).lerp(this.colorGoalLit, t);
      gv.haloMat.opacity = 0.3 + t * 0.45 + Math.sin(this.elapsed * 4.2) * 0.08;
      const pulse = 1 + Math.sin(this.elapsed * 3.2) * 0.06 + t * 0.08;
      gv.halo.scale.set(pulse, pulse, 1);

      gv.coreMat.color.copy(this.colorGoalIdle).lerp(this.colorGoalLit, t);
      gv.coreMat.opacity = 0.2 + t * 0.5;
    }

    // Update amber pressure switches
    for (const sv of this.switchVisuals) {
      const pressed = sim.prisms.some((p) => p.x === sv.x && p.y === sv.y);
      sv.pressedAmount += ((pressed ? 1 : 0) - sv.pressedAmount) * Math.min(1, safeDt * 12);
      sv.pad.position.y = 0.09 - sv.pressedAmount * 0.045;
      sv.padMat.emissiveIntensity = 0.45 + sv.pressedAmount * 1.45;
    }

    // Update harmonic energy bridges
    const bridgesActive = isSwitchPressed(sim.level, sim.prisms);
    for (const bv of this.bridgeVisuals) {
      bv.activeAmount += ((bridgesActive ? 1 : 0) - bv.activeAmount) * Math.min(1, safeDt * 10);
      const a = bv.activeAmount;
      bv.group.position.y = -0.34 + a * 0.23;
      bv.deckMat.color.copy(this.colorBridgeGhost).lerp(this.colorBridgeActive, a);
      bv.deckMat.emissive.copy(this.colorBridgeGhost).lerp(this.colorBridgeActive, a);
      bv.deckMat.emissiveIntensity = 0.28 + a * 0.95 + Math.sin(this.elapsed * 4.5 + bv.x) * 0.12 * a;
      bv.deckMat.opacity = 0.22 + a * 0.72;
      bv.railMat.opacity = 0.42 + a * 0.58;
      bv.railMat.emissive.copy(this.colorBridgeGhost).lerp(this.colorBridgeActive, a);
      bv.railMat.emissiveIntensity = 0.3 + a * 0.8;
    }

    // Update burst sparks
    for (const s of this.sparks) {
      if (!s.active) continue;
      s.age += safeDt;
      if (s.age >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const p = s.age / s.life;
      s.vel.y -= 3.6 * safeDt;
      s.mesh.position.addScaledVector(s.vel, safeDt);
      s.mesh.rotation.x += safeDt * 7;
      s.mesh.rotation.y += safeDt * 5;
      s.mat.opacity = 1 - p * p;
      s.mesh.scale.setScalar((1 - p * 0.65) * 0.95);
    }

    this.renderer.render(this.scene, this.camera);
  }

  public getRendererInfo(): { renderer: string; vendor: string; radius: number } {
    if (this.disposed) {
      return { renderer: 'disposed', vendor: 'disposed', radius: this.levelRadius };
    }
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    const vendor = ext
      ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL))
      : String(gl.getParameter(gl.VENDOR));
    return { renderer, vendor, radius: this.levelRadius };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearLevelGroup();
    disposeObjectTree(this.scene, {
      disposeTextures: true,
      excludeTextures: this.proceduralTextureSet,
    });
    this.scene.clear();
    this.ambientGroup.clear();
    this.particleGroup.clear();
    this.bgSpires = [];
    this.sparks = [];
    this.motes = null;
    this.moteBasePositions = null;
    this.textures.dispose();
    disposeWebGLRenderer(this.renderer);
  }
}

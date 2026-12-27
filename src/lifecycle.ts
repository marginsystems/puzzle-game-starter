import * as THREE from 'three';

export interface LifecycleEventTarget {
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
}

export interface LifecycleDocument extends LifecycleEventTarget {
  readonly hidden: boolean;
}

export interface LifecycleWindow extends LifecycleEventTarget {
  requestAnimationFrame(callback: (now: number) => void): number;
  cancelAnimationFrame(handle: number): void;
}

export interface LifecyclePageTransitionEvent {
  readonly persisted?: boolean;
}

export interface LifecycleContextLostEvent {
  preventDefault(): void;
}

export interface RenderLifecycleOptions {
  win?: LifecycleWindow;
  doc?: LifecycleDocument;
  canvas: LifecycleEventTarget;
  onFrame: (dtSec: number, nowMs: number) => void;
  onDispose?: () => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

/**
 * Single-RAF lifecycle controller managing visibility pause/resume,
 * WebGL context loss/restoration, and bfcache-safe non-persisted pagehide teardown.
 */
export class RenderLifecycle {
  private readonly win: LifecycleWindow;
  private readonly doc: LifecycleDocument;
  private readonly canvas: LifecycleEventTarget;
  private readonly onFrame: (dtSec: number, nowMs: number) => void;
  private readonly onDispose?: () => void;
  private readonly onContextLost?: () => void;
  private readonly onContextRestored?: () => void;

  private rafId: number | null = null;
  private lastFrameTime: number | null = null;
  private started = false;
  private contextLost = false;
  private disposed = false;
  private listenersAttached = false;

  constructor(options: RenderLifecycleOptions) {
    this.win = options.win ?? window;
    this.doc = options.doc ?? document;
    this.canvas = options.canvas;
    this.onFrame = options.onFrame;
    this.onDispose = options.onDispose;
    this.onContextLost = options.onContextLost;
    this.onContextRestored = options.onContextRestored;

    this.attachListeners();
  }

  public start(): void {
    if (this.disposed) return;
    this.started = true;
    this.scheduleIfActive();
  }

  public getRafId(): number | null {
    return this.rafId;
  }

  public isRunning(): boolean {
    return this.rafId !== null;
  }

  public isContextLost(): boolean {
    return this.contextLost;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.started = false;
    this.pauseFrame();
    this.detachListeners();
    this.onDispose?.();
  }

  private canRun(): boolean {
    return this.started && !this.disposed && !this.doc.hidden && !this.contextLost;
  }

  private scheduleIfActive(): void {
    if (!this.canRun() || this.rafId !== null) return;
    this.lastFrameTime = null;
    this.rafId = this.win.requestAnimationFrame(this.tick);
  }

  private pauseFrame(): void {
    if (this.rafId !== null) {
      this.win.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastFrameTime = null;
  }

  private readonly tick = (now: number): void => {
    this.rafId = null;
    if (!this.canRun()) {
      this.lastFrameTime = null;
      return;
    }

    const dtSec =
      this.lastFrameTime === null ? 0 : Math.max(0, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    this.onFrame(dtSec, now);

    if (this.canRun() && this.rafId === null) {
      this.rafId = this.win.requestAnimationFrame(this.tick);
    }
  };

  private readonly handleVisibilityChange = (): void => {
    if (this.disposed) return;
    if (this.doc.hidden) {
      this.pauseFrame();
    } else {
      this.scheduleIfActive();
    }
  };

  private readonly handleContextLost = (event: LifecycleContextLostEvent): void => {
    if (this.disposed) return;
    event.preventDefault();
    this.contextLost = true;
    this.pauseFrame();
    this.onContextLost?.();
  };

  private readonly handleContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    this.onContextRestored?.();
    this.scheduleIfActive();
  };

  private readonly handlePageHide = (event: LifecyclePageTransitionEvent): void => {
    if (event.persisted) return;
    this.dispose();
  };

  private readonly handlePageShow = (event: LifecyclePageTransitionEvent): void => {
    if (this.disposed) return;
    if (event.persisted) {
      this.scheduleIfActive();
    }
  };

  private attachListeners(): void {
    if (this.listenersAttached) return;
    this.listenersAttached = true;
    this.doc.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.win.addEventListener('pagehide', this.handlePageHide);
    this.win.addEventListener('pageshow', this.handlePageShow);
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private detachListeners(): void {
    if (!this.listenersAttached) return;
    this.listenersAttached = false;
    this.doc.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.win.removeEventListener('pagehide', this.handlePageHide);
    this.win.removeEventListener('pageshow', this.handlePageShow);
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
  }
}

export interface DisposeObjectTreeOptions {
  disposeTextures?: boolean;
  excludeTextures?: ReadonlySet<THREE.Texture>;
}

function collectMaterialTextures(
  material: THREE.Material,
  textures: Set<THREE.Texture>
): void {
  for (const value of Object.values(material)) {
    if (value instanceof THREE.Texture) {
      textures.add(value);
    }
  }
  const uniforms = (material as THREE.ShaderMaterial).uniforms;
  if (uniforms && typeof uniforms === 'object') {
    for (const uniform of Object.values(uniforms)) {
      const val = uniform?.value;
      if (val instanceof THREE.Texture) {
        textures.add(val);
      } else if (Array.isArray(val)) {
        for (const item of val) {
          if (item instanceof THREE.Texture) {
            textures.add(item);
          }
        }
      }
    }
  }
}

/**
 * Deduplicates and disposes geometries, materials, textures, and shadow maps
 * across a Three.js scene subtree.
 */
export function disposeObjectTree(
  root: THREE.Object3D,
  options: DisposeObjectTreeOptions = {}
): void {
  const { disposeTextures = true, excludeTextures } = options;
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const shadows = new Set<{ dispose: () => void }>();

  root.traverse((obj) => {
    const maybeGeom = (obj as { geometry?: unknown }).geometry;
    if (maybeGeom instanceof THREE.BufferGeometry) {
      geometries.add(maybeGeom);
    }

    const maybeMat = (obj as { material?: unknown }).material;
    if (Array.isArray(maybeMat)) {
      for (const mat of maybeMat) {
        if (mat instanceof THREE.Material) {
          materials.add(mat);
        }
      }
    } else if (maybeMat instanceof THREE.Material) {
      materials.add(maybeMat);
    }

    const maybeShadow = (obj as { shadow?: { dispose?: unknown } }).shadow;
    if (maybeShadow && typeof maybeShadow.dispose === 'function') {
      shadows.add(maybeShadow as { dispose: () => void });
    }
  });

  if (disposeTextures) {
    if (root instanceof THREE.Scene) {
      if (root.background instanceof THREE.Texture) {
        textures.add(root.background);
      }
      if (root.environment instanceof THREE.Texture) {
        textures.add(root.environment);
      }
    }
    for (const mat of materials) {
      collectMaterialTextures(mat, textures);
    }
    if (excludeTextures) {
      for (const excluded of excludeTextures) {
        textures.delete(excluded);
      }
    }
  }

  for (const geo of geometries) {
    geo.dispose();
  }
  for (const mat of materials) {
    mat.dispose();
  }
  for (const tex of textures) {
    tex.dispose();
  }
  for (const shadow of shadows) {
    shadow.dispose();
  }
}

export interface DisposableWebGLContext {
  isContextLost?: () => boolean;
  getExtension(name: string): { loseContext?: () => void } | null;
}

export interface DisposableWebGLRenderer {
  getContext(): DisposableWebGLContext | null;
  dispose(): void;
}

/**
 * Disposes a Three.js WebGLRenderer and releases the underlying GPU context
 * via WEBGL_lose_context inside try/catch.
 */
export function disposeWebGLRenderer(renderer: DisposableWebGLRenderer): void {
  let gl: DisposableWebGLContext | null = null;
  try {
    gl = renderer.getContext();
  } catch {
    gl = null;
  }

  renderer.dispose();

  try {
    if (gl && (typeof gl.isContextLost !== 'function' || !gl.isContextLost())) {
      gl.getExtension('WEBGL_lose_context')?.loseContext?.();
    }
  } catch {
    // Ignore context loss errors if context is already lost or unsupported
  }
}

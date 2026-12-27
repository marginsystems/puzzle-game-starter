import * as THREE from 'three';

export interface PointerMediaEnv {
  matchMedia?: ((query: string) => { matches: boolean }) | undefined;
  maxTouchPoints?: number | undefined;
  innerWidth?: number | undefined;
  innerHeight?: number | undefined;
  userAgent?: string | undefined;
}

export interface RenderTier {
  readonly mobile: boolean;
  readonly antialias: boolean;
  readonly maxPixelRatio: number;
  readonly shadowMapType: THREE.ShadowMapType;
  readonly shadowMapSize: number;
}

export const DESKTOP_RENDER_TIER: Readonly<RenderTier> = Object.freeze({
  mobile: false,
  antialias: true,
  maxPixelRatio: 2,
  shadowMapType: THREE.PCFSoftShadowMap,
  shadowMapSize: 2048,
});

export const MOBILE_RENDER_TIER: Readonly<RenderTier> = Object.freeze({
  mobile: true,
  antialias: false,
  maxPixelRatio: 1.5,
  shadowMapType: THREE.PCFShadowMap,
  shadowMapSize: 1024,
});

const MOBILE_UA_RE = /Android.*Mobile|iPhone|iPod|IEMobile|Opera Mini|Mobile Safari/i;
const COMPACT_VIEWPORT_MAX_PX = 820;

function readBrowserEnv(): PointerMediaEnv {
  const win = typeof window !== 'undefined' ? window : undefined;
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  return {
    matchMedia:
      win && typeof win.matchMedia === 'function'
        ? (query: string) => win.matchMedia(query)
        : undefined,
    maxTouchPoints: typeof nav?.maxTouchPoints === 'number' ? nav.maxTouchPoints : undefined,
    innerWidth: typeof win?.innerWidth === 'number' ? win.innerWidth : undefined,
    innerHeight: typeof win?.innerHeight === 'number' ? win.innerHeight : undefined,
    userAgent: typeof nav?.userAgent === 'string' ? nav.userAgent : undefined,
  };
}

/**
 * Pure detector for coarse-pointer / phone environments.
 * Desktop browsers (including narrow desktop windows and touch-capable laptops
 * with a fine primary pointer) return false.
 */
export function isCoarsePointer(env?: PointerMediaEnv): boolean {
  const resolved = env ?? readBrowserEnv();

  if (typeof resolved.matchMedia === 'function') {
    try {
      if (resolved.matchMedia('(pointer: coarse)').matches) {
        return true;
      }
      if (
        resolved.matchMedia('(hover: none)').matches &&
        resolved.matchMedia('(any-pointer: coarse)').matches
      ) {
        return true;
      }
      return false;
    } catch {
      // Fall through to touch/UA heuristics when matchMedia is unavailable
    }
  }

  if (typeof resolved.userAgent === 'string' && MOBILE_UA_RE.test(resolved.userAgent)) {
    return true;
  }

  const hasTouch = (resolved.maxTouchPoints ?? 0) > 0;
  if (
    hasTouch &&
    typeof resolved.innerWidth === 'number' &&
    typeof resolved.innerHeight === 'number' &&
    Math.min(resolved.innerWidth, resolved.innerHeight) <= COMPACT_VIEWPORT_MAX_PX
  ) {
    return true;
  }

  return false;
}

export function resolveRenderTier(env?: PointerMediaEnv): RenderTier {
  return isCoarsePointer(env) ? MOBILE_RENDER_TIER : DESKTOP_RENDER_TIER;
}

export function clampPixelRatio(
  devicePixelRatio: number | undefined,
  maxPixelRatio: number
): number {
  const dpr =
    typeof devicePixelRatio === 'number' && Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
      ? devicePixelRatio
      : 1;
  return Math.min(dpr, maxPixelRatio);
}

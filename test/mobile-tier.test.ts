import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  DESKTOP_RENDER_TIER,
  MOBILE_RENDER_TIER,
  clampPixelRatio,
  isCoarsePointer,
  resolveRenderTier,
} from '../src/mobile-tier';

describe('mobile-tier render settings helper', () => {
  it('detects coarse-pointer devices via matchMedia (pointer: coarse)', () => {
    const mobileEnv = {
      matchMedia: (query: string) => ({ matches: query === '(pointer: coarse)' }),
      maxTouchPoints: 5,
      innerWidth: 390,
      innerHeight: 844,
    };

    assert.equal(isCoarsePointer(mobileEnv), true);

    const tier = resolveRenderTier(mobileEnv);
    assert.deepEqual(tier, MOBILE_RENDER_TIER);
    assert.equal(tier.mobile, true);
    assert.equal(tier.antialias, false);
    assert.equal(tier.maxPixelRatio, 1.5);
    assert.equal(tier.shadowMapType, THREE.PCFShadowMap);
    assert.equal(tier.shadowMapSize, 1024);
  });

  it('detects hover:none + any-pointer:coarse WebViews as coarse pointer', () => {
    const webViewEnv = {
      matchMedia: (query: string) => ({
        matches: query === '(hover: none)' || query === '(any-pointer: coarse)',
      }),
    };

    assert.equal(isCoarsePointer(webViewEnv), true);
    assert.equal(resolveRenderTier(webViewEnv).mobile, true);
  });

  it('keeps desktop tier completely unchanged for fine-pointer devices', () => {
    const desktopEnv = {
      matchMedia: () => ({ matches: false }),
      maxTouchPoints: 0,
      innerWidth: 1280,
      innerHeight: 720,
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36',
    };

    assert.equal(isCoarsePointer(desktopEnv), false);

    const tier = resolveRenderTier(desktopEnv);
    assert.deepEqual(tier, DESKTOP_RENDER_TIER);
    assert.equal(tier.mobile, false);
    assert.equal(tier.antialias, true);
    assert.equal(tier.maxPixelRatio, 2);
    assert.equal(tier.shadowMapType, THREE.PCFSoftShadowMap);
    assert.equal(tier.shadowMapSize, 2048);
  });

  it('does not downgrade touch-capable desktops or narrow desktop windows', () => {
    const touchLaptop = {
      matchMedia: (query: string) => ({ matches: query === '(any-pointer: coarse)' }),
      maxTouchPoints: 10,
      innerWidth: 1440,
      innerHeight: 900,
    };
    assert.equal(isCoarsePointer(touchLaptop), false);
    assert.equal(resolveRenderTier(touchLaptop).mobile, false);

    const narrowDesktop = {
      matchMedia: () => ({ matches: false }),
      maxTouchPoints: 0,
      innerWidth: 390,
      innerHeight: 844,
    };
    assert.equal(isCoarsePointer(narrowDesktop), false);
    assert.equal(resolveRenderTier(narrowDesktop).mobile, false);
  });

  it('falls back to mobile UA or compact touch viewport when matchMedia is unavailable', () => {
    assert.equal(
      isCoarsePointer({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
      }),
      true
    );

    assert.equal(
      isCoarsePointer({
        maxTouchPoints: 5,
        innerWidth: 390,
        innerHeight: 844,
      }),
      true
    );

    assert.equal(
      isCoarsePointer({
        maxTouchPoints: 5,
        innerWidth: 1440,
        innerHeight: 900,
      }),
      false
    );

    assert.equal(
      isCoarsePointer({
        matchMedia: () => {
          throw new Error('matchMedia unsupported');
        },
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile',
      }),
      true
    );
  });

  it('defaults safely to desktop tier in headless Node without browser globals', () => {
    assert.equal(isCoarsePointer(), false);
    assert.deepEqual(resolveRenderTier(), DESKTOP_RENDER_TIER);
  });

  it('clamps devicePixelRatio accurately for phone and desktop tiers', () => {
    assert.equal(clampPixelRatio(3, MOBILE_RENDER_TIER.maxPixelRatio), 1.5);
    assert.equal(clampPixelRatio(2, MOBILE_RENDER_TIER.maxPixelRatio), 1.5);
    assert.equal(clampPixelRatio(1, MOBILE_RENDER_TIER.maxPixelRatio), 1);
    assert.equal(clampPixelRatio(1.25, MOBILE_RENDER_TIER.maxPixelRatio), 1.25);

    assert.equal(clampPixelRatio(3, DESKTOP_RENDER_TIER.maxPixelRatio), 2);
    assert.equal(clampPixelRatio(2, DESKTOP_RENDER_TIER.maxPixelRatio), 2);
    assert.equal(clampPixelRatio(1, DESKTOP_RENDER_TIER.maxPixelRatio), 1);

    assert.equal(clampPixelRatio(undefined, MOBILE_RENDER_TIER.maxPixelRatio), 1);
    assert.equal(clampPixelRatio(0, DESKTOP_RENDER_TIER.maxPixelRatio), 1);
    assert.equal(clampPixelRatio(Number.NaN, DESKTOP_RENDER_TIER.maxPixelRatio), 1);
  });
});

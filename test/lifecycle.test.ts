import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  RenderLifecycle,
  disposeObjectTree,
  disposeWebGLRenderer,
  type LifecycleDocument,
  type LifecycleEventTarget,
  type LifecycleWindow,
} from '../src/lifecycle';

class MockEventTarget implements LifecycleEventTarget {
  private readonly listeners = new Map<string, Set<(event: any) => void>>();

  public addEventListener(type: string, listener: (event: any) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  public removeEventListener(type: string, listener: (event: any) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  public dispatch(type: string, event: any = {}): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      fn(event);
    }
  }

  public listenerCount(type?: string): number {
    if (type !== undefined) {
      return this.listeners.get(type)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.listeners.values()) {
      total += set.size;
    }
    return total;
  }
}

class MockWindow extends MockEventTarget implements LifecycleWindow {
  private nextHandle = 1;
  public readonly pendingRafs = new Map<number, (now: number) => void>();
  public rafRequestCount = 0;
  public rafCancelCount = 0;

  public requestAnimationFrame(callback: (now: number) => void): number {
    const id = this.nextHandle++;
    this.rafRequestCount += 1;
    this.pendingRafs.set(id, callback);
    return id;
  }

  public cancelAnimationFrame(handle: number): void {
    this.rafCancelCount += 1;
    this.pendingRafs.delete(handle);
  }

  public stepFrame(nowMs: number): number {
    const entries = [...this.pendingRafs.entries()];
    this.pendingRafs.clear();
    for (const [, cb] of entries) {
      cb(nowMs);
    }
    return entries.length;
  }
}

class MockDocument extends MockEventTarget implements LifecycleDocument {
  public hidden = false;
}

describe('RenderLifecycle single-RAF, context loss, and pagehide controller', () => {
  it('maintains a single RAF chain across repeated start() and visibilitychange pause/resume with clock reset', () => {
    const win = new MockWindow();
    const doc = new MockDocument();
    const canvas = new MockEventTarget();
    const frames: { dt: number; now: number }[] = [];

    const lifecycle = new RenderLifecycle({
      win,
      doc,
      canvas,
      onFrame: (dt, now) => {
        frames.push({ dt, now });
      },
    });

    // Does not attach beforeunload/unload (bfcache-safe)
    assert.equal(win.listenerCount('beforeunload'), 0);
    assert.equal(win.listenerCount('unload'), 0);
    assert.equal(win.listenerCount('pagehide'), 1);

    lifecycle.start();
    lifecycle.start(); // Duplicate start must not stack a second RAF chain
    assert.equal(win.pendingRafs.size, 1);
    assert.equal(win.rafRequestCount, 1);
    assert.equal(lifecycle.isRunning(), true);
    const firstHandle = lifecycle.getRafId();
    assert.ok(firstHandle !== null);

    // Step two frames at 16ms cadence
    assert.equal(win.stepFrame(100), 1);
    assert.equal(win.stepFrame(116), 1);
    assert.equal(win.pendingRafs.size, 1);
    assert.equal(frames.length, 2);
    assert.equal(frames[0].dt, 0);
    assert.ok(Math.abs(frames[1].dt - 0.016) < 1e-9);

    // Hide tab -> cancels pending RAF immediately
    doc.hidden = true;
    doc.dispatch('visibilitychange');
    assert.equal(lifecycle.getRafId(), null);
    assert.equal(lifecycle.isRunning(), false);
    assert.equal(win.pendingRafs.size, 0);
    assert.equal(win.rafCancelCount, 1);

    // Stepping frames while hidden does nothing
    assert.equal(win.stepFrame(50000), 0);
    assert.equal(frames.length, 2);

    // Repeated visible events never stack duplicate RAF chains
    doc.hidden = false;
    doc.dispatch('visibilitychange');
    doc.dispatch('visibilitychange');
    assert.equal(win.pendingRafs.size, 1);
    assert.equal(lifecycle.isRunning(), true);

    // After a 60-second hidden gap, first resumed frame resets frame clock (dt === 0)
    assert.equal(win.stepFrame(60116), 1);
    assert.equal(frames.length, 3);
    assert.equal(frames[2].dt, 0);

    // Subsequent frame reports normal delta
    assert.equal(win.stepFrame(60132), 1);
    assert.equal(frames.length, 4);
    assert.ok(Math.abs(frames[3].dt - 0.016) < 1e-9);
    assert.equal(win.pendingRafs.size, 1);

    lifecycle.dispose();
  });

  it('does not start RAF when document begins hidden until it becomes visible', () => {
    const win = new MockWindow();
    const doc = new MockDocument();
    doc.hidden = true;
    const canvas = new MockEventTarget();
    let frameCount = 0;

    const lifecycle = new RenderLifecycle({
      win,
      doc,
      canvas,
      onFrame: () => {
        frameCount += 1;
      },
    });

    lifecycle.start();
    assert.equal(win.pendingRafs.size, 0);
    assert.equal(lifecycle.isRunning(), false);

    doc.hidden = false;
    doc.dispatch('visibilitychange');
    assert.equal(win.pendingRafs.size, 1);
    win.stepFrame(200);
    assert.equal(frameCount, 1);

    lifecycle.dispose();
  });

  it('handles webglcontextlost (preventDefault + pause) and webglcontextrestored cleanly', () => {
    const win = new MockWindow();
    const doc = new MockDocument();
    const canvas = new MockEventTarget();
    const dts: number[] = [];
    let lostCalls = 0;
    let restoredCalls = 0;

    const lifecycle = new RenderLifecycle({
      win,
      doc,
      canvas,
      onFrame: (dt) => dts.push(dt),
      onContextLost: () => {
        lostCalls += 1;
      },
      onContextRestored: () => {
        restoredCalls += 1;
      },
    });

    lifecycle.start();
    win.stepFrame(100);
    win.stepFrame(116);
    assert.equal(win.pendingRafs.size, 1);

    // Simulate WebGL context loss
    let prevented = false;
    canvas.dispatch('webglcontextlost', {
      preventDefault: () => {
        prevented = true;
      },
    });

    assert.equal(prevented, true);
    assert.equal(lostCalls, 1);
    assert.equal(lifecycle.isContextLost(), true);
    assert.equal(lifecycle.isRunning(), false);
    assert.equal(lifecycle.getRafId(), null);
    assert.equal(win.pendingRafs.size, 0);

    // Visibility changes while context is lost must NOT restart rendering
    doc.hidden = false;
    doc.dispatch('visibilitychange');
    assert.equal(win.pendingRafs.size, 0);

    // Context restored while tab is hidden must wait until visible
    doc.hidden = true;
    canvas.dispatch('webglcontextrestored');
    assert.equal(restoredCalls, 1);
    assert.equal(lifecycle.isContextLost(), false);
    assert.equal(win.pendingRafs.size, 0);

    // Becoming visible now resumes a single RAF chain with reset frame clock
    doc.hidden = false;
    doc.dispatch('visibilitychange');
    assert.equal(win.pendingRafs.size, 1);
    win.stepFrame(9000);
    assert.equal(dts[dts.length - 1], 0);

    // Context lost then restored while visible resumes immediately without duplicates
    canvas.dispatch('webglcontextlost', { preventDefault: () => {} });
    assert.equal(win.pendingRafs.size, 0);
    canvas.dispatch('webglcontextrestored');
    canvas.dispatch('webglcontextrestored');
    assert.equal(win.pendingRafs.size, 1);

    lifecycle.dispose();
  });

  it('ignores persisted pagehide (bfcache) and runs idempotent teardown on non-persisted pagehide', () => {
    const win = new MockWindow();
    const doc = new MockDocument();
    const canvas = new MockEventTarget();
    let disposeCount = 0;

    const lifecycle = new RenderLifecycle({
      win,
      doc,
      canvas,
      onFrame: () => {},
      onDispose: () => {
        disposeCount += 1;
        // Simulate WEBGL_lose_context firing webglcontextlost during teardown:
        // listener must already be detached so preventDefault is NOT called.
        let preventedDuringTeardown = false;
        canvas.dispatch('webglcontextlost', {
          preventDefault: () => {
            preventedDuringTeardown = true;
          },
        });
        assert.equal(preventedDuringTeardown, false);
      },
    });

    lifecycle.start();
    assert.equal(win.pendingRafs.size, 1);

    // Persisted pagehide (entering bfcache) MUST NOT dispose
    win.dispatch('pagehide', { persisted: true });
    assert.equal(disposeCount, 0);
    assert.equal(lifecycle.isDisposed(), false);
    assert.equal(win.listenerCount('pagehide'), 1);

    // Returning from bfcache via persisted pageshow keeps single RAF without duplicates
    win.dispatch('pageshow', { persisted: true });
    assert.equal(win.pendingRafs.size, 1);

    // Non-persisted pagehide triggers full teardown
    win.dispatch('pagehide', { persisted: false });
    assert.equal(disposeCount, 1);
    assert.equal(lifecycle.isDisposed(), true);
    assert.equal(lifecycle.getRafId(), null);
    assert.equal(win.pendingRafs.size, 0);

    // All listeners cleanly detached
    assert.equal(win.listenerCount(), 0);
    assert.equal(doc.listenerCount(), 0);
    assert.equal(canvas.listenerCount(), 0);

    // Repeated dispose() and events are strictly idempotent and never restart RAF
    lifecycle.dispose();
    lifecycle.start();
    win.dispatch('pagehide', { persisted: false });
    doc.dispatch('visibilitychange');
    canvas.dispatch('webglcontextrestored');
    assert.equal(disposeCount, 1);
    assert.equal(win.pendingRafs.size, 0);
  });
});

describe('Three.js scene & WebGL renderer teardown helpers', () => {
  it('deduplicates shared geometries, materials, and textures and disposes each exactly once', () => {
    const scene = new THREE.Scene();

    const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
    const pointsGeo = new THREE.BufferGeometry();
    const sharedTex = new THREE.Texture();
    const excludedTex = new THREE.Texture();
    const shaderTex = new THREE.Texture();
    const bgTex = new THREE.Texture();

    const sharedMat = new THREE.MeshStandardMaterial({ map: sharedTex, bumpMap: excludedTex });
    const secondMat = new THREE.MeshBasicMaterial({ map: sharedTex });
    const pointsMat = new THREE.PointsMaterial({ map: excludedTex });
    const shaderMat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: shaderTex } },
    });

    const counts = new Map<object, number>();
    const track = (obj: { dispose: () => void }) => {
      const orig = obj.dispose.bind(obj);
      obj.dispose = () => {
        counts.set(obj, (counts.get(obj) ?? 0) + 1);
        orig();
      };
    };

    for (const res of [
      sharedGeo,
      pointsGeo,
      sharedTex,
      excludedTex,
      shaderTex,
      bgTex,
      sharedMat,
      secondMat,
      pointsMat,
      shaderMat,
    ]) {
      track(res);
    }

    const sun = new THREE.DirectionalLight();
    let shadowDisposed = 0;
    const origShadowDispose = sun.shadow.dispose.bind(sun.shadow);
    sun.shadow.dispose = () => {
      shadowDisposed += 1;
      origShadowDispose();
    };

    // Mount multiple meshes sharing the same geometry and materials
    scene.background = bgTex;
    scene.add(new THREE.Mesh(sharedGeo, sharedMat));
    scene.add(new THREE.Mesh(sharedGeo, [sharedMat, secondMat]));
    scene.add(new THREE.Mesh(sharedGeo, shaderMat));
    scene.add(new THREE.Points(pointsGeo, pointsMat));
    scene.add(sun);

    disposeObjectTree(scene, {
      disposeTextures: true,
      excludeTextures: new Set([excludedTex]),
    });

    assert.equal(counts.get(sharedGeo), 1);
    assert.equal(counts.get(pointsGeo), 1);
    assert.equal(counts.get(sharedMat), 1);
    assert.equal(counts.get(secondMat), 1);
    assert.equal(counts.get(pointsMat), 1);
    assert.equal(counts.get(shaderMat), 1);
    assert.equal(counts.get(sharedTex), 1);
    assert.equal(counts.get(shaderTex), 1);
    assert.equal(counts.get(bgTex), 1);
    assert.equal(counts.get(excludedTex), undefined);
    assert.equal(shadowDisposed, 1);
  });

  it('disposes renderer and invokes WEBGL_lose_context.loseContext() safely inside try/catch', () => {
    const order: string[] = [];
    disposeWebGLRenderer({
      getContext: () => ({
        isContextLost: () => false,
        getExtension: (name: string) => {
          order.push(`ext:${name}`);
          return {
            loseContext: () => {
              order.push('loseContext');
            },
          };
        },
      }),
      dispose: () => {
        order.push('renderer.dispose');
      },
    });

    assert.deepEqual(order, ['renderer.dispose', 'ext:WEBGL_lose_context', 'loseContext']);

    // Skips loseContext when context is already lost
    let loseCalledWhenAlreadyLost = false;
    disposeWebGLRenderer({
      getContext: () => ({
        isContextLost: () => true,
        getExtension: () => ({
          loseContext: () => {
            loseCalledWhenAlreadyLost = true;
          },
        }),
      }),
      dispose: () => {},
    });
    assert.equal(loseCalledWhenAlreadyLost, false);

    // Swallows errors thrown by WEBGL_lose_context without crashing teardown
    assert.doesNotThrow(() => {
      disposeWebGLRenderer({
        getContext: () => ({
          isContextLost: () => false,
          getExtension: () => ({
            loseContext: () => {
              throw new Error('Context already released');
            },
          }),
        }),
        dispose: () => {},
      });
    });
  });
});

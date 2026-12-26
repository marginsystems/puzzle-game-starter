import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PARSED_LEVELS, parseLevel } from '../src/levels';
import {
  computeLevelScore,
  computeStars,
  createInitialState,
  isSwitchPressed,
  resetState,
  solveLevelBFS,
  stepMove,
  undoMove,
  type Direction,
} from '../src/sim';

describe('Prism Shift puzzle simulation', () => {
  it('parses all 6 handcrafted levels with valid prism/goal counts', () => {
    assert.equal(PARSED_LEVELS.length, 6);
    for (const lvl of PARSED_LEVELS) {
      assert.ok(lvl.width > 0 && lvl.height > 0);
      assert.equal(lvl.prismStarts.length, lvl.goals.length);
      assert.ok(lvl.par > 0);
    }
  });

  it('proves ALL 6 handcrafted levels are 100% solvable via BFS solver', () => {
    for (const lvl of PARSED_LEVELS) {
      const solution = solveLevelBFS(lvl, 300000);
      assert.ok(solution !== null, `Level ${lvl.index + 1} (${lvl.name}) must be solvable`);
      assert.ok(solution.length > 0, `Level ${lvl.index + 1} should not start already solved`);

      // Replay the BFS solution through stepMove to double-check victory
      let sim = createInitialState(lvl);
      for (const dir of solution) {
        const { state, result } = stepMove(sim, dir);
        assert.equal(result.moved, true, `Solution step ${dir} failed on ${lvl.name}`);
        sim = state;
      }
      assert.equal(sim.solved, true, `Level ${lvl.name} did not reach solved state`);
      assert.ok(
        solution.length <= lvl.par,
        `Level ${lvl.index + 1} (${lvl.name}) optimal moves (${solution.length}) exceeds par (${lvl.par})`
      );
      console.log(
        `  [BFS] Level ${lvl.index + 1} "${lvl.name}": optimal=${solution.length} moves, par=${lvl.par}`
      );
    }
  });

  it('Level 1 is solvable in 8 moves and responds immediately to cardinal keys', () => {
    const level1 = PARSED_LEVELS[0];
    for (const dir of ['up', 'down', 'left', 'right'] as Direction[]) {
      const start = createInitialState(level1);
      const { result } = stepMove(start, dir);
      assert.equal(result.moved, true, `Level 1 should allow immediate ${dir} move`);
    }

    const script: Direction[] = [
      'right',
      'right',
      'left',
      'left',
      'down',
      'down',
      'right',
      'right',
    ];
    let sim = createInitialState(level1);
    let lastResult = stepMove(sim, script[0]).result;
    sim = stepMove(sim, script[0]).state;
    for (let i = 1; i < script.length; i += 1) {
      const step = stepMove(sim, script[i]);
      sim = step.state;
      lastResult = step.result;
    }

    assert.equal(sim.solved, true);
    assert.equal(sim.moves, 8);
    assert.equal(lastResult.stars, 3);
    assert.ok(lastResult.levelScore >= 500);
  });

  it('blocks walking into walls and pushing two prisms simultaneously', () => {
    const mini = parseLevel(
      {
        id: 'block-test',
        name: 'Block Test',
        hint: '',
        par: 4,
        grid: ['######', '#PBBG#', '#__G_#', '######'],
      },
      0
    );

    const start = createInitialState(mini);
    // Cannot push two adjacent prisms
    const pushTwo = stepMove(start, 'right');
    assert.equal(pushTwo.result.moved, false);
    assert.equal(pushTwo.result.blocked, true);

    // Cannot walk into wall
    const hitWall = stepMove(start, 'left');
    assert.equal(hitWall.result.moved, false);
    assert.equal(hitWall.result.blocked, true);
    assert.equal(hitWall.state.moves, 0);
  });

  it('supports undo stack and instant level reset cleanly', () => {
    const level1 = PARSED_LEVELS[0];
    const start = createInitialState(level1);
    const s1 = stepMove(start, 'right').state;
    const s2 = stepMove(s1, 'right').state;
    assert.equal(s2.moves, 2);
    assert.equal(s2.undoStack.length, 2);

    const u1 = undoMove(s2);
    assert.equal(u1.undone, true);
    assert.equal(u1.state.moves, 1);
    assert.deepEqual(u1.state.player, s1.player);
    assert.deepEqual(u1.state.prisms, s1.prisms);

    const u2 = undoMove(u1.state);
    assert.equal(u2.undone, true);
    assert.equal(u2.state.moves, 0);
    assert.deepEqual(u2.state.player, start.player);
    assert.deepEqual(u2.state.prisms, start.prisms);

    const uEmpty = undoMove(u2.state);
    assert.equal(uEmpty.undone, false);

    const reset = resetState(level1);
    assert.equal(reset.moves, 0);
    assert.deepEqual(reset.player, start.player);
    assert.deepEqual(reset.prisms, start.prisms);
  });

  it('glides prisms and players cleanly across frosted ice tiles', () => {
    const iceLevel = parseLevel(
      {
        id: 'ice-test',
        name: 'Ice Test',
        hint: '',
        par: 4,
        grid: ['########', '#PBIII_#', '#_____G#', '########'],
      },
      0
    );

    const start = createInitialState(iceLevel);
    const pushed = stepMove(start, 'right');
    assert.equal(pushed.result.moved, true);
    assert.equal(pushed.result.slidOnIce, true);
    // Prism starts at x=2, slides through x=3,4,5 (ice) and stops on floor x=6
    assert.deepEqual(pushed.state.prisms[0], { id: 0, x: 6, y: 1 });
    assert.deepEqual(pushed.state.player, { x: 2, y: 1 });

    // Player stepping right onto ice stops at x=5 right before prism at x=6
    const playerGlide = stepMove(pushed.state, 'right');
    assert.equal(playerGlide.result.moved, true);
    assert.equal(playerGlide.result.slidOnIce, true);
    assert.deepEqual(playerGlide.state.player, { x: 5, y: 1 });
  });

  it('activates harmonic bridges via switch and prevents retracting while occupied', () => {
    const bridgeLevel = parseLevel(
      {
        id: 'bridge-test',
        name: 'Bridge Test',
        hint: '',
        par: 6,
        grid: [
          '########',
          '#PBD__G#',
          '#_BS__G#',
          '########',
        ],
      },
      0
    );

    let sim = createInitialState(bridgeLevel);
    assert.equal(isSwitchPressed(bridgeLevel, sim.prisms), false);

    // Bridge at (3,1) is inactive, so pushing prism right onto bridge fails
    const blocked = stepMove(sim, 'right');
    assert.equal(blocked.result.moved, false);

    // Move down and push bottom prism onto switch S at (3,2)
    sim = stepMove(sim, 'down').state;
    const activate = stepMove(sim, 'right');
    assert.equal(activate.result.moved, true);
    assert.equal(activate.result.bridgeToggled, 'on');
    sim = activate.state;
    assert.equal(isSwitchPressed(bridgeLevel, sim.prisms), true);

    // Now push top prism onto active bridge at (3,1)
    sim = stepMove(sim, 'left').state;
    sim = stepMove(sim, 'up').state;
    const pushOnBridge = stepMove(sim, 'right');
    assert.equal(pushOnBridge.result.moved, true);
    sim = pushOnBridge.state;
    assert.equal(sim.prisms[0].x, 3);
    assert.equal(sim.prisms[0].y, 1);

    // Attempting to push switch prism off S while top prism stands on bridge D must be blocked
    sim = stepMove(sim, 'left').state;
    sim = stepMove(sim, 'down').state;
    sim = stepMove(sim, 'right').state;
    const illegalRetract = stepMove(sim, 'right');
    assert.equal(illegalRetract.result.moved, false);
    assert.equal(illegalRetract.result.blocked, true);
  });

  it('computes par star ratings and escalating level scores', () => {
    assert.equal(computeStars(8, 8), 3);
    assert.equal(computeStars(12, 8), 2);
    assert.equal(computeStars(13, 8), 1);

    const perfectL1 = computeLevelScore(0, 8, 8);
    const slowerL1 = computeLevelScore(0, 12, 8);
    const perfectL2 = computeLevelScore(1, 18, 18);

    assert.ok(perfectL1 > slowerL1);
    assert.ok(perfectL2 > perfectL1);
  });
});

import { useEffect, useRef, useState } from 'react';
import { createFluidEngine } from './fluid-engine.js';
import './cursor-fluid.css';

// Global cursor ink (WebGL fluid, MIT, see fluid-engine.js). Mouse/pen with hover only:
// touch devices do not mount it (decision 17-nov-2026: a tap is not a hover cursor).
const FINE_POINTER = '(pointer: fine) and (hover: hover)';
// Like the rest of the site, the fluid ignores prefers-reduced-motion (decision
// 28-nov-2026, replaces the 17-nov exception).
// The ink only paints on the Nebulosa screen with AMY formed and the social links
// (decision 28-nov-2026, replaces "everywhere except the yellow cloud" of 17-nov).
// After 'hold' the chapter reports 'recompose' / 'about' (NebulosaChapter.jsx).
const LINKS_PHASES = new Set(['logos', 'labelsIn', 'hold']);
// Simulated seconds after the last splat before the loop stops. With
// DENSITY_DISSIPATION 3.68 the ink is far below 1/255 well before this.
const IDLE_SECONDS = 3;

function canMount() {
  return typeof window !== 'undefined' && window.matchMedia(FINE_POINTER).matches;
}

function linksScreenOnScreen() {
  const view = document.querySelector('#nebulosa-chapter .nebulosa-viewport');
  return Boolean(view && view.dataset.active === 'true' && LINKS_PHASES.has(view.dataset.phase));
}

export default function CursorFluid({ startupCoverActive = false }) {
  const [enabled, setEnabled] = useState(canMount);
  const blockedByStartup = useRef(startupCoverActive);
  blockedByStartup.current = startupCoverActive;

  useEffect(() => {
    const fine = window.matchMedia(FINE_POINTER);
    const update = () => setEnabled(canMount());
    fine.addEventListener('change', update);
    return () => fine.removeEventListener('change', update);
  }, []);

  return enabled ? <CursorFluidCanvas blockedByStartup={blockedByStartup} /> : null;
}

function CursorFluidCanvas({ blockedByStartup }) {
  const canvasRef = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    let engine = null, frameId = 0, lastTime = 0, idleTime = IDLE_SECONDS, lost = false, disposed = false;

    const blocked = () => blockedByStartup.current || !linksScreenOnScreen();

    function start() {
      try {
        engine = createFluidEngine(canvas);
      } catch (error) {
        engine = null;
        console.warn('[CursorFluid] disabled:', error.message);
        setFailed(true);
      }
    }

    function stopLoop() {
      if (frameId) cancelAnimationFrame(frameId);
      frameId = 0;
    }

    function wake() {
      if (frameId || !engine || lost || document.hidden || disposed) return;
      lastTime = performance.now();
      frameId = requestAnimationFrame(tick);
    }

    function tick(now) {
      frameId = 0;
      if (!engine || lost || document.hidden) return;
      const dt = Math.min((now - lastTime) / 1000, 0.016666);
      lastTime = now;
      const splatted = engine.frame(dt, { allowSplat: !blocked() });
      idleTime = splatted ? 0 : idleTime + dt;
      if (idleTime >= IDLE_SECONDS) {
        engine.clearScreen();
        return;
      }
      frameId = requestAnimationFrame(tick);
    }

    function onPointerMove(event) {
      if (!engine || lost || event.pointerType === 'touch') return;
      if (blocked()) { engine.resetPointer(); return; }
      if (engine.movePointer(event.clientX, event.clientY)) wake();
    }

    function onPointerOut(event) {
      if (!event.relatedTarget && engine) engine.resetPointer();
    }

    function onVisibility() {
      if (document.hidden) { stopLoop(); engine?.resetPointer(); }
      else if (idleTime < IDLE_SECONDS) wake();
    }

    function onContextLost(event) {
      event.preventDefault();
      lost = true;
      stopLoop();
    }

    function onContextRestored() {
      lost = false;
      engine?.destroy();
      idleTime = IDLE_SECONDS;
      start();
    }

    start();
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerout', onPointerOut);
    window.addEventListener('blur', onPointerOut);
    document.addEventListener('visibilitychange', onVisibility);
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    window.amyCursorFluid = {
      stats: () => ({ mounted: Boolean(engine), lost, running: Boolean(frameId), idleTime, blocked: blocked(), ...(engine?.info() || {}) }),
    };

    return () => {
      disposed = true;
      stopLoop();
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerout', onPointerOut);
      window.removeEventListener('blur', onPointerOut);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      engine?.destroy();
      engine = null;
      delete window.amyCursorFluid;
    };
  }, [blockedByStartup]);

  if (failed) return null;
  return <canvas ref={canvasRef} className="cursor-fluid" aria-hidden="true" />;
}

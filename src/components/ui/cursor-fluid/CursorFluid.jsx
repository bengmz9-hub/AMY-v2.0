import { useEffect, useRef, useState } from 'react';
import { createFluidEngine } from './fluid-engine.js';
import './cursor-fluid.css';

// Global cursor ink (WebGL fluid, MIT, see fluid-engine.js). Mouse/pen with hover only:
// touch devices do not mount it (decision 17-nov-2026: a tap is not a hover cursor).
const FINE_POINTER = '(pointer: fine) and (hover: hover)';
// Deliberate exception to the `amy-ignore-reduced-motion` Vite plugin (decision
// 17-nov-2026): this decorative layer honours the OS preference and is not mounted.
// The query is assembled at runtime so the plugin's literal rewrite does not touch it.
const REDUCED_MOTION = ['(prefers-reduced-motion', 'reduce)'].join(': ');
// Nebulosa phases where the yellow cloud is on screen, until AMY is formed (decision 17-nov-2026).
const YELLOW_PHASES = new Set(['birth', 'field', 'amy']);
// Simulated seconds after the last splat before the loop stops. With
// DENSITY_DISSIPATION 3.68 the ink is far below 1/255 well before this.
const IDLE_SECONDS = 3;

function canMount() {
  return typeof window !== 'undefined' && window.matchMedia(FINE_POINTER).matches && !window.matchMedia(REDUCED_MOTION).matches;
}

function yellowNebulaOnScreen() {
  const view = document.querySelector('#nebulosa-chapter .nebulosa-viewport');
  return Boolean(view && view.dataset.active === 'true' && YELLOW_PHASES.has(view.dataset.phase));
}

export default function CursorFluid({ startupCoverActive = false }) {
  const [enabled, setEnabled] = useState(canMount);
  const blockedByStartup = useRef(startupCoverActive);
  blockedByStartup.current = startupCoverActive;

  useEffect(() => {
    const fine = window.matchMedia(FINE_POINTER), reduced = window.matchMedia(REDUCED_MOTION);
    const update = () => setEnabled(canMount());
    fine.addEventListener('change', update);
    reduced.addEventListener('change', update);
    return () => { fine.removeEventListener('change', update); reduced.removeEventListener('change', update); };
  }, []);

  return enabled ? <CursorFluidCanvas blockedByStartup={blockedByStartup} /> : null;
}

function CursorFluidCanvas({ blockedByStartup }) {
  const canvasRef = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    let engine = null, frameId = 0, lastTime = 0, idleTime = IDLE_SECONDS, lost = false, disposed = false;

    const blocked = () => blockedByStartup.current || yellowNebulaOnScreen();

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

import { useEffect, useRef, useState } from "react";
import {
  createLivingAsciiEngine,
  type LivingAsciiEngine,
} from "../lib/livingAscii/engine";
import { GRASS_IMAGE_URL, GRASS_MAP_URL } from "../lib/livingAscii/grassMeta";
import "./LivingAsciiBackground.css";

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (typeof img.decode === "function") {
        img.decode().then(
          () => resolve(img),
          () => resolve(img),
        );
      } else {
        resolve(img);
      }
    };
    img.onerror = () => reject(new Error(`Could not load image: ${url}`));
    img.src = url;
  });
}

function computeRenderConfig(viewportWidth: number, viewportHeight: number) {
  const isCompact = viewportWidth < 768;
  const dpr = window.devicePixelRatio || 1;
  const scale = isCompact ? Math.min(Math.max(dpr, 1.5), 2) : 1;

  let width = Math.max(2, Math.round((viewportWidth * scale) / 2) * 2);
  let height = Math.max(2, Math.round((viewportHeight * scale) / 2) * 2);

  const maxPixels = isCompact ? 1_250_000 : 2_100_000;
  if (width * height > maxPixels) {
    const ratio = Math.sqrt(maxPixels / (width * height));
    width = Math.max(2, Math.round((width * ratio) / 2) * 2);
    height = Math.max(2, Math.round((height * ratio) / 2) * 2);
  }

  const areaScale = (width * height) / (1440 * 900);
  const targetStrands = isCompact
    ? Math.round(Math.min(18_000, Math.max(10_000, 15_000 * areaScale)))
    : Math.round(Math.min(26_000, Math.max(12_000, 22_000 * areaScale)));

  return {
    width,
    height,
    targetStrands,
  };
}

export interface LivingAsciiBackgroundProps {
  onReady?: () => void;
}

export function LivingAsciiBackground({ onReady }: LivingAsciiBackgroundProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const [useStaticFallback, setUseStaticFallback] = useState(false);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) {
      return;
    }

    let cancelled = false;
    let engine: LivingAsciiEngine | null = null;
    let activeCanvas: HTMLCanvasElement | null = null;
    let rafId = 0;
    let readyRafId = 0;
    let paceTimer = 0;
    let resizeTimer = 0;
    let elapsedMs = 0;
    let lastTickTime = 0;
    let isContextLost = false;
    let hasNotifiedReady = false;
    let sourceImage: HTMLImageElement | null = null;
    let mapImage: HTMLImageElement | null = null;

    const notifyReady = () => {
      if (cancelled || hasNotifiedReady) {
        return;
      }
      hasNotifiedReady = true;
      onReadyRef.current?.();
    };

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let prefersReducedMotion = motionQuery.matches;

    let lastViewportW = window.innerWidth;
    let lastViewportH = window.innerHeight;

    const getLoopDurationMs = () => (prefersReducedMotion ? 32_000 : 12_000);
    const getFrameIntervalMs = () => (prefersReducedMotion ? 1000 / 15 : 1000 / 30);
    const getCurrentPhase = () => {
      const duration = getLoopDurationMs();
      return (((elapsedMs % duration) + duration) % duration) / duration;
    };

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (paceTimer) {
        window.clearTimeout(paceTimer);
        paceTimer = 0;
      }
    };

    const scheduleNextFrame = (delayMs: number) => {
      if (cancelled || !engine || document.hidden || isContextLost) {
        return;
      }
      if (delayMs > 4) {
        paceTimer = window.setTimeout(() => {
          paceTimer = 0;
          if (!cancelled && engine && !document.hidden && !isContextLost) {
            rafId = window.requestAnimationFrame(tick);
          }
        }, delayMs);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const tick = (now: number) => {
      rafId = 0;
      if (cancelled || !engine || document.hidden || isContextLost) {
        return;
      }

      if (lastTickTime > 0) {
        elapsedMs += Math.min(now - lastTickTime, 180);
      }
      lastTickTime = now;

      const renderStart = performance.now();
      engine.render(getCurrentPhase());
      const renderCostMs = performance.now() - renderStart;

      // Adaptive pacing: steady 30fps on GPUs, and generous breathing room
      // when software WebGL / low-power GPUs take longer per frame so the
      // compositor, scroll, and UI interactions stay completely responsive.
      const baseInterval = getFrameIntervalMs();
      const nextDelay =
        renderCostMs > baseInterval * 0.85
          ? Math.min(180, Math.max(45, renderCostMs * 1.4))
          : Math.max(0, baseInterval - renderCostMs);

      scheduleNextFrame(nextDelay);
    };

    const startLoop = () => {
      if (cancelled || !engine || document.hidden || isContextLost || rafId || paceTimer) {
        return;
      }
      lastTickTime = performance.now();
      scheduleNextFrame(getFrameIntervalMs());
    };

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      isContextLost = true;
      stopLoop();
    };

    const handleContextRestored = () => {
      isContextLost = false;
      if (!cancelled && sourceImage && mapImage) {
        rebuildEngine(sourceImage, mapImage);
      }
    };

    const detachCanvasListeners = (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return;
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
    };

    const rebuildEngine = (img: HTMLImageElement, map: HTMLImageElement) => {
      if (cancelled) return;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      lastViewportW = vw;
      lastViewportH = vh;

      const config = computeRenderConfig(vw, vh);
      const nextCanvas = document.createElement("canvas");
      nextCanvas.className = "living-ascii-canvas";

      try {
        const nextEngine = createLivingAsciiEngine(nextCanvas, img, map, {
          width: config.width,
          height: config.height,
          focus: [0.5, 0.48],
          lightDeg: 130,
          amp: prefersReducedMotion ? 0.45 : 1.05,
          targetStrands: config.targetStrands,
          lift: 1.0,
        });

        nextEngine.render(getCurrentPhase());

        nextCanvas.addEventListener("webglcontextlost", handleContextLost);
        nextCanvas.addEventListener("webglcontextrestored", handleContextRestored);

        const prevEngine = engine;
        const prevCanvas = activeCanvas;

        stopLoop();
        mount.replaceChildren(nextCanvas);
        engine = nextEngine;
        activeCanvas = nextCanvas;

        detachCanvasListeners(prevCanvas);
        prevEngine?.dispose();

        setUseStaticFallback(false);

        if (!hasNotifiedReady) {
          if (readyRafId) {
            window.cancelAnimationFrame(readyRafId);
          }
          // Wait one animation frame so the rendered WebGL2 canvas is composited
          // before fading in the full page.
          readyRafId = window.requestAnimationFrame(() => {
            readyRafId = 0;
            notifyReady();
          });
        }

        startLoop();
      } catch (err) {
        console.warn("LivingAsciiBackground WebGL2 initialization failed, falling back to static image:", err);
        setUseStaticFallback(true);
        notifyReady();
      }
    };

    const handleResize = () => {
      if (cancelled || !sourceImage || !mapImage) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw === lastViewportW && Math.abs(vh - lastViewportH) < 120) {
        return;
      }
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (!cancelled && sourceImage && mapImage) {
          rebuildEngine(sourceImage, mapImage);
        }
      }, 220);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    const handleMotionChange = (event: MediaQueryListEvent) => {
      prefersReducedMotion = event.matches;
      if (!cancelled && sourceImage && mapImage) {
        rebuildEngine(sourceImage, mapImage);
      }
    };

    window.addEventListener("resize", handleResize);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    motionQuery.addEventListener("change", handleMotionChange);

    Promise.all([loadImage(GRASS_IMAGE_URL), loadImage(GRASS_MAP_URL)])
      .then(([img, map]) => {
        if (cancelled) return;
        sourceImage = img;
        mapImage = map;
        rebuildEngine(img, map);
      })
      .catch((err) => {
        console.warn("LivingAsciiBackground asset load failed:", err);
        if (!cancelled) {
          setUseStaticFallback(true);
          notifyReady();
        }
      });

    return () => {
      cancelled = true;
      stopLoop();
      if (readyRafId) {
        window.cancelAnimationFrame(readyRafId);
        readyRafId = 0;
      }
      window.clearTimeout(resizeTimer);
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      motionQuery.removeEventListener("change", handleMotionChange);
      detachCanvasListeners(activeCanvas);
      engine?.dispose();
      engine = null;
      activeCanvas = null;
      mount.replaceChildren();
    };
  }, []);

  return (
    <div
      className={`living-ascii-background${useStaticFallback ? " is-fallback" : ""}`}
      ref={mountRef}
    />
  );
}

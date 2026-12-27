"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils/cn";

interface RecruitmentOrbitSceneProps {
  className?: string;
  /** Visual tone of the scene. Dark matches the ink-forest surfaces. */
  variant?: "dark" | "light";
  interactive?: boolean;
}

/** Deterministic seeded RNG so the particle field is identical on every mount. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function disposeMaterial(material: unknown): void {
  if (!material || typeof material !== "object") return;
  const m = material as Record<string, unknown>;
  for (const key of Object.keys(m)) {
    const value = m[key];
    if (value && typeof value === "object" && (value as { isTexture?: boolean }).isTexture) {
      try {
        (value as { dispose?: () => void }).dispose?.();
      } catch {
        // ignore
      }
    }
  }
  try {
    (material as { dispose?: () => void }).dispose?.();
  } catch {
    // ignore
  }
}

/**
 * Three.js ambient scene: a faceted jade polyhedron wound by three orbital
 * rings (talent, application, placement) with drifting amber/teal satellites.
 *
 * Performance & safety:
 * - Dynamic import keeps `three` out of the main dashboard bundle.
 * - DPR capped at 2, paused when off-screen, honors prefers-reduced-motion.
 * - Every GPU resource is explicitly disposed on unmount.
 */
export function RecruitmentOrbitScene({
  className,
  variant = "dark",
  interactive = true,
}: RecruitmentOrbitSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Decorative WebGL is optional: never spend bandwidth/CPU on reduced-motion
    // or data-saver devices.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    if (connection?.saveData) return;

    let cancelled = false;
    let cleanup: (() => void) | null = null;
    let idleHandle: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let loadObserver: IntersectionObserver | null = null;
    let started = false;

    const runScene = async () => {
      let THREE: typeof import("three");
      try {
        THREE = await import("three");
      } catch {
        return;
      }
      if (cancelled || !container.isConnected) return;

      let renderer: import("three").WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          alpha: true,
          antialias: true,
          powerPreference: "high-performance",
        });
      } catch {
        // WebGL unavailable — CSS backdrop in parent remains visible.
        return;
      }

      const canvas = renderer.domElement;
      canvas.style.display = "block";
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.pointerEvents = "none";
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      container.appendChild(canvas);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
      camera.position.set(0, 0.12, 8.6);

      const isDark = variant === "dark";
      const world = new THREE.Group();
      scene.add(world);

      // ---- Lighting --------------------------------------------------------
      const ambient = new THREE.AmbientLight(
        isDark ? 0xfff3dc : 0xffffff,
        isDark ? 0.55 : 1.1
      );
      const keyLight = new THREE.DirectionalLight(
        isDark ? 0xffe3b3 : 0xffffff,
        isDark ? 2.6 : 2.1
      );
      keyLight.position.set(4.5, 5.5, 6.5);

      const rimLight = new THREE.DirectionalLight(
        isDark ? 0x53c7b6 : 0x2f8f80,
        isDark ? 1.7 : 1.3
      );
      rimLight.position.set(-5.5, -2.5, 3.5);

      const amberGlow = new THREE.PointLight(0xe2ac41, 16, 11, 2);
      amberGlow.position.set(0.4, 0.2, 2.3);

      scene.add(ambient, keyLight, rimLight, amberGlow);

      // ---- Central faceted jade core ---------------------------------------
      const coreGeometry = new THREE.IcosahedronGeometry(1.3, 1);
      const coreMaterial = new THREE.MeshStandardMaterial({
        color: isDark ? 0x10342e : 0x0e665b,
        roughness: 0.32,
        metalness: 0.55,
        flatShading: true,
      });
      const core = new THREE.Mesh(coreGeometry, coreMaterial);

      const edgeGeometry = new THREE.EdgesGeometry(coreGeometry);
      const edgeMaterial = new THREE.LineBasicMaterial({
        color: isDark ? 0xefe4cc : 0xf4f0e5,
        transparent: true,
        opacity: isDark ? 0.34 : 0.55,
      });
      const coreEdges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
      core.add(coreEdges);
      world.add(core);

      const innerGeometry = new THREE.SphereGeometry(0.46, 28, 28);
      const innerMaterial = new THREE.MeshBasicMaterial({
        color: 0xe2ac41,
        transparent: true,
        opacity: 0.92,
      });
      const innerCore = new THREE.Mesh(innerGeometry, innerMaterial);
      world.add(innerCore);

      // ---- Three orbital rings --------------------------------------------
      interface RingSpec {
        radius: number;
        tube: number;
        color: number;
        emissive: number;
        emissiveIntensity: number;
        opacity: number;
        rotation: [number, number, number];
        speed: [number, number, number];
        satellites: number;
        satelliteColor: number;
      }
      const ringSpecs: RingSpec[] = [
        {
          radius: 2.25,
          tube: 0.018,
          color: 0x36b7a5,
          emissive: 0x1f8172,
          emissiveIntensity: 0.65,
          opacity: 0.95,
          rotation: [1.12, 0.25, 0.1],
          speed: [0.04, 0.14, 0.02],
          satellites: 5,
          satelliteColor: 0xe2ac41,
        },
        {
          radius: 2.95,
          tube: 0.014,
          color: 0xe2ac41,
          emissive: 0xc98d1f,
          emissiveIntensity: 0.55,
          opacity: 0.9,
          rotation: [1.58, -0.45, 0.32],
          speed: [0.02, -0.1, 0.04],
          satellites: 6,
          satelliteColor: 0xefe4cc,
        },
        {
          radius: 3.62,
          tube: 0.009,
          color: 0xe7dcc4,
          emissive: 0x000000,
          emissiveIntensity: 0,
          opacity: 0.36,
          rotation: [0.42, 0.85, -0.2],
          speed: [0.03, 0.05, -0.06],
          satellites: 7,
          satelliteColor: 0x53c7b6,
        },
      ];

      const ringGeometries: import("three").BufferGeometry[] = [coreGeometry, edgeGeometry, innerGeometry];
      const satelliteGeometry = new THREE.OctahedronGeometry(0.068, 0);
      ringGeometries.push(satelliteGeometry);

      const ringGroups: Array<{
        group: import("three").Group;
        speed: [number, number, number];
      }> = [];

      const ringRng = mulberry32(20261227);
      for (const spec of ringSpecs) {
        const group = new THREE.Group();
        group.rotation.set(...spec.rotation);

        const torusGeometry = new THREE.TorusGeometry(spec.radius, spec.tube, 10, 160);
        ringGeometries.push(torusGeometry);
        const torusMaterial = new THREE.MeshStandardMaterial({
          color: spec.color,
          emissive: spec.emissive,
          emissiveIntensity: spec.emissiveIntensity,
          roughness: 0.32,
          metalness: 0.55,
          transparent: true,
          opacity: spec.opacity,
        });
        const ring = new THREE.Mesh(torusGeometry, torusMaterial);
        group.add(ring);

        const satelliteMaterial = new THREE.MeshStandardMaterial({
          color: spec.satelliteColor,
          emissive: spec.satelliteColor,
          emissiveIntensity: 0.3,
          roughness: 0.25,
          metalness: 0.5,
        });
        for (let i = 0; i < spec.satellites; i += 1) {
          const angle = (i / spec.satellites) * Math.PI * 2 + ringRng() * 0.35;
          const satellite = new THREE.Mesh(satelliteGeometry, satelliteMaterial);
          const r = spec.radius + (ringRng() - 0.5) * 0.16;
          satellite.position.set(Math.cos(angle) * r, Math.sin(angle) * r, (ringRng() - 0.5) * 0.12);
          const scale = 0.75 + ringRng() * 0.75;
          satellite.scale.setScalar(scale);
          group.add(satellite);
        }

        world.add(group);
        ringGroups.push({ group, speed: spec.speed });
      }

      // ---- Deterministic dust shell ---------------------------------------
      const dustRng = mulberry32(424242);
      const dustCount = 190;
      const dustPositions = new Float32Array(dustCount * 3);
      for (let i = 0; i < dustCount; i += 1) {
        const theta = dustRng() * Math.PI * 2;
        const phi = Math.acos(2 * dustRng() - 1);
        const radius = 4.2 + dustRng() * 3.1;
        dustPositions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
        dustPositions[i * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta) * 0.72;
        dustPositions[i * 3 + 2] = radius * Math.cos(phi);
      }
      const dustGeometry = new THREE.BufferGeometry();
      dustGeometry.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
      ringGeometries.push(dustGeometry);
      const dustMaterial = new THREE.PointsMaterial({
        color: isDark ? 0xe8ddc4 : 0x5f6762,
        size: 0.036,
        sizeAttenuation: true,
        transparent: true,
        opacity: isDark ? 0.5 : 0.32,
        depthWrite: false,
      });
      const dust = new THREE.Points(dustGeometry, dustMaterial);
      scene.add(dust);

      // ---- Pointer parallax state -----------------------------------------
      const target = { x: 0, y: 0 };
      const current = { x: 0, y: 0 };
      let pointerBound = false;

      const onPointerMove = (event: PointerEvent) => {
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        target.x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
        target.y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
      };
      const onPointerLeave = () => {
        target.x = 0;
        target.y = 0;
      };

      if (interactive) {
        window.addEventListener("pointermove", onPointerMove, { passive: true });
        document.addEventListener("pointerleave", onPointerLeave, { passive: true });
        pointerBound = true;
      }

      const reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      let reduceMotion = reduceMotionQuery.matches;

      const resize = () => {
        const width = Math.max(1, container.clientWidth);
        const height = Math.max(1, container.clientHeight);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      };
      resize();

      const clock = new THREE.Clock();

      const applyState = (elapsed: number, delta: number, ease: number) => {
        // Damped pointer follow
        current.x += (target.x - current.x) * ease;
        current.y += (target.y - current.y) * ease;

        core.rotation.y = elapsed * 0.16 + current.x * 0.24;
        core.rotation.x = Math.sin(elapsed * 0.22) * 0.12 + current.y * 0.16;
        coreEdges.rotation.y = -elapsed * 0.08;
        innerCore.scale.setScalar(0.92 + Math.sin(elapsed * 1.4) * 0.08);
        innerCore.position.set(
          Math.sin(elapsed * 0.55) * 0.18,
          Math.cos(elapsed * 0.42) * 0.14,
          0
        );

        for (const { group, speed } of ringGroups) {
          group.rotation.x += speed[0] * delta;
          group.rotation.y += speed[1] * delta;
          group.rotation.z += speed[2] * delta;
        }

        world.rotation.y = current.x * 0.18;
        world.rotation.x = current.y * 0.12;

        dust.rotation.y = elapsed * 0.02;
        dust.rotation.x = Math.sin(elapsed * 0.05) * 0.05;

        camera.position.x = current.x * 0.38;
        camera.position.y = 0.12 - current.y * 0.24 + Math.sin(elapsed * 0.35) * 0.08;
        camera.lookAt(0, 0, 0);
      };

      let visible = true;
      let rafRunning = false;

      const frame = () => {
        const delta = Math.min(clock.getDelta(), 0.05);
        const elapsed = clock.elapsedTime;
        applyState(elapsed, delta, 1 - Math.exp(-3.2 * delta));
        renderer.render(scene, camera);
      };

      const startLoop = () => {
        if (reduceMotion || rafRunning || !visible) return;
        rafRunning = true;
        renderer.setAnimationLoop(frame);
      };
      const stopLoop = () => {
        rafRunning = false;
        renderer.setAnimationLoop(null);
      };

      applyState(0, 0, 0);
      renderer.render(scene, camera);
      startLoop();

      const resizeObserver = new ResizeObserver(() => {
        resize();
        renderer.render(scene, camera);
      });
      resizeObserver.observe(container);

      const intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          visible = Boolean(entry?.isIntersecting);
          if (visible) {
            clock.getDelta(); // discard gap so motion resumes smoothly
            startLoop();
          } else {
            stopLoop();
          }
        },
        { threshold: 0.02 }
      );
      intersectionObserver.observe(container);

      const onMotionPreferenceChange = (event: MediaQueryListEvent) => {
        reduceMotion = event.matches;
        if (reduceMotion) {
          stopLoop();
          renderer.render(scene, camera);
        } else {
          startLoop();
        }
      };
      reduceMotionQuery.addEventListener("change", onMotionPreferenceChange);

      const onVisibilityChange = () => {
        if (document.hidden) {
          stopLoop();
        } else if (!document.hidden) {
          clock.getDelta();
          startLoop();
        }
      };
      document.addEventListener("visibilitychange", onVisibilityChange);

      cleanup = () => {
        stopLoop();
        resizeObserver.disconnect();
        intersectionObserver.disconnect();
        reduceMotionQuery.removeEventListener("change", onMotionPreferenceChange);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        if (pointerBound) {
          window.removeEventListener("pointermove", onPointerMove);
          document.removeEventListener("pointerleave", onPointerLeave);
        }

        // Dispose every GPU resource explicitly.
        const disposedGeometries = new Set<unknown>();
        const disposedMaterials = new Set<unknown>();
        scene.traverse((object) => {
          const mesh = object as import("three").Mesh;
          if (mesh.geometry && !disposedGeometries.has(mesh.geometry)) {
            disposedGeometries.add(mesh.geometry);
            mesh.geometry.dispose();
          }
          if (mesh.material) {
            const materials = Array.isArray(mesh.material)
              ? mesh.material
              : [mesh.material];
            for (const material of materials) {
              if (disposedMaterials.has(material)) continue;
              disposedMaterials.add(material);
              disposeMaterial(material);
            }
          }
        });
        for (const geometry of ringGeometries) {
          if (!disposedGeometries.has(geometry)) geometry.dispose();
        }
        renderer.dispose();
        renderer.forceContextLoss?.();
        canvas.remove();
      };
    };

    const start = () => {
      if (started || cancelled) return;
      started = true;
      void runScene();
    };

    const scheduleStart = () => {
      if (started || cancelled) return;
      const run = () => {
        idleHandle = null;
        fallbackTimer = null;
        start();
      };
      const win = window as Window & {
        requestIdleCallback?: (
          cb: (deadline: IdleDeadline) => void,
          opts?: { timeout?: number }
        ) => number;
        cancelIdleCallback?: (handle: number) => void;
      };
      if (typeof win.requestIdleCallback === "function") {
        idleHandle = win.requestIdleCallback(run, { timeout: 900 });
        fallbackTimer = setTimeout(run, 1200);
      } else {
        fallbackTimer = setTimeout(run, 350);
      }
    };

    // Download three.js only when the decorative scene is near the viewport,
    // then on browser idle so hydration & critical data requests go first.
    if (typeof IntersectionObserver !== "undefined") {
      loadObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            loadObserver?.disconnect();
            loadObserver = null;
            scheduleStart();
          }
        },
        { rootMargin: "240px" }
      );
      loadObserver.observe(container);
    } else {
      scheduleStart();
    }

    return () => {
      cancelled = true;
      loadObserver?.disconnect();
      if (
        idleHandle !== null &&
        typeof (window as Window & { cancelIdleCallback?: (h: number) => void })
          .cancelIdleCallback === "function"
      ) {
        (window as Window & { cancelIdleCallback?: (h: number) => void })
          .cancelIdleCallback?.(idleHandle);
      }
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (cleanup) {
        cleanup();
        cleanup = null;
      }
    };
  }, [variant, interactive]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-variant={variant}
      className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}
    />
  );
}

"use client";

import { useEffect, useRef } from "react";

interface TiltCard3DProps {
  children: React.ReactNode;
  className?: string;
  surfaceClassName?: string;
  maxTilt?: number;
  glowColor?: string;
  liftScale?: number;
}

/**
 * Hardware-accelerated 3D tilt container.
 * Keeps the outer pointer hit-target stationary (preventing edge hover flicker)
 * while the inner surface rotates in 3D space with cursor-tracked specular sheen.
 */
export function TiltCard3D({
  children,
  className = "",
  surfaceClassName = "",
  maxTilt = 8,
  glowColor = "rgba(59, 130, 246, 0.16)",
  liftScale = 1.015,
}: TiltCard3DProps) {
  const outerRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const sheenRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const reducedMotionRef = useRef(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = mq.matches;
    const onChange = (e: MediaQueryListEvent) => {
      reducedMotionRef.current = e.matches;
    };
    mq.addEventListener("change", onChange);
    return () => {
      mq.removeEventListener("change", onChange);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const outer = outerRef.current;
    const surface = surfaceRef.current;
    const sheen = sheenRef.current;
    if (!outer || !surface) return;

    const rect = outer.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;

    const clampedX = Math.max(0, Math.min(1, px));
    const clampedY = Math.max(0, Math.min(1, py));

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      if (sheen) {
        sheen.style.opacity = "1";
        sheen.style.background = `radial-gradient(360px circle at ${(clampedX * 100).toFixed(1)}% ${(clampedY * 100).toFixed(1)}%, ${glowColor}, transparent 65%)`;
      }

      if (reducedMotionRef.current) return;

      const rotateY = (clampedX - 0.5) * maxTilt * 2;
      const rotateX = (0.5 - clampedY) * maxTilt * 2;

      surface.style.transition = "transform 110ms cubic-bezier(0.16, 1, 0.3, 1), border-color 180ms ease, box-shadow 220ms ease";
      surface.style.transform = `perspective(1000px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) scale3d(${liftScale}, ${liftScale}, 1)`;
    });
  };

  const handlePointerLeave = () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    const surface = surfaceRef.current;
    const sheen = sheenRef.current;

    if (sheen) {
      sheen.style.opacity = "0";
    }
    if (surface) {
      surface.style.transition = "transform 420ms cubic-bezier(0.16, 1, 0.3, 1), border-color 220ms ease, box-shadow 300ms ease";
      surface.style.transform = "perspective(1000px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)";
    }
  };

  return (
    <div
      ref={outerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={`relative ${className}`}
    >
      <div
        ref={surfaceRef}
        className={`relative preserve-3d will-change-transform ${surfaceClassName}`}
      >
        <div
          ref={sheenRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 transition-opacity duration-300 z-10"
        />
        {children}
      </div>
    </div>
  );
}

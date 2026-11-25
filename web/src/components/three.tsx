/** Shared three.js helpers for the 3D map: textured quads with explicit UVs
 * (so axis orientation is unambiguous), a frame outline, and a bridge that
 * exposes the orbit controls to drag handlers. Scene convention matches Map3D:
 * site (x, y, depth) → three (x−cx, −depth·zEx, −(y−cy)).
 */

import * as THREE from "three";
import { useEffect, useMemo } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";

export type V3 = [number, number, number];

export const clampi = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function makeRgbaTexture(rgba: Uint8Array, w: number, h: number) {
  const t = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat);
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Two-triangle quad with explicit corner→UV assignment:
 *  p00 = uv(0,0), p10 = uv(1,0), p01 = uv(0,1), p11 = uv(1,1). */
function quadGeometry(p00: V3, p10: V3, p01: V3, p11: V3) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([...p00, ...p10, ...p11, ...p00, ...p11, ...p01]), 3));
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2));
  return g;
}

/** Closed loop of a quad's edges, slightly expanded in-plane so the frame
 *  doesn't z-fight the texture it outlines. */
export function frameLoop(c: [V3, V3, V3, V3], expand = 1.012): V3[] {
  const mx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4;
  const my = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4;
  const mz = (c[0][2] + c[1][2] + c[2][2] + c[3][2]) / 4;
  const e = (p: V3): V3 => [mx + (p[0] - mx) * expand, my + (p[1] - my) * expand, mz + (p[2] - mz) * expand];
  return [e(c[0]), e(c[1]), e(c[3]), e(c[2]), e(c[0])];
}

interface TexQuadProps {
  /** p00 (u0,v0) · p10 (u1,v0) · p01 (u0,v1) · p11 (u1,v1) */
  corners: [V3, V3, V3, V3];
  tex: THREE.Texture;
  opacity?: number;
  renderOrder?: number;
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void;
  onPointerOver?: (e: ThreeEvent<PointerEvent>) => void;
  onPointerOut?: (e: ThreeEvent<PointerEvent>) => void;
}

/** Textured quad. Geometry is memoized on the corner coordinates (not array
 *  identity) so unrelated re-renders don't churn GPU buffers. */
export function TexQuad({ corners, tex, opacity = 1, renderOrder = 0, ...handlers }: TexQuadProps) {
  const key = corners.flat().join(",");
  const geom = useMemo(() => quadGeometry(corners[0], corners[1], corners[2], corners[3]), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => geom.dispose(), [geom]);
  return (
    <mesh geometry={geom} renderOrder={renderOrder} {...handlers}>
      <meshBasicMaterial map={tex} side={THREE.DoubleSide} toneMapped={false}
        transparent={opacity < 1} opacity={opacity} depthWrite={opacity >= 1} />
    </mesh>
  );
}

export interface ThreeHandles {
  controls: { enabled: boolean } | null;
  setCursor: (c: string) => void;
}

/** Exposes the live OrbitControls + canvas cursor to handlers living outside
 *  the Canvas tree (drag interactions must disable controls synchronously). */
export function ThreeBridge({ out }: { out: React.MutableRefObject<ThreeHandles | null> }) {
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    out.current = { controls, setCursor: (c: string) => { gl.domElement.style.cursor = c; } };
  }, [controls, gl, out]);
  return null;
}

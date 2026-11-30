"use client";
import { useEffect, useRef } from "react";
import * as THREE from "three";

export default function PanoramaViewer({ url }: { url: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    renderer.domElement.style.touchAction = "none";
    renderer.domElement.style.display = "block";
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1100);
    const geometry = new THREE.SphereGeometry(500, 60, 40);
    geometry.scale(-1, 1, 1);
    const material = new THREE.MeshBasicMaterial({ color: 0x222222 });
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);
    let texture: THREE.Texture | null = null;
    let disposed = false;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    loader.load(url, (t) => {
      if (disposed) {
        t.dispose();
        return;
      }
      t.colorSpace = THREE.SRGBColorSpace;
      texture = t;
      material.map = t;
      material.color.set(0xffffff);
      material.needsUpdate = true;
    });

    let lon = 0;
    let lat = 0;
    let dragging = false;
    let px = 0;
    let py = 0;
    const d = renderer.domElement;
    const down = (e: PointerEvent) => {
      dragging = true;
      px = e.clientX;
      py = e.clientY;
      d.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      const k = camera.fov / Math.max(1, el.clientHeight);
      lon -= (e.clientX - px) * k;
      lat = Math.max(-85, Math.min(85, lat + (e.clientY - py) * k));
      px = e.clientX;
      py = e.clientY;
    };
    const up = () => {
      dragging = false;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      camera.fov = Math.max(30, Math.min(100, camera.fov + e.deltaY * 0.05));
      camera.updateProjectionMatrix();
    };
    d.addEventListener("pointerdown", down);
    d.addEventListener("pointermove", move);
    d.addEventListener("pointerup", up);
    d.addEventListener("pointercancel", up);
    d.addEventListener("wheel", wheel, { passive: false });

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    renderer.setAnimationLoop(() => {
      const phi = THREE.MathUtils.degToRad(90 - lat);
      const theta = THREE.MathUtils.degToRad(lon);
      camera.lookAt(
        500 * Math.sin(phi) * Math.cos(theta),
        500 * Math.cos(phi),
        500 * Math.sin(phi) * Math.sin(theta)
      );
      renderer.render(scene, camera);
    });

    return () => {
      disposed = true;
      renderer.setAnimationLoop(null);
      ro.disconnect();
      d.removeEventListener("pointerdown", down);
      d.removeEventListener("pointermove", move);
      d.removeEventListener("pointerup", up);
      d.removeEventListener("pointercancel", up);
      d.removeEventListener("wheel", wheel);
      geometry.dispose();
      material.dispose();
      texture?.dispose();
      renderer.dispose();
      d.remove();
    };
  }, [url]);
  return (
    <div
      ref={ref}
      style={{ width: "100%", aspectRatio: "16 / 9", background: "#111", borderRadius: 8, overflow: "hidden", cursor: "grab" }}
    />
  );
}

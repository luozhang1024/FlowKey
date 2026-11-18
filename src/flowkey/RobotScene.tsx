import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

/** Decorative, local-only scene. Never participates in application state or IPC. */
export default function RobotScene() {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const element = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    element.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const environment = new RoomEnvironment();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(environment, 0.04);
    scene.environment = env.texture;
    environment.dispose();
    pmrem.dispose();
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
    camera.position.set(0, 1.3, 10.6);
    camera.lookAt(0, 0.1, 0);
    scene.add(new THREE.HemisphereLight(0xfff6ee, 0xb5a99b, 2));
    const key = new THREE.DirectionalLight(0xfff3e6, 3.5);
    key.position.set(-3, 5, 4);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffbdab, 2);
    rim.position.set(4, 2, -3);
    scene.add(rim);
    const shell = new THREE.MeshPhysicalMaterial({
      color: 0xeeebe6,
      roughness: 0.32,
      clearcoat: 0.65,
    });
    const light = new THREE.MeshPhysicalMaterial({
      color: 0xfffcf6,
      roughness: 0.3,
      clearcoat: 0.5,
    });
    const joint = new THREE.MeshStandardMaterial({
      color: 0x242429,
      roughness: 0.6,
      metalness: 0.3,
    });
    const pedestal = new THREE.MeshStandardMaterial({
      color: 0x323132,
      roughness: 0.9,
    });
    const gradientCanvas = document.createElement("canvas");
    gradientCanvas.width = gradientCanvas.height = 256;
    const ctx = gradientCanvas.getContext("2d")!;
    const gradient = ctx.createConicGradient(0, 128, 128);
    ["#ff3d8b", "#ff5a5f", "#ff8a3d", "#ffb347", "#ff8a3d", "#ff3d8b"].forEach(
      (c, i) => gradient.addColorStop(i / 5, c),
    );
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 256);
    const texture = new THREE.CanvasTexture(gradientCanvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const ring = new THREE.MeshPhysicalMaterial({
      map: texture,
      emissiveMap: texture,
      emissive: 0xffffff,
      emissiveIntensity: 0.18,
      roughness: 0.4,
      clearcoat: 0.5,
    });
    const screen = new THREE.MeshPhysicalMaterial({
      color: 0x101016,
      roughness: 0.15,
      clearcoat: 1,
    });
    const eyeMaterial = new THREE.MeshBasicMaterial({ color: 0xfff6ee });
    const robot = new THREE.Group();
    scene.add(robot);
    const box = (
      parent: THREE.Object3D,
      size: number[],
      position: number[],
      material: THREE.Material,
      radius = 0.12,
    ) => {
      const mesh = new THREE.Mesh(
        new RoundedBoxGeometry(size[0], size[1], size[2], 3, radius),
        material,
      );
      mesh.position.set(position[0], position[1], position[2]);
      parent.add(mesh);
      return mesh;
    };
    const sphere = (
      parent: THREE.Object3D,
      radius: number,
      x: number,
      y: number,
      z: number,
    ) => {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 20, 12),
        joint,
      );
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };
    box(robot, [1.18, 1.05, 0.85], [0, -0.23, 0], shell, 0.2);
    box(robot, [0.9, 0.17, 0.8], [0, 0.21, 0.08], light, 0.06);
    box(robot, [0.66, 0.22, 0.65], [0, -0.84, 0], joint, 0.06);
    box(robot, [0.34, 0.27, 0.34], [0, 0.47, 0], joint, 0.06);
    const head = new THREE.Group();
    head.position.y = 0.51;
    robot.add(head);
    box(head, [1.53, 1.35, 1.15], [0, 0.7, 0], shell, 0.23);
    box(head, [1.39, 1.22, 0.14], [0, 0.7, 0.59], ring, 0.22);
    box(head, [1.16, 1.01, 0.1], [0, 0.7, 0.69], light, 0.17);
    box(head, [1.01, 0.86, 0.09], [0, 0.7, 0.76], screen, 0.16);
    const eyes = [-1, 1].map((side) =>
      box(
        head,
        [0.115, 0.21, 0.035],
        [side * 0.23, 0.74, 0.82],
        eyeMaterial,
        0.055,
      ),
    );
    box(head, [0.18, 0.035, 0.03], [0, 0.47, 0.82], eyeMaterial, 0.015);
    [-1, 1].forEach((side) => {
      sphere(head, 0.18, side * 0.81, 0.7, 0);
      box(head, [0.14, 0.29, 0.35], [side * 0.86, 0.7, 0.03], light, 0.06);
      sphere(robot, 0.19, side * 0.67, 0.04, 0);
      const arm = new THREE.Group();
      arm.position.set(side * 0.73, 0, 0);
      arm.rotation.z = side * 0.18;
      robot.add(arm);
      box(arm, [0.29, 0.49, 0.35], [0, -0.23, 0], shell);
      sphere(arm, 0.14, 0, -0.47, 0);
      box(arm, [0.33, 0.37, 0.4], [0, -0.67, 0.09], light);
      sphere(robot, 0.17, side * 0.31, -1, 0);
      box(robot, [0.38, 0.47, 0.42], [side * 0.31, -1.2, 0], shell);
      box(robot, [0.47, 0.23, 0.66], [side * 0.31, -1.5, 0.12], light, 0.08);
    });
    [0xff8a3d, 0xff5a5f, 0xff3d8b].forEach((color, i) => {
      box(
        robot,
        [0.075, 0.075, 0.04],
        [(i - 1) * 0.17, -0.12, 0.44],
        new THREE.MeshBasicMaterial({ color }),
        0.025,
      );
    });
    box(scene, [2.1, 0.44, 1.9], [0, -1.85, 0], pedestal, 0.06);
    const shadowCanvas = document.createElement("canvas");
    shadowCanvas.width = shadowCanvas.height = 128;
    const shadowCtx = shadowCanvas.getContext("2d")!;
    const shadowGradient = shadowCtx.createRadialGradient(
      64,
      64,
      10,
      64,
      64,
      64,
    );
    shadowGradient.addColorStop(0, "rgba(20,15,10,.25)");
    shadowGradient.addColorStop(1, "rgba(20,15,10,0)");
    shadowCtx.fillStyle = shadowGradient;
    shadowCtx.fillRect(0, 0, 128, 128);
    const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(4.5, 3),
      new THREE.MeshBasicMaterial({
        map: shadowTexture,
        transparent: true,
        depthWrite: false,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = -2.08;
    scene.add(shadow);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let pointerX = 0,
      pointerY = 0,
      yaw = 0,
      pitch = 0,
      frame = 0,
      lastTime = 0;
    let visible = true,
      lost = false,
      disposed = false;
    const start = performance.now();
    const render = (now: number) => {
      frame = 0;
      if (disposed || lost || !visible || document.hidden) return;
      if (now - lastTime >= 1000 / 30 || motion.matches) {
        const t = motion.matches ? 0 : (now - start) / 1000;
        yaw += ((motion.matches ? 0 : pointerX) - yaw) * 0.08;
        pitch += ((motion.matches ? 0 : pointerY) - pitch) * 0.08;
        robot.rotation.y = -0.22 + yaw * 0.18;
        robot.position.y = Math.sin(t * 1.4) * 0.025;
        head.rotation.set(
          0.04 + pitch * 0.12,
          -0.1 + yaw * 0.3,
          0.1 + Math.sin(t * 0.7) * 0.025,
        );
        const blink = t % 4.3;
        eyes.forEach((eye) => {
          eye.scale.y =
            !motion.matches && blink > 4.1
              ? 0.14 + Math.abs(blink - 4.2) * 8.6
              : 1;
        });
        renderer.render(scene, camera);
        lastTime = now;
      }
      if (!motion.matches) frame = requestAnimationFrame(render);
    };
    const wake = () => {
      if (!frame && !disposed) frame = requestAnimationFrame(render);
    };
    const resize = new ResizeObserver(() => {
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.position.z = camera.aspect < 0.85 ? 12.5 : 10.6;
      camera.updateProjectionMatrix();
      wake();
    });
    resize.observe(element);
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) wake();
    });
    intersection.observe(element);
    const pointer = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect();
      pointerX = THREE.MathUtils.clamp(
        ((event.clientX - rect.left) / rect.width - 0.5) * 2,
        -1,
        1,
      );
      pointerY = THREE.MathUtils.clamp(
        ((event.clientY - rect.top) / rect.height - 0.5) * 2,
        -1,
        1,
      );
    };
    const contextLost = (event: Event) => {
      event.preventDefault();
      lost = true;
      setReady(false);
    };
    const contextRestored = () => {
      lost = false;
      setReady(true);
      wake();
    };
    renderer.domElement.addEventListener("webglcontextlost", contextLost);
    renderer.domElement.addEventListener(
      "webglcontextrestored",
      contextRestored,
    );
    window.addEventListener("pointermove", pointer, { passive: true });
    document.addEventListener("visibilitychange", wake);
    motion.addEventListener("change", wake);
    setReady(true);
    wake();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection.disconnect();
      window.removeEventListener("pointermove", pointer);
      document.removeEventListener("visibilitychange", wake);
      motion.removeEventListener("change", wake);
      renderer.domElement.removeEventListener("webglcontextlost", contextLost);
      renderer.domElement.removeEventListener(
        "webglcontextrestored",
        contextRestored,
      );
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          geometries.add(object.geometry);
          (Array.isArray(object.material)
            ? object.material
            : [object.material]
          ).forEach((m) => materials.add(m));
        }
      });
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      texture.dispose();
      shadowTexture.dispose();
      env.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);
  return (
    <div
      className={`fk-robot-scene ${ready ? "is-ready" : ""}`}
      ref={host}
      aria-hidden="true"
    >
      <div className="fk-robot-fallback">
        <div className="fk-robot-face">
          <i />
          <i />
        </div>
        <span>F</span>
      </div>
    </div>
  );
}

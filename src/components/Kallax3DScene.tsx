import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  RotateCcw,
  Eye,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  ChevronDown,
  ChevronUp,
  Box as BoxIcon,
  Palette,
  Layers,
  Move,
  ArrowDownToLine,
  Plus,
  LayoutGrid,
} from 'lucide-react';
import { KallaxConfig, PlacedBox, GameBox, ShelfUnit } from '../types/kallax';
import { getEffectiveDimensions } from '../utils/kallaxMath';
import { syncCubePlacedBoxesPositions } from '../utils/kallaxPhysics';
import {
  resolveBoxCoverUrl,
  shouldShowBoxCoverImage,
  buildProxyImageUrl,
} from '../utils/boxCover';
import {
  resolveShelfPositions,
  moveAndSnapShelf3D,
  stackShelfOnTop,
  unstackShelfToFloor,
  resetShelfPositionsLayout,
  computeMultiShelfBounds,
  KALLAX_OUTER_THICKNESS_CM,
  KALLAX_INNER_THICKNESS_CM,
  ResolvedShelfLayout,
  MultiShelfBounds,
  MoveShelfResult,
} from '../utils/shelfLayout3D';

interface Kallax3DSceneProps {
  config: KallaxConfig;
  placedBoxes: PlacedBox[];
  shelves?: ShelfUnit[];
  activeShelfId?: string;
  onSelectShelf?: (shelfId: string) => void;
  onAddShelf?: () => void;
  onUpdateShelvesLayout?: (nextShelves: ShelfUnit[], toastMessage?: string) => void;
  gamesMap: Record<string, GameBox>;
  selectedBoxId: string | null;
  onSelectBox: (boxId: string | null, shelfId?: string) => void;
  onOpenCubeDetail: (row: number, col: number, shelfId?: string) => void;
  onRotateBox?: (placedId: string, e?: React.MouseEvent, shelfId?: string) => void;
  showBoxColors?: boolean;
  onToggleBoxColors?: () => void;
}

const loaded3DCoverImageCache = new Map<string, HTMLImageElement | null>();
const pending3DCoverLoads = new Map<string, Promise<HTMLImageElement | null>>();

const _dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const _planeHit = new THREE.Vector3();
const _pointerVec = new THREE.Vector2();

const loadCachedCoverImage = (coverUrl: string): Promise<HTMLImageElement | null> => {
  if (loaded3DCoverImageCache.has(coverUrl)) {
    return Promise.resolve(loaded3DCoverImageCache.get(coverUrl) || null);
  }
  const existing = pending3DCoverLoads.get(coverUrl);
  if (existing) return existing;

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      loaded3DCoverImageCache.set(coverUrl, img);
      pending3DCoverLoads.delete(coverUrl);
      resolve(img);
    };
    img.onerror = () => {
      loaded3DCoverImageCache.set(coverUrl, null);
      pending3DCoverLoads.delete(coverUrl);
      resolve(null);
    };
    img.src = coverUrl.startsWith('/') ? coverUrl : buildProxyImageUrl(coverUrl);
  });

  pending3DCoverLoads.set(coverUrl, promise);
  return promise;
};

const drawBoxFaceCanvas = (
  canvas: HTMLCanvasElement,
  text: string,
  bgColor: string,
  isSpine: boolean,
  coverImg: HTMLImageElement | null
) => {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (coverImg && coverImg.naturalWidth > 0 && coverImg.naturalHeight > 0) {
    const cw = canvas.width;
    const ch = canvas.height;
    const iw = coverImg.naturalWidth;
    const ih = coverImg.naturalHeight;
    const scale = Math.max(cw / iw, ch / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (cw - dw) / 2;
    const dy = (ch - dh) / 2;
    ctx.drawImage(coverImg, dx, dy, dw, dh);

    ctx.fillStyle = isSpine ? 'rgba(15, 23, 42, 0.48)' : 'rgba(15, 23, 42, 0.30)';
    ctx.fillRect(0, 0, cw, ch);
  } else {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.28)');
  grad.addColorStop(0.08, 'rgba(0,0,0,0.02)');
  grad.addColorStop(0.92, 'rgba(255,255,255,0.04)');
  grad.addColorStop(1, 'rgba(0,0,0,0.32)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = Math.max(2, canvas.width * 0.02);
  ctx.strokeRect(6, 6, canvas.width - 12, canvas.height - 12);

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const fontSize = Math.max(14, Math.min(canvas.width * 0.6, canvas.height * 0.25, 48));
  ctx.font = `bold ${fontSize}px system-ui, -apple-system, sans-serif`;

  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 2;

  if (isSpine && canvas.height > canvas.width * 2) {
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(text.slice(0, 24), 0, 0);
    ctx.restore();
  } else {
    ctx.fillText(text.slice(0, 22), canvas.width / 2, canvas.height / 2);
  }
};

const createBoxFaceTexture = (
  text: string,
  bgColor: string,
  width: number,
  height: number,
  isSpine: boolean,
  coverUrl: string | undefined,
  maxAnisotropy: number,
  isDisposed: () => boolean,
  onAsyncTextureReady: () => void
): THREE.CanvasTexture => {
  const canvas = document.createElement('canvas');
  const scale = 4;
  canvas.width = Math.max(128, Math.min(1024, Math.round(width * scale * 4)));
  canvas.height = Math.max(128, Math.min(1024, Math.round(height * scale * 4)));

  const cachedImg = coverUrl ? loaded3DCoverImageCache.get(coverUrl) || null : null;
  drawBoxFaceCanvas(canvas, text, bgColor, isSpine, cachedImg);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));

  if (coverUrl && !loaded3DCoverImageCache.has(coverUrl)) {
    loadCachedCoverImage(coverUrl).then((img) => {
      if (img && !isDisposed()) {
        drawBoxFaceCanvas(canvas, text, bgColor, isSpine, img);
        texture.needsUpdate = true;
        onAsyncTextureReady();
      }
    });
  }

  return texture;
};

const createShelfWoodMaterial = (shelfColor: KallaxConfig['shelfColor']) => {
  switch (shelfColor) {
    case 'black-brown':
      return new THREE.MeshStandardMaterial({
        color: 0x1f1b18,
        roughness: 0.65,
        metalness: 0.05,
      });
    case 'oak':
      return new THREE.MeshStandardMaterial({
        color: 0xc89d6b,
        roughness: 0.6,
        metalness: 0.05,
      });
    case 'grey':
      return new THREE.MeshStandardMaterial({
        color: 0x5a6068,
        roughness: 0.5,
        metalness: 0.05,
      });
    case 'white':
    default:
      return new THREE.MeshStandardMaterial({
        color: 0xf5f5f7,
        roughness: 0.4,
        metalness: 0.02,
      });
  }
};

function disposeObject3DResources(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
      obj.geometry?.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m: any) => {
          m.map?.dispose();
          m.dispose();
        });
      } else if (obj.material) {
        (obj.material as any).map?.dispose();
        obj.material.dispose();
      }
    }
  });
}

export const Kallax3DScene: React.FC<Kallax3DSceneProps> = ({
  config,
  placedBoxes,
  shelves,
  activeShelfId,
  onSelectShelf,
  onAddShelf,
  onUpdateShelvesLayout,
  gamesMap,
  selectedBoxId,
  onSelectBox,
  onOpenCubeDetail,
  onRotateBox,
  showBoxColors = false,
  onToggleBoxColors,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const fillLightRef = useRef<THREE.DirectionalLight | null>(null);
  const rimLightRef = useRef<THREE.DirectionalLight | null>(null);
  const shadowPlaneRef = useRef<THREE.Mesh | null>(null);
  const gridHelperRef = useRef<THREE.GridHelper | null>(null);
  const dragGhostRef = useRef<THREE.Group | null>(null);
  const isSoftwareGlRef = useRef<boolean>(false);
  const requestRenderRef = useRef<() => void>(() => {});
  const pendingReframeRef = useRef<boolean>(false);
  const hasUserOrbitedRef = useRef<boolean>(false);
  const cameraAnimRef = useRef<{
    targetPos: THREE.Vector3;
    targetLook: THREE.Vector3;
  } | null>(null);

  const raycasterRef = useRef<THREE.Raycaster>(new THREE.Raycaster());
  const mouseRef = useRef<THREE.Vector2>(new THREE.Vector2(-999, -999));
  const lastHoverRaycastRef = useRef<number>(0);
  const hoveredBoxIdRef = useRef<string | null>(null);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  const boxMeshesRef = useRef<
    Map<string, { mesh: THREE.Mesh; placed: PlacedBox; game: GameBox; shelfId: string; shelfName: string }>
  >(new Map());
  const shelfGroupsRef = useRef<
    Map<
      string,
      {
        group: THREE.Group;
        frameMeshes: THREE.Mesh[];
        hitProxy: THREE.Mesh;
        layout: ResolvedShelfLayout;
      }
    >
  >(new Map());

  const [showAllShelves, setShowAllShelves] = useState<boolean>(true);
  const [isArrangeMode, setIsArrangeMode] = useState<boolean>(false);
  const [dragFeedback, setDragFeedback] = useState<string | null>(null);
  const [hoveredBox, setHoveredBox] = useState<{
    name: string;
    dims: string;
    cube: string;
    shelfName?: string;
  } | null>(null);
  const [selectedBoxInfo, setSelectedBoxInfo] = useState<{
    id: string;
    shelfId: string;
    shelfName: string;
    row: number;
    col: number;
    name: string;
    dims: string;
    cube: string;
    orientation: string;
  } | null>(null);
  const [isControlsExpanded, setIsControlsExpanded] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const effectiveShelves = useMemo<ShelfUnit[]>(() => {
    if (shelves && shelves.length > 0) return shelves;
    return [
      {
        id: activeShelfId || 'shelf-1',
        name: config.name,
        config,
        placedBoxes,
      },
    ];
  }, [shelves, activeShelfId, config, placedBoxes]);

  const currentActiveShelfId = useMemo(
    () =>
      effectiveShelves.some((s) => s.id === activeShelfId)
        ? activeShelfId!
        : effectiveShelves[0]?.id || 'shelf-1',
    [effectiveShelves, activeShelfId]
  );

  const isMultiShelfVisible = showAllShelves && effectiveShelves.length > 1;

  const visibleLayouts = useMemo<ResolvedShelfLayout[]>(() => {
    if (showAllShelves) {
      return resolveShelfPositions(effectiveShelves);
    }
    const active = effectiveShelves.find((s) => s.id === currentActiveShelfId) || effectiveShelves[0];
    if (!active) return [];
    // Single-shelf focus centers the active shelf cleanly at (0, 0, 0)
    return resolveShelfPositions([
      {
        ...active,
        posX: 0,
        posY: 0,
        posZ: 0,
      },
    ]);
  }, [showAllShelves, effectiveShelves, currentActiveShelfId]);

  const sceneBounds = useMemo<MultiShelfBounds>(
    () => computeMultiShelfBounds(visibleLayouts),
    [visibleLayouts]
  );

  const activeLayout = useMemo(
    () => visibleLayouts.find((l) => l.shelf.id === currentActiveShelfId) || visibleLayouts[0],
    [visibleLayouts, currentActiveShelfId]
  );

  const hasAnyStackedOrCustom = useMemo(
    () =>
      effectiveShelves.some(
        (s) => typeof s.posY === 'number' && s.posY > 0.1
      ),
    [effectiveShelves]
  );

  // Refs for stable access inside event handlers without tearing down WebGL
  const effectiveShelvesRef = useRef(effectiveShelves);
  effectiveShelvesRef.current = effectiveShelves;
  const visibleLayoutsRef = useRef(visibleLayouts);
  visibleLayoutsRef.current = visibleLayouts;
  const sceneBoundsRef = useRef(sceneBounds);
  sceneBoundsRef.current = sceneBounds;
  const isArrangeModeRef = useRef(isArrangeMode);
  isArrangeModeRef.current = isArrangeMode;
  const showAllShelvesRef = useRef(showAllShelves);
  showAllShelvesRef.current = showAllShelves;
  const selectedBoxIdRef = useRef(selectedBoxId);
  selectedBoxIdRef.current = selectedBoxId;
  const onSelectBoxRef = useRef(onSelectBox);
  onSelectBoxRef.current = onSelectBox;
  const onSelectShelfRef = useRef(onSelectShelf);
  onSelectShelfRef.current = onSelectShelf;
  const onUpdateShelvesLayoutRef = useRef(onUpdateShelvesLayout);
  onUpdateShelvesLayoutRef.current = onUpdateShelvesLayout;

  const dragStateRef = useRef<{
    shelfId: string;
    shelfName: string;
    offsetX: number;
    offsetY: number;
    lastResult: MoveShelfResult | null;
  } | null>(null);

  // Clear selectedBoxInfo if external selectedBoxId was cleared
  useEffect(() => {
    if (!selectedBoxId) {
      setSelectedBoxInfo(null);
    }
  }, [selectedBoxId]);

  // Camera framing preset helper (smooth damp on GPU, instant on software GL)
  const setCameraPreset = useCallback(
    (preset: 'perspective' | 'front' | 'top' | 'side' | 'isometric', immediate = false) => {
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (!camera || !controls) return;

      const bounds = sceneBoundsRef.current;
      const totalW = Math.max(60, bounds.width);
      const totalH = Math.max(60, bounds.height);
      const containerW = mountRef.current?.clientWidth || 800;
      const isCompactViewport = containerW < 640;

      // On desktop, dock floats inside bottom of canvas so shift look target slightly downward;
      // on mobile, dock sits below canvas so center shelves vertically in the viewport.
      const center = new THREE.Vector3(
        bounds.centerX,
        isCompactViewport ? bounds.centerY : Math.max(0, bounds.centerY - totalH * 0.14),
        bounds.centerZ
      );

      const vFovRad = (camera.fov * Math.PI) / 180;
      const aspect = Math.max(0.45, camera.aspect || 1);
      const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * aspect);
      const isPortrait = aspect < 0.95;

      const distForH = (totalH * (isCompactViewport ? 0.78 : 0.88)) / Math.tan(vFovRad / 2);
      const distForW = (totalW * (isPortrait ? 0.68 : 0.72)) / Math.tan(hFovRad / 2);
      const distance = Math.max(distForH, distForW, Math.max(totalW, totalH) * 1.45);

      const targetPos = new THREE.Vector3();
      switch (preset) {
        case 'front':
          targetPos.set(center.x, bounds.centerY, center.z + distance * 1.08);
          break;
        case 'top':
          targetPos.set(center.x, bounds.maxY + distance * 0.95, center.z + distance * 0.75);
          break;
        case 'side':
          targetPos.set(center.x + distance * 1.15, bounds.centerY + totalH * 0.08, center.z + distance * 0.42);
          break;
        case 'isometric':
          targetPos.set(center.x + distance * 0.85, bounds.centerY + totalH * 0.5, center.z + distance * 0.95);
          break;
        case 'perspective':
        default: {
          const xFactor = isPortrait ? 0.24 : 0.46;
          const yFactor = isPortrait ? 0.18 : 0.22;
          const zFactor = isPortrait ? 1.06 : 1.1;
          targetPos.set(
            center.x + distance * xFactor,
            bounds.centerY + totalH * yFactor,
            center.z + distance * zFactor
          );
          break;
        }
      }

      if (immediate || isSoftwareGlRef.current) {
        cameraAnimRef.current = null;
        controls.target.copy(center);
        camera.position.copy(targetPos);
        camera.lookAt(center);
        controls.update();
        requestRenderRef.current();
      } else {
        cameraAnimRef.current = {
          targetPos,
          targetLook: center,
        };
        requestRenderRef.current();
      }
    },
    []
  );

  // Initialize Scene, Renderer, Studio Lighting, and On-Demand RequestRender ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();
    isSoftwareGlRef.current = isSoftwareGl;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    scene.background = new THREE.Color(0x0f172a);
    // Keep scene crisp with zero fog so wide multi-shelf arrays on portrait mobile stay 100% visible
    scene.fog = null;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 520;
    const camera = new THREE.PerspectiveCamera(42, width / height, 1, 8000);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    rendererRef.current = renderer;
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const hemiLight = new THREE.HemisphereLight(0xfff8f0, 0x1e293b, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfffaed, 2.0);
    keyLight.position.set(120, 220, 180);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.width = 1024;
      keyLight.shadow.mapSize.height = 1024;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);
    scene.add(keyLight.target);
    keyLightRef.current = keyLight;

    const fillLight = new THREE.DirectionalLight(0xcfd8dc, 0.9);
    fillLight.position.set(-150, 110, 140);
    scene.add(fillLight);
    fillLightRef.current = fillLight;

    const rimLight = new THREE.DirectionalLight(0xfef08a, 0.65);
    rimLight.position.set(0, 160, -160);
    scene.add(rimLight);
    rimLightRef.current = rimLight;

    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x030712,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.1;
    scene.add(shadowPlane);
    shadowPlaneRef.current = shadowPlane;

    const gridHelper = new THREE.GridHelper(320, 24, 0x334155, 0x1e293b);
    gridHelper.position.y = -0.15;
    scene.add(gridHelper);
    gridHelperRef.current = gridHelper;

    // Reusable snap preview ghost group
    const ghostGroup = new THREE.Group();
    ghostGroup.visible = false;
    const ghostFill = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
      })
    );
    const ghostEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: 0xfbbf24 })
    );
    ghostGroup.add(ghostFill);
    ghostGroup.add(ghostEdges);
    scene.add(ghostGroup);
    dragGhostRef.current = ghostGroup;

    const controls = new OrbitControls(camera, renderer.domElement);
    controlsRef.current = controls;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 + 0.05;
    controls.minDistance = 40;
    controls.maxDistance = 1600;

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        if (disposed) return;
        renderDirty = false;
        const dt = Math.min(0.1, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        let needsMoreFrames = false;

        // Smooth camera preset damping (GPU)
        const camAnim = cameraAnimRef.current;
        if (camAnim) {
          const lambda = 9;
          camera.position.x = THREE.MathUtils.damp(camera.position.x, camAnim.targetPos.x, lambda, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, camAnim.targetPos.y, lambda, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, camAnim.targetPos.z, lambda, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, camAnim.targetLook.x, lambda, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, camAnim.targetLook.y, lambda, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, camAnim.targetLook.z, lambda, dt);

          const posDist = camera.position.distanceTo(camAnim.targetPos);
          const lookDist = controls.target.distanceTo(camAnim.targetLook);
          if (posDist < 0.35 && lookDist < 0.35) {
            camera.position.copy(camAnim.targetPos);
            controls.target.copy(camAnim.targetLook);
            cameraAnimRef.current = null;
          } else {
            needsMoreFrames = true;
          }
        }

        const controlsMoved = controls.update();
        if (controlsMoved && !isSoftwareGl && controls.enableDamping) {
          needsMoreFrames = true;
        }

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || needsMoreFrames)) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    requestRenderRef.current = requestRender;

    controls.addEventListener('change', requestRender);
    controls.addEventListener('start', () => {
      cameraAnimRef.current = null;
      hasUserOrbitedRef.current = true;
    });

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    setCameraPreset('perspective', true);

    let lastAspect = camera.aspect;
    const handleResize = () => {
      if (!container || !rendererRef.current || !cameraRef.current) return;
      const newW = Math.max(1, container.clientWidth);
      const newH = Math.max(1, container.clientHeight);
      const nextAspect = newW / newH;
      cameraRef.current.aspect = nextAspect;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(newW, newH);
      if (!hasUserOrbitedRef.current && Math.abs(nextAspect - lastAspect) > 0.05) {
        lastAspect = nextAspect;
        setCameraPreset('perspective', true);
      } else {
        lastAspect = nextAspect;
        requestRender();
      }
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
    window.addEventListener('resize', handleResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('resize', handleResize);
      controls.dispose();
      disposeObject3DResources(scene);
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [setCameraPreset]);

  // Build / Rebuild All Visible Kallax Shelves & Placed Boxes
  useEffect(() => {
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    if (!scene || !renderer) return;

    let disposed = false;
    const isDisposed = () => disposed;
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

    // Clean up existing shelf groups cleanly
    for (const entry of shelfGroupsRef.current.values()) {
      scene.remove(entry.group);
      disposeObject3DResources(entry.group);
    }
    shelfGroupsRef.current.clear();
    boxMeshesRef.current.clear();

    const outerT = KALLAX_OUTER_THICKNESS_CM;
    const innerT = KALLAX_INNER_THICKNESS_CM;

    for (const layout of visibleLayouts) {
      const { shelf, size, posX, posY, posZ } = layout;
      const cfg = shelf.config;
      const cubeW = cfg.cubeWidth || 33.5;
      const cubeH = cfg.cubeHeight || 33.5;
      const totalW = size.width;
      const totalH = size.height;
      const totalD = size.depth;

      const shelfGroup = new THREE.Group();
      shelfGroup.position.set(posX, posY, posZ);
      shelfGroup.userData = { isShelfGroup: true, shelfId: shelf.id };

      const shelfMat = createShelfWoodMaterial(cfg.shelfColor);
      const isActiveShelf = shelf.id === currentActiveShelfId && visibleLayouts.length > 1;
      const frameMeshes: THREE.Mesh[] = [];

      const addBoard = (w: number, h: number, d: number, x: number, y: number, z = 0) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), shelfMat);
        mesh.position.set(x, y, z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData = { isShelfPart: true, shelfId: shelf.id };
        shelfGroup.add(mesh);
        frameMeshes.push(mesh);
      };

      // Top, bottom, left, right boards
      addBoard(totalW, outerT, totalD, 0, totalH - outerT / 2);
      addBoard(totalW, outerT, totalD, 0, outerT / 2);
      addBoard(outerT, Math.max(1, totalH - 2 * outerT), totalD, -totalW / 2 + outerT / 2, totalH / 2);
      addBoard(outerT, Math.max(1, totalH - 2 * outerT), totalD, totalW / 2 - outerT / 2, totalH / 2);

      // Horizontal internal dividers
      const innerW = Math.max(1, totalW - 2 * outerT);
      for (let r = 1; r < cfg.rows; r++) {
        const yPos = outerT + r * (cubeH + innerT) - innerT / 2;
        addBoard(innerW, innerT, totalD, 0, yPos);
      }

      // Vertical internal dividers
      for (let c = 1; c < cfg.cols; c++) {
        const xPos = -totalW / 2 + outerT + c * (cubeW + innerT) - innerT / 2;
        for (let r = 0; r < cfg.rows; r++) {
          const yPos = outerT + r * (cubeH + innerT) + cubeH / 2;
          addBoard(innerT, cubeH, totalD, xPos, yPos);
        }
      }

      // Subtle felt/rubber base corner pads (grounding detail, 0.2 cm inset so flush stacks look crisp)
      const padMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.9,
        metalness: 0.05,
      });
      const padGeo = new THREE.BoxGeometry(4, 0.3, 4);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const pad = new THREE.Mesh(padGeo, padMat);
          pad.position.set(sx * (totalW / 2 - 4), 0.15, sz * (totalD / 2 - 4));
          pad.userData = { isShelfPart: true, shelfId: shelf.id };
          shelfGroup.add(pad);
        }
      }

      // Full-volume invisible proxy mesh so grabbing anywhere on a shelf (including open cubes) works in Arrange Mode
      const hitProxyMat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
        colorWrite: false,
      });
      const hitProxy = new THREE.Mesh(
        new THREE.BoxGeometry(totalW, totalH, totalD),
        hitProxyMat
      );
      hitProxy.position.set(0, totalH / 2, 0);
      hitProxy.userData = { isShelfProxy: true, shelfId: shelf.id };
      shelfGroup.add(hitProxy);

      // Subtle active shelf outline when viewing multiple shelves
      if (isActiveShelf || isArrangeMode) {
        const outline = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.BoxGeometry(totalW + 0.8, totalH + 0.8, totalD + 0.8)),
          new THREE.LineBasicMaterial({
            color: isActiveShelf ? 0xf59e0b : 0x475569,
            transparent: true,
            opacity: isActiveShelf ? 0.85 : 0.35,
          })
        );
        outline.position.set(0, totalH / 2, 0);
        shelfGroup.add(outline);
      }

      // Resolve per-cube 2D coordinates consistently with KallaxCubeView
      const boxesByCube = new Map<string, PlacedBox[]>();
      for (const placed of shelf.placedBoxes) {
        const key = `${placed.cubeRow},${placed.cubeCol}`;
        const list = boxesByCube.get(key);
        if (list) list.push(placed);
        else boxesByCube.set(key, [placed]);
      }
      const resolvedPlacedBoxes: PlacedBox[] = [];
      for (const cubeGroup of boxesByCube.values()) {
        const synced = syncCubePlacedBoxesPositions(cubeGroup, gamesMap, {
          width: cubeW,
          height: cubeH,
        });
        resolvedPlacedBoxes.push(...synced);
      }

      for (const placed of resolvedPlacedBoxes) {
        const game = gamesMap[placed.gameId];
        if (!game) continue;

        const eff = getEffectiveDimensions(game, placed.orientation, placed.rotation90);
        const boxGeo = new THREE.BoxGeometry(eff.displayWidth, eff.displayHeight, eff.shelfDepth);

        const visualRowFromBottom = cfg.rows - 1 - placed.cubeRow;
        const cubeOriginX = -totalW / 2 + outerT + placed.cubeCol * (cubeW + innerT);
        const cubeOriginY = outerT + visualRowFromBottom * (cubeH + innerT);

        const boxX = cubeOriginX + (placed.posX ?? 0) + eff.displayWidth / 2;
        const boxY = cubeOriginY + (placed.posY ?? 0) + eff.displayHeight / 2;
        const boxZ = Math.max(totalD / 2 - 1.5 - eff.shelfDepth / 2, -totalD / 2 + eff.shelfDepth / 2);

        const baseColorHex = game.color || '#3b82f6';
        const isSelected = placed.id === selectedBoxId;
        const resolvedCover = resolveBoxCoverUrl(game, false);
        const coverUrlForBox = shouldShowBoxCoverImage(showBoxColors, resolvedCover)
          ? resolvedCover
          : undefined;

        const frontTex = createBoxFaceTexture(
          game.name,
          baseColorHex,
          eff.displayWidth,
          eff.displayHeight,
          false,
          coverUrlForBox,
          maxAnisotropy,
          isDisposed,
          () => requestRenderRef.current()
        );

        const spineTex = createBoxFaceTexture(
          game.name,
          baseColorHex,
          eff.displayWidth,
          eff.displayHeight,
          true,
          coverUrlForBox,
          maxAnisotropy,
          isDisposed,
          () => requestRenderRef.current()
        );

        const standardFaceMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(baseColorHex),
          roughness: 0.42,
          metalness: 0.08,
        });

        const frontFaceMat = new THREE.MeshStandardMaterial({
          map: frontTex,
          roughness: 0.3,
          metalness: 0.05,
          emissive: isSelected ? new THREE.Color(0xf59e0b) : new THREE.Color(0x000000),
          emissiveIntensity: isSelected ? 0.35 : 0,
        });

        const spineFaceMat = new THREE.MeshStandardMaterial({
          map: spineTex,
          roughness: 0.3,
          metalness: 0.05,
          emissive: isSelected ? new THREE.Color(0xf59e0b) : new THREE.Color(0x000000),
          emissiveIntensity: isSelected ? 0.35 : 0,
        });

        let materials: THREE.Material[];
        if (placed.orientation === 'vertical') {
          materials = [
            standardFaceMat,
            standardFaceMat,
            standardFaceMat,
            standardFaceMat,
            spineFaceMat,
            standardFaceMat,
          ];
        } else if (placed.orientation === 'frontal') {
          materials = [
            standardFaceMat,
            standardFaceMat,
            standardFaceMat,
            standardFaceMat,
            frontFaceMat,
            standardFaceMat,
          ];
        } else {
          materials = [
            standardFaceMat,
            standardFaceMat,
            frontFaceMat,
            standardFaceMat,
            spineFaceMat,
            standardFaceMat,
          ];
        }

        const boxMesh = new THREE.Mesh(boxGeo, materials);
        boxMesh.position.set(boxX, boxY, boxZ);
        boxMesh.castShadow = true;
        boxMesh.receiveShadow = true;
        boxMesh.userData = {
          isGameBox: true,
          placedId: placed.id,
          gameId: placed.gameId,
          shelfId: shelf.id,
        };

        shelfGroup.add(boxMesh);
        boxMeshesRef.current.set(placed.id, {
          mesh: boxMesh,
          placed,
          game,
          shelfId: shelf.id,
          shelfName: shelf.name,
        });
      }

      scene.add(shelfGroup);
      shelfGroupsRef.current.set(shelf.id, {
        group: shelfGroup,
        frameMeshes,
        hitProxy,
        layout,
      });
    }

    // Update studio floor, grid, lights, and orbit limits dynamically to fit all shelves
    const span = Math.max(sceneBounds.width, sceneBounds.height, 80);
    if (shadowPlaneRef.current) {
      shadowPlaneRef.current.scale.set(
        Math.max(sceneBounds.width * 1.6, 150),
        Math.max(sceneBounds.depth * 2.8, 120),
        1
      );
      shadowPlaneRef.current.position.set(sceneBounds.centerX, -0.1, sceneBounds.centerZ);
    }

    if (gridHelperRef.current) {
      scene.remove(gridHelperRef.current);
      gridHelperRef.current.geometry.dispose();
      (gridHelperRef.current.material as THREE.Material).dispose();
      const gridSize = Math.max(280, Math.ceil((span * 2.6) / 40) * 40);
      const grid = new THREE.GridHelper(gridSize, 24, 0x334155, 0x1e293b);
      grid.position.set(sceneBounds.centerX, -0.15, sceneBounds.centerZ);
      scene.add(grid);
      gridHelperRef.current = grid;
    }

    if (keyLightRef.current) {
      keyLightRef.current.position.set(
        sceneBounds.centerX + span * 0.75,
        sceneBounds.maxY * 1.45 + 50,
        sceneBounds.depth * 2.5 + 40
      );
      keyLightRef.current.target.position.set(
        sceneBounds.centerX,
        sceneBounds.centerY,
        sceneBounds.centerZ
      );
      keyLightRef.current.target.updateMatrixWorld();
      const d = Math.max(90, span * 0.85);
      keyLightRef.current.shadow.camera.left = -d;
      keyLightRef.current.shadow.camera.right = d;
      keyLightRef.current.shadow.camera.top = d;
      keyLightRef.current.shadow.camera.bottom = -d;
      keyLightRef.current.shadow.camera.far = Math.max(600, span * 5);
      keyLightRef.current.shadow.camera.updateProjectionMatrix();
    }

    if (fillLightRef.current) {
      fillLightRef.current.position.set(
        sceneBounds.centerX - span * 1.1,
        sceneBounds.centerY + 40,
        sceneBounds.depth * 2.0 + 30
      );
    }

    if (rimLightRef.current) {
      rimLightRef.current.position.set(
        sceneBounds.centerX,
        sceneBounds.maxY * 1.3 + 40,
        -sceneBounds.depth * 2.4 - 30
      );
    }

    if (cameraRef.current) {
      const nextFar = Math.max(6000, span * 16);
      if (cameraRef.current.far !== nextFar) {
        cameraRef.current.far = nextFar;
        cameraRef.current.updateProjectionMatrix();
      }
    }

    if (controlsRef.current) {
      controlsRef.current.minDistance = 28;
      controlsRef.current.maxDistance = Math.max(800, span * 6);
    }

    if (pendingReframeRef.current) {
      pendingReframeRef.current = false;
      setCameraPreset('perspective', false);
    } else {
      requestRenderRef.current();
    }

    return () => {
      disposed = true;
    };
  }, [
    visibleLayouts,
    sceneBounds,
    gamesMap,
    selectedBoxId,
    showBoxColors,
    currentActiveShelfId,
    isArrangeMode,
    setCameraPreset,
  ]);

  // Disable OrbitControls rotate & pan while in Arrange Mode so dragging shelves never orbits camera
  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.enableRotate = !isArrangeMode;
      controlsRef.current.enablePan = !isArrangeMode;
    }
  }, [isArrangeMode]);

  // Reframe camera cleanly when toggling between single-shelf vs all-shelves or shelf count changes
  const prevFrameKeyRef = useRef<string>('');
  useEffect(() => {
    const key = `${showAllShelves}-${visibleLayouts.length}`;
    if (prevFrameKeyRef.current && prevFrameKeyRef.current !== key) {
      setCameraPreset('perspective', false);
    }
    prevFrameKeyRef.current = key;
  }, [showAllShelves, visibleLayouts.length, setCameraPreset]);

  // Helper to update snap ghost outline in Three.js during shelf drag
  const updateDragGhost = (layout: ResolvedShelfLayout, isStacked: boolean) => {
    const ghost = dragGhostRef.current;
    if (!ghost) return;
    ghost.visible = true;
    ghost.position.set(layout.posX, layout.posY + layout.size.height / 2, layout.posZ);
    ghost.scale.set(layout.size.width + 1.5, layout.size.height + 1.5, layout.size.depth + 1.5);
    const fill = ghost.children[0] as THREE.Mesh | undefined;
    const edges = ghost.children[1] as THREE.LineSegments | undefined;
    if (fill && fill.material instanceof THREE.MeshBasicMaterial) {
      fill.material.color.setHex(isStacked ? 0xf59e0b : 0x38bdf8);
    }
    if (edges && edges.material instanceof THREE.LineBasicMaterial) {
      edges.material.color.setHex(isStacked ? 0xfbbf24 : 0x7dd3fc);
    }
  };

  const hideDragGhost = () => {
    if (dragGhostRef.current) {
      dragGhostRef.current.visible = false;
    }
  };

  // Pointer down: start shelf drag when in Arrange Mode
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY };

    if (!isArrangeModeRef.current) return;
    const container = mountRef.current;
    const camera = cameraRef.current;
    if (!container || !camera) return;

    const rect = container.getBoundingClientRect();
    _pointerVec.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    _pointerVec.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    raycasterRef.current.setFromCamera(_pointerVec, camera);
    const allHitProxies = Array.from(shelfGroupsRef.current.values()).map((s) => s.hitProxy);
    const intersects = raycasterRef.current.intersectObjects(allHitProxies, false);
    if (intersects.length === 0) return;

    const hitShelfId = intersects[0].object.userData?.shelfId as string | undefined;
    if (!hitShelfId) return;
    const shelfEntry = shelfGroupsRef.current.get(hitShelfId);
    if (!shelfEntry) return;

    if (!raycasterRef.current.ray.intersectPlane(_dragPlane, _planeHit)) return;

    if (controlsRef.current) {
      controlsRef.current.enabled = false;
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if unsupported
    }

    onSelectShelfRef.current?.(hitShelfId);
    dragStateRef.current = {
      shelfId: hitShelfId,
      shelfName: shelfEntry.layout.shelf.name,
      offsetX: _planeHit.x - shelfEntry.group.position.x,
      offsetY: _planeHit.y - shelfEntry.group.position.y,
      lastResult: null,
    };
    container.style.cursor = 'grabbing';
    setDragFeedback(`Spostamento: ${shelfEntry.layout.shelf.name} (trascina sopra un'altra libreria per impilarla)`);
  };

  // Pointer move: live drag shelf in 3D wall plane OR throttled box hover raycast
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const container = mountRef.current;
    const camera = cameraRef.current;
    if (!container || !camera) return;

    const rect = container.getBoundingClientRect();
    mouseRef.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    mouseRef.current.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    const drag = dragStateRef.current;
    if (drag) {
      raycasterRef.current.setFromCamera(mouseRef.current, camera);
      if (raycasterRef.current.ray.intersectPlane(_dragPlane, _planeHit)) {
        const targetX = _planeHit.x - drag.offsetX;
        const targetY = Math.max(0, _planeHit.y - drag.offsetY);
        const result = moveAndSnapShelf3D(
          effectiveShelvesRef.current,
          drag.shelfId,
          targetX,
          targetY
        );
        drag.lastResult = result;

        // Live move Three.js shelf groups with zero geometry rebuild
        for (const layout of result.layouts) {
          const entry = shelfGroupsRef.current.get(layout.shelf.id);
          if (entry) {
            entry.group.position.set(layout.posX, layout.posY, layout.posZ);
          }
        }
        if (result.movedLayout) {
          updateDragGhost(result.movedLayout, result.isStacked);
        }

        if (result.isStacked && result.stackedOnShelfId) {
          const below = effectiveShelvesRef.current.find((s) => s.id === result.stackedOnShelfId);
          setDragFeedback(`Impilata sopra "${below?.name || 'libreria'}"`);
        } else {
          setDragFeedback(`Posizionamento a terra: ${drag.shelfName}`);
        }
        requestRenderRef.current();
      }
      return;
    }

    // Throttled hover raycast (max ~20fps)
    const now = performance.now();
    if (now - lastHoverRaycastRef.current < 48) return;
    lastHoverRaycastRef.current = now;

    raycasterRef.current.setFromCamera(mouseRef.current, camera);

    if (isArrangeModeRef.current) {
      const hitProxies = Array.from(shelfGroupsRef.current.values()).map((s) => s.hitProxy);
      const hits = raycasterRef.current.intersectObjects(hitProxies, false);
      container.style.cursor = hits.length > 0 ? 'grab' : 'default';
      return;
    }

    const meshes = Array.from(boxMeshesRef.current.values()).map((v) => v.mesh);
    const intersects = raycasterRef.current.intersectObjects(meshes, false);
    if (intersects.length > 0) {
      const hitMesh = intersects[0].object as THREE.Mesh;
      const hitData = Array.from(boxMeshesRef.current.values()).find((v) => v.mesh === hitMesh);
      if (hitData && hitData.placed.id !== hoveredBoxIdRef.current) {
        hoveredBoxIdRef.current = hitData.placed.id;
        setHoveredBox({
          name: hitData.game.name,
          dims: `${hitData.game.width} × ${hitData.game.height} × ${hitData.game.depth} cm`,
          cube: `Vano [${hitData.placed.cubeRow + 1},${hitData.placed.cubeCol + 1}]`,
          shelfName: showAllShelvesRef.current && effectiveShelvesRef.current.length > 1 ? hitData.shelfName : undefined,
        });
        container.style.cursor = 'pointer';
      }
    } else if (hoveredBoxIdRef.current !== null) {
      hoveredBoxIdRef.current = null;
      setHoveredBox(null);
      container.style.cursor = 'grab';
    }
  };

  const finishShelfDrag = (e?: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    dragStateRef.current = null;

    if (controlsRef.current) {
      controlsRef.current.enabled = true;
    }
    if (mountRef.current) {
      mountRef.current.style.cursor = isArrangeModeRef.current ? 'grab' : 'default';
    }
    if (e) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }

    hideDragGhost();
    setDragFeedback(null);

    if (drag.lastResult) {
      const targetShelf = drag.lastResult.stackedOnShelfId
        ? effectiveShelvesRef.current.find((s) => s.id === drag.lastResult!.stackedOnShelfId)
        : null;
      const msg =
        drag.lastResult.isStacked && targetShelf
          ? `"${drag.shelfName}" posizionata sopra "${targetShelf.name}".`
          : `"${drag.shelfName}" spostata nella vista 3D.`;
      onUpdateShelvesLayoutRef.current?.(drag.lastResult.shelves, msg);
    } else {
      requestRenderRef.current();
    }
  };

  // Pointer click: select box (on any visible shelf) or select shelf frame
  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isArrangeModeRef.current) return;

    const downPos = pointerDownPosRef.current;
    if (downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) {
      return;
    }

    const container = mountRef.current;
    const camera = cameraRef.current;
    if (!container || !camera) return;

    const rect = container.getBoundingClientRect();
    _pointerVec.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    _pointerVec.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    raycasterRef.current.setFromCamera(_pointerVec, camera);
    const meshes = Array.from(boxMeshesRef.current.values()).map((v) => v.mesh);
    const intersects = raycasterRef.current.intersectObjects(meshes, false);

    if (intersects.length > 0) {
      const hitMesh = intersects[0].object as THREE.Mesh;
      const hitData = Array.from(boxMeshesRef.current.values()).find((v) => v.mesh === hitMesh);
      if (hitData) {
        const p = hitData.placed;
        const g = hitData.game;
        const nextId = p.id === selectedBoxIdRef.current ? null : p.id;
        onSelectBoxRef.current(nextId, hitData.shelfId);
        if (nextId) {
          setSelectedBoxInfo({
            id: p.id,
            shelfId: hitData.shelfId,
            shelfName: hitData.shelfName,
            row: p.cubeRow,
            col: p.cubeCol,
            name: g.name,
            dims: `${g.width} × ${g.height} × ${g.depth} cm (da ${g.dimensionSource || (g.bggId ? 'BGG' : 'Catalogo')})`,
            cube: `Vano [${p.cubeRow + 1},${p.cubeCol + 1}]`,
            orientation:
              p.orientation === 'vertical'
                ? 'In costa (verticale)'
                : p.orientation === 'horizontal'
                ? 'In pila (orizzontale)'
                : 'Frontale',
          });
        } else {
          setSelectedBoxInfo(null);
        }
        return;
      }
    }

    // Check if clicked on a shelf frame when showing multiple shelves
    if (showAllShelvesRef.current && effectiveShelvesRef.current.length > 1) {
      const frameMeshes = Array.from(shelfGroupsRef.current.values()).flatMap((s) => s.frameMeshes);
      const frameHits = raycasterRef.current.intersectObjects(frameMeshes, false);
      if (frameHits.length > 0) {
        const hitShelfId = frameHits[0].object.userData?.shelfId as string | undefined;
        if (hitShelfId) {
          onSelectShelfRef.current?.(hitShelfId);
        }
      }
    }

    onSelectBoxRef.current(null);
    setSelectedBoxInfo(null);
  };

  // Zoom controls
  const handleZoom = (direction: 'in' | 'out') => {
    if (!cameraRef.current || !controlsRef.current) return;
    cameraAnimRef.current = null;
    const factor = direction === 'in' ? 0.8 : 1.25;
    cameraRef.current.position
      .sub(controlsRef.current.target)
      .multiplyScalar(factor)
      .add(controlsRef.current.target);
    controlsRef.current.update();
    requestRenderRef.current();
  };

  // Quick-stack selected shelf onto target shelf
  const handleStackOnShelf = (targetShelfId: string) => {
    if (!targetShelfId || !onUpdateShelvesLayout) return;
    const result = stackShelfOnTop(effectiveShelves, currentActiveShelfId, targetShelfId);
    const sourceName =
      effectiveShelves.find((s) => s.id === currentActiveShelfId)?.name || 'Libreria';
    const targetName =
      effectiveShelves.find((s) => s.id === targetShelfId)?.name || 'libreria';
    pendingReframeRef.current = true;
    onUpdateShelvesLayout(result.shelves, `"${sourceName}" impilata sopra "${targetName}".`);
    setShowAllShelves(true);
  };

  const handleUnstackActive = () => {
    if (!onUpdateShelvesLayout) return;
    const result = unstackShelfToFloor(effectiveShelves, currentActiveShelfId);
    const sourceName =
      effectiveShelves.find((s) => s.id === currentActiveShelfId)?.name || 'Libreria';
    pendingReframeRef.current = true;
    onUpdateShelvesLayout(result.shelves, `"${sourceName}" riportata a terra.`);
  };

  const handleResetLayout = () => {
    if (!onUpdateShelvesLayout) return;
    const next = resetShelfPositionsLayout(effectiveShelves);
    pendingReframeRef.current = true;
    onUpdateShelvesLayout(next, 'Tutte le librerie riallineate a terra.');
  };

  const toggleFullscreen = () => {
    if (!mountRef.current) return;
    if (!document.fullscreenElement) {
      mountRef.current.parentElement?.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const otherShelves = effectiveShelves.filter((s) => s.id !== currentActiveShelfId);
  const isActiveStacked = Boolean(activeLayout && activeLayout.posY > 0.1);

  return (
    <div className="relative w-full rounded-2xl bg-slate-950 border border-slate-800 shadow-2xl overflow-hidden flex flex-col sm:min-h-[670px]">
      {/* Relative Canvas Area + Top HUD Badges (controls dock sits below canvas on mobile, floating on sm+) */}
      <div className="relative w-full h-[275px] sm:h-[670px] sm:flex-1">
        {/* Dedicated Isolated WebGL Canvas Container */}
        <div
          ref={mountRef}
          data-testid="kallax-3d-canvas-container"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishShelfDrag}
          onPointerCancel={finishShelfDrag}
          onClick={handleClick}
          className={`w-full h-full select-none touch-none outline-hidden ${
            isArrangeMode ? 'cursor-grab' : 'cursor-grab active:cursor-grabbing'
          }`}
        />

        {/* Top-Left Spec Badge & Live Status */}
        <div className="absolute top-2.5 sm:top-3 left-2.5 sm:left-3 right-24 flex flex-wrap items-center gap-1.5 sm:gap-2 pointer-events-none z-10">
          <div className="px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-xl bg-slate-900/95 border border-white/10 text-[11px] sm:text-xs font-mono font-bold text-white shadow-lg flex items-center gap-2 max-w-full">
            <div className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-emerald-400 shrink-0" />
            {isMultiShelfVisible ? (
              <>
                <span className="truncate">
                  Tutte le librerie ({effectiveShelves.length})
                </span>
                <span className="hidden sm:inline text-slate-400 font-normal">
                  | {Math.round(sceneBounds.width)}×{Math.round(sceneBounds.height)} cm
                </span>
              </>
            ) : (
              <>
                <span className="truncate">
                  {config.name} · {config.rows}×{config.cols} (3D)
                </span>
                <span className="hidden sm:inline text-slate-400 font-normal">
                  | {config.cubeWidth}×{config.cubeHeight}×{config.cubeDepth} cm
                </span>
              </>
            )}
          </div>

          {dragFeedback && (
            <div className="px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-xl bg-amber-500 border border-amber-300 text-[11px] sm:text-xs font-sans font-bold text-slate-950 shadow-lg">
              {dragFeedback}
            </div>
          )}

          {!dragFeedback && hoveredBox && (
            <div className="px-3 py-1.5 rounded-xl bg-amber-500 border border-amber-300 text-xs font-sans font-bold text-slate-950 shadow-lg">
              <span>{hoveredBox.name}</span>
              <span className="ml-1.5 text-[11px] font-mono font-medium opacity-90">
                ({hoveredBox.dims}) · {hoveredBox.cube}
                {hoveredBox.shelfName ? ` · ${hoveredBox.shelfName}` : ''}
              </span>
            </div>
          )}
        </div>

        {/* Top Right Actions: Reset View & Fullscreen */}
        <div className="absolute top-2.5 sm:top-3 right-2.5 sm:right-3 flex items-center gap-1.5 z-10">
          <button
            type="button"
            onClick={() => setCameraPreset('perspective')}
            className="p-2 rounded-xl bg-slate-900/95 hover:bg-slate-800 text-slate-200 border border-white/10 shadow-lg transition-colors cursor-pointer"
            title="Centra e ripristina vista 3D iniziale"
            aria-label="Reset visuale 3D"
          >
            <RotateCcw className="w-4 h-4 text-amber-400" />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-2 rounded-xl bg-slate-900/95 hover:bg-slate-800 text-slate-200 border border-white/10 shadow-lg transition-colors cursor-pointer"
            title={isFullscreen ? 'Esci da schermo intero' : 'Schermo intero'}
            aria-label="Schermo intero"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>

        {/* Selected Box Inspection Card */}
        {selectedBoxInfo && (
          <div className="absolute top-12 sm:top-14 left-2.5 sm:left-3 right-2.5 sm:right-auto sm:max-w-sm p-2.5 sm:p-3 rounded-xl bg-slate-900/95 border border-amber-400/80 shadow-2xl z-20">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5">
                  <BoxIcon className="w-4 h-4 text-amber-400 shrink-0" />
                  <h3 className="text-xs sm:text-sm font-bold text-white leading-tight">{selectedBoxInfo.name}</h3>
                </div>
                <p className="text-[11px] sm:text-xs text-slate-300 font-mono mt-1">
                  Dimensioni: <strong className="text-white">{selectedBoxInfo.dims}</strong>
                </p>
                <div className="flex items-center flex-wrap gap-1.5 mt-1 text-[11px] text-amber-300">
                  {effectiveShelves.length > 1 && (
                    <>
                      <span className="font-semibold text-white">{selectedBoxInfo.shelfName}</span>
                      <span>·</span>
                    </>
                  )}
                  <span>{selectedBoxInfo.cube}</span>
                  <span>·</span>
                  <span>{selectedBoxInfo.orientation}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSelectBox(null);
                  setSelectedBoxInfo(null);
                }}
                className="text-slate-400 hover:text-white p-1 text-xs cursor-pointer"
                title="Chiudi dettagli"
              >
                ✕
              </button>
            </div>
            <div className="flex items-center gap-2 mt-2 pt-2 border-t border-slate-800">
              {onRotateBox && (
                <button
                  type="button"
                  onClick={(e) => onRotateBox(selectedBoxInfo.id, e, selectedBoxInfo.shelfId)}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <span>Ruota 90°</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenCubeDetail(selectedBoxInfo.row, selectedBoxInfo.col, selectedBoxInfo.shelfId)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-medium text-xs transition-colors flex items-center gap-1 cursor-pointer"
              >
                <span>Apri vano</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Unified Collapsible Bottom Control Dock: Inline panel below canvas on mobile, floating overlay on sm+ */}
      <div className="relative w-full border-t border-slate-800 bg-slate-900/95 px-2.5 py-2 sm:border-t-0 sm:bg-transparent sm:p-0 sm:absolute sm:bottom-2.5 sm:left-1/2 sm:-translate-x-1/2 sm:w-[96%] sm:max-w-[820px] z-20 flex flex-col items-center sm:pointer-events-none">
        <button
          type="button"
          onClick={() => setIsControlsExpanded((prev) => !prev)}
          className="mb-1.5 sm:mb-1 px-2.5 py-0.5 rounded-full bg-slate-950 sm:bg-slate-900/95 hover:bg-slate-800 text-[11px] text-slate-300 border border-white/10 flex items-center gap-1 shadow-md cursor-pointer sm:pointer-events-auto"
        >
          {isControlsExpanded ? (
            <>
              <span>Nascondi comandi</span>
              <ChevronDown className="w-3 h-3 text-amber-400" />
            </>
          ) : (
            <>
              <span>Mostra comandi visuale 3D</span>
              <ChevronUp className="w-3 h-3 text-amber-400" />
            </>
          )}
        </button>

        {isControlsExpanded && (
          <div className="sm:px-2.5 sm:py-1.5 sm:rounded-2xl sm:bg-slate-900/95 sm:border sm:border-slate-800 sm:shadow-2xl flex flex-col items-center gap-1.5 w-full sm:w-auto sm:pointer-events-auto">
            {/* Multi-Shelf & Stacking Controls Row */}
            {(effectiveShelves.length > 1 || onAddShelf) && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 w-full pb-1.5 border-b border-slate-800/90 text-[11px]">
                {effectiveShelves.length > 1 && (
                  <div className="flex items-center bg-slate-950 p-0.5 rounded-xl border border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAllShelves(true);
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors flex items-center gap-1 cursor-pointer ${
                        showAllShelves
                          ? 'bg-amber-500 text-slate-950 font-bold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Layers className="w-3 h-3" />
                      <span>Tutte ({effectiveShelves.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAllShelves(false);
                        setIsArrangeMode(false);
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors flex items-center gap-1 cursor-pointer ${
                        !showAllShelves
                          ? 'bg-amber-500 text-slate-950 font-bold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <LayoutGrid className="w-3 h-3" />
                      <span>Solo attiva</span>
                    </button>
                  </div>
                )}

                {effectiveShelves.length > 1 && showAllShelves && (
                  <>
                    <select
                      value={currentActiveShelfId}
                      onChange={(e) => onSelectShelf?.(e.target.value)}
                      aria-label="Libreria selezionata in 3D"
                      className="bg-slate-950 border border-slate-700 hover:border-amber-500/60 text-white text-[11px] font-semibold rounded-xl px-2 py-1 focus:outline-none focus:ring-2 focus:ring-amber-500/30 cursor-pointer max-w-[170px]"
                    >
                      {effectiveShelves.map((s) => (
                        <option key={s.id} value={s.id} className="bg-slate-900 text-white">
                          {s.name}
                          {typeof s.posY === 'number' && s.posY > 0.1 ? ' (Impilata)' : ''}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => {
                        setIsArrangeMode((prev) => !prev);
                        setDragFeedback(null);
                      }}
                      aria-pressed={isArrangeMode}
                      className={`px-2 py-1 rounded-xl border text-[11px] font-semibold transition-all flex items-center gap-1 cursor-pointer ${
                        isArrangeMode
                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold shadow-md'
                          : 'bg-slate-950 border-slate-700 text-slate-200 hover:border-amber-500/50 hover:text-amber-300'
                      }`}
                      title="Attiva trascinamento libero per spostare e impilare le librerie in 3D"
                    >
                      <Move className="w-3 h-3" />
                      <span>{isArrangeMode ? 'Trascinamento attivo' : 'Sposta / Impila'}</span>
                    </button>

                    {otherShelves.length === 1 && !isActiveStacked ? (
                      <button
                        type="button"
                        onClick={() => handleStackOnShelf(otherShelves[0].id)}
                        className="px-2 py-1 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 hover:border-amber-500/60 text-amber-300 text-[11px] font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                        title={`Impila "${activeLayout?.shelf.name}" sopra "${otherShelves[0].name}"`}
                      >
                        <Layers className="w-3 h-3" />
                        <span className="truncate max-w-[140px]">
                          Sopra {otherShelves[0].name}
                        </span>
                      </button>
                    ) : otherShelves.length > 1 ? (
                      <select
                        value=""
                        onChange={(e) => {
                          if (e.target.value) handleStackOnShelf(e.target.value);
                        }}
                        aria-label="Impila libreria sopra un'altra"
                        className="bg-slate-950 border border-slate-700 hover:border-amber-500/60 text-amber-300 text-[11px] font-semibold rounded-xl px-2 py-1 focus:outline-none cursor-pointer"
                      >
                        <option value="" className="bg-slate-900 text-slate-300">
                          Impila sopra...
                        </option>
                        {otherShelves.map((target) => (
                          <option key={target.id} value={target.id} className="bg-slate-900 text-white">
                            Sopra {target.name}
                          </option>
                        ))}
                      </select>
                    ) : null}

                    {isActiveStacked && (
                      <button
                        type="button"
                        onClick={handleUnstackActive}
                        className="px-2 py-1 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 hover:border-sky-500/60 text-sky-300 text-[11px] font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                        title="Riporta questa libreria a terra"
                      >
                        <ArrowDownToLine className="w-3 h-3" />
                        <span>A terra</span>
                      </button>
                    )}

                    {hasAnyStackedOrCustom && (
                      <button
                        type="button"
                        onClick={handleResetLayout}
                        className="px-2 py-1 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white text-[11px] font-medium transition-colors cursor-pointer"
                        title="Riallinea tutte le librerie affiancate a terra"
                      >
                        Affianca tutte
                      </button>
                    )}
                  </>
                )}

                {onAddShelf && (
                  <button
                    type="button"
                    onClick={() => onAddShelf()}
                    className="px-2 py-1 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 hover:border-amber-500/50 text-slate-200 hover:text-amber-300 text-[11px] font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                    title="Aggiungi un'altra libreria Kallax"
                  >
                    <Plus className="w-3 h-3 text-amber-400" />
                    <span>Nuova</span>
                  </button>
                )}
              </div>
            )}

            {/* Camera Angle, Colors & Zoom Row */}
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <div className="flex items-center gap-0.5 bg-slate-950 p-0.5 rounded-xl border border-slate-800 text-[11px]">
                <span className="text-[10px] text-slate-400 font-semibold px-1.5 hidden sm:inline">
                  Angolo:
                </span>
                <button
                  type="button"
                  onClick={() => setCameraPreset('perspective')}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-200 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Prospettiva
                </button>
                <button
                  type="button"
                  onClick={() => setCameraPreset('front')}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-200 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Frontale
                </button>
                <button
                  type="button"
                  onClick={() => setCameraPreset('top')}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-200 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Dall'Alto
                </button>
                <button
                  type="button"
                  onClick={() => setCameraPreset('side')}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-200 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Laterale
                </button>
              </div>

              {onToggleBoxColors && (
                <button
                  type="button"
                  onClick={onToggleBoxColors}
                  aria-pressed={showBoxColors}
                  aria-label={
                    showBoxColors ? 'Disattiva colori scatole' : 'Attiva colori scatole'
                  }
                  title={
                    showBoxColors
                      ? 'Colori scatole attivi · Tocca per mostrare le immagini online'
                      : 'Immagini scatole attive · Tocca per attivare i colori delle scatole'
                  }
                  className={`px-2 py-1 rounded-xl border flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                    showBoxColors
                      ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 hover:bg-amber-500/30'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <Palette className="w-3.5 h-3.5" />
                </button>
              )}

              <div className="flex items-center gap-0.5 bg-slate-950 p-0.5 rounded-xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => handleZoom('out')}
                  className="px-2 py-1 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer flex items-center gap-0.5 text-[11px] font-bold"
                  title="Rimpicciolisci (-)"
                  aria-label="Rimpicciolisci visuale 3D"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                  <span>−</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleZoom('in')}
                  className="px-2 py-1 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer flex items-center gap-0.5 text-[11px] font-bold"
                  title="Ingrandisci (+)"
                  aria-label="Ingrandisci visuale 3D"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                  <span>+</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

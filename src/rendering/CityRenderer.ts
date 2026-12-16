import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { BALANCE, getPlaceBalance } from '../simulation/balance';
import {
  BuildingState,
  BulldozeBuildingCommand,
  CellFlags,
  DemandState,
  GRID_SIZE,
  PaintZoneCommand,
  PlaceFacilityCommand,
  PlacePowerLineCommand,
  PlaceRoadCommand,
  SimulationCore,
  TOTAL_CHUNKS,
  Zone,
  ZoneType,
  coordToKey,
} from '../simulation/core';
import {
  FACILITY_CATALOG,
  FacilityType,
} from '../simulation/utilitiesAndServices';
import { RoadPieceType, resolveRoadTile } from '../simulation/roadAutotile';
import {
  ShadowMode,
  getChunkBounds,
  selectLodLevel,
  updateShadowMode,
  computeScreenHeightRatio,
} from './lodShadowLogic';
import {
  CityCameraController,
  computePinchAndTwist,
} from './cameraController';
import { createProceduralTexturePack } from './proceduralTextures';
import {
  RoadTrafficUniforms,
  createAtlasTileMaterial,
  createDualLayerWaterMaterial,
  createGroundOverlayMaterial,
  createUnifiedBuildingMaterial,
} from './shaders';
import {
  BuildingLodLevel,
  FullBuildingGeometryMap,
  createFullBuildingGeometryBank,
  createRuinsGeometry,
  createStreetLightPoleGeometry,
  createTreeVariantGeometries,
  createVehicleGeometry,
  getAssetTriangleReport,
  resolveBuildingModelKey,
} from './buildingGeometries';
import { createFacilityGeometryBank } from './facilityMeshes';
import { TaxRates } from '../simulation/economyAndTraffic';
import { FIRE_TRUCK_POOL_SIZE, TRAFFIC_POOL_SIZE, VisualTrafficPool } from './trafficSystem';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type OverlayMode =
  | 'none'
  | 'zones'
  | 'power'
  | 'water'
  | 'fire'
  | 'police'
  | 'health'
  | 'education'
  | 'pollution'
  | 'traffic'
  | 'crime';

export type BuildTool =
  | 'inspect'
  | 'road'
  | 'zoneR'
  | 'zoneC'
  | 'zoneI'
  | 'powerLine'
  | 'bulldoze'
  | FacilityType;

export interface DragPreviewInfo {
  width: number;
  depth: number;
  validTiles: number;
  cost: number;
  affordable: boolean;
  label: string;
}

export interface BulkBulldozeRequest {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  tiles: number;
  cost: number;
}

export interface RenderTelemetry {
  cityName: string;
  buildingCount: number;
  visibleChunks: number;
  totalChunks: number;
  shadowMode: ShadowMode;
  realShadowPassActive: boolean;
  zoomZ: number;
  lodCounts: [number, number, number];
  drawCalls: number;
  fps: number;
  funds: number;
  demand: DemandState;
  powerSupplyMW: number;
  powerDemandMW: number;
  blackoutCount: number;
  waterSupply: number;
  waterUsed: number;
  sewageProduced: number;
  sewageCapacity: number;
  sewageOverflow: number;
  activeFireCount: number;
  serviceBudgetPct: number;
  effectiveServiceBudgetPct: number;
  servicePenaltyActive: boolean;
  population: number;
  availableWorkers: number;
  totalJobs: number;
  unemploymentRate: number;
  goodsProduced: number;
  goodsDemanded: number;
  retailFulfillment: number;
  happiness: number;
  taxes: TaxRates;
  taxIncome: number;
  upkeepCost: number;
  loanPayment: number;
  loanRemainingMonths: number;
  negativeFundsMonths: number;
  netIncome: number;
  avgTrafficLoad: number;
  simSpeedMultiplier: number;
  constructingCount: number;
  abandonedCount: number;
  ruinedCount: number;
  roadCount: number;
  zoneCount: number;
  undoCount: number;
  nightAmount: number;
  selectedBuildingId: number | null;
  selectedInfo: string | null;
  dragPreview: DragPreviewInfo | null;
}

interface ChunkRenderBucket {
  chunkIndex: number;
  box: THREE.Box3;
  center: THREE.Vector3;
  instances: BuildingInstanceData[];
}

interface BuildingInstanceData {
  key: number;
  modelKey: string;
  x: number;
  y: number;
  width: number;
  depth: number;
  height: number;
  scaffoldHeight: number;
  constructing: boolean;
  matrix: THREE.Matrix4;
  blobMatrix: THREE.Matrix4;
  color: THREE.Color;
  seed: number;
  hasPower: number;
}

const MAX_INSTANCES_PER_BATCH = 800;
const MAX_INSTANCES_PER_MODEL = 320;
const MAX_ROADS = 5000;
const MAX_ZONES = 6000;
const MAX_POWERLINES = 1000;

// Module-scope scratch math objects (Zero GC inside render loop)
const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();
const _tmpMat4 = new THREE.Matrix4();
const _tmpVec3 = new THREE.Vector3();
const _tmpColor = new THREE.Color();
const _raycaster = new THREE.Raycaster();
const _pointerNdc = new THREE.Vector2();
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPoint = new THREE.Vector3();

const _daySky = new THREE.Color('#7ec8e3');
const _duskSky = new THREE.Color('#d97757');
const _nightSky = new THREE.Color('#0b1528');
const _daySun = new THREE.Color('#fff4dc');
const _duskSun = new THREE.Color('#fb923c');
const _nightMoon = new THREE.Color('#64748b');

const ROAD_UV_RECTS: Record<RoadPieceType, [number, number, number, number]> = {
  // 3 cols x 2 rows; note Canvas row 0 is WebGL v=0.5..1.0, row 1 is v=0..0.5
  isolated: [0 / 3, 0.5, 1 / 3, 0.5],
  deadend: [1 / 3, 0.5, 1 / 3, 0.5],
  straight: [2 / 3, 0.5, 1 / 3, 0.5],
  corner: [0 / 3, 0.0, 1 / 3, 0.5],
  tee: [1 / 3, 0.0, 1 / 3, 0.5],
  cross: [2 / 3, 0.0, 1 / 3, 0.5],
};

export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class CityRenderer {
  readonly isSoftwareGl: boolean;
  private readonly container: HTMLElement;
  private readonly sim: SimulationCore;
  private readonly onTelemetry: (t: RenderTelemetry) => void;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly camCtrl = new CityCameraController();

  private readonly dirLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly fog: THREE.FogExp2;

  private readonly textures: ReturnType<typeof createProceduralTexturePack>;
  private readonly cityDataArray = new Uint8Array(GRID_SIZE * GRID_SIZE * 4);
  private readonly cityDataTex: THREE.DataTexture;
  private cityDataDirty = true;
  private readonly buildingShader: ReturnType<typeof createUnifiedBuildingMaterial>;
  private readonly waterShader: ReturnType<typeof createDualLayerWaterMaterial>;
  private groundMaterial!: THREE.MeshStandardMaterial;
  private readonly fullGeometryBank: FullBuildingGeometryMap;
  private readonly ruinsGeometries: [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry];
  private readonly modelKeys: string[];

  private readonly chunks: ChunkRenderBucket[] = [];
  private readonly modelMeshes = new Map<string, [THREE.InstancedMesh, THREE.InstancedMesh, THREE.InstancedMesh]>();
  private readonly modelSeedAttrs = new Map<string, [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute]>();
  private readonly modelStateAttrs = new Map<string, [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute]>();
  private readonly modelBatchCounts = new Map<string, [number, number, number]>();

  private readonly facilityBank: ReturnType<typeof createFacilityGeometryBank>;
  private readonly facilityMaterial: THREE.MeshStandardMaterial;
  private readonly facilityMeshes: Record<FacilityType, THREE.InstancedMesh>;
  private readonly windRotorMesh: THREE.InstancedMesh;
  private readonly windRotorCoords: { x: number; y: number; seed: number }[] = [];

  private readonly fireTruckMesh: THREE.InstancedMesh;
  private readonly fireSmokeMesh: THREE.InstancedMesh;
  private readonly fireSmokeMaterial: THREE.MeshBasicMaterial;
  private readonly constructionMesh: THREE.InstancedMesh;

  private readonly roadMesh: THREE.InstancedMesh;
  private readonly roadUvAttr: THREE.InstancedBufferAttribute;
  private readonly roadMaterial: THREE.MeshStandardMaterial;
  private readonly roadTrafficUniforms: RoadTrafficUniforms = {
    uTrafficScrollTime: { value: 0 },
    uFarTrafficMix: { value: 0 },
  };

  private readonly zoneMesh: THREE.InstancedMesh;
  private readonly zoneUvAttr: THREE.InstancedBufferAttribute;
  private readonly zoneMaterial: THREE.MeshStandardMaterial;

  private readonly heatmapMesh: THREE.InstancedMesh;
  private readonly heatmapMaterial: THREE.MeshBasicMaterial;

  private readonly powerPoleMesh: THREE.InstancedMesh;

  private readonly blobShadowMesh: THREE.InstancedMesh;
  private readonly blobShadowMaterial: THREE.MeshBasicMaterial;
  private readonly lampHeadMaterial: THREE.MeshBasicMaterial;
  private readonly lampGlowMaterial: THREE.MeshBasicMaterial;
  private readonly hoverRing: THREE.Mesh;
  private readonly dragPreviewMesh: THREE.Mesh;
  private readonly dragPreviewMaterial: THREE.MeshBasicMaterial;

  private readonly trafficPool = new VisualTrafficPool(TRAFFIC_POOL_SIZE);
  private readonly vehicleMesh: THREE.InstancedMesh;
  private riverMesh: THREE.InstancedMesh | null = null;
  private parkMesh: THREE.InstancedMesh | null = null;
  private readonly treeMeshes: THREE.InstancedMesh[] = [];
  private lampPoleMesh: THREE.InstancedMesh | null = null;
  private lampHeadMesh: THREE.InstancedMesh | null = null;
  private lampDecalMesh: THREE.InstancedMesh | null = null;

  private nightAmount = 0.15;
  private autoDayNight = true;
  private dayCyclePhase = 0.08;
  private qualityPreset: GraphicsQuality = 'medium';
  private fpsCap: 30 | 60 = 60;
  private maxCarsOverride = TRAFFIC_POOL_SIZE;
  private overlayMode: OverlayMode = 'none';
  private showZoneOverlay = false;
  private mode: 'title' | 'playing' | 'paused' = 'title';
  private activeTool: BuildTool = 'inspect';
  private selectedBuildingId: number | null = null;

  private isDraggingTool = false;
  private isPanningPointer = false;
  private isRotatingPointer = false;
  private dragStartCell: { x: number; y: number } | null = null;
  private dragCurrentCell: { x: number; y: number } | null = null;
  private dragPreviewInfo: DragPreviewInfo | null = null;

  private realShadowActive = true;
  private shadowMode: ShadowMode = 'real';
  private blobBlend = 0;

  private frameId = 0;
  private disposed = false;
  private lastTime = performance.now();
  private lastRenderAttemptTime = performance.now();
  private lastPointerMoveTime = performance.now();
  private simTime = 0;
  private fpsAccumTime = 0;
  private fpsFrameCount = 0;
  private currentFps = 60;
  private lastTelemetryTime = 0;
  private tourAngle = 0.55;

  private keysHeld = new Set<string>();
  private resizeObserver: ResizeObserver;

  private unsubChunkDirty: () => void;
  private unsubRoadDirty: () => void;
  private unsubZoneDirty: () => void;
  private unsubStatsUpdated: () => void;
  private unsubCommandRejected: () => void;
  private onBulkBulldozeRequest?: (req: BulkBulldozeRequest) => void;
  private onSoundCue?: (cue: 'place' | 'bulldoze' | 'error' | 'click') => void;

  constructor(params: {
    container: HTMLElement;
    sim: SimulationCore;
    onTelemetry: (t: RenderTelemetry) => void;
    onCommandRejected?: (reason: string) => void;
    onBulkBulldozeRequest?: (req: BulkBulldozeRequest) => void;
    onSoundCue?: (cue: 'place' | 'bulldoze' | 'error' | 'click') => void;
    initialMode: 'title' | 'playing' | 'paused';
  }) {
    this.container = params.container;
    this.sim = params.sim;
    this.onTelemetry = params.onTelemetry;
    this.onBulkBulldozeRequest = params.onBulkBulldozeRequest;
    this.onSoundCue = params.onSoundCue;
    this.mode = params.initialMode;

    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height);
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#8bcfe6');
    this.fog = new THREE.FogExp2('#8bcfe6', 0.0052);
    this.scene.fog = this.fog;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.5, 420);
    this.camCtrl.reset();
    this.camCtrl.syncCamera(this.camera);

    this.hemiLight = new THREE.HemisphereLight('#bae6fd', '#3b4a3e', 0.85);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight('#fff4dc', 2.0);
    this.dirLight.position.set(98, 62, 88);
    this.dirLight.target.position.set(64, 0, 64);
    this.scene.add(this.dirLight.target);
    this.scene.add(this.dirLight);

    this.dirLight.castShadow = !this.isSoftwareGl;
    this.dirLight.shadow.mapSize.set(1024, 1024);
    this.dirLight.shadow.camera.near = 5;
    this.dirLight.shadow.camera.far = 220;
    const shadowRadius = 46;
    this.dirLight.shadow.camera.left = -shadowRadius;
    this.dirLight.shadow.camera.right = shadowRadius;
    this.dirLight.shadow.camera.top = shadowRadius;
    this.dirLight.shadow.camera.bottom = -shadowRadius;
    this.dirLight.shadow.bias = -0.0005;
    this.dirLight.shadow.normalBias = 0.02;

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTexturePack(maxAniso);

    // Spec 05 §4: 128x128 GPU DataTexture (Nearest/Clamp, flipY=false aligns 1:1 with worldPos.xz)
    this.cityDataTex = new THREE.DataTexture(
      this.cityDataArray,
      GRID_SIZE,
      GRID_SIZE,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.cityDataTex.minFilter = THREE.NearestFilter;
    this.cityDataTex.magFilter = THREE.NearestFilter;
    this.cityDataTex.wrapS = THREE.ClampToEdgeWrapping;
    this.cityDataTex.wrapT = THREE.ClampToEdgeWrapping;
    this.cityDataTex.flipY = false;
    this.cityDataTex.generateMipmaps = false;

    this.buildingShader = createUnifiedBuildingMaterial(this.textures, this.cityDataTex);
    this.waterShader = createDualLayerWaterMaterial(this.textures);
    this.fullGeometryBank = createFullBuildingGeometryBank();
    this.ruinsGeometries = [
      createRuinsGeometry(0),
      createRuinsGeometry(1),
      createRuinsGeometry(2),
    ];
    this.fullGeometryBank.set('RUINS', this.ruinsGeometries);
    this.modelKeys = Array.from(this.fullGeometryBank.keys());
    this.facilityBank = createFacilityGeometryBank();

    this.buildEnvironmentTerrain();

    // Autotiled Road InstancedMesh (1 draw call for all road tiles)
    const roadGeo = new THREE.PlaneGeometry(1.0, 1.0);
    roadGeo.rotateX(-Math.PI / 2);
    this.roadUvAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ROADS * 4), 4);
    this.roadUvAttr.setUsage(THREE.DynamicDrawUsage);
    roadGeo.setAttribute('aUvRect', this.roadUvAttr);
    this.roadMaterial = createAtlasTileMaterial({
      map: this.textures.roadAtlas,
      roughness: 0.85,
      polygonOffset: true,
      trafficUniforms: this.roadTrafficUniforms,
    });
    this.roadMesh = new THREE.InstancedMesh(roadGeo, this.roadMaterial, MAX_ROADS);
    this.roadMesh.receiveShadow = !this.isSoftwareGl;
    this.roadMesh.frustumCulled = false;
    this.scene.add(this.roadMesh);

    // Zone Colorblind Overlay InstancedMesh (1 draw call for all zoned cells)
    const zoneGeo = new THREE.PlaneGeometry(0.96, 0.96);
    zoneGeo.rotateX(-Math.PI / 2);
    this.zoneUvAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ZONES * 4), 4);
    this.zoneUvAttr.setUsage(THREE.DynamicDrawUsage);
    zoneGeo.setAttribute('aUvRect', this.zoneUvAttr);
    this.zoneMaterial = createAtlasTileMaterial({
      map: this.textures.zoneAtlas,
      transparent: true,
      opacity: 0.88,
      roughness: 0.9,
      polygonOffset: true,
    });
    this.zoneMesh = new THREE.InstancedMesh(zoneGeo, this.zoneMaterial, MAX_ZONES);
    this.zoneMesh.frustumCulled = false;
    this.zoneMesh.renderOrder = 4;
    this.zoneMesh.visible = false;
    this.scene.add(this.zoneMesh);

    // Step 03 Heatmap Overlay (Power / Water / Services / Pollution)
    const heatmapGeo = new THREE.PlaneGeometry(0.95, 0.95);
    heatmapGeo.rotateX(-Math.PI / 2);
    this.heatmapMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.heatmapMesh = new THREE.InstancedMesh(heatmapGeo, this.heatmapMaterial, GRID_SIZE * GRID_SIZE);
    this.heatmapMesh.count = 0;
    this.heatmapMesh.frustumCulled = false;
    this.heatmapMesh.renderOrder = 4;
    this.heatmapMesh.visible = false;
    this.heatmapMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(GRID_SIZE * GRID_SIZE * 3), 3);
    this.heatmapMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.heatmapMesh);

    // PowerLine Utility Poles InstancedMesh
    const poleGeo = new THREE.CylinderGeometry(0.03, 0.045, 0.9, 5);
    poleGeo.translate(0, 0.45, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: '#78716c', roughness: 0.8, metalness: 0.25 });
    this.powerPoleMesh = new THREE.InstancedMesh(poleGeo, poleMat, MAX_POWERLINES);
    this.powerPoleMesh.count = 0;
    this.powerPoleMesh.frustumCulled = false;
    this.scene.add(this.powerPoleMesh);

    // Step 03 Utility & Public Service Facility InstancedMeshes
    this.facilityMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.55,
      metalness: 0.2,
    });
    const facTypes = Object.keys(FACILITY_CATALOG) as FacilityType[];
    const facMap = {} as Record<FacilityType, THREE.InstancedMesh>;
    for (const ft of facTypes) {
      const im = new THREE.InstancedMesh(this.facilityBank.facilities[ft], this.facilityMaterial, 128);
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = !this.isSoftwareGl;
      im.receiveShadow = !this.isSoftwareGl;
      this.scene.add(im);
      facMap[ft] = im;
    }
    this.facilityMeshes = facMap;

    this.windRotorMesh = new THREE.InstancedMesh(this.facilityBank.windRotor, this.facilityMaterial, 128);
    this.windRotorMesh.count = 0;
    this.windRotorMesh.frustumCulled = false;
    this.scene.add(this.windRotorMesh);

    this.fireTruckMesh = new THREE.InstancedMesh(this.facilityBank.fireTruck, this.facilityMaterial, FIRE_TRUCK_POOL_SIZE);
    this.fireTruckMesh.count = 0;
    this.fireTruckMesh.frustumCulled = false;
    this.scene.add(this.fireTruckMesh);

    this.fireSmokeMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
    });
    this.fireSmokeMesh = new THREE.InstancedMesh(this.facilityBank.smokePuff, this.fireSmokeMaterial, 160);
    this.fireSmokeMesh.count = 0;
    this.fireSmokeMesh.frustumCulled = false;
    this.fireSmokeMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(160 * 3), 3);
    this.fireSmokeMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.fireSmokeMesh);

    this.constructionMesh = new THREE.InstancedMesh(this.facilityBank.constructionRig, this.facilityMaterial, 256);
    this.constructionMesh.count = 0;
    this.constructionMesh.frustumCulled = false;
    this.scene.add(this.constructionMesh);

    // Pre-allocate InstancedMeshes across all 36 1x1 variants + 12 merged lots + Ruins x 3 LODs
    for (const modelKey of this.modelKeys) {
      const lodSrc = this.fullGeometryBank.get(modelKey)!;
      const lodMeshes: THREE.InstancedMesh[] = [];
      const lodSeeds: THREE.InstancedBufferAttribute[] = [];
      const lodStates: THREE.InstancedBufferAttribute[] = [];

      for (let lod = 0; lod < 3; lod++) {
        const geo = lodSrc[lod].clone();
        const seedAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES_PER_MODEL), 1);
        const stateAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES_PER_MODEL * 2), 2);
        seedAttr.setUsage(THREE.DynamicDrawUsage);
        stateAttr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aInstanceSeed', seedAttr);
        geo.setAttribute('aInstanceState', stateAttr);

        const im = new THREE.InstancedMesh(geo, this.buildingShader.material, MAX_INSTANCES_PER_MODEL);
        im.count = 0;
        im.frustumCulled = false;
        im.castShadow = !this.isSoftwareGl && lod < 2;
        im.receiveShadow = !this.isSoftwareGl;
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES_PER_MODEL * 3), 3);
        im.instanceColor.setUsage(THREE.DynamicDrawUsage);
        this.scene.add(im);

        lodMeshes.push(im);
        lodSeeds.push(seedAttr);
        lodStates.push(stateAttr);
      }

      this.modelMeshes.set(modelKey, lodMeshes as [THREE.InstancedMesh, THREE.InstancedMesh, THREE.InstancedMesh]);
      this.modelSeedAttrs.set(modelKey, lodSeeds as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute]);
      this.modelStateAttrs.set(modelKey, lodStates as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute]);
      this.modelBatchCounts.set(modelKey, [0, 0, 0]);
    }

    const blobGeo = new THREE.PlaneGeometry(1.16, 1.16);
    blobGeo.rotateX(-Math.PI / 2);
    this.blobShadowMaterial = new THREE.MeshBasicMaterial({
      map: this.textures.blobShadowMap,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.blobShadowMesh = new THREE.InstancedMesh(blobGeo, this.blobShadowMaterial, MAX_INSTANCES_PER_BATCH);
    this.blobShadowMesh.count = 0;
    this.blobShadowMesh.frustumCulled = false;
    this.blobShadowMesh.renderOrder = 2;
    this.scene.add(this.blobShadowMesh);

    const { lampHeadMat, lampGlowMat, vehicleMesh } = this.buildPropsAndTraffic();
    this.lampHeadMaterial = lampHeadMat;
    this.lampGlowMaterial = lampGlowMat;
    this.vehicleMesh = vehicleMesh;

    // Hover & Drag-Rectangle Preview Meshes
    const ringGeo = new THREE.RingGeometry(0.42, 0.50, 4);
    ringGeo.rotateX(-Math.PI / 2);
    ringGeo.rotateY(Math.PI / 4);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#f59e0b',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.hoverRing = new THREE.Mesh(ringGeo, ringMat);
    this.hoverRing.position.y = 0.055;
    this.hoverRing.visible = false;
    this.scene.add(this.hoverRing);

    const previewGeo = new THREE.PlaneGeometry(1, 1);
    previewGeo.rotateX(-Math.PI / 2);
    this.dragPreviewMaterial = new THREE.MeshBasicMaterial({
      color: '#22c55e',
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.dragPreviewMesh = new THREE.Mesh(previewGeo, this.dragPreviewMaterial);
    this.dragPreviewMesh.position.y = 0.08;
    this.dragPreviewMesh.visible = false;
    this.dragPreviewMesh.renderOrder = 5;
    this.scene.add(this.dragPreviewMesh);

    // Initialize 64 chunks, autotiled roads & zone overlays
    for (let i = 0; i < TOTAL_CHUNKS; i++) {
      const b = getChunkBounds(i);
      this.chunks.push({
        chunkIndex: i,
        box: new THREE.Box3(
          new THREE.Vector3(b.minX, 0, b.minZ),
          new THREE.Vector3(b.maxX, 14, b.maxZ),
        ),
        center: new THREE.Vector3(b.centerX, 2, b.centerZ),
        instances: [],
      });
      this.rebuildChunk(i);
    }

    this.rebuildRoadsAndPowerLines();
    this.rebuildZoneOverlay();
    this.rebuildFacilityMeshes();
    this.updateCityDataTexture();
    this.rebuildHeatmapOverlay();
    this.updateVehicles(0.05, this.camCtrl.z);

    this.unsubChunkDirty = this.sim.events.onChunkDirty(({ chunkIndices }) => {
      for (const idx of chunkIndices) {
        this.rebuildChunk(idx);
      }
      this.rebuildFacilityMeshes();
      this.cityDataDirty = true;
    });
    this.unsubRoadDirty = this.sim.events.onRoadDirty(() => {
      this.rebuildRoadsAndPowerLines();
      this.cityDataDirty = true;
    });
    this.unsubZoneDirty = this.sim.events.onZoneDirty(() => {
      this.rebuildZoneOverlay();
    });
    this.unsubStatsUpdated = this.sim.events.onStatsUpdated(() => {
      this.cityDataDirty = true;
      if (this.overlayMode !== 'none' && this.overlayMode !== 'zones') {
        this.updateCityDataTexture();
        this.rebuildHeatmapOverlay();
      }
    });
    this.unsubCommandRejected = this.sim.events.onCommandRejected((reason) => {
      this.onSoundCue?.('error');
      params.onCommandRejected?.(reason);
    });

    this.applyDayNightLighting();
    this.bindInputEvents();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
    this.startLoop();
  }

  private buildEnvironmentTerrain(): void {
    const skirtGeo = new THREE.PlaneGeometry(520, 520);
    skirtGeo.rotateX(-Math.PI / 2);
    const skirtMat = new THREE.MeshStandardMaterial({
      color: '#466a42',
      roughness: 0.95,
      metalness: 0.0,
    });
    const skirt = new THREE.Mesh(skirtGeo, skirtMat);
    skirt.position.set(GRID_SIZE * 0.5, -0.05, GRID_SIZE * 0.5);
    skirt.receiveShadow = !this.isSoftwareGl;
    this.scene.add(skirt);

    const groundGeo = new THREE.PlaneGeometry(GRID_SIZE, GRID_SIZE);
    groundGeo.rotateX(-Math.PI / 2);
    this.groundMaterial = createGroundOverlayMaterial(
      this.textures.terrainMap,
      this.buildingShader.uniforms,
    );
    const ground = new THREE.Mesh(groundGeo, this.groundMaterial);
    ground.position.set(GRID_SIZE * 0.5, 0, GRID_SIZE * 0.5);
    ground.receiveShadow = !this.isSoftwareGl;
    this.scene.add(ground);

    const waterGeo = new THREE.PlaneGeometry(420, 140);
    waterGeo.rotateX(-Math.PI / 2);
    const water = new THREE.Mesh(waterGeo, this.waterShader.material);
    water.position.set(GRID_SIZE * 0.5, -0.015, 145);
    this.scene.add(water);

    this.rebuildDynamicTerrainTiles();
  }

  private rebuildDynamicTerrainTiles(): void {
    if (this.riverMesh) {
      this.scene.remove(this.riverMesh);
      this.riverMesh.geometry.dispose();
      this.riverMesh = null;
    }
    if (this.parkMesh) {
      this.scene.remove(this.parkMesh);
      this.parkMesh.geometry.dispose();
      (this.parkMesh.material as THREE.Material).dispose();
      this.parkMesh = null;
    }

    let waterCount = 0;
    let parkCount = 0;
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const t = this.sim.grid.getTerrain(x, y);
        if (t === 'water') waterCount++;
        else if (t === 'park') parkCount++;
      }
    }

    if (waterCount > 0) {
      const waterTileGeo = new THREE.PlaneGeometry(1.02, 1.02);
      waterTileGeo.rotateX(-Math.PI / 2);
      const riverMesh = new THREE.InstancedMesh(waterTileGeo, this.waterShader.material, waterCount);
      let wi = 0;
      for (let y = 0; y < GRID_SIZE; y++) {
        for (let x = 0; x < GRID_SIZE; x++) {
          if (this.sim.grid.getTerrain(x, y) === 'water') {
            _tmpMat4.makeTranslation(x + 0.5, 0.012, y + 0.5);
            riverMesh.setMatrixAt(wi++, _tmpMat4);
          }
        }
      }
      riverMesh.instanceMatrix.needsUpdate = true;
      riverMesh.computeBoundingSphere();
      this.scene.add(riverMesh);
      this.riverMesh = riverMesh;
    }

    if (parkCount > 0) {
      const parkGeo = new THREE.PlaneGeometry(0.96, 0.96);
      parkGeo.rotateX(-Math.PI / 2);
      const parkMat = new THREE.MeshStandardMaterial({
        color: '#4f8c4a',
        roughness: 0.9,
        metalness: 0,
      });
      const parkMesh = new THREE.InstancedMesh(parkGeo, parkMat, parkCount);
      parkMesh.receiveShadow = !this.isSoftwareGl;
      let pi = 0;
      for (let y = 0; y < GRID_SIZE; y++) {
        for (let x = 0; x < GRID_SIZE; x++) {
          if (this.sim.grid.getTerrain(x, y) === 'park') {
            _tmpMat4.makeTranslation(x + 0.5, 0.02, y + 0.5);
            parkMesh.setMatrixAt(pi++, _tmpMat4);
          }
        }
      }
      parkMesh.instanceMatrix.needsUpdate = true;
      parkMesh.computeBoundingSphere();
      this.scene.add(parkMesh);
      this.parkMesh = parkMesh;
    }
  }

  private rebuildRoadsAndPowerLines(): void {
    let ri = 0;
    let pi = 0;
    const uvArr = this.roadUvAttr.array as Float32Array;

    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        if (this.sim.grid.isRoad(x, y) && ri < MAX_ROADS) {
          const mask = this.sim.grid.getRoadMask(x, y);
          const info = resolveRoadTile(mask);
          const rect = ROAD_UV_RECTS[info.piece];

          _tmpMat4.makeRotationY(info.rotationY);
          _tmpMat4.setPosition(x + 0.5, 0.022, y + 0.5);
          this.roadMesh.setMatrixAt(ri, _tmpMat4);

          uvArr[ri * 4] = rect[0];
          uvArr[ri * 4 + 1] = rect[1];
          uvArr[ri * 4 + 2] = rect[2];
          uvArr[ri * 4 + 3] = rect[3];
          ri++;
        } else if (this.sim.grid.hasPowerLine(x, y) && pi < MAX_POWERLINES) {
          _tmpMat4.makeTranslation(x + 0.5, 0.02, y + 0.5);
          this.powerPoleMesh.setMatrixAt(pi++, _tmpMat4);
        }
      }
    }

    this.roadMesh.count = ri;
    this.roadMesh.instanceMatrix.needsUpdate = true;
    this.roadUvAttr.needsUpdate = true;

    this.powerPoleMesh.count = pi;
    this.powerPoleMesh.instanceMatrix.needsUpdate = true;
  }

  private rebuildZoneOverlay(): void {
    let zi = 0;
    const uvArr = this.zoneUvAttr.array as Float32Array;

    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        if (zi >= MAX_ZONES) break;
        const key = coordToKey(x, y);
        const z = this.sim.grid.zones[key];
        if (z === Zone.None) continue;
        // Show zone overlay on empty zoned tiles (or all zoned tiles when explicitly toggled)
        if (!this.showZoneOverlay && this.sim.grid.buildingIds[key] !== 0) continue;

        _tmpMat4.makeTranslation(x + 0.5, 0.032, y + 0.5);
        this.zoneMesh.setMatrixAt(zi, _tmpMat4);

        const colIdx = z === Zone.Residential ? 0 : z === Zone.Commercial ? 1 : 2;
        uvArr[zi * 4] = colIdx / 3;
        uvArr[zi * 4 + 1] = 0;
        uvArr[zi * 4 + 2] = 1 / 3;
        uvArr[zi * 4 + 3] = 1;
        zi++;
      }
    }

    this.zoneMesh.count = zi;
    this.zoneMesh.instanceMatrix.needsUpdate = true;
    this.zoneUvAttr.needsUpdate = true;
  }

  private buildPropsAndTraffic(): {
    lampHeadMat: THREE.MeshBasicMaterial;
    lampGlowMat: THREE.MeshBasicMaterial;
    vehicleMesh: THREE.InstancedMesh;
  } {
    const lampHeadMat = new THREE.MeshBasicMaterial({ color: '#ffd984' });
    const lampGlowMat = new THREE.MeshBasicMaterial({
      map: this.textures.lampGlowMap,
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.rebuildStaticTreeAndLampMeshes(lampHeadMat, lampGlowMat);

    const vehicleGeo = createVehicleGeometry();
    const vehicleMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.35,
      metalness: 0.45,
    });
    const vehicleMesh = new THREE.InstancedMesh(
      vehicleGeo,
      vehicleMat,
      TRAFFIC_POOL_SIZE,
    );
    vehicleMesh.count = 0;
    vehicleMesh.frustumCulled = false;
    vehicleMesh.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(TRAFFIC_POOL_SIZE * 3),
      3,
    );
    vehicleMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < TRAFFIC_POOL_SIZE; i++) {
      _tmpColor.setHex(this.trafficPool.slots[i].tintHex);
      vehicleMesh.setColorAt(i, _tmpColor);
    }
    vehicleMesh.instanceColor.needsUpdate = true;
    this.scene.add(vehicleMesh);

    return { lampHeadMat, lampGlowMat, vehicleMesh };
  }

  private rebuildFacilityMeshes(): void {
    const counts: Record<FacilityType, number> = {
      coalPlant: 0,
      windTurbine: 0,
      waterPump: 0,
      sewagePlant: 0,
      fireStation: 0,
      policeStation: 0,
      hospital: 0,
      school: 0,
      park: 0,
    };
    this.windRotorCoords.length = 0;

    for (const b of this.sim.grid.buildingsById.values()) {
      if (!b.facilityType) continue;
      const ft = b.facilityType;
      const idx = counts[ft];
      if (idx >= 128) continue;

      _tmpMat4.makeTranslation(b.x + b.width * 0.5, 0.015, b.y + b.depth * 0.5);
      this.facilityMeshes[ft].setMatrixAt(idx, _tmpMat4);
      counts[ft] = idx + 1;

      if (ft === 'windTurbine') {
        this.windRotorCoords.push({ x: b.x, y: b.y, seed: b.seed });
      }
    }

    const facTypes = Object.keys(FACILITY_CATALOG) as FacilityType[];
    for (const ft of facTypes) {
      const im = this.facilityMeshes[ft];
      im.count = counts[ft];
      if (counts[ft] > 0) {
        im.instanceMatrix.needsUpdate = true;
      }
    }
    this.windRotorMesh.count = this.windRotorCoords.length;
  }

  private getOverlayShaderModeId(mode: OverlayMode): number {
    switch (mode) {
      case 'none':
        return 0;
      case 'power':
        return 1;
      case 'water':
        return 2;
      case 'pollution':
        return 3;
      case 'traffic':
        return 4;
      case 'crime':
        return 5;
      case 'zones':
        return 6;
      case 'fire':
      case 'police':
      case 'health':
      case 'education':
        return 7;
    }
  }

  /**
   * Spec 05 §4: Updates 128x128 RGBA DataTexture ONLY when data or overlay mode changes.
   * R = power or water (per active mode), G = pollution, B = traffic, A = crime
   */
  private updateCityDataTexture(): void {
    const grid = this.sim.grid;
    const isWater = this.overlayMode === 'water';
    const arr = this.cityDataArray;

    for (let i = 0; i < GRID_SIZE * GRID_SIZE; i++) {
      let rVal = isWater
        ? (grid.flags[i] & CellFlags.Water) !== 0
        : (grid.flags[i] & CellFlags.Power) !== 0;

      const bId = grid.buildingIds[i];
      if (bId !== 0) {
        const b = grid.buildingsById.get(bId);
        if (b) {
          rVal = isWater ? b.hasWater : b.hasPower;
        }
      }

      const off = i * 4;
      arr[off] = rVal ? 255 : 0;
      arr[off + 1] = grid.pollution[i];
      arr[off + 2] = grid.traffic[i];
      arr[off + 3] = grid.crime[i];
    }

    this.cityDataTex.needsUpdate = true;
    this.cityDataDirty = false;
  }

  private rebuildHeatmapOverlay(): void {
    this.buildingShader.uniforms.uOverlayMode.value = this.getOverlayShaderModeId(this.overlayMode);

    if (
      this.overlayMode === 'none' ||
      this.overlayMode === 'zones' ||
      this.overlayMode === 'pollution' ||
      this.overlayMode === 'crime'
    ) {
      this.heatmapMesh.visible = false;
      this.heatmapMesh.count = 0;
      return;
    }

    this.heatmapMesh.visible = true;
    this.heatmapMaterial.opacity = this.overlayMode === 'traffic' ? 0.86 : 0.62;
    const grid = this.sim.grid;
    let hi = 0;

    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const key = coordToKey(x, y);
        let show = false;

        if (this.overlayMode === 'power') {
          // Buildings are shaded in GPU DataTexture; show roads & powerlines here
          if (grid.buildingIds[key] === 0 && (grid.flags[key] & (CellFlags.Road | CellFlags.PowerLine)) !== 0) {
            const hasPwr = (grid.flags[key] & CellFlags.Power) !== 0;
            _tmpColor.setHex(hasPwr ? 0xfacc15 : 0x64748b);
            show = true;
          }
        } else if (this.overlayMode === 'water') {
          // Buildings are shaded in GPU DataTexture; show road pipes here
          if (grid.buildingIds[key] === 0 && (grid.flags[key] & CellFlags.Road) !== 0) {
            const hasWtr = (grid.flags[key] & CellFlags.Water) !== 0;
            _tmpColor.setHex(hasWtr ? 0x38bdf8 : 0x475569);
            show = true;
          }
        } else if (this.overlayMode === 'traffic') {
          if (grid.isRoad(x, y)) {
            const val = grid.traffic[key];
            const t = Math.min(1, val / 170);
            if (t < 0.5) {
              const f = t * 2;
              _tmpColor.setRGB(
                0.08 + (0.98 - 0.08) * f,
                0.86 + (0.82 - 0.86) * f,
                0.35 + (0.04 - 0.35) * f,
              );
            } else {
              const f = (t - 0.5) * 2;
              _tmpColor.setRGB(
                0.98 + (0.96 - 0.98) * f,
                0.82 + (0.18 - 0.82) * f,
                0.04 + (0.18 - 0.04) * f,
              );
            }
            show = true;
          }
        } else {
          const val =
            this.overlayMode === 'fire'
              ? grid.fireCoverage[key]
              : this.overlayMode === 'police'
                ? grid.policeCoverage[key]
                : this.overlayMode === 'health'
                  ? grid.healthCoverage[key]
                  : grid.educationCoverage[key];
          const maxRef =
            this.overlayMode === 'fire'
              ? (FACILITY_CATALOG.fireStation.serviceStrength ?? 255)
              : this.overlayMode === 'police'
                ? (FACILITY_CATALOG.policeStation.serviceStrength ?? 150)
                : this.overlayMode === 'health'
                  ? (FACILITY_CATALOG.hospital.serviceStrength ?? 50)
                  : (FACILITY_CATALOG.school.serviceStrength ?? 50);
          if (val > 4) {
            const t = Math.min(1, val / Math.max(1, maxRef));
            if (this.overlayMode === 'fire') _tmpColor.setRGB(0.95, 0.25 + (1 - t) * 0.4, 0.15);
            else if (this.overlayMode === 'police') _tmpColor.setRGB(0.2, 0.45, 0.95);
            else if (this.overlayMode === 'health') _tmpColor.setRGB(0.15, 0.85, 0.55);
            else _tmpColor.setRGB(0.65, 0.42, 0.96);
            _tmpColor.multiplyScalar(0.55 + t * 0.45);
            show = true;
          }
        }

        if (show) {
          _tmpMat4.makeTranslation(x + 0.5, 0.044, y + 0.5);
          this.heatmapMesh.setMatrixAt(hi, _tmpMat4);
          this.heatmapMesh.setColorAt(hi, _tmpColor);
          hi++;
        }
      }
    }

    this.heatmapMesh.count = hi;
    if (hi > 0) {
      this.heatmapMesh.instanceMatrix.needsUpdate = true;
      if (this.heatmapMesh.instanceColor) this.heatmapMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Rebuilds ONLY the affected 16x16 chunk's instance list (supports 1x1, 2x2, 3x3 buildings).
   */
  private rebuildChunk(chunkIndex: number): void {
    const bucket = this.chunks[chunkIndex];
    bucket.instances.length = 0;

    const list = this.sim.grid.chunkBuildings[chunkIndex];
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.facilityType) continue;

      const ruined = b.state === BuildingState.Ruined;
      const abandoned = b.state === BuildingState.Abandoned;
      const constructing = b.state === BuildingState.Constructing;
      const visHeight = ruined
        ? Math.max(0.45, b.height * 0.35)
        : constructing
          ? Math.max(0.75, b.height * 0.68)
          : b.height;

      const modelKey = ruined
        ? 'RUINS'
        : resolveBuildingModelKey(b.zone, b.level, b.width, b.depth, b.variant);

      const isPreSized = !ruined && b.width >= 2 && b.depth >= 2;
      const scaleX = isPreSized ? 1 : b.width;
      const scaleZ = isPreSized ? 1 : b.depth;

      const mat = new THREE.Matrix4();
      mat.makeScale(scaleX, visHeight, scaleZ);
      mat.setPosition(b.x + b.width * 0.5, 0.015, b.y + b.depth * 0.5);

      const blobMatrix = new THREE.Matrix4();
      blobMatrix.makeScale(b.width, 1, b.depth);
      blobMatrix.setPosition(b.x + b.width * 0.5, 0.028, b.y + b.depth * 0.5);

      bucket.instances.push({
        key: b.id,
        modelKey,
        x: b.x,
        y: b.y,
        width: b.width,
        depth: b.depth,
        height: visHeight,
        scaffoldHeight: b.height + 0.65,
        constructing,
        matrix: mat,
        blobMatrix,
        color: new THREE.Color(ruined ? 0x9c928c : abandoned ? 0x64748b : b.tintHex),
        seed: b.seed,
        hasPower: b.hasPower && !abandoned && !ruined && !constructing ? 1 : 0,
      });
    }
  }

  private updateVisibleBatches(): {
    visibleChunks: number;
    lodCounts: [number, number, number];
  } {
    this.camera.updateMatrixWorld();
    _projScreenMatrix.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse,
    );
    _frustum.setFromProjectionMatrix(_projScreenMatrix);

    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    for (let k = 0; k < this.modelKeys.length; k++) {
      const c = this.modelBatchCounts.get(this.modelKeys[k])!;
      c[0] = 0;
      c[1] = 0;
      c[2] = 0;
    }

    const lodTotals: [number, number, number] = [0, 0, 0];
    let blobCount = 0;
    let constructCount = 0;
    let visibleChunks = 0;

    for (let ci = 0; ci < this.chunks.length; ci++) {
      const chunk = this.chunks[ci];
      if (!_frustum.intersectsBox(chunk.box)) continue;
      visibleChunks++;

      const list = chunk.instances;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        _tmpVec3.set(
          item.x + item.width * 0.5,
          item.height * 0.5,
          item.y + item.depth * 0.5,
        );
        const dist = this.camera.position.distanceTo(_tmpVec3);
        const ratio = computeScreenHeightRatio(item.height, dist, fovRad);
        const lod = selectLodLevel(ratio);

        const counts = this.modelBatchCounts.get(item.modelKey);
        const meshes = this.modelMeshes.get(item.modelKey);
        const seeds = this.modelSeedAttrs.get(item.modelKey);
        const states = this.modelStateAttrs.get(item.modelKey);
        if (!counts || !meshes || !seeds || !states) continue;

        const slot = counts[lod];
        if (slot >= MAX_INSTANCES_PER_MODEL) continue;

        const im = meshes[lod];
        im.setMatrixAt(slot, item.matrix);
        im.setColorAt(slot, item.color);

        (seeds[lod].array as Float32Array)[slot] = item.seed;
        const stateArr = states[lod].array as Float32Array;
        stateArr[slot * 2] = item.hasPower;
        stateArr[slot * 2 + 1] = this.selectedBuildingId === item.key ? 1 : 0;

        counts[lod] = slot + 1;
        lodTotals[lod]++;

        if (item.constructing && constructCount < 256) {
          _tmpMat4.makeScale(item.width, item.scaffoldHeight, item.depth);
          _tmpMat4.setPosition(item.x + item.width * 0.5, 0.015, item.y + item.depth * 0.5);
          this.constructionMesh.setMatrixAt(constructCount++, _tmpMat4);
        }

        if (this.blobBlend > 0.01 && blobCount < MAX_INSTANCES_PER_BATCH) {
          this.blobShadowMesh.setMatrixAt(blobCount++, item.blobMatrix);
        }
      }
    }

    for (let k = 0; k < this.modelKeys.length; k++) {
      const mk = this.modelKeys[k];
      const counts = this.modelBatchCounts.get(mk)!;
      const meshes = this.modelMeshes.get(mk)!;
      const seeds = this.modelSeedAttrs.get(mk)!;
      const states = this.modelStateAttrs.get(mk)!;
      for (let lod: BuildingLodLevel = 0; lod < 3; lod = (lod + 1) as BuildingLodLevel) {
        const im = meshes[lod];
        const c = counts[lod];
        im.count = c;
        if (c > 0) {
          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
          seeds[lod].needsUpdate = true;
          states[lod].needsUpdate = true;
        }
      }
    }

    this.constructionMesh.count = constructCount;
    if (constructCount > 0) {
      this.constructionMesh.instanceMatrix.needsUpdate = true;
    }

    this.blobShadowMesh.count = this.blobBlend > 0.01 ? blobCount : 0;
    if (this.blobShadowMesh.count > 0) {
      this.blobShadowMesh.instanceMatrix.needsUpdate = true;
    }

    return { visibleChunks, lodCounts: lodTotals };
  }

  private applyDayNightLighting(): void {
    const n = this.nightAmount;
    this.buildingShader.uniforms.uNightAmount.value = n;
    this.waterShader.uniforms.uNightAmount.value = n;

    if (n < 0.5) {
      const t = n * 2;
      _tmpColor.copy(_daySky).lerp(_duskSky, t);
    } else {
      const t = (n - 0.5) * 2;
      _tmpColor.copy(_duskSky).lerp(_nightSky, t);
    }
    (this.scene.background as THREE.Color).copy(_tmpColor);
    this.fog.color.copy(_tmpColor);

    if (n < 0.5) {
      this.dirLight.color.copy(_daySun).lerp(_duskSun, n * 2);
      this.dirLight.intensity = THREE.MathUtils.lerp(2.05, 1.35, n * 2);
    } else {
      this.dirLight.color.copy(_duskSun).lerp(_nightMoon, (n - 0.5) * 2);
      this.dirLight.intensity = THREE.MathUtils.lerp(1.35, 0.52, (n - 0.5) * 2);
    }

    const elevation = THREE.MathUtils.lerp(66, 28, Math.sin(n * Math.PI));
    const azimuth = THREE.MathUtils.lerp(0.65, 2.4, n);
    this.dirLight.position.set(
      64 + Math.cos(azimuth) * 48,
      elevation,
      64 + Math.sin(azimuth) * 48,
    );

    this.hemiLight.intensity = THREE.MathUtils.lerp(0.85, 0.22, n);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.85, 0.14, n);
    this.lampGlowMaterial.opacity = THREE.MathUtils.smoothstep(n, 0.25, 0.85) * 0.78;
    this.lampHeadMaterial.color.setHex(n > 0.3 ? 0xffd984 : 0x94a3b8);
  }

  private isDragPaintTool(tool: BuildTool): boolean {
    return (
      tool === 'zoneR' ||
      tool === 'zoneC' ||
      tool === 'zoneI' ||
      tool === 'road' ||
      tool === 'bulldoze'
    );
  }

  private updateDragPreviewVisual(): void {
    if (!this.isDraggingTool || !this.dragStartCell || !this.dragCurrentCell) {
      this.dragPreviewMesh.visible = false;
      this.dragPreviewInfo = null;
      return;
    }

    const minX = Math.min(this.dragStartCell.x, this.dragCurrentCell.x);
    const maxX = Math.max(this.dragStartCell.x, this.dragCurrentCell.x);
    const minY = Math.min(this.dragStartCell.y, this.dragCurrentCell.y);
    const maxY = Math.max(this.dragStartCell.y, this.dragCurrentCell.y);
    const w = maxX - minX + 1;
    const d = maxY - minY + 1;

    this.dragPreviewMesh.visible = true;
    this.dragPreviewMesh.scale.set(w, 1, d);
    this.dragPreviewMesh.position.set(minX + w * 0.5, 0.08, minY + d * 0.5);

    if (this.activeTool === 'zoneR' || this.activeTool === 'zoneC' || this.activeTool === 'zoneI') {
      const { validTiles, cost } = PaintZoneCommand.previewCost(this.sim.grid, minX, minY, maxX, maxY);
      const affordable = validTiles > 0 && this.sim.funds >= cost && this.sim.funds >= 0;
      this.dragPreviewMaterial.color.setHex(affordable ? 0x22c55e : 0xef4444);
      const label = this.activeTool === 'zoneR' ? 'โซน R' : this.activeTool === 'zoneC' ? 'โซน C' : 'โซน I';
      this.dragPreviewInfo = { width: w, depth: d, validTiles, cost, affordable, label };
    } else if (this.activeTool === 'road') {
      const { validTiles } = PaintZoneCommand.previewCost(this.sim.grid, minX, minY, maxX, maxY);
      const cost = validTiles * getPlaceBalance('road').cost;
      const affordable = validTiles > 0 && this.sim.funds >= cost && this.sim.funds >= 0;
      this.dragPreviewMaterial.color.setHex(affordable ? 0x22c55e : 0xef4444);
      this.dragPreviewInfo = {
        width: w,
        depth: d,
        validTiles,
        cost,
        affordable,
        label: 'ถนน',
      };
    } else {
      const cost = w * d * BALANCE.commands.bulldozeCost;
      const affordable = this.sim.funds >= cost;
      this.dragPreviewMaterial.color.setHex(0xef4444);
      this.dragPreviewInfo = {
        width: w,
        depth: d,
        validTiles: w * d,
        cost,
        affordable,
        label: 'ทุบทำลาย',
      };
    }
  }

  private cancelDragBuildPreview(): void {
    this.isDraggingTool = false;
    this.dragStartCell = null;
    this.dragCurrentCell = null;
    this.dragPreviewMesh.visible = false;
    this.dragPreviewInfo = null;
  }

  private bindInputEvents(): void {
    const dom = this.renderer.domElement;

    interface TrackedPointer {
      pointerId: number;
      clientX: number;
      clientY: number;
      prevX: number;
      prevY: number;
      downX: number;
      downY: number;
      downTime: number;
      button: number;
    }

    const activePointers = new Map<number, TrackedPointer>();
    const _hitA = new THREE.Vector3();
    const _hitB = new THREE.Vector3();

    const onPointerDown = (e: PointerEvent) => {
      // Spec 05 §1: Touches starting on UI must never reach the map
      if (e.target !== dom || this.mode !== 'playing') return;

      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures
      }

      activePointers.set(e.pointerId, {
        pointerId: e.pointerId,
        clientX: e.clientX,
        clientY: e.clientY,
        prevX: e.clientX,
        prevY: e.clientY,
        downX: e.clientX,
        downY: e.clientY,
        downTime: performance.now(),
        button: e.button,
      });

      this.lastPointerMoveTime = performance.now();

      // Spec 05 §1: When a 2nd finger lands, immediately cancel active build preview
      if (activePointers.size >= 2) {
        if (this.isDraggingTool) {
          this.cancelDragBuildPreview();
          this.emitTelemetryNow();
        }
        this.isPanningPointer = false;
        this.isRotatingPointer = false;
        this.camCtrl.resetTwoFingerGesture();
        return;
      }

      if (e.button === 2) {
        this.isRotatingPointer = true;
        return;
      }

      if (e.button === 0 && this.isDragPaintTool(this.activeTool)) {
        const cell = this.raycastGroundCell(e.clientX, e.clientY);
        if (cell) {
          this.isDraggingTool = true;
          this.dragStartCell = cell;
          this.dragCurrentCell = cell;
          this.updateDragPreviewVisual();
          this.emitTelemetryNow();
        }
        return;
      }

      if (e.button === 0 || e.button === 1) {
        this.isPanningPointer = true;
        this.camCtrl.velX = 0;
        this.camCtrl.velZ = 0;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (this.mode !== 'playing') return;

      const now = performance.now();
      const moveDt = Math.max(0.008, Math.min(0.05, (now - this.lastPointerMoveTime) / 1000));
      this.lastPointerMoveTime = now;

      const tracked = activePointers.get(e.pointerId);
      if (tracked) {
        tracked.clientX = e.clientX;
        tracked.clientY = e.clientY;
      }

      // 2-finger pinch zoom & twist (> 8° deadzone) centered on midpoint
      if (activePointers.size >= 2) {
        const iter = activePointers.values();
        const p1 = iter.next().value as TrackedPointer;
        const p2 = iter.next().value as TrackedPointer;
        const g = computePinchAndTwist(
          { x: p1.prevX, y: p1.prevY },
          { x: p2.prevX, y: p2.prevY },
          { x: p1.clientX, y: p1.clientY },
          { x: p2.clientX, y: p2.clientY },
        );

        let focusDx = 0;
        let focusDz = 0;
        if (
          this.raycastGroundPoint(g.midPrev.x, g.midPrev.y, _hitA) &&
          this.raycastGroundPoint(g.midCur.x, g.midCur.y, _hitB) &&
          _hitA.distanceTo(_hitB) < 12
        ) {
          focusDx = _hitA.x - _hitB.x;
          focusDz = _hitA.z - _hitB.z;
        }

        this.camCtrl.applyTwoFingerGesture(g.pinchRatio, g.angleDeltaRad, focusDx, focusDz);
        this.camCtrl.syncCamera(this.camera);

        p1.prevX = p1.clientX;
        p1.prevY = p1.clientY;
        p2.prevX = p2.clientX;
        p2.prevY = p2.clientY;
        return;
      }

      if (tracked && this.isRotatingPointer) {
        const dx = tracked.clientX - tracked.prevX;
        this.camCtrl.yawRad -= dx * 0.0065;
        this.camCtrl.syncCamera(this.camera);
        tracked.prevX = tracked.clientX;
        tracked.prevY = tracked.clientY;
        return;
      }

      if (tracked && this.isPanningPointer) {
        if (
          this.raycastGroundPoint(tracked.prevX, tracked.prevY, _hitA) &&
          this.raycastGroundPoint(tracked.clientX, tracked.clientY, _hitB) &&
          _hitA.distanceTo(_hitB) < 20
        ) {
          this.camCtrl.applyGroundPan(_hitA.x, _hitA.z, _hitB.x, _hitB.z, moveDt);
          this.camCtrl.syncCamera(this.camera);
        }
        tracked.prevX = tracked.clientX;
        tracked.prevY = tracked.clientY;
      }

      const cell = this.raycastGroundCell(e.clientX, e.clientY);
      if (cell) {
        if (this.isFacilityTool(this.activeTool)) {
          const spec = FACILITY_CATALOG[this.activeTool];
          const canPlace =
            this.sim.grid.canPlaceBuildingFootprint(cell.x, cell.y, spec.width, spec.depth) &&
            (!spec.requiresRoad || this.sim.grid.hasFootprintRoadAccess(cell.x, cell.y, spec.width, spec.depth));
          this.hoverRing.visible = false;
          this.dragPreviewMesh.visible = true;
          this.dragPreviewMesh.scale.set(spec.width, 1, spec.depth);
          this.dragPreviewMesh.position.set(cell.x + spec.width * 0.5, 0.08, cell.y + spec.depth * 0.5);
          this.dragPreviewMaterial.color.setHex(canPlace ? 0x22c55e : 0xef4444);
        } else {
          this.hoverRing.visible = !this.isDraggingTool;
          this.hoverRing.position.set(cell.x + 0.5, 0.055, cell.y + 0.5);
          if (this.isDraggingTool) {
            this.dragCurrentCell = cell;
            this.updateDragPreviewVisual();
            this.emitTelemetryNow();
          }
        }
      } else {
        this.hoverRing.visible = false;
        if (this.isFacilityTool(this.activeTool)) {
          this.dragPreviewMesh.visible = false;
        }
      }

      if (tracked) {
        tracked.prevX = tracked.clientX;
        tracked.prevY = tracked.clientY;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const tracked = activePointers.get(e.pointerId);
      activePointers.delete(e.pointerId);
      try {
        if (dom.hasPointerCapture(e.pointerId)) {
          dom.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }

      if (this.mode !== 'playing') return;

      if (activePointers.size === 1) {
        // Remaining finger after 2-finger gesture shouldn't trigger tap or snap
        const rem = activePointers.values().next().value as TrackedPointer;
        rem.prevX = rem.clientX;
        rem.prevY = rem.clientY;
        rem.downTime = 0;
        this.isPanningPointer = false;
        this.isRotatingPointer = false;
        return;
      }

      if (activePointers.size === 0) {
        this.isPanningPointer = false;
        this.isRotatingPointer = false;
      }

      if (this.isDraggingTool && this.dragStartCell && this.dragCurrentCell) {
        const x0 = this.dragStartCell.x;
        const y0 = this.dragStartCell.y;
        const x1 = this.dragCurrentCell.x;
        const y1 = this.dragCurrentCell.y;

        this.cancelDragBuildPreview();

        this.commitDragTool(x0, y0, x1, y1);
        this.sim.processCommandQueue();
        this.sim.flushEndOfFrame();
        this.emitTelemetryNow();
        this.renderNow();
        return;
      }

      if (!tracked || tracked.button !== 0 || tracked.downTime === 0) return;

      const moveDist = Math.hypot(e.clientX - tracked.downX, e.clientY - tracked.downY);
      const elapsedSec = (performance.now() - tracked.downTime) / 1000;
      // Spec 05 §1: Tap (< 10dp, < 0.3s) selects or places
      if (moveDist >= 10 || elapsedSec >= 0.3) return;

      const cell = this.raycastGroundCell(e.clientX, e.clientY);
      if (!cell) return;
      this.handleSingleCellClick(cell.x, cell.y);
    };

    const onWheel = (e: WheelEvent) => {
      if (this.mode !== 'playing') return;
      e.preventDefault();
      this.camCtrl.applyWheelZoom(e.deltaY);
      this.camCtrl.syncCamera(this.camera);
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (this.mode !== 'playing') return;
      this.keysHeld.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keysHeld.delete(e.code);
    };

    const onBlur = () => {
      this.keysHeld.clear();
      activePointers.clear();
      this.isPanningPointer = false;
      this.isRotatingPointer = false;
      if (this.isDraggingTool) {
        this.cancelDragBuildPreview();
      }
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', onContextMenu);
    dom.addEventListener('webglcontextlost', onContextLost);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    this.cleanupListeners = () => {
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContextMenu);
      dom.removeEventListener('webglcontextlost', onContextLost);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }

  private cleanupListeners: () => void = () => {};

  private isFacilityTool(tool: BuildTool): tool is FacilityType {
    return tool in FACILITY_CATALOG;
  }

  private raycastGroundPoint(clientX: number, clientY: number, out: THREE.Vector3): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    _pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_pointerNdc, this.camera);
    return _raycaster.ray.intersectPlane(_groundPlane, out) !== null;
  }

  private raycastGroundCell(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.raycastGroundPoint(clientX, clientY, _hitPoint)) return null;
    const gx = Math.floor(_hitPoint.x);
    const gy = Math.floor(_hitPoint.z);
    if (!this.sim.grid.inBounds(gx, gy)) return null;
    return { x: gx, y: gy };
  }

  private commitDragTool(x0: number, y0: number, x1: number, y1: number): void {
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);
    const tiles = (maxX - minX + 1) * (maxY - minY + 1);

    if (this.activeTool === 'zoneR') {
      this.sim.enqueueCommand(new PaintZoneCommand(x0, y0, x1, y1, 'R'));
      this.onSoundCue?.('place');
    } else if (this.activeTool === 'zoneC') {
      this.sim.enqueueCommand(new PaintZoneCommand(x0, y0, x1, y1, 'C'));
      this.onSoundCue?.('place');
    } else if (this.activeTool === 'zoneI') {
      this.sim.enqueueCommand(new PaintZoneCommand(x0, y0, x1, y1, 'I'));
      this.onSoundCue?.('place');
    } else if (this.activeTool === 'road') {
      this.sim.enqueueCommand(new PlaceRoadCommand(x0, y0, x1, y1));
      this.onSoundCue?.('place');
    } else if (this.activeTool === 'bulldoze') {
      if (tiles > 10 && this.onBulkBulldozeRequest) {
        this.onBulkBulldozeRequest({
          x0: minX,
          y0: minY,
          x1: maxX,
          y1: maxY,
          tiles,
          cost: tiles * BALANCE.commands.bulldozeCost,
        });
        return;
      }
      this.sim.enqueueCommand(new BulldozeBuildingCommand(x0, y0, x1, y1));
      this.selectedBuildingId = null;
      this.onSoundCue?.('bulldoze');
    }
  }

  confirmBulkBulldoze(x0: number, y0: number, x1: number, y1: number): void {
    this.sim.enqueueCommand(new BulldozeBuildingCommand(x0, y0, x1, y1));
    this.sim.processCommandQueue();
    this.sim.flushEndOfFrame();
    this.selectedBuildingId = null;
    this.onSoundCue?.('bulldoze');
    this.emitTelemetryNow();
    this.renderNow();
  }

  bulldozeSingleTile(x: number, y: number): void {
    this.sim.enqueueCommand(new BulldozeBuildingCommand(x, y, x, y));
    this.sim.processCommandQueue();
    this.sim.flushEndOfFrame();
    this.selectedBuildingId = null;
    this.onSoundCue?.('bulldoze');
    this.emitTelemetryNow();
    this.renderNow();
  }

  private handleSingleCellClick(x: number, y: number): void {
    const existing = this.sim.grid.getBuildingAt(x, y);

    if (this.activeTool === 'inspect') {
      this.selectedBuildingId = existing ? existing.id : null;
      this.onSoundCue?.('click');
      this.emitTelemetryNow();
      return;
    }

    if (this.activeTool === 'powerLine') {
      this.sim.enqueueCommand(new PlacePowerLineCommand(x, y));
      this.sim.processCommandQueue();
      this.sim.flushEndOfFrame();
      this.onSoundCue?.('place');
      this.emitTelemetryNow();
      this.renderNow();
      return;
    }

    if (this.isFacilityTool(this.activeTool)) {
      this.sim.enqueueCommand(new PlaceFacilityCommand(x, y, this.activeTool));
      this.sim.processCommandQueue();
      this.sim.flushEndOfFrame();
      this.onSoundCue?.('place');
      this.emitTelemetryNow();
      this.renderNow();
    }
  }

  setMode(mode: 'title' | 'playing' | 'paused'): void {
    const prev = this.mode;
    this.mode = mode;
    if (mode !== 'playing') {
      this.keysHeld.clear();
      this.hoverRing.visible = false;
      this.cancelDragBuildPreview();
      this.isPanningPointer = false;
      this.isRotatingPointer = false;
    }
    if (prev === 'title' && mode === 'playing') {
      this.camCtrl.reset();
      this.camCtrl.targetZ = 0.42;
      this.camCtrl.syncCamera(this.camera);
    }
  }

  setAutoDayNight(enabled: boolean): void {
    this.autoDayNight = enabled;
  }

  setNightAmount(val: number): void {
    this.nightAmount = THREE.MathUtils.clamp(val, 0, 1);
    this.applyDayNightLighting();
    this.renderNow();
  }

  setGraphicsSettings(quality: GraphicsQuality, fpsCap: 30 | 60): void {
    this.qualityPreset = quality;
    this.fpsCap = fpsCap;
    const baseDpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    if (quality === 'low') {
      this.renderer.setPixelRatio(Math.max(0.65, baseDpr * 0.7));
      this.maxCarsOverride = 50;
      this.fog.density = 0.0068;
    } else if (quality === 'medium') {
      this.renderer.setPixelRatio(Math.max(0.75, baseDpr * 0.85));
      this.maxCarsOverride = 100;
      this.fog.density = 0.0052;
    } else {
      this.renderer.setPixelRatio(baseDpr * 1.0);
      this.maxCarsOverride = TRAFFIC_POOL_SIZE;
      this.fog.density = 0.0044;
    }
    this.handleResize();
    this.renderNow();
  }

  focusOn(x: number, z: number, targetZoomZ = 0.28): void {
    this.camCtrl.focusOn(x, z, targetZoomZ);
  }

  getSelectedBuilding() {
    if (this.selectedBuildingId === null) return null;
    return this.sim.grid.buildingsById.get(this.selectedBuildingId) ?? null;
  }

  clearSelection(): void {
    this.selectedBuildingId = null;
    this.emitTelemetryNow();
  }

  takeLoan(): boolean {
    const ok = this.sim.takeLoan();
    if (ok) {
      this.sim.flushEndOfFrame();
      this.onSoundCue?.('place');
      this.emitTelemetryNow();
    } else {
      this.onSoundCue?.('error');
    }
    return ok;
  }

  getAssetTriangleReport() {
    return getAssetTriangleReport({
      ...this.facilityBank.facilities,
      fireTruck: this.facilityBank.fireTruck,
      constructionRig: this.facilityBank.constructionRig,
    });
  }

  setTool(tool: BuildTool): void {
    this.activeTool = tool;
    if (!this.isFacilityTool(tool)) {
      this.dragPreviewMesh.visible = false;
    }
    const autoShowZones =
      tool === 'zoneR' || tool === 'zoneC' || tool === 'zoneI' || tool === 'road' || tool === 'bulldoze';
    this.zoneMesh.visible = this.overlayMode === 'zones' || (this.overlayMode === 'none' && autoShowZones);
    this.renderNow();
  }

  setOverlayMode(mode: OverlayMode): void {
    this.overlayMode = mode;
    this.showZoneOverlay = mode === 'zones';
    this.updateCityDataTexture();
    this.rebuildZoneOverlay();
    this.rebuildHeatmapOverlay();
    const autoShowZones =
      this.activeTool === 'zoneR' ||
      this.activeTool === 'zoneC' ||
      this.activeTool === 'zoneI' ||
      this.activeTool === 'road' ||
      this.activeTool === 'bulldoze';
    this.zoneMesh.visible = mode === 'zones' || (mode === 'none' && autoShowZones);
    this.renderNow();
  }

  setZoneOverlayVisible(visible: boolean): void {
    this.setOverlayMode(visible ? 'zones' : 'none');
  }

  setServiceBudget(pct: number): void {
    this.sim.setServiceBudget(pct);
    this.sim.flushEndOfFrame();
    this.updateCityDataTexture();
    this.rebuildHeatmapOverlay();
    this.emitTelemetryNow();
    this.renderNow();
  }

  setTaxRate(zone: ZoneType, pct: number): void {
    this.sim.setTaxRate(zone, pct);
    this.sim.flushEndOfFrame();
    this.emitTelemetryNow();
    this.renderNow();
  }

  setSimSpeed(mult: number): void {
    this.sim.setSimSpeed(mult);
    this.emitTelemetryNow();
  }

  triggerFireIncident(): void {
    this.sim.runFireCheck({ forced: true });
    this.sim.flushEndOfFrame();
    this.updateActiveFireVisuals();
    this.emitTelemetryNow();
    this.renderNow();
  }

  setAutoGrowthEnabled(enabled: boolean): void {
    this.sim.autoGrowthEnabled = enabled;
  }

  triggerGrowthStep(): void {
    this.sim.runGrowthTick();
    this.sim.flushEndOfFrame();
    this.updateCityDataTexture();
    this.emitTelemetryNow();
    this.renderNow();
  }

  setZoomNormalized(z: number): void {
    this.camCtrl.targetZ = THREE.MathUtils.clamp(z, 0, 1);
  }

  resetCamera(): void {
    this.camCtrl.reset();
    this.camCtrl.syncCamera(this.camera);
    this.renderNow();
  }

  private rebuildStaticTreeAndLampMeshes(
    lampHeadMat: THREE.MeshBasicMaterial,
    lampGlowMat: THREE.MeshBasicMaterial,
  ): void {
    for (const tm of this.treeMeshes) {
      this.scene.remove(tm);
      tm.geometry.dispose();
    }
    this.treeMeshes.length = 0;

    if (this.lampPoleMesh) {
      this.scene.remove(this.lampPoleMesh);
      this.lampPoleMesh.geometry.dispose();
      (this.lampPoleMesh.material as THREE.Material).dispose();
      this.lampPoleMesh = null;
    }
    if (this.lampHeadMesh) {
      this.scene.remove(this.lampHeadMesh);
      this.lampHeadMesh.geometry.dispose();
      this.lampHeadMesh = null;
    }
    if (this.lampDecalMesh) {
      this.scene.remove(this.lampDecalMesh);
      this.lampDecalMesh.geometry.dispose();
      this.lampDecalMesh = null;
    }

    const trees = this.sim.grid.trees;
    if (trees.length > 0) {
      const treeGeos = createTreeVariantGeometries();
      const treeMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.85,
        metalness: 0.02,
      });
      const buckets: Array<typeof trees> = [[], [], [], []];
      for (let i = 0; i < trees.length; i++) {
        buckets[Math.floor(Math.abs(trees[i].seed)) % 4].push(trees[i]);
      }
      for (let v = 0; v < 4; v++) {
        const list = buckets[v];
        if (list.length === 0) {
          treeGeos[v].dispose();
          continue;
        }
        const treeMesh = new THREE.InstancedMesh(treeGeos[v], treeMat, list.length);
        treeMesh.castShadow = !this.isSoftwareGl;
        treeMesh.receiveShadow = !this.isSoftwareGl;
        for (let i = 0; i < list.length; i++) {
          const t = list[i];
          _tmpMat4.makeRotationY(t.seed % 6.28);
          _tmpMat4.scale(_tmpVec3.set(t.scale, t.scale, t.scale));
          _tmpMat4.setPosition(t.x + 0.5, 0.015, t.y + 0.5);
          treeMesh.setMatrixAt(i, _tmpMat4);
          _tmpColor.setHex(t.tintHex);
          treeMesh.setColorAt(i, _tmpColor);
        }
        treeMesh.instanceMatrix.needsUpdate = true;
        if (treeMesh.instanceColor) treeMesh.instanceColor.needsUpdate = true;
        treeMesh.computeBoundingSphere();
        this.scene.add(treeMesh);
        this.treeMeshes.push(treeMesh);
      }
    }

    const lamps = this.sim.grid.streetLights;
    if (lamps.length > 0) {
      const poleGeo = createStreetLightPoleGeometry();
      const poleMat = new THREE.MeshStandardMaterial({
        color: '#334155',
        roughness: 0.45,
        metalness: 0.7,
      });
      const poleMesh = new THREE.InstancedMesh(poleGeo, poleMat, lamps.length);

      const headGeo = new THREE.BoxGeometry(0.09, 0.04, 0.06);
      const headMesh = new THREE.InstancedMesh(headGeo, lampHeadMat, lamps.length);

      const decalGeo = new THREE.PlaneGeometry(1.8, 1.8);
      decalGeo.rotateX(-Math.PI / 2);
      const decalMesh = new THREE.InstancedMesh(decalGeo, lampGlowMat, lamps.length);
      decalMesh.renderOrder = 3;

      for (let i = 0; i < lamps.length; i++) {
        const l = lamps[i];
        _tmpMat4.makeTranslation(l.x + 0.5, 0.02, l.y + 0.5);
        poleMesh.setMatrixAt(i, _tmpMat4);

        _tmpMat4.makeTranslation(l.x + 0.62, 0.67, l.y + 0.5);
        headMesh.setMatrixAt(i, _tmpMat4);

        _tmpMat4.makeTranslation(l.x + 0.58, 0.035, l.y + 0.5);
        decalMesh.setMatrixAt(i, _tmpMat4);
      }

      poleMesh.instanceMatrix.needsUpdate = true;
      headMesh.instanceMatrix.needsUpdate = true;
      decalMesh.instanceMatrix.needsUpdate = true;
      poleMesh.computeBoundingSphere();
      headMesh.computeBoundingSphere();
      decalMesh.computeBoundingSphere();
      this.scene.add(poleMesh, headMesh, decalMesh);
      this.lampPoleMesh = poleMesh;
      this.lampHeadMesh = headMesh;
      this.lampDecalMesh = decalMesh;
    }
  }

  reloadVisualsFromSim(): void {
    this.selectedBuildingId = null;
    this.cancelDragBuildPreview();
    this.rebuildDynamicTerrainTiles();
    this.rebuildStaticTreeAndLampMeshes(this.lampHeadMaterial, this.lampGlowMaterial);
    for (let i = 0; i < TOTAL_CHUNKS; i++) {
      this.rebuildChunk(i);
    }
    this.rebuildRoadsAndPowerLines();
    this.rebuildZoneOverlay();
    this.rebuildFacilityMeshes();
    this.updateCityDataTexture();
    this.rebuildHeatmapOverlay();
    this.updateActiveFireVisuals();
    this.updateVehicles(0.01, this.camCtrl.z);
    this.emitTelemetryNow();
    this.renderNow();
  }

  undoLastCommand(): boolean {
    const undone = this.sim.tryUndo();
    if (undone) {
      this.sim.flushEndOfFrame();
      this.updateCityDataTexture();
      this.emitTelemetryNow();
      this.renderNow();
    }
    return undone;
  }

  private renderNow(): void {
    if (this.disposed) return;
    this.updateVisibleBatches();
    this.renderer.render(this.scene, this.camera);
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed) return;
      const now = performance.now();
      if (!this.isSoftwareGl && this.fpsCap === 30) {
        if (now - this.lastRenderAttemptTime < 31) {
          this.frameId = requestAnimationFrame(tick);
          return;
        }
      }
      this.lastRenderAttemptTime = now;
      const rawDt = Math.max(0, (now - this.lastTime) / 1000);
      const dt = Math.min(rawDt, 0.05);
      this.lastTime = now;

      this.updateFrame(dt, rawDt, now);
      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.afterDraw(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private updateFrame(dt: number, rawDt: number, now: number): void {
    if (this.mode === 'playing') {
      this.sim.stepFrame(rawDt);
    } else {
      this.sim.processCommandQueue();
      this.sim.pruneExpiredUndo();
    }
    this.sim.flushEndOfFrame();

    if (this.mode === 'title') {
      this.tourAngle += dt * 0.14;
      const radius = 38;
      const cx = 64 + Math.cos(this.tourAngle) * radius;
      const cz = 64 + Math.sin(this.tourAngle) * radius;
      this.camera.position.set(cx, 24 + Math.sin(this.tourAngle * 0.7) * 4, cz);
      this.camera.lookAt(64, 3.0, 62);
    } else {
      if (this.mode === 'playing' && this.keysHeld.size > 0) {
        const panSpeed = 24 * dt;
        const forward = _tmpVec3.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        forward.y = 0;
        if (forward.lengthSq() > 0.001) forward.normalize();
        const rightX = -forward.z;
        const rightZ = forward.x;

        let dx = 0;
        let dz = 0;
        if (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp')) {
          dx += forward.x * panSpeed;
          dz += forward.z * panSpeed;
        }
        if (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown')) {
          dx -= forward.x * panSpeed;
          dz -= forward.z * panSpeed;
        }
        if (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight')) {
          dx += rightX * panSpeed;
          dz += rightZ * panSpeed;
        }
        if (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft')) {
          dx -= rightX * panSpeed;
          dz -= rightZ * panSpeed;
        }
        if (dx !== 0 || dz !== 0) {
          this.camCtrl.applyKeyboardPan(dx, dz);
        }
      }

      this.camCtrl.update(dt, this.isPanningPointer, this.camera);
    }

    if (this.cityDataDirty && this.overlayMode !== 'none' && this.overlayMode !== 'zones') {
      this.updateCityDataTexture();
    }

    const z = this.camCtrl.z;

    if (this.mode !== 'paused') {
      this.simTime += dt;
      if (this.autoDayNight && this.mode === 'playing' && this.sim.simSpeedMultiplier > 0) {
        const cycleSec = Math.max(30, BALANCE.time.dayNightCycleSec);
        this.dayCyclePhase = (this.dayCyclePhase + (dt * this.sim.simSpeedMultiplier) / cycleSec) % 1;
        // Smooth daylight curve (long bright day, gentle twilight & night)
        const wave = 0.5 - 0.5 * Math.cos(this.dayCyclePhase * Math.PI * 2);
        this.nightAmount = THREE.MathUtils.clamp(Math.pow(wave, 1.35) * 0.92, 0.02, 0.95);
        this.applyDayNightLighting();
      }
      this.waterShader.uniforms.uTime.value = this.simTime;
      this.roadTrafficUniforms.uTrafficScrollTime.value =
        (this.simTime * (0.55 + this.sim.avgTrafficLoad * 0.002)) % 100;
      this.roadTrafficUniforms.uFarTrafficMix.value = THREE.MathUtils.smoothstep(z, 0.62, 0.68);
      this.updateVehicles(dt, z);
      this.updateWindRotors();
      this.updateActiveFireVisuals();
    }

    const shadowState = updateShadowMode(z, this.realShadowActive);
    this.realShadowActive = shadowState.realShadowActive;
    this.shadowMode = shadowState.mode;
    this.blobBlend = this.qualityPreset === 'low' ? 1 : shadowState.blobBlend;

    this.dirLight.castShadow = !this.isSoftwareGl && this.qualityPreset !== 'low' && this.realShadowActive;
    this.blobShadowMaterial.opacity = this.blobBlend * 0.72;

    const { visibleChunks, lodCounts } = this.updateVisibleBatches();

    this.fpsAccumTime += dt;
    this.fpsFrameCount++;
    if (this.fpsAccumTime >= 0.4) {
      this.currentFps = Math.round(this.fpsFrameCount / this.fpsAccumTime);
      this.fpsAccumTime = 0;
      this.fpsFrameCount = 0;
    }

    if (now - this.lastTelemetryTime > 140) {
      this.lastTelemetryTime = now;
      this.publishTelemetry(z, visibleChunks, lodCounts);
    }
  }

  private updateVehicles(dt: number, zoomZ: number): void {
    if (zoomZ > 0.65) {
      this.vehicleMesh.visible = false;
      this.vehicleMesh.count = 0;
      return;
    }
    this.vehicleMesh.visible = true;

    const centerX = this.mode === 'title' ? 64 : this.camCtrl.pivotX;
    const centerZ = this.mode === 'title' ? 62 : this.camCtrl.pivotZ;
    const dist = Math.hypot(
      this.camera.position.x - centerX,
      this.camera.position.y - 1.0,
      this.camera.position.z - centerZ,
    );
    const viewHalfSpan = Math.max(14, dist * 0.74);

    this.trafficPool.step(this.sim.grid, dt, centerX, centerZ, viewHalfSpan, this.maxCarsOverride);

    let vi = 0;
    const slots = this.trafficPool.slots;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s.active) continue;
      _tmpMat4.makeRotationY(s.yaw);
      _tmpMat4.setPosition(s.worldX, 0.026, s.worldZ);
      this.vehicleMesh.setMatrixAt(vi, _tmpMat4);
      _tmpColor.setHex(s.tintHex);
      this.vehicleMesh.setColorAt(vi, _tmpColor);
      vi++;
    }
    this.vehicleMesh.count = vi;
    if (vi > 0) {
      this.vehicleMesh.instanceMatrix.needsUpdate = true;
      if (this.vehicleMesh.instanceColor) this.vehicleMesh.instanceColor.needsUpdate = true;
    }
  }

  private updateWindRotors(): void {
    const len = this.windRotorCoords.length;
    if (len === 0) {
      this.windRotorMesh.count = 0;
      return;
    }
    for (let i = 0; i < len; i++) {
      const r = this.windRotorCoords[i];
      _tmpMat4.makeRotationZ(this.simTime * 2.5 + r.seed);
      _tmpMat4.setPosition(r.x + 0.5, 2.535, r.y + 0.67);
      this.windRotorMesh.setMatrixAt(i, _tmpMat4);
    }
    this.windRotorMesh.count = len;
    this.windRotorMesh.instanceMatrix.needsUpdate = true;
  }

  private updateActiveFireVisuals(): void {
    let smokeIdx = 0;
    let truckIdx = 0;

    for (const fire of this.sim.activeFires.values()) {
      const cx = fire.x + fire.width * 0.5;
      const cz = fire.y + fire.depth * 0.5;

      for (let p = 0; p < 5 && smokeIdx < 160; p++) {
        const phase = (this.simTime * 0.85 + p * 0.2) % 1;
        const py = fire.height * 0.65 + phase * 1.9;
        const scale = 0.6 + phase * 1.1;
        const wobbleX = Math.sin(this.simTime * 3 + p * 1.7) * 0.16;
        const wobbleZ = Math.cos(this.simTime * 2.5 + p * 2.1) * 0.16;

        _tmpMat4.makeScale(scale, scale, scale);
        _tmpMat4.setPosition(cx + wobbleX, py, cz + wobbleZ);
        this.fireSmokeMesh.setMatrixAt(smokeIdx, _tmpMat4);
        _tmpColor.setHex(phase < 0.35 ? 0xf97316 : 0x4b5563);
        this.fireSmokeMesh.setColorAt(smokeIdx, _tmpColor);
        smokeIdx++;
      }

      if (fire.hasFireDispatch && fire.truckPath.length > 0 && truckIdx < FIRE_TRUCK_POOL_SIZE) {
        const path = fire.truckPath;
        const fIdx = Math.min(path.length - 1, fire.truckProgress * Math.max(0, path.length - 1));
        const i0 = Math.floor(fIdx);
        const i1 = Math.min(path.length - 1, i0 + 1);
        const frac = fIdx - i0;
        const tx = path[i0].x + (path[i1].x - path[i0].x) * frac + 0.5;
        const tz = path[i0].y + (path[i1].y - path[i0].y) * frac + 0.5;
        const angle = Math.atan2(-(path[i1].y - path[i0].y), path[i1].x - path[i0].x);
        _tmpMat4.makeRotationY(angle);
        _tmpMat4.setPosition(tx, 0.03, tz);
        this.fireTruckMesh.setMatrixAt(truckIdx++, _tmpMat4);
      }
    }

    this.fireSmokeMesh.count = smokeIdx;
    if (smokeIdx > 0) {
      this.fireSmokeMesh.instanceMatrix.needsUpdate = true;
      if (this.fireSmokeMesh.instanceColor) this.fireSmokeMesh.instanceColor.needsUpdate = true;
    }

    this.fireTruckMesh.count = truckIdx;
    if (truckIdx > 0) {
      this.fireTruckMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private emitTelemetryNow(): void {
    const z = this.camCtrl.z;
    const { visibleChunks, lodCounts } = this.updateVisibleBatches();
    this.publishTelemetry(z, visibleChunks, lodCounts);
  }

  private publishTelemetry(
    z: number,
    visibleChunks: number,
    lodCounts: [number, number, number],
  ): void {
    let selectedInfo: string | null = null;
    if (this.selectedBuildingId !== null) {
      const b = this.sim.grid.buildingsById.get(this.selectedBuildingId);
      if (b) {
        const title = b.facilityType
          ? FACILITY_CATALOG[b.facilityType].label
          : `${b.zone === 'R' ? 'ที่อยู่อาศัย' : b.zone === 'C' ? 'พาณิชย์' : 'อุตสาหกรรม'} ระดับ ${b.level}`;
        const key = coordToKey(b.x, b.y);
        const lv = this.sim.grid.landValue[key];
        const pol = this.sim.grid.pollution[key];
        const crime = this.sim.grid.crime[key];
        const traf = this.sim.grid.traffic[key];
        const statusTag = b.onFire
          ? 'ไฟไหม้!'
          : b.state === BuildingState.Ruined
            ? 'ซากปรักหักพัง'
            : b.state === BuildingState.Abandoned
              ? 'ร้าง'
              : b.state === BuildingState.Constructing
                ? `กำลังสร้าง ${Math.ceil(b.stateTimer ?? b.constructRemainingSec ?? 0)} วิ`
                : `${b.hasPower ? 'ไฟปกติ' : 'ไฟดับ'} · ${b.hasWater ? 'น้ำปกติ' : 'ขาดน้ำ'}`;
        selectedInfo = `${title} ${b.width}×${b.depth} (${b.x},${b.y}) · ${statusTag} · ที่ดิน ${lv} / มลพิษ ${pol} / อาชญากรรม ${crime} / จราจร ${traf}`;
      }
    }

    let constructingCount = 0;
    let abandonedCount = 0;
    let ruinedCount = 0;
    const list = this.sim.grid.buildingList;
    for (let i = 0; i < list.length; i++) {
      const st = list[i].state;
      if (st === BuildingState.Constructing) constructingCount++;
      else if (st === BuildingState.Abandoned) abandonedCount++;
      else if (st === BuildingState.Ruined) ruinedCount++;
    }

    this.onTelemetry({
      cityName: this.sim.cityName,
      buildingCount: this.sim.grid.buildingsById.size,
      visibleChunks,
      totalChunks: TOTAL_CHUNKS,
      shadowMode: this.shadowMode,
      realShadowPassActive: this.realShadowActive,
      zoomZ: z,
      lodCounts,
      drawCalls: this.renderer.info.render.calls,
      fps: this.currentFps,
      funds: this.sim.funds,
      demand: { ...this.sim.demand },
      powerSupplyMW: this.sim.powerSummary.totalSupplyMW,
      powerDemandMW: this.sim.powerSummary.totalDemandMW,
      blackoutCount: this.sim.powerSummary.blackoutCount,
      waterSupply: this.sim.waterSummary.waterSupply,
      waterUsed: this.sim.waterSummary.waterUsed,
      sewageProduced: this.sim.waterSummary.sewageProduced,
      sewageCapacity: this.sim.waterSummary.treatmentCapacity,
      sewageOverflow: this.sim.waterSummary.sewageOverflow,
      activeFireCount: this.sim.activeFires.size,
      serviceBudgetPct: this.sim.serviceBudgetPct,
      effectiveServiceBudgetPct: this.sim.getEffectiveServiceBudgetPct(),
      servicePenaltyActive: this.sim.isServicePenaltyActive(),
      population: this.sim.stats.totalPopulation,
      availableWorkers: Math.round(this.sim.stats.availableWorkers),
      totalJobs: this.sim.stats.totalJobs,
      unemploymentRate: this.sim.stats.unemploymentRate,
      goodsProduced: Math.round(this.sim.stats.goodsProduced),
      goodsDemanded: Math.round(this.sim.stats.goodsDemanded),
      retailFulfillment: this.sim.stats.retailFulfillment,
      happiness: this.sim.stats.happiness,
      taxes: { ...this.sim.taxes },
      taxIncome: this.sim.stats.taxIncome,
      upkeepCost: this.sim.stats.upkeepCost,
      loanPayment: this.sim.stats.loanPayment,
      loanRemainingMonths: this.sim.loanRemainingMonths,
      negativeFundsMonths: this.sim.negativeFundsMonths,
      netIncome: this.sim.stats.netIncome,
      avgTrafficLoad: this.sim.avgTrafficLoad,
      simSpeedMultiplier: this.sim.simSpeedMultiplier,
      constructingCount,
      abandonedCount,
      ruinedCount,
      roadCount: this.roadMesh.count,
      zoneCount: this.zoneMesh.count,
      undoCount: this.sim.undoAvailableCount,
      nightAmount: this.nightAmount,
      selectedBuildingId: this.selectedBuildingId,
      selectedInfo,
      dragPreview: this.dragPreviewInfo,
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.cleanupListeners();
    this.unsubChunkDirty();
    this.unsubRoadDirty();
    this.unsubZoneDirty();
    this.unsubStatsUpdated();
    this.unsubCommandRejected();
    this.cityDataTex.dispose();
    this.groundMaterial.dispose();
    this.textures.dispose();
    this.facilityBank.dispose();
    this.facilityMaterial.dispose();
    this.fireSmokeMaterial.dispose();
    this.heatmapMaterial.dispose();
    this.buildingShader.material.dispose();
    this.waterShader.material.dispose();
    this.roadMaterial.dispose();
    this.zoneMaterial.dispose();
    this.dragPreviewMaterial.dispose();
    this.blobShadowMaterial.dispose();
    this.lampHeadMaterial.dispose();
    this.lampGlowMaterial.dispose();

    for (const lods of this.fullGeometryBank.values()) {
      lods.forEach((g) => g.dispose());
    }
    for (const meshes of this.modelMeshes.values()) {
      meshes.forEach((m) => m.geometry.dispose());
    }
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

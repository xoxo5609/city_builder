import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SoundEffectsManager } from './audio/soundEffects';
import { GameHud } from './components/GameHud';
import type {
  AlertKind,
  CityAlert,
  GameScreenMode,
  SelectedBuildingDetail,
  TutorialStepStatus,
  UserSettingsState,
} from './components/hudTypes';
import type { AssetTriangleReportEntry } from './rendering/buildingGeometries';
import {
  BuildTool,
  BulkBulldozeRequest,
  CityRenderer,
  GraphicsQuality,
  OverlayMode,
  RenderTelemetry,
} from './rendering/CityRenderer';
import { BALANCE, loadBalanceFromUrl } from './simulation/balance';
import {
  BuildingState,
  GRID_SIZE,
  SimulationCore,
  TOTAL_CHUNKS,
  Zone,
  ZoneType,
  coordToKey,
} from './simulation/core';
import { getBuildingUpgradeBlockers } from './simulation/economyAndTraffic';
import { AtomicSaveManager } from './simulation/saveSystem';
import { FACILITY_CATALOG } from './simulation/utilitiesAndServices';

const SETTINGS_STORAGE_KEY = 'metrocore_settings_v1';
const TUTORIAL_SKIP_STORAGE_KEY = 'metrocore_tutorial_skipped_v1';
const CITY_NAME_STORAGE_KEY = 'metrocore_city_name_v1';
const ALERT_COOLDOWN_MS = 60_000;

const DEFAULT_SETTINGS: UserSettingsState = {
  graphicsQuality: 'medium',
  fpsCap: 60,
  soundEnabled: true,
  soundVolume: 0.6,
  autoDayNight: true,
};

function loadSavedSettings(): UserSettingsState {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<UserSettingsState>;
    const q: GraphicsQuality =
      parsed.graphicsQuality === 'low' || parsed.graphicsQuality === 'high'
        ? parsed.graphicsQuality
        : 'medium';
    const fpsCap: 30 | 60 = parsed.fpsCap === 30 ? 30 : 60;
    return {
      graphicsQuality: q,
      fpsCap,
      soundEnabled: parsed.soundEnabled !== false,
      soundVolume:
        typeof parsed.soundVolume === 'number'
          ? Math.max(0, Math.min(1, parsed.soundVolume))
          : 0.6,
      autoDayNight: parsed.autoDayNight !== false,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function loadTutorialSkipped(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_SKIP_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

const INITIAL_TELEMETRY: RenderTelemetry = {
  cityName: 'เมโทรคอร์',
  buildingCount: 500,
  visibleChunks: 0,
  totalChunks: TOTAL_CHUNKS,
  shadowMode: 'real',
  realShadowPassActive: true,
  zoomZ: 0.42,
  lodCounts: [0, 0, 0],
  drawCalls: 0,
  fps: 60,
  funds: BALANCE.start.money,
  demand: { R: 32, C: 28, I: 18 },
  powerSupplyMW: 640,
  powerDemandMW: 180,
  blackoutCount: 0,
  waterSupply: 2000,
  waterUsed: 900,
  sewageProduced: 720,
  sewageCapacity: 1800,
  sewageOverflow: 0,
  activeFireCount: 0,
  serviceBudgetPct: BALANCE.economy.defaultServiceBudgetPct,
  effectiveServiceBudgetPct: BALANCE.economy.defaultServiceBudgetPct,
  servicePenaltyActive: false,
  population: 2500,
  availableWorkers: 1375,
  totalJobs: 1500,
  unemploymentRate: 0,
  goodsProduced: 1200,
  goodsDemanded: 1100,
  retailFulfillment: 1,
  happiness: BALANCE.start.happiness,
  taxes: {
    R: BALANCE.start.tax,
    C: BALANCE.start.tax,
    I: BALANCE.start.tax,
  },
  taxIncome: 820,
  upkeepCost: 420,
  loanPayment: 0,
  loanRemainingMonths: 0,
  negativeFundsMonths: 0,
  netIncome: 400,
  avgTrafficLoad: 42,
  simSpeedMultiplier: 1,
  constructingCount: 0,
  abandonedCount: 0,
  ruinedCount: 0,
  roadCount: 0,
  zoneCount: 0,
  undoCount: 0,
  nightAmount: 0.15,
  selectedBuildingId: null,
  selectedInfo: null,
  dragPreview: null,
};

function getInitialMode(): GameScreenMode {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      return 'playing';
    }
  }
  return 'title';
}

function buildSelectedDetail(sim: SimulationCore, selectedId: number | null): SelectedBuildingDetail | null {
  if (selectedId === null) return null;
  const b = sim.grid.buildingsById.get(selectedId);
  if (!b) return null;

  const isFacility = Boolean(b.facilityType);
  const title = b.facilityType
    ? FACILITY_CATALOG[b.facilityType].label
    : `${b.zone === 'R' ? 'ที่อยู่อาศัย' : b.zone === 'C' ? 'พาณิชย์' : 'อุตสาหกรรม'} (โซน ${b.zone})`;

  const stateLabel = b.onFire
    ? 'กำลังเกิดไฟไหม้!'
    : b.state === BuildingState.Ruined
      ? 'ซากปรักหักพัง'
      : b.state === BuildingState.Abandoned
        ? 'ตึกร้าง'
        : b.state === BuildingState.Constructing
          ? `กำลังก่อสร้าง (${Math.ceil(b.stateTimer ?? b.constructRemainingSec ?? 0)} วิ)`
          : 'เปิดใช้งานปกติ';

  const key = coordToKey(b.x, b.y);
  return {
    id: b.id,
    title,
    isFacility,
    zone: b.zone,
    facilityType: b.facilityType,
    level: b.level,
    width: b.width,
    depth: b.depth,
    x: b.x,
    y: b.y,
    residents: b.residents,
    jobs: b.jobs,
    state: b.state,
    stateLabel,
    hasPower: b.hasPower,
    hasWater: b.hasWater,
    hasRoadAccess: b.hasRoadAccess,
    onFire: Boolean(b.onFire),
    landValue: sim.grid.landValue[key],
    pollution: sim.grid.pollution[key],
    crime: sim.grid.crime[key],
    traffic: sim.grid.traffic[key],
    upgradeBlockers: getBuildingUpgradeBlockers(sim.grid, b, sim.demand),
  };
}

function evaluateTutorialStatus(
  sim: SimulationCore,
  highWaterMarkStep: number,
): { status: TutorialStepStatus | null; nextStep: number } {
  const g = sim.grid;
  const roadCount = sim.stats.roadTileCount;

  let hasWindOnRoad = false;
  let hasPumpOnRoad = false;
  let houseCount = 0;
  let shopOrZoneC = false;
  let factoryOrZoneI = false;

  for (let i = 0; i < g.buildingList.length; i++) {
    const b = g.buildingList[i];
    if (b.facilityType === 'windTurbine' && b.hasRoadAccess) {
      hasWindOnRoad = true;
    } else if (b.facilityType === 'waterPump' && b.hasRoadAccess) {
      hasPumpOnRoad = true;
    } else if (!b.facilityType && b.state !== BuildingState.Ruined) {
      if (b.zone === 'R') houseCount++;
      else if (b.zone === 'C') shopOrZoneC = true;
      else if (b.zone === 'I') factoryOrZoneI = true;
    }
  }

  let hasZoneR = houseCount > 0;
  for (let i = 0; i < g.cellCount && (!hasZoneR || !shopOrZoneC || !factoryOrZoneI); i++) {
    const z = g.zones[i];
    if (z === Zone.Residential) hasZoneR = true;
    else if (z === Zone.Commercial) shopOrZoneC = true;
    else if (z === Zone.Industrial) factoryOrZoneI = true;
  }

  let step = highWaterMarkStep;
  if (step === 0 && roadCount >= 6) step = 1;
  if (step === 1 && hasWindOnRoad) step = 2;
  if (step === 2 && hasPumpOnRoad) step = 3;
  if (step === 3 && hasZoneR && houseCount >= 1) step = 4;
  if (step === 4 && shopOrZoneC && factoryOrZoneI) step = 5;

  if (step >= 5) {
    return { status: null, nextStep: 5 };
  }

  const steps: TutorialStepStatus[] = [
    {
      stepIndex: 0,
      totalSteps: 5,
      title: 'ขั้น 1/5: วางถนนอย่างน้อย 6 ช่อง',
      hint: 'เลือกเครื่องมือ "ถนน" แล้วลากบนพื้นหญ้าเพื่อสร้างเส้นทางหลัก',
      progressText: `${Math.min(roadCount, 6)} / 6 ช่อง`,
      completed: roadCount >= 6,
    },
    {
      stepIndex: 1,
      totalSteps: 5,
      title: 'ขั้น 2/5: วางกังหันลมติดถนน',
      hint: 'เปิดหมวด "ไฟฟ้า" แล้ววาง "กังหันลม" ข้างถนนที่สร้างไว้',
      progressText: hasWindOnRoad ? 'เชื่อมต่อถนนแล้ว' : 'รอวางกังหันลมติดถนน',
      completed: hasWindOnRoad,
    },
    {
      stepIndex: 2,
      totalSteps: 5,
      title: 'ขั้น 3/5: วางสถานีสูบน้ำติดถนน',
      hint: 'เปิดหมวด "น้ำ & บำบัด" แล้ววาง "สถานีสูบน้ำ" ติดถนน',
      progressText: hasPumpOnRoad ? 'เชื่อมต่อถนนแล้ว' : 'รอวางสถานีสูบน้ำติดถนน',
      completed: hasPumpOnRoad,
    },
    {
      stepIndex: 3,
      totalSteps: 5,
      title: 'ขั้น 4/5: ทาโซนบ้าน (R) แล้วรอบ้านเกิด',
      hint: 'เลือก "โซน R" ทาข้างถนนที่จ่ายไฟ/น้ำแล้ว รอไม่กี่วินาทีให้บ้านหลังแรกขึ้น',
      progressText: houseCount >= 1 ? 'มีบ้านแล้ว' : hasZoneR ? 'รอสร้างบ้าน...' : 'ยังไม่ทาโซน R',
      completed: houseCount >= 1,
    },
    {
      stepIndex: 4,
      totalSteps: 5,
      title: 'ขั้น 5/5: ทาโซนร้าน (C) และโรงงาน (I)',
      hint: 'เลือก "โซน C" และ "โซน I" ทาข้างถนนเพื่อสร้างงานและเศรษฐกิจเมือง',
      progressText: `${shopOrZoneC ? 'C✓' : 'C○'} · ${factoryOrZoneI ? 'I✓' : 'I○'}`,
      completed: shopOrZoneC && factoryOrZoneI,
    },
  ];

  return { status: steps[step], nextStep: step };
}

function scanConsolidatedAlerts(sim: SimulationCore): CityAlert[] {
  const alerts: CityAlert[] = [];
  const g = sim.grid;

  let blackoutCount = 0;
  let blackoutX = GRID_SIZE * 0.5;
  let blackoutY = GRID_SIZE * 0.5;

  let unwateredCount = 0;
  let waterX = GRID_SIZE * 0.5;
  let waterY = GRID_SIZE * 0.5;

  let abandonedCount = 0;
  let abandonedX = GRID_SIZE * 0.5;
  let abandonedY = GRID_SIZE * 0.5;

  for (let i = 0; i < g.buildingList.length; i++) {
    const b = g.buildingList[i];
    if (b.state === BuildingState.Abandoned) {
      if (abandonedCount === 0) {
        abandonedX = b.x + b.width * 0.5;
        abandonedY = b.y + b.depth * 0.5;
      }
      abandonedCount++;
    }
    if (b.facilityType || b.state !== BuildingState.Active) continue;
    if (!b.hasPower) {
      if (blackoutCount === 0) {
        blackoutX = b.x + b.width * 0.5;
        blackoutY = b.y + b.depth * 0.5;
      }
      blackoutCount++;
    }
    if (!b.hasWater) {
      if (unwateredCount === 0) {
        waterX = b.x + b.width * 0.5;
        waterY = b.y + b.depth * 0.5;
      }
      unwateredCount++;
    }
  }

  if (sim.activeFires.size > 0) {
    const firstFire = sim.activeFires.values().next().value;
    alerts.push({
      id: 'fire',
      title: `ไฟไหม้ (${sim.activeFires.size} จุด)`,
      detail: 'แตะเพื่อเลื่อนกล้องไปจุดเกิดเหตุ',
      count: sim.activeFires.size,
      severity: 'danger',
      focusX: firstFire ? firstFire.x + firstFire.width * 0.5 : 64,
      focusY: firstFire ? firstFire.y + firstFire.depth * 0.5 : 64,
    });
  }

  if (blackoutCount > 0) {
    alerts.push({
      id: 'blackout',
      title: `ไฟไม่พอ (${blackoutCount} อาคาร)`,
      detail: 'เพิ่มโรงไฟฟ้าหรือลากเสาไฟเชื่อมต่อ',
      count: blackoutCount,
      severity: 'warning',
      focusX: blackoutX,
      focusY: blackoutY,
    });
  }

  if (unwateredCount > 0) {
    alerts.push({
      id: 'water',
      title: `น้ำไม่พอ (${unwateredCount} อาคาร)`,
      detail: 'วางสถานีสูบน้ำติดถนนที่เชื่อมต่อถึงกัน',
      count: unwateredCount,
      severity: 'warning',
      focusX: waterX,
      focusY: waterY,
    });
  }

  if (sim.funds < 0) {
    alerts.push({
      id: 'negativeFunds',
      title: `เงินติดลบ ($${sim.funds.toLocaleString()})`,
      detail:
        sim.isServicePenaltyActive()
          ? 'บริการเหลือ 50% · เปิดงบประมาณเพื่อกู้เงินหรือปรับภาษี'
          : 'สร้างใหม่ถูกระงับชั่วคราว · กู้เงินหรือลดรายจ่าย',
      count: 1,
      severity: 'danger',
      focusX: 64,
      focusY: 60,
    });
  }

  if (abandonedCount > 0) {
    alerts.push({
      id: 'abandoned',
      title: `ตึกร้าง (${abandonedCount} อาคาร)`,
      detail: 'ตรวจสอบไฟ น้ำ ถนน และความต้องการโซน',
      count: abandonedCount,
      severity: 'warning',
      focusX: abandonedX,
      focusY: abandonedY,
    });
  }

  return alerts;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<CityRenderer | null>(null);
  const simRef = useRef<SimulationCore | null>(null);
  const saveManagerRef = useRef<AtomicSaveManager>(new AtomicSaveManager());
  const soundRef = useRef<SoundEffectsManager>(new SoundEffectsManager());
  const statusTimerRef = useRef<number>(0);

  // Spec 12 §3: 60s alert dedup & suppress map per AlertKind
  const alertSuppressUntilRef = useRef<Partial<Record<AlertKind, number>>>({});
  const lastAlertSoundAtRef = useRef<Partial<Record<AlertKind, number>>>({});

  const [mode, setMode] = useState<GameScreenMode>(getInitialMode);
  const modeRef = useRef<GameScreenMode>(mode);
  const [telemetry, setTelemetry] = useState<RenderTelemetry>(INITIAL_TELEMETRY);
  const [activeTool, setActiveTool] = useState<BuildTool>('inspect');
  const [overlayMode, setOverlayMode] = useState<OverlayMode>('none');
  const [nightAmount, setNightAmount] = useState<number>(0.15);
  const [autoGrowth, setAutoGrowth] = useState<boolean>(true);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [undoCount, setUndoCount] = useState<number>(0);
  const [hasSave, setHasSave] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  const [settings, setSettings] = useState<UserSettingsState>(loadSavedSettings);
  const [alerts, setAlerts] = useState<CityAlert[]>([]);
  const [tutorialSkipped, setTutorialSkipped] = useState<boolean>(loadTutorialSkipped);
  const [tutorialStep, setTutorialStep] = useState<number>(0);
  const tutorialStepRef = useRef<number>(0);
  const [tutorialStatus, setTutorialStatus] = useState<TutorialStepStatus | null>(null);
  const [selectedBuilding, setSelectedBuilding] = useState<SelectedBuildingDetail | null>(null);
  const [bulkBulldozeReq, setBulkBulldozeReq] = useState<BulkBulldozeRequest | null>(null);
  const [assetReport, setAssetReport] = useState<AssetTriangleReportEntry[] | null>(null);

  // Sync audio manager with settings
  useEffect(() => {
    soundRef.current.enabled = settings.soundEnabled;
    soundRef.current.volume = settings.soundVolume;
    rendererRef.current?.setGraphicsSettings(settings.graphicsQuality, settings.fpsCap);
    rendererRef.current?.setAutoDayNight(settings.autoDayNight);
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }, [settings]);

  const flashSaveStatus = useCallback((msg: string) => {
    setSaveStatus(msg);
    clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setSaveStatus(null);
    }, 3500);
  }, []);

  const refreshAlertsAndTutorial = useCallback((sim: SimulationCore) => {
    const now = Date.now();
    const rawAlerts = scanConsolidatedAlerts(sim);
    const visible: CityAlert[] = [];

    for (const a of rawAlerts) {
      const suppressUntil = alertSuppressUntilRef.current[a.id] ?? 0;
      if (now < suppressUntil) continue;
      visible.push(a);
      const lastSound = lastAlertSoundAtRef.current[a.id] ?? 0;
      if (modeRef.current === 'playing' && now - lastSound >= ALERT_COOLDOWN_MS) {
        lastAlertSoundAtRef.current[a.id] = now;
        soundRef.current.play('alert');
      }
    }
    setAlerts(visible);

    const tut = evaluateTutorialStatus(sim, tutorialStepRef.current);
    if (tut.nextStep !== tutorialStepRef.current) {
      tutorialStepRef.current = tut.nextStep;
      setTutorialStep(tut.nextStep);
    }
    setTutorialStatus(tut.status);
  }, []);

  const triggerSave = useCallback(
    async (label = 'บันทึกแล้ว') => {
      const sim = simRef.current;
      if (!sim) return;
      try {
        try {
          localStorage.setItem(CITY_NAME_STORAGE_KEY, sim.cityName);
        } catch {
          // ignore
        }
        const res = await saveManagerRef.current.saveAtomic(sim);
        if (res.ok) {
          setHasSave(true);
          const kb = Math.max(1, Math.round(res.byteLength / 1024));
          flashSaveStatus(`${label} (${kb} KB)`);
        }
      } catch {
        flashSaveStatus('บันทึกไม่สำเร็จ');
      }
    },
    [flashSaveStatus],
  );

  const handleLoadSave = useCallback(async () => {
    const sim = simRef.current;
    const renderer = rendererRef.current;
    if (!sim || !renderer) return;
    const res = await saveManagerRef.current.loadSafe(sim);
    if (res.ok) {
      try {
        const savedName = localStorage.getItem(CITY_NAME_STORAGE_KEY);
        if (savedName) sim.cityName = savedName;
      } catch {
        // ignore
      }
      renderer.reloadVisualsFromSim();
      setUndoCount(sim.undoAvailableCount);
      setHasSave(true);
      refreshAlertsAndTutorial(sim);
      flashSaveStatus(res.source === 'bak' ? 'กู้คืนจากไฟล์สำรอง' : 'โหลดเมืองสำเร็จ');
    } else {
      flashSaveStatus('ไม่พบไฟล์เซฟ');
    }
  }, [flashSaveStatus, refreshAlertsAndTutorial]);

  const handleNewCity = useCallback(
    (cityName: string, seed: number, startTutorial = true) => {
      const sim = simRef.current;
      const renderer = rendererRef.current;
      if (!sim || !renderer) return;

      sim.resetForNewCity(cityName, seed);
      try {
        localStorage.setItem(CITY_NAME_STORAGE_KEY, sim.cityName);
      } catch {
        // ignore
      }
      alertSuppressUntilRef.current = {};
      lastAlertSoundAtRef.current = {};
      tutorialStepRef.current = 0;
      setTutorialStep(0);
      if (startTutorial) {
        setTutorialSkipped(false);
        try {
          localStorage.setItem(TUTORIAL_SKIP_STORAGE_KEY, '0');
        } catch {
          // ignore
        }
      }

      renderer.reloadVisualsFromSim();
      renderer.resetCamera();
      setSelectedBuilding(null);
      setUndoCount(0);
      refreshAlertsAndTutorial(sim);
      soundRef.current.play('place');
      flashSaveStatus(`สร้างเมือง "${sim.cityName}" แล้ว`);
      document.body.dataset.state = 'playing';
      setMode('playing');
    },
    [flashSaveStatus, refreshAlertsAndTutorial],
  );

  useEffect(() => {
    modeRef.current = mode;
    document.body.dataset.state = mode;
    rendererRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let cancelled = false;
    const sim = new SimulationCore();
    simRef.current = sim;

    const unsubStats = sim.events.onStatsUpdated(() => {
      setUndoCount(sim.undoAvailableCount);
      refreshAlertsAndTutorial(sim);
    });

    const cityRenderer = new CityRenderer({
      container,
      sim,
      initialMode: modeRef.current,
      onTelemetry: (t) => {
        setTelemetry(t);
        setNightAmount(t.nightAmount);
        setUndoCount(sim.undoAvailableCount);
        setSelectedBuilding(buildSelectedDetail(sim, t.selectedBuildingId));
        refreshAlertsAndTutorial(sim);
      },
      onCommandRejected: (reason) => {
        soundRef.current.play('error');
        flashSaveStatus(reason);
      },
      onBulkBulldozeRequest: (req) => {
        setBulkBulldozeReq(req);
      },
      onSoundCue: (cue) => {
        soundRef.current.play(cue);
      },
    });
    rendererRef.current = cityRenderer;

    const initialSettings = loadSavedSettings();
    cityRenderer.setGraphicsSettings(initialSettings.graphicsQuality, initialSettings.fpsCap);
    cityRenderer.setAutoDayNight(initialSettings.autoDayNight);

    void loadBalanceFromUrl().catch((err) => {
      if (!cancelled && err instanceof Error) {
        flashSaveStatus(err.message);
      }
    });

    const params = new URLSearchParams(window.location.search);
    if (params.get('fresh') !== '1') {
      void (async () => {
        const exists = await saveManagerRef.current.hasSavedCity();
        if (cancelled || !exists) return;
        const res = await saveManagerRef.current.loadSafe(sim);
        if (cancelled || !res.ok) return;
        try {
          const savedName = localStorage.getItem(CITY_NAME_STORAGE_KEY);
          if (savedName) sim.cityName = savedName;
        } catch {
          // ignore
        }
        setHasSave(true);
        cityRenderer.reloadVisualsFromSim();
        setUndoCount(sim.undoAvailableCount);
        refreshAlertsAndTutorial(sim);
        flashSaveStatus(res.source === 'bak' ? 'กู้คืนจากไฟล์สำรอง' : 'โหลดเมืองสำเร็จ');
      })();
    }

    return () => {
      cancelled = true;
      clearTimeout(statusTimerRef.current);
      unsubStats();
      cityRenderer.dispose();
      rendererRef.current = null;
      simRef.current = null;
    };
  }, [flashSaveStatus, refreshAlertsAndTutorial]);

  useEffect(() => {
    const autoSaveInterval = window.setInterval(() => {
      if (modeRef.current === 'playing') {
        void triggerSave('บันทึกอัตโนมัติ');
      }
    }, 60_000);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && modeRef.current === 'playing') {
        void triggerSave('บันทึกอัตโนมัติ');
      }
    };
    const onPageHide = () => {
      if (modeRef.current === 'playing') {
        void triggerSave('บันทึกอัตโนมัติ');
      }
    };
    const onWindowBlur = () => {
      if (modeRef.current === 'playing') {
        void triggerSave('บันทึกอัตโนมัติ');
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      clearInterval(autoSaveInterval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [triggerSave]);

  const handleStart = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    try {
      const ori = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
      void ori?.lock?.('landscape')?.catch(() => {});
    } catch {
      // Orientation lock handled natively on APK
    }
    soundRef.current.play('click');
    document.body.dataset.state = 'playing';
    setMode('playing');
  }, []);

  const handlePause = useCallback(() => {
    soundRef.current.play('click');
    document.body.dataset.state = 'paused';
    setMode('paused');
    void triggerSave('บันทึกแล้ว');
  }, [triggerSave]);

  const handleResume = useCallback(() => {
    soundRef.current.play('click');
    document.body.dataset.state = 'playing';
    setMode('playing');
  }, []);

  const handleReturnTitle = useCallback(() => {
    soundRef.current.play('click');
    void triggerSave('บันทึกแล้ว');
    document.body.dataset.state = 'title';
    setMode('title');
  }, [triggerSave]);

  const handleSelectTool = useCallback((tool: BuildTool) => {
    soundRef.current.play('click');
    setActiveTool(tool);
    rendererRef.current?.setTool(tool);
  }, []);

  const handleCancelTool = useCallback(() => {
    soundRef.current.play('click');
    setActiveTool('inspect');
    rendererRef.current?.setTool('inspect');
    rendererRef.current?.clearSelection();
  }, []);

  const handleOverlayChange = useCallback((nextMode: OverlayMode) => {
    soundRef.current.play('click');
    setOverlayMode(nextMode);
    rendererRef.current?.setOverlayMode(nextMode);
  }, []);

  const handleServiceBudgetChange = useCallback((pct: number) => {
    rendererRef.current?.setServiceBudget(pct);
  }, []);

  const handleTaxChange = useCallback((zone: ZoneType, pct: number) => {
    rendererRef.current?.setTaxRate(zone, pct);
  }, []);

  const handleSimSpeedChange = useCallback((mult: number) => {
    soundRef.current.play('click');
    rendererRef.current?.setSimSpeed(mult);
  }, []);

  const handleTriggerFire = useCallback(() => {
    soundRef.current.play('alert');
    rendererRef.current?.triggerFireIncident();
  }, []);

  const handleNightChange = useCallback((val: number) => {
    setSettings((prev) => ({ ...prev, autoDayNight: false }));
    setNightAmount(val);
    rendererRef.current?.setAutoDayNight(false);
    rendererRef.current?.setNightAmount(val);
  }, []);

  const handleToggleAutoGrowth = useCallback(() => {
    soundRef.current.play('click');
    setAutoGrowth((prev) => {
      const next = !prev;
      rendererRef.current?.setAutoGrowthEnabled(next);
      return next;
    });
  }, []);

  const handleGrowStep = useCallback(() => {
    soundRef.current.play('click');
    rendererRef.current?.triggerGrowthStep();
  }, []);

  const handleZoomPreset = useCallback((z: number) => {
    soundRef.current.play('click');
    rendererRef.current?.setZoomNormalized(z);
  }, []);

  const handleResetCamera = useCallback(() => {
    soundRef.current.play('click');
    rendererRef.current?.resetCamera();
  }, []);

  const handleUndo = useCallback(() => {
    if (rendererRef.current?.undoLastCommand() && simRef.current) {
      soundRef.current.play('click');
      setUndoCount(simRef.current.undoAvailableCount);
    }
  }, []);

  const handleTakeLoan = useCallback(() => {
    const ok = rendererRef.current?.takeLoan() ?? false;
    if (ok) {
      flashSaveStatus(`กู้เงิน $${BALANCE.economy.loanAmount.toLocaleString()} สำเร็จ`);
    }
  }, [flashSaveStatus]);

  const handleFocusAlert = useCallback((alert: CityAlert) => {
    soundRef.current.play('click');
    rendererRef.current?.focusOn(alert.focusX, alert.focusY, 0.28);
    // Acknowledge and prevent duplicate sound/banner for 60s
    alertSuppressUntilRef.current[alert.id] = Date.now() + ALERT_COOLDOWN_MS;
    setAlerts((prev) => prev.filter((item) => item.id !== alert.id));
  }, []);

  const handleDismissAlert = useCallback((id: AlertKind) => {
    soundRef.current.play('click');
    alertSuppressUntilRef.current[id] = Date.now() + ALERT_COOLDOWN_MS;
    setAlerts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleSkipTutorial = useCallback(() => {
    soundRef.current.play('click');
    setTutorialSkipped(true);
    try {
      localStorage.setItem(TUTORIAL_SKIP_STORAGE_KEY, '1');
    } catch {
      // ignore
    }
  }, []);

  const handleRestartTutorial = useCallback(() => {
    soundRef.current.play('click');
    tutorialStepRef.current = 0;
    setTutorialStep(0);
    setTutorialSkipped(false);
    try {
      localStorage.setItem(TUTORIAL_SKIP_STORAGE_KEY, '0');
    } catch {
      // ignore
    }
    if (simRef.current) refreshAlertsAndTutorial(simRef.current);
  }, [refreshAlertsAndTutorial]);

  const handleBulldozeSelected = useCallback(() => {
    if (!selectedBuilding) return;
    rendererRef.current?.bulldozeSingleTile(selectedBuilding.x, selectedBuilding.y);
    setSelectedBuilding(null);
  }, [selectedBuilding]);

  const handleConfirmBulkBulldoze = useCallback(() => {
    if (!bulkBulldozeReq) return;
    rendererRef.current?.confirmBulkBulldoze(
      bulkBulldozeReq.x0,
      bulkBulldozeReq.y0,
      bulkBulldozeReq.x1,
      bulkBulldozeReq.y1,
    );
    setBulkBulldozeReq(null);
  }, [bulkBulldozeReq]);

  const handleOpenAssetReport = useCallback(() => {
    const report = rendererRef.current?.getAssetTriangleReport() ?? null;
    setAssetReport(report);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      if (modeRef.current === 'title') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          handleStart();
        }
        return;
      }

      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        if (modeRef.current === 'playing') handlePause();
        else if (modeRef.current === 'paused') handleResume();
        return;
      }

      if (modeRef.current !== 'playing') return;

      switch (e.code) {
        case 'Digit1':
          handleSelectTool('inspect');
          break;
        case 'Digit2':
          handleSelectTool('road');
          break;
        case 'Digit3':
          handleSelectTool('zoneR');
          break;
        case 'Digit4':
          handleSelectTool('zoneC');
          break;
        case 'Digit5':
          handleSelectTool('zoneI');
          break;
        case 'Digit6':
          handleSelectTool('powerLine');
          break;
        case 'Digit7':
          handleSelectTool('bulldoze');
          break;
        case 'KeyN':
          setSettings((prev) => ({ ...prev, autoDayNight: false }));
          rendererRef.current?.setAutoDayNight(false);
          setNightAmount((prev) => {
            const next = prev > 0.5 ? 0.12 : 0.92;
            rendererRef.current?.setNightAmount(next);
            return next;
          });
          break;
        case 'KeyR':
          handleResetCamera();
          break;
        case 'KeyH':
          setDockCollapsed((prev) => !prev);
          break;
        case 'KeyS':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            void triggerSave('บันทึกแล้ว');
          }
          break;
        case 'KeyZ':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            handleUndo();
          } else {
            setOverlayMode((prev) => {
              const next: OverlayMode = prev === 'zones' ? 'none' : 'zones';
              rendererRef.current?.setOverlayMode(next);
              return next;
            });
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleStart, handlePause, handleResume, handleSelectTool, handleResetCamera, handleUndo, triggerSave]);

  const activeTutorial = useMemo(() => {
    if (tutorialSkipped || tutorialStep >= 5) return null;
    return tutorialStatus;
  }, [tutorialSkipped, tutorialStep, tutorialStatus]);

  return (
    <main className="relative w-full h-full overflow-hidden bg-slate-950">
      <div
        ref={mountRef}
        data-testid="city-canvas-container"
        className="w-full h-full"
      />
      <GameHud
        mode={mode}
        telemetry={telemetry}
        activeTool={activeTool}
        overlayMode={overlayMode}
        nightAmount={nightAmount}
        autoGrowth={autoGrowth}
        dockCollapsed={dockCollapsed}
        undoCount={undoCount}
        hasSave={hasSave}
        saveStatus={saveStatus}
        settings={settings}
        alerts={alerts}
        tutorial={activeTutorial}
        selectedBuilding={selectedBuilding}
        bulkBulldozeReq={bulkBulldozeReq}
        assetReport={assetReport}
        onStart={handleStart}
        onResume={handleResume}
        onPause={handlePause}
        onReturnTitle={handleReturnTitle}
        onResetCamera={handleResetCamera}
        onSelectTool={handleSelectTool}
        onCancelTool={handleCancelTool}
        onOverlayChange={handleOverlayChange}
        onServiceBudgetChange={handleServiceBudgetChange}
        onTaxChange={handleTaxChange}
        onSimSpeedChange={handleSimSpeedChange}
        onTriggerFire={handleTriggerFire}
        onNightChange={handleNightChange}
        onToggleAutoGrowth={handleToggleAutoGrowth}
        onGrowStep={handleGrowStep}
        onZoomPreset={handleZoomPreset}
        onUndo={handleUndo}
        onToggleDock={() => setDockCollapsed((prev) => !prev)}
        onSaveNow={() => void triggerSave('บันทึกแล้ว')}
        onLoadSave={() => void handleLoadSave()}
        onNewCity={handleNewCity}
        onTakeLoan={handleTakeLoan}
        onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
        onFocusAlert={handleFocusAlert}
        onDismissAlert={handleDismissAlert}
        onSkipTutorial={handleSkipTutorial}
        onRestartTutorial={handleRestartTutorial}
        onClearSelection={() => {
          rendererRef.current?.clearSelection();
          setSelectedBuilding(null);
        }}
        onBulldozeSelected={handleBulldozeSelected}
        onConfirmBulkBulldoze={handleConfirmBulkBulldoze}
        onCancelBulkBulldoze={() => setBulkBulldozeReq(null)}
        onOpenAssetReport={handleOpenAssetReport}
        onCloseAssetReport={() => setAssetReport(null)}
      />
    </main>
  );
}

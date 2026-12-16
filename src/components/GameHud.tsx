import React, { useState } from 'react';
import type { AssetTriangleReportEntry } from '../rendering/buildingGeometries';
import {
  BuildTool,
  BulkBulldozeRequest,
  GraphicsQuality,
  OverlayMode,
  RenderTelemetry,
} from '../rendering/CityRenderer';
import { BALANCE, getPlaceBalance } from '../simulation/balance';
import { ZoneType } from '../simulation/core';
import { FACILITY_CATALOG, FacilityType } from '../simulation/utilitiesAndServices';
import type {
  AlertKind,
  CityAlert,
  GameScreenMode,
  SelectedBuildingDetail,
  TutorialStepStatus,
  UserSettingsState,
} from './hudTypes';

interface GameHudProps {
  mode: GameScreenMode;
  telemetry: RenderTelemetry;
  activeTool: BuildTool;
  overlayMode: OverlayMode;
  nightAmount: number;
  autoGrowth: boolean;
  dockCollapsed: boolean;
  undoCount: number;
  hasSave: boolean;
  saveStatus: string | null;
  settings: UserSettingsState;
  alerts: CityAlert[];
  tutorial: TutorialStepStatus | null;
  selectedBuilding: SelectedBuildingDetail | null;
  bulkBulldozeReq: BulkBulldozeRequest | null;
  assetReport: AssetTriangleReportEntry[] | null;
  onStart: () => void;
  onResume: () => void;
  onPause: () => void;
  onReturnTitle: () => void;
  onResetCamera: () => void;
  onSelectTool: (tool: BuildTool) => void;
  onCancelTool: () => void;
  onOverlayChange: (mode: OverlayMode) => void;
  onServiceBudgetChange: (pct: number) => void;
  onTaxChange: (zone: ZoneType, pct: number) => void;
  onSimSpeedChange: (mult: number) => void;
  onTriggerFire: () => void;
  onNightChange: (val: number) => void;
  onToggleAutoGrowth: () => void;
  onGrowStep: () => void;
  onZoomPreset: (z: number) => void;
  onUndo: () => void;
  onToggleDock: () => void;
  onSaveNow: () => void;
  onLoadSave: () => void;
  onNewCity: (cityName: string, seed: number, startTutorial?: boolean) => void;
  onTakeLoan: () => void;
  onUpdateSettings: (patch: Partial<UserSettingsState>) => void;
  onFocusAlert: (alert: CityAlert) => void;
  onDismissAlert: (id: AlertKind) => void;
  onSkipTutorial: () => void;
  onRestartTutorial: () => void;
  onClearSelection: () => void;
  onBulldozeSelected: () => void;
  onConfirmBulkBulldoze: () => void;
  onCancelBulkBulldoze: () => void;
  onOpenAssetReport: () => void;
  onCloseAssetReport: () => void;
}

type DockCategory = 'road' | 'zone' | 'power' | 'water' | 'service' | 'bulldoze';

const ROAD_COST = getPlaceBalance('road').cost;
const ZONE_COST = getPlaceBalance('zone').cost;
const POWERLINE_COST = getPlaceBalance('powerline').cost;
const BULLDOZE_COST = BALANCE.commands.bulldozeCost;

const OVERLAY_OPTIONS: { value: OverlayMode; label: string }[] = [
  { value: 'none', label: 'เลเยอร์: ปกติ' },
  { value: 'zones', label: 'เลเยอร์: โซน' },
  { value: 'traffic', label: 'เลเยอร์: จราจร' },
  { value: 'power', label: 'เลเยอร์: ไฟฟ้า' },
  { value: 'water', label: 'เลเยอร์: น้ำประปา' },
  { value: 'pollution', label: 'เลเยอร์: มลพิษ' },
  { value: 'crime', label: 'เลเยอร์: อาชญากรรม' },
  { value: 'fire', label: 'เลเยอร์: ดับเพลิง' },
  { value: 'police', label: 'เลเยอร์: ตำรวจ' },
  { value: 'health', label: 'เลเยอร์: สาธารณสุข' },
  { value: 'education', label: 'เลเยอร์: การศึกษา' },
];

const SERVICE_TOOLS: FacilityType[] = ['fireStation', 'policeStation', 'hospital', 'school', 'park'];
const POWER_TOOLS: FacilityType[] = ['windTurbine', 'coalPlant'];
const WATER_TOOLS: FacilityType[] = ['waterPump', 'sewagePlant'];

function getToolCostSummary(tool: BuildTool): string | null {
  if (tool === 'inspect') return null;
  if (tool === 'road') return `ถนน · $${ROAD_COST}/ช่อง (ลากวางแล้วอยู่โหมดเดิม)`;
  if (tool === 'zoneR') return `โซนที่อยู่อาศัย (R) · $${ZONE_COST}/ช่อง (ลากระบาย)`;
  if (tool === 'zoneC') return `โซนพาณิชย์ (C) · $${ZONE_COST}/ช่อง (ลากระบาย)`;
  if (tool === 'zoneI') return `โซนอุตสาหกรรม (I) · $${ZONE_COST}/ช่อง (ลากระบาย)`;
  if (tool === 'powerLine') return `เสาไฟฟ้า · $${POWERLINE_COST}/ช่อง (แตะวางเพื่อส่งไฟระยะไกล)`;
  if (tool === 'bulldoze') return `ทุบทำลาย · $${BULLDOZE_COST}/ช่อง (>10 ช่องจะถามยืนยัน)`;
  if (tool in FACILITY_CATALOG) {
    const spec = FACILITY_CATALOG[tool as FacilityType];
    const cap =
      spec.powerMW > 0
        ? ` · +${spec.powerMW} MW`
        : spec.waterCapacity > 0
          ? ` · +${spec.waterCapacity} น้ำ`
          : spec.sewageCapacity > 0
            ? ` · +${spec.sewageCapacity} บำบัด`
            : spec.serviceRadius
              ? ` · รัศมี ${spec.serviceRadius}`
              : '';
    return `${spec.label} (${spec.width}×${spec.depth}) · $${spec.cost}${cap}`;
  }
  return null;
}

export const GameHud: React.FC<GameHudProps> = ({
  mode,
  telemetry,
  activeTool,
  overlayMode,
  nightAmount,
  autoGrowth,
  dockCollapsed,
  undoCount,
  hasSave,
  saveStatus,
  settings,
  alerts,
  tutorial,
  selectedBuilding,
  bulkBulldozeReq,
  assetReport,
  onStart,
  onResume,
  onPause,
  onReturnTitle,
  onResetCamera,
  onSelectTool,
  onCancelTool,
  onOverlayChange,
  onServiceBudgetChange,
  onTaxChange,
  onSimSpeedChange,
  onTriggerFire,
  onNightChange,
  onToggleAutoGrowth,
  onGrowStep,
  onZoomPreset,
  onUndo,
  onToggleDock,
  onSaveNow,
  onLoadSave,
  onNewCity,
  onTakeLoan,
  onUpdateSettings,
  onFocusAlert,
  onDismissAlert,
  onSkipTutorial,
  onRestartTutorial,
  onClearSelection,
  onBulldozeSelected,
  onConfirmBulkBulldoze,
  onCancelBulkBulldoze,
  onOpenAssetReport,
  onCloseAssetReport,
}) => {
  const [dockCategory, setDockCategory] = useState<DockCategory>('road');
  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showNewCityModal, setShowNewCityModal] = useState(false);
  const [newCityName, setNewCityName] = useState('นครใหม่');
  const [newCitySeed, setNewCitySeed] = useState('12345');

  const netSign = telemetry.netIncome >= 0 ? '+' : '';
  const happyPct = Math.round(telemetry.happiness * 100);
  const toolCostSummary = getToolCostSummary(activeTool);

  const openNewCityDialog = () => {
    setNewCityName('นครใหม่');
    setNewCitySeed(String(10000 + Math.floor(Math.random() * 89999)));
    setShowNewCityModal(true);
  };

  const submitNewCity = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedSeed = parseInt(newCitySeed.replace(/\D/g, ''), 10) || 12345;
    setShowNewCityModal(false);
    setShowBudgetModal(false);
    setShowSettingsModal(false);
    onNewCity(newCityName.trim() || 'นครใหม่', parsedSeed, true);
  };

  const renderNewCityModal = () =>
    showNewCityModal && (
      <div
        className="fixed inset-0 z-30 pointer-events-auto flex items-center justify-center safe-title-pad"
        style={{ backgroundColor: 'rgba(2, 6, 23, 0.78)' }}
      >
        <form
          onSubmit={submitNewCity}
          role="dialog"
          aria-modal="true"
          aria-label="สร้างเมืองใหม่"
          className="w-full max-w-sm rounded-xl border border-slate-200/15 p-5 text-slate-100"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.97)' }}
        >
          <h2 className="font-display text-lg font-bold text-slate-50">สร้างเมืองใหม่</h2>
          <p className="text-xs text-slate-300 mt-1">
            ตั้งชื่อเมืองและรหัส Seed แผนที่ เริ่มต้นด้วยงบ $50,000 พร้อมโหมดสอนเล่น 5 ขั้นตอน
          </p>

          <div className="mt-4 space-y-3">
            <div>
              <label htmlFor="new-city-name" className="block text-xs font-medium text-slate-300 mb-1">
                ชื่อเมือง
              </label>
              <input
                id="new-city-name"
                type="text"
                maxLength={28}
                value={newCityName}
                onChange={(e) => setNewCityName(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-lg bg-slate-800 border border-slate-600/70 text-sm text-slate-100 outline-none focus:border-amber-400"
                placeholder="เช่น นครเมโทรคอร์"
              />
            </div>

            <div>
              <label htmlFor="new-city-seed" className="block text-xs font-medium text-slate-300 mb-1">
                Seed แผนที่
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="new-city-seed"
                  type="text"
                  inputMode="numeric"
                  value={newCitySeed}
                  onChange={(e) => setNewCitySeed(e.target.value)}
                  className="flex-1 min-h-[48px] px-3 rounded-lg bg-slate-800 border border-slate-600/70 text-sm font-mono-tabular text-slate-100 outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  onClick={() => setNewCitySeed(String(10000 + Math.floor(Math.random() * 89999)))}
                  className="min-h-[48px] px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600/70 text-xs font-medium text-slate-200 cursor-pointer shrink-0"
                >
                  สุ่ม
                </button>
              </div>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setShowNewCityModal(false)}
              className="min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              data-testid="confirm-new-city-btn"
              className="min-h-[48px] rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold cursor-pointer"
            >
              เริ่มสร้างเมือง
            </button>
          </div>
        </form>
      </div>
    );

  const renderSettingsModal = () =>
    showSettingsModal && (
      <div
        className="fixed inset-0 z-30 pointer-events-auto flex items-center justify-center safe-title-pad"
        style={{ backgroundColor: 'rgba(2, 6, 23, 0.78)' }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ตั้งค่า"
          className="w-full max-w-md rounded-xl border border-slate-200/15 p-5 text-slate-100 max-h-[90vh] overflow-y-auto"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.97)' }}
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-slate-50">ตั้งค่าระบบและกราฟิก</h2>
            <button
              type="button"
              onClick={() => setShowSettingsModal(false)}
              className="min-h-[48px] min-w-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
            >
              ปิด
            </button>
          </div>

          <div className="mt-4 space-y-4 text-xs">
            {/* Graphics Quality Presets (Spec 12 §5) */}
            <div>
              <div className="text-slate-300 font-medium mb-1.5">คุณภาพกราฟิก</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'low' as GraphicsQuality, title: 'ต่ำ', desc: 'ปิดเงา · รถ 50 · 0.7x' },
                    { id: 'medium' as GraphicsQuality, title: 'กลาง', desc: 'เงา 1024² · รถ 100 · 0.85x' },
                    { id: 'high' as GraphicsQuality, title: 'สูง', desc: 'เงา 1024² · รถ 150 · 1.0x' },
                  ]
                ).map((preset) => {
                  const active = settings.graphicsQuality === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`quality-${preset.id}`}
                      onClick={() => onUpdateSettings({ graphicsQuality: preset.id })}
                      className={`min-h-[54px] px-2 py-2 rounded-lg border text-center cursor-pointer transition-colors ${
                        active
                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-semibold'
                          : 'bg-slate-800/90 text-slate-200 border-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      <div className="text-sm">{preset.title}</div>
                      <div className={`text-[10px] mt-0.5 ${active ? 'text-slate-900' : 'text-slate-400'}`}>
                        {preset.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* FPS Cap */}
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-700/60">
              <span className="text-slate-300 font-medium">จำกัดเฟรมเรต (FPS)</span>
              <div className="flex items-center gap-2">
                {([30, 60] as const).map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    data-testid={`fps-${cap}`}
                    onClick={() => onUpdateSettings({ fpsCap: cap })}
                    className={`min-h-[48px] px-4 rounded-lg font-mono-tabular font-semibold cursor-pointer ${
                      settings.fpsCap === cap
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    {cap} FPS
                  </button>
                ))}
              </div>
            </div>

            {/* Sound */}
            <div className="pt-2 border-t border-slate-700/60 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-300 font-medium">เสียงเอฟเฟกต์</span>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ soundEnabled: !settings.soundEnabled })}
                  className={`min-h-[48px] px-4 rounded-lg font-medium cursor-pointer ${
                    settings.soundEnabled
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {settings.soundEnabled ? 'เปิดเสียง' : 'ปิดเสียง'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="sound-vol" className="text-slate-400 w-20 shrink-0">
                  ความดัง
                </label>
                <input
                  id="sound-vol"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.soundVolume}
                  onChange={(e) => onUpdateSettings({ soundVolume: parseFloat(e.target.value) })}
                  className="metro-slider flex-1"
                />
                <span className="font-mono-tabular w-10 text-right">
                  {Math.round(settings.soundVolume * 100)}%
                </span>
              </div>
            </div>

            {/* Day / Night & Tutorial */}
            <div className="pt-2 border-t border-slate-700/60 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-300 font-medium">กลางวัน/กลางคืนอัตโนมัติ (240 วิ)</span>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ autoDayNight: !settings.autoDayNight })}
                  className={`min-h-[48px] px-4 rounded-lg font-medium cursor-pointer ${
                    settings.autoDayNight
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {settings.autoDayNight ? 'อัตโนมัติ' : 'กำหนดเอง'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="night-slider-modal" className="text-slate-400 w-20 shrink-0">
                  ช่วงเวลา
                </label>
                <input
                  id="night-slider-modal"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={nightAmount}
                  onChange={(e) => onNightChange(parseFloat(e.target.value))}
                  className="metro-slider flex-1"
                />
                <span className="font-mono-tabular w-10 text-right">
                  {Math.round(nightAmount * 100)}%
                </span>
              </div>
            </div>

            {mode !== 'title' && (
              <div className="pt-2 border-t border-slate-700/60 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onRestartTutorial();
                    setShowSettingsModal(false);
                  }}
                  className="min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium cursor-pointer"
                >
                  เริ่มสอนเล่นใหม่
                </button>
                <button
                  type="button"
                  onClick={onOpenAssetReport}
                  className="min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 font-medium cursor-pointer"
                >
                  รายงานโมเดล (Tri)
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );

  const renderAssetReportModal = () =>
    assetReport && (
      <div
        className="fixed inset-0 z-40 pointer-events-auto flex items-center justify-center safe-title-pad"
        style={{ backgroundColor: 'rgba(2, 6, 23, 0.82)' }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="รายงานจำนวนสามเหลี่ยมโมเดล 3D"
          className="w-full max-w-lg rounded-xl border border-slate-200/15 p-5 text-slate-100 max-h-[85vh] flex flex-col"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.98)' }}
        >
          <div className="flex items-center justify-between pb-2 border-b border-slate-700/60">
            <div>
              <h3 className="font-display text-base font-bold">รายงานสามเหลี่ยมโมเดล 3D</h3>
              <p className="text-xs text-slate-400">
                รวม {assetReport.length} โมเดล (LOD0 สูงสุด{' '}
                {Math.max(0, ...assetReport.map((r) => r.lod0Triangles))} Tri)
              </p>
            </div>
            <button
              type="button"
              onClick={onCloseAssetReport}
              className="min-h-[48px] px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold cursor-pointer"
            >
              ปิด
            </button>
          </div>
          <div className="mt-3 overflow-y-auto flex-1 font-mono-tabular text-xs space-y-1 pr-1">
            {assetReport.map((row) => (
              <div
                key={row.id}
                className="flex items-center justify-between py-1 px-2 rounded bg-slate-900/70 border border-slate-800"
              >
                <span className="text-slate-200">{row.id}</span>
                <span className="text-amber-300">
                  L0:{row.lod0Triangles} / L1:{row.lod1Triangles} / L2:{row.lod2Triangles} tri
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );

  // === TITLE SCREEN ===
  if (mode === 'title') {
    return (
      <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between safe-title-pad">
        <div className="max-w-lg pointer-events-auto">
          <div
            className="inline-flex items-center gap-3 px-4 py-3 rounded-xl border border-slate-200/15"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
          >
            <svg viewBox="0 0 40 40" className="w-10 h-10 shrink-0" aria-hidden="true">
              <rect x="4" y="18" width="8" height="18" rx="1" fill="#94a3b8" />
              <rect x="14" y="8" width="10" height="28" rx="1" fill="#38bdf8" />
              <rect x="26" y="14" width="9" height="22" rx="1" fill="#f59e0b" />
              <rect x="17" y="12" width="2" height="2" fill="#fef08a" />
              <rect x="20" y="12" width="2" height="2" fill="#fef08a" />
              <rect x="17" y="17" width="2" height="2" fill="#fef08a" />
              <rect x="20" y="22" width="2" height="2" fill="#fef08a" />
              <path d="M2 36 H38" stroke="#e2e8f0" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <div>
              <h1 className="font-display text-2xl md:text-3xl font-bold tracking-tight text-slate-50 leading-none">
                MetroCore 3D
              </h1>
              <p className="text-xs md:text-sm text-slate-300 mt-1.5">
                จำลองผังเมือง 128×128 · เศรษฐกิจ จราจร ไฟฟ้า ประปา · แนวนอนเต็มจอ
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-start="true"
              onClick={onStart}
              className="px-6 py-3 rounded-lg bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-slate-950 font-semibold text-base tracking-tight transition-colors cursor-pointer min-h-[48px]"
            >
              {hasSave ? 'เล่นต่อ' : 'เล่นต่อ (เมืองตัวอย่าง)'}
            </button>
            <button
              type="button"
              data-testid="menu-new-city-btn"
              onClick={openNewCityDialog}
              className="px-5 py-3 rounded-lg bg-slate-800/95 hover:bg-slate-700 text-slate-100 border border-slate-200/15 font-semibold text-base transition-colors cursor-pointer min-h-[48px]"
            >
              เมืองใหม่
            </button>
            <button
              type="button"
              data-testid="menu-settings-btn"
              onClick={() => setShowSettingsModal(true)}
              className="px-5 py-3 rounded-lg bg-slate-800/95 hover:bg-slate-700 text-slate-200 border border-slate-200/15 font-medium text-base transition-colors cursor-pointer min-h-[48px]"
            >
              ตั้งค่า
            </button>
            {saveStatus && (
              <span
                data-testid="save-status"
                className="px-3 py-2 rounded-lg text-xs font-medium text-emerald-300 border border-emerald-400/30 bg-slate-900/90"
              >
                {saveStatus}
              </span>
            )}
          </div>
        </div>

        <p className="text-xs md:text-sm text-slate-100/90 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
          ลากเพื่อเลื่อนแผนที่ · ถ่างนิ้วเพื่อซูม · บิดเพื่อหมุน · วางถนน/โซน · Esc พักเกม
        </p>

        {renderNewCityModal()}
        {renderSettingsModal()}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between">
      {/* === TOP PERIMETER BAR === */}
      <div className="flex flex-col gap-1.5 safe-top-bar">
        <div className="flex flex-wrap items-start justify-between gap-2">
          {/* City Telemetry Summary + RCI + Speed */}
          <div
            className="px-3 py-1.5 rounded-lg border border-slate-200/15 text-slate-100 flex-1 min-w-[260px] max-w-fit pointer-events-auto"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.90)' }}
          >
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs md:text-sm">
              <span className="font-display font-semibold text-amber-400" data-testid="city-name">
                {telemetry.cityName}
              </span>

              <span className="font-mono-tabular">
                <span className="text-slate-400">$</span>
                <strong
                  data-testid="funds"
                  className={telemetry.funds < 0 ? 'text-rose-400' : 'text-slate-50'}
                >
                  {telemetry.funds.toLocaleString()}
                </strong>
                <span
                  data-testid="net-income"
                  className={`ml-1 ${telemetry.netIncome >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                >
                  ({netSign}${telemetry.netIncome}/ด.)
                </span>
              </span>

              <span className="font-mono-tabular">
                <span className="text-slate-400">ประชากร </span>
                <strong data-testid="population">{telemetry.population.toLocaleString()}</strong>
              </span>

              <span className="font-mono-tabular">
                <span className="text-slate-400">ความสุข </span>
                <strong
                  data-testid="happiness"
                  className={
                    happyPct >= 65
                      ? 'text-emerald-300'
                      : happyPct >= 40
                        ? 'text-amber-300'
                        : 'text-rose-400'
                  }
                >
                  {happyPct}%
                </strong>
              </span>

              {/* RCI Demand Bars */}
              <div
                data-testid="rci-bars"
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-950/90 border border-slate-700/60"
                aria-label="ความต้องการ RCI"
              >
                {(
                  [
                    { z: 'R', val: telemetry.demand.R, barBg: 'bg-emerald-400', labelCls: 'text-emerald-400', title: 'ที่อยู่อาศัย' },
                    { z: 'C', val: telemetry.demand.C, barBg: 'bg-sky-400', labelCls: 'text-sky-400', title: 'พาณิชย์' },
                    { z: 'I', val: telemetry.demand.I, barBg: 'bg-yellow-400', labelCls: 'text-yellow-400', title: 'อุตสาหกรรม' },
                  ] as const
                ).map((item) => {
                  const clamped = Math.max(-100, Math.min(100, item.val));
                  const fillPct = Math.max(12, Math.round(Math.abs(clamped)));
                  return (
                    <div
                      key={item.z}
                      className="flex items-center gap-1"
                      title={`ความต้องการ${item.title}: ${Math.round(item.val)}`}
                    >
                      <span className={`text-[10px] font-bold font-mono-tabular ${item.labelCls}`}>
                        {item.z}
                      </span>
                      <div className="w-2.5 h-3.5 bg-slate-800 rounded-xs overflow-hidden flex items-end">
                        <div
                          className={`w-full ${clamped >= 0 ? item.barBg : 'bg-rose-500'} transition-all duration-200`}
                          style={{ height: `${fillPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <span className="font-mono-tabular hidden lg:inline" data-testid="power-summary">
                <span className={telemetry.blackoutCount > 0 ? 'text-rose-400' : 'text-amber-300'}>
                  ไฟ {Math.round(telemetry.powerDemandMW)}/{telemetry.powerSupplyMW} MW
                </span>
              </span>

              <span className="font-mono-tabular hidden xl:inline" data-testid="water-summary">
                <span className={telemetry.sewageOverflow > 0 ? 'text-orange-400' : 'text-sky-300'}>
                  น้ำ {telemetry.waterUsed}/{telemetry.waterSupply}
                </span>
              </span>

              {saveStatus && (
                <span data-testid="save-status" className="text-xs font-medium text-emerald-300">
                  · {saveStatus}
                </span>
              )}
            </div>

            {/* Drag / Active Tool / Selection Strip */}
            {telemetry.dragPreview && (
              <div
                data-testid="drag-preview"
                className={`mt-1 text-xs font-mono-tabular font-medium ${
                  telemetry.dragPreview.affordable && activeTool !== 'bulldoze'
                    ? 'text-emerald-300'
                    : 'text-rose-300'
                }`}
              >
                {telemetry.dragPreview.label} · {telemetry.dragPreview.width}×{telemetry.dragPreview.depth} (
                {telemetry.dragPreview.validTiles} ช่อง) · ราคา ${telemetry.dragPreview.cost.toLocaleString()}
                {!telemetry.dragPreview.affordable && ' · เงินไม่พอ / พื้นที่ใช้งานไม่ได้'}
              </div>
            )}
            {!telemetry.dragPreview && toolCostSummary && (
              <div className="mt-1 text-xs text-amber-200 font-mono-tabular" data-testid="tool-cost-preview">
                {toolCostSummary}
              </div>
            )}
          </div>

          {/* Top-Right Speed + Modals + Layer + Pause */}
          <div className="flex flex-wrap items-center justify-end gap-1.5 pointer-events-auto ml-auto">
            {/* Speed Controls (หยุด / 1x / 3x) right in Top HUD per Spec 12 §1 */}
            <div
              className="inline-flex items-center rounded-lg border border-slate-200/15 p-0.5 gap-0.5"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.90)' }}
            >
              {BALANCE.loop.speeds.map((mult) => (
                <button
                  key={mult}
                  type="button"
                  data-speed={mult}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onSimSpeedChange(mult);
                  }}
                  className={`min-h-[44px] min-w-[44px] px-2 rounded-md text-xs font-mono-tabular cursor-pointer transition-colors ${
                    telemetry.simSpeedMultiplier === mult
                      ? 'bg-emerald-500 text-slate-950 font-semibold'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  {mult === 0 ? 'หยุด' : `${mult}×`}
                </button>
              ))}
            </div>

            <button
              type="button"
              data-testid="budget-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                setShowBudgetModal(true);
              }}
              className="min-h-[48px] px-3 rounded-lg border border-slate-200/15 text-xs font-semibold text-emerald-300 hover:bg-slate-800 cursor-pointer"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.90)' }}
            >
              งบประมาณ
            </button>

            <select
              aria-label="เลเยอร์แผนที่"
              value={overlayMode}
              onChange={(e) => {
                e.currentTarget.blur();
                onOverlayChange(e.target.value as OverlayMode);
              }}
              className="min-h-[48px] px-2.5 rounded-lg border border-slate-200/15 text-xs font-medium text-slate-100 cursor-pointer outline-none"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.90)' }}
            >
              {OVERLAY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-slate-900 text-slate-100">
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              data-testid="save-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                onSaveNow();
              }}
              className="min-h-[48px] px-3 rounded-lg border border-slate-200/15 text-xs font-semibold text-slate-100 hover:text-emerald-300 cursor-pointer"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.90)' }}
            >
              บันทึก
            </button>

            <button
              type="button"
              data-testid="settings-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                setShowSettingsModal(true);
              }}
              className="min-h-[48px] px-3 rounded-lg border border-slate-200/15 text-xs font-medium text-slate-200 hover:text-amber-300 cursor-pointer"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.90)' }}
            >
              ตั้งค่า
            </button>

            <button
              type="button"
              aria-label="พักเกม"
              title="พักเกม [Esc]"
              onClick={(e) => {
                e.currentTarget.blur();
                onPause();
              }}
              className="min-w-[48px] min-h-[48px] rounded-lg border border-slate-200/15 flex items-center justify-center text-slate-100 hover:text-amber-300 cursor-pointer"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.90)' }}
            >
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor">
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            </button>
          </div>
        </div>

        {/* === MIDDLE OVERLAY ROW: Alerts (left) & Tutorial / Inspector (right) === */}
        <div className="flex items-start justify-between gap-2">
          {/* Consolidated Deduplicated Alerts (Spec 12 §3) */}
          <div className="flex flex-col gap-1.5 max-w-xs">
            {alerts.map((alert) => (
              <div
                key={alert.id}
                data-testid={`alert-${alert.id}`}
                className={`pointer-events-auto flex items-center gap-2 px-3 py-2 rounded-lg border text-xs ${
                  alert.severity === 'danger'
                    ? 'border-rose-400/50 text-rose-100'
                    : 'border-amber-400/50 text-amber-100'
                }`}
                style={{
                  backgroundColor:
                    alert.severity === 'danger'
                      ? 'rgba(127, 29, 29, 0.92)'
                      : 'rgba(120, 53, 15, 0.92)',
                }}
              >
                <button
                  type="button"
                  onClick={() => onFocusAlert(alert)}
                  className="flex-1 text-left cursor-pointer"
                >
                  <div className="font-semibold">{alert.title}</div>
                  <div className="text-[11px] opacity-85">{alert.detail}</div>
                </button>
                <button
                  type="button"
                  aria-label={`ปิดแจ้งเตือน ${alert.title}`}
                  onClick={() => onDismissAlert(alert.id)}
                  className="min-w-[36px] min-h-[36px] rounded bg-black/25 hover:bg-black/40 text-xs font-semibold cursor-pointer"
                >
                  ×
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-col items-end gap-2 ml-auto">
            {/* Skippable 5-Step Tutorial Banner (Spec 12 §4) */}
            {tutorial && (
              <div
                data-testid="tutorial-card"
                className="pointer-events-auto w-72 sm:w-80 rounded-lg border border-amber-400/40 p-3 text-slate-100"
                style={{ backgroundColor: 'rgba(15, 23, 42, 0.93)' }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-amber-300">{tutorial.title}</div>
                    <p className="text-[11px] text-slate-300 mt-0.5">{tutorial.hint}</p>
                    <div className="text-[11px] font-mono-tabular text-emerald-300 mt-1">
                      ความคืบหน้า: {tutorial.progressText}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="skip-tutorial-btn"
                    onClick={onSkipTutorial}
                    className="min-h-[36px] px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300 whitespace-nowrap cursor-pointer shrink-0"
                  >
                    ข้ามบทฝึกสอน
                  </button>
                </div>
              </div>
            )}

            {/* Building Inspector Panel with Upgrade Blockers (Spec 12 §1) */}
            {selectedBuilding && (
              <div
                data-testid="building-inspector"
                className="pointer-events-auto w-72 sm:w-80 rounded-xl border border-slate-200/20 p-3.5 text-slate-100 max-h-[55vh] overflow-y-auto"
                style={{ backgroundColor: 'rgba(15, 23, 42, 0.94)' }}
              >
                <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-700/70">
                  <div>
                    <div className="text-sm font-bold text-amber-300">{selectedBuilding.title}</div>
                    <div className="text-xs text-slate-300">
                      ระดับ {selectedBuilding.level} · ขนาด {selectedBuilding.width}×{selectedBuilding.depth} · พิกัด (
                      {selectedBuilding.x}, {selectedBuilding.y})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onClearSelection}
                    className="min-h-[36px] px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-xs cursor-pointer"
                  >
                    ปิด
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 my-2.5 text-xs font-mono-tabular">
                  <div className="p-2 rounded bg-slate-900/80 border border-slate-800">
                    <div className="text-slate-400">ผู้อยู่อาศัย / งาน</div>
                    <div className="font-semibold text-slate-100 mt-0.5">
                      {selectedBuilding.residents} คน / {selectedBuilding.jobs} งาน
                    </div>
                  </div>
                  <div className="p-2 rounded bg-slate-900/80 border border-slate-800">
                    <div className="text-slate-400">สถานะ</div>
                    <div
                      className={`font-semibold mt-0.5 ${
                        selectedBuilding.onFire
                          ? 'text-rose-400'
                          : selectedBuilding.hasPower && selectedBuilding.hasWater
                            ? 'text-emerald-300'
                            : 'text-amber-300'
                      }`}
                    >
                      {selectedBuilding.stateLabel}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 text-[11px] mb-2.5">
                  <span
                    className={`px-2 py-0.5 rounded ${
                      selectedBuilding.hasPower
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    ไฟฟ้า: {selectedBuilding.hasPower ? 'มี' : 'ขาด'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded ${
                      selectedBuilding.hasWater
                        ? 'bg-sky-500/15 text-sky-300'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    น้ำ: {selectedBuilding.hasWater ? 'มี' : 'ขาด'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded ${
                      selectedBuilding.hasRoadAccess
                        ? 'bg-slate-700 text-slate-200'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    ถนน: {selectedBuilding.hasRoadAccess ? 'ติดถนน' : 'ไม่ติดถนน'}
                  </span>
                </div>

                <div className="text-[11px] font-mono-tabular text-slate-300 mb-2.5">
                  ที่ดิน {selectedBuilding.landValue} · มลพิษ {selectedBuilding.pollution} · อาชญากรรม{' '}
                  {selectedBuilding.crime} · จราจร {selectedBuilding.traffic}
                </div>

                {!selectedBuilding.isFacility && (
                  <div className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-700/70 mb-2.5">
                    <div className="text-xs font-semibold text-amber-300 mb-1">
                      เหตุที่ยังไม่อัปเกรด
                    </div>
                    <ul className="space-y-0.5 text-xs text-slate-200 list-disc pl-4">
                      {selectedBuilding.upgradeBlockers.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <button
                  type="button"
                  data-testid="inspector-bulldoze-btn"
                  onClick={onBulldozeSelected}
                  className="w-full min-h-[44px] rounded-lg bg-rose-600/85 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                >
                  ทุบสิ่งปลูกสร้างนี้ (${BULLDOZE_COST})
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* === BOTTOM BUILD BAR (Spec 12 §1 & §2) === */}
      <div className="flex flex-col items-center safe-bottom-bar">
        <div
          className={`w-full max-w-[980px] transition-transform duration-200 ease-out pointer-events-auto ${
            dockCollapsed ? 'translate-y-[calc(100%-34px)]' : 'translate-y-0'
          }`}
        >
          <div className="flex justify-center">
            <button
              type="button"
              onClick={onToggleDock}
              aria-label={dockCollapsed ? 'แสดงแถบสร้าง' : 'ซ่อนแถบสร้าง'}
              className="px-4 py-1.5 rounded-t-lg border border-b-0 border-slate-200/15 text-xs font-medium text-slate-200 hover:text-amber-300 cursor-pointer min-h-[34px]"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.92)' }}
            >
              {dockCollapsed ? '▴ แสดงแถบสร้าง [H]' : '▾ ซ่อนแถบสร้าง [H]'}
            </button>
          </div>

          <div
            className="rounded-xl border border-slate-200/15 p-2 sm:p-2.5 flex flex-col gap-1.5"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.94)' }}
          >
            {/* Category Tabs + Always-Visible Cancel & Undo (Spec 12 §2) */}
            <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-200/10">
              <div className="flex items-center gap-1 overflow-x-auto">
                {(
                  [
                    { id: 'road' as DockCategory, label: 'ถนน', tool: 'road' as BuildTool },
                    { id: 'zone' as DockCategory, label: 'โซน', tool: 'zoneR' as BuildTool },
                    { id: 'power' as DockCategory, label: 'ไฟ', tool: 'windTurbine' as BuildTool },
                    { id: 'water' as DockCategory, label: 'น้ำ', tool: 'waterPump' as BuildTool },
                    { id: 'service' as DockCategory, label: 'บริการ', tool: 'fireStation' as BuildTool },
                    { id: 'bulldoze' as DockCategory, label: 'ทุบ', tool: 'bulldoze' as BuildTool },
                  ]
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setDockCategory(cat.id);
                      onSelectTool(cat.tool);
                    }}
                    className={`min-h-[48px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      dockCategory === cat.id
                        ? 'bg-slate-700 text-amber-300'
                        : 'text-slate-300 hover:bg-slate-800/80'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-testid="cancel-tool-btn"
                  onClick={onCancelTool}
                  className={`min-h-[48px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    activeTool === 'inspect'
                      ? 'bg-slate-800 text-slate-300 border border-slate-700'
                      : 'bg-rose-500/20 text-rose-200 border border-rose-400/50 hover:bg-rose-500/35'
                  }`}
                >
                  {activeTool === 'inspect' ? 'โหมดสำรวจ' : 'ยกเลิก'}
                </button>
                <button
                  type="button"
                  data-testid="undo-btn"
                  onClick={onUndo}
                  disabled={undoCount === 0}
                  className="min-h-[48px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap bg-slate-800 text-slate-100 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Undo ({undoCount})
                </button>
              </div>
            </div>

            {/* Category Tool Row */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {dockCategory === 'road' && (
                  <>
                    <button
                      type="button"
                      data-tool="road"
                      onClick={() => onSelectTool('road')}
                      className={`min-h-[48px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                        activeTool === 'road'
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-slate-800/90 text-slate-100 hover:bg-slate-700'
                      }`}
                    >
                      ถนน <span className="font-mono-tabular opacity-80">${ROAD_COST}</span>
                    </button>
                    <button
                      type="button"
                      data-tool="inspect"
                      onClick={() => onSelectTool('inspect')}
                      className={`min-h-[48px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                        activeTool === 'inspect'
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-slate-800/90 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      สำรวจตึก
                    </button>
                  </>
                )}

                {dockCategory === 'zone' && (
                  <>
                    {(
                      [
                        { id: 'zoneR' as BuildTool, label: 'โซนบ้าน (R)', accent: 'text-emerald-300' },
                        { id: 'zoneC' as BuildTool, label: 'โซนร้านค้า (C)', accent: 'text-sky-300' },
                        { id: 'zoneI' as BuildTool, label: 'โซนโรงงาน (I)', accent: 'text-yellow-300' },
                      ]
                    ).map((z) => {
                      const active = activeTool === z.id;
                      return (
                        <button
                          key={z.id}
                          type="button"
                          data-tool={z.id}
                          onClick={() => onSelectTool(z.id)}
                          className={`min-h-[48px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : 'bg-slate-800/90 text-slate-100 hover:bg-slate-700'
                          }`}
                        >
                          <span className={!active ? z.accent : undefined}>{z.label}</span>{' '}
                          <span className="font-mono-tabular opacity-80">${ZONE_COST}</span>
                        </button>
                      );
                    })}
                  </>
                )}

                {dockCategory === 'power' && (
                  <>
                    {POWER_TOOLS.map((ft) => {
                      const spec = FACILITY_CATALOG[ft];
                      const active = activeTool === ft;
                      return (
                        <button
                          key={ft}
                          type="button"
                          data-tool={ft}
                          onClick={() => onSelectTool(ft)}
                          className={`min-h-[48px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : 'bg-slate-800/90 text-slate-100 hover:bg-slate-700'
                          }`}
                        >
                          {spec.label} <span className="font-mono-tabular opacity-80">${spec.cost}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      data-tool="powerLine"
                      onClick={() => onSelectTool('powerLine')}
                      className={`min-h-[48px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                        activeTool === 'powerLine'
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-slate-800/90 text-slate-100 hover:bg-slate-700'
                      }`}
                    >
                      เสาไฟ <span className="font-mono-tabular opacity-80">${POWERLINE_COST}</span>
                    </button>
                  </>
                )}

                {dockCategory === 'water' &&
                  WATER_TOOLS.map((ft) => {
                    const spec = FACILITY_CATALOG[ft];
                    const active = activeTool === ft;
                    return (
                      <button
                        key={ft}
                        type="button"
                        data-tool={ft}
                        onClick={() => onSelectTool(ft)}
                        className={`min-h-[48px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-sky-400 text-slate-950 font-semibold'
                            : 'bg-slate-800/90 text-slate-100 hover:bg-slate-700'
                        }`}
                      >
                        {spec.label} <span className="font-mono-tabular opacity-80">${spec.cost}</span>
                      </button>
                    );
                  })}

                {dockCategory === 'service' &&
                  SERVICE_TOOLS.map((ft) => {
                    const spec = FACILITY_CATALOG[ft];
                    const active = activeTool === ft;
                    return (
                      <button
                        key={ft}
                        type="button"
                        data-tool={ft}
                        onClick={() => onSelectTool(ft)}
                        className={`min-h-[48px] px-3 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-sky-400 text-slate-950 font-semibold'
                            : 'bg-slate-800/90 text-slate-100 hover:bg-slate-700'
                        }`}
                      >
                        {spec.shortLabel} <span className="font-mono-tabular opacity-80">${spec.cost}</span>
                      </button>
                    );
                  })}

                {dockCategory === 'bulldoze' && (
                  <>
                    <button
                      type="button"
                      data-tool="bulldoze"
                      onClick={() => onSelectTool('bulldoze')}
                      className={`min-h-[48px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                        activeTool === 'bulldoze'
                          ? 'bg-rose-500 text-white font-semibold'
                          : 'bg-slate-800/90 text-rose-200 hover:bg-slate-700'
                      }`}
                    >
                      ทุบทำลาย <span className="font-mono-tabular opacity-85">${BULLDOZE_COST}/ช่อง</span>
                    </button>
                    <button
                      type="button"
                      onClick={onTriggerFire}
                      className="min-h-[48px] px-3 rounded-lg text-xs font-medium bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 border border-rose-400/40 whitespace-nowrap cursor-pointer"
                    >
                      ทดสอบเหตุไฟไหม้
                    </button>
                  </>
                )}
              </div>

              {/* Compact Quick Zoom & Growth Utilities */}
              <div className="hidden md:flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onToggleAutoGrowth}
                  className={`min-h-[48px] px-3 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                    autoGrowth
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  เติบโต: {autoGrowth ? 'อัตโนมัติ' : 'หยุด'}
                </button>
                <button
                  type="button"
                  onClick={onGrowStep}
                  className="min-h-[48px] px-2.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  เร่งโต
                </button>
                <button
                  type="button"
                  data-zoom="close"
                  onClick={() => onZoomPreset(0.14)}
                  className="min-h-[48px] px-2.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  ใกล้
                </button>
                <button
                  type="button"
                  data-zoom="mid"
                  onClick={() => onZoomPreset(0.35)}
                  className="min-h-[48px] px-2.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  กลาง
                </button>
                <button
                  type="button"
                  data-zoom="far"
                  onClick={() => onZoomPreset(0.72)}
                  className="min-h-[48px] px-2.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  ไกล
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* === BUDGET MODAL (Spec 12 §1) === */}
      {showBudgetModal && (
        <div
          className="fixed inset-0 z-30 pointer-events-auto flex items-center justify-center safe-title-pad"
          style={{ backgroundColor: 'rgba(2, 6, 23, 0.78)' }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="งบประมาณเมือง"
            className="w-full max-w-lg rounded-xl border border-slate-200/15 p-5 text-slate-100 max-h-[90vh] overflow-y-auto"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.97)' }}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-700/70">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-50">งบประมาณและภาษี</h2>
                <p className="text-xs text-slate-400">
                  รอบบัญชีทุก 60 วินาทีเกม · เงินสดปัจจุบัน ${telemetry.funds.toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBudgetModal(false)}
                className="min-h-[48px] px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold cursor-pointer"
              >
                ปิด
              </button>
            </div>

            {/* Tax Sliders 0-20% */}
            <div className="mt-4 space-y-3 text-xs">
              <div className="font-semibold text-slate-200">อัตราภาษี (0–20%)</div>
              {(
                [
                  { zone: 'R' as ZoneType, label: 'ภาษีที่อยู่อาศัย (R)', color: 'text-emerald-300' },
                  { zone: 'C' as ZoneType, label: 'ภาษีพาณิชย์ (C)', color: 'text-sky-300' },
                  { zone: 'I' as ZoneType, label: 'ภาษีอุตสาหกรรม (I)', color: 'text-yellow-300' },
                ]
              ).map((item) => (
                <div key={item.zone} className="flex items-center gap-3">
                  <span className={`w-40 shrink-0 ${item.color}`}>{item.label}</span>
                  <input
                    type="range"
                    min={BALANCE.economy.minTaxRate}
                    max={BALANCE.economy.maxTaxRate}
                    step={1}
                    value={telemetry.taxes[item.zone]}
                    onChange={(e) => onTaxChange(item.zone, parseInt(e.target.value, 10))}
                    className="metro-slider flex-1"
                  />
                  <span className="font-mono-tabular w-10 text-right font-semibold">
                    {telemetry.taxes[item.zone]}%
                  </span>
                </div>
              ))}

              {/* Service Budget */}
              <div className="pt-3 border-t border-slate-700/70">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-semibold text-slate-200">งบประมาณบริการสาธารณะ (50–120%)</span>
                  {telemetry.servicePenaltyActive && (
                    <span className="text-rose-300 font-semibold">
                      ลดเหลือ 50% (เงินติดลบเกิน {BALANCE.economy.negativeFundsPenaltyMonths} เดือน)
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-40 shrink-0 text-slate-300">งบบริการ (มีผล: {telemetry.effectiveServiceBudgetPct}%)</span>
                  <input
                    type="range"
                    min={BALANCE.economy.minServiceBudgetPct}
                    max={BALANCE.economy.maxServiceBudgetPct}
                    step={10}
                    value={telemetry.serviceBudgetPct}
                    onChange={(e) => onServiceBudgetChange(parseInt(e.target.value, 10))}
                    className="metro-slider flex-1"
                  />
                  <span className="font-mono-tabular w-10 text-right font-semibold">
                    {telemetry.serviceBudgetPct}%
                  </span>
                </div>
              </div>

              {/* Revenue / Expense Breakdown */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-3 border-t border-slate-700/70 font-mono-tabular text-center">
                <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="text-slate-400">รายรับภาษี</div>
                  <div className="text-emerald-400 font-bold text-sm mt-0.5">+${telemetry.taxIncome}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="text-slate-400">ค่าบำรุงรักษา</div>
                  <div className="text-rose-400 font-bold text-sm mt-0.5">-${telemetry.upkeepCost}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="text-slate-400">ผ่อนเงินกู้</div>
                  <div className="text-amber-300 font-bold text-sm mt-0.5">-${telemetry.loanPayment}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="text-slate-400">สุทธิ / เดือน</div>
                  <div
                    className={`font-bold text-sm mt-0.5 ${
                      telemetry.netIncome >= 0 ? 'text-emerald-300' : 'text-rose-400'
                    }`}
                  >
                    {netSign}${telemetry.netIncome}
                  </div>
                </div>
              </div>

              {/* Loan Box */}
              <div className="pt-3 border-t border-slate-700/70 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-200">สินเชื่อพัฒนาเมือง</div>
                  <div className="text-slate-400 mt-0.5">
                    {telemetry.loanRemainingMonths > 0
                      ? `กำลังผ่อนชำระ: เหลืออีก ${telemetry.loanRemainingMonths} เดือน ($${BALANCE.economy.loanMonthlyPayment}/ด.)`
                      : `วงเงิน $${BALANCE.economy.loanAmount.toLocaleString()} · ผ่อน $${BALANCE.economy.loanMonthlyPayment}/เดือน นาน ${BALANCE.economy.loanMonths} เดือน`}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="take-loan-btn"
                  disabled={telemetry.loanRemainingMonths > 0}
                  onClick={onTakeLoan}
                  className="min-h-[48px] px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-slate-950 font-semibold text-xs cursor-pointer"
                >
                  {telemetry.loanRemainingMonths > 0
                    ? `มีสินเชื่อค้าง (${telemetry.loanRemainingMonths} ด.)`
                    : `กู้เงิน $${BALANCE.economy.loanAmount.toLocaleString()}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* === BULK BULLDOZE CONFIRMATION (>10 tiles, Spec 12 §2) === */}
      {bulkBulldozeReq && (
        <div
          className="fixed inset-0 z-40 pointer-events-auto flex items-center justify-center safe-title-pad"
          style={{ backgroundColor: 'rgba(2, 6, 23, 0.80)' }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="ยืนยันการรื้อถอนจำนวนมาก"
            className="w-full max-w-sm rounded-xl border border-rose-400/40 p-5 text-slate-100"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.97)' }}
          >
            <h2 className="font-display text-lg font-bold text-rose-300">ยืนยันการทุบพื้นที่ขนาดใหญ่</h2>
            <p className="text-sm text-slate-200 mt-2">
              คุณกำลังเลือกทุบพื้นที่จำนวน{' '}
              <strong className="font-mono-tabular text-amber-300">{bulkBulldozeReq.tiles}</strong> ช่อง
              ค่าใช้จ่ายรวม{' '}
              <strong className="font-mono-tabular text-rose-300">
                ${bulkBulldozeReq.cost.toLocaleString()}
              </strong>
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onCancelBulkBulldoze}
                className="min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                data-testid="confirm-bulk-bulldoze-btn"
                onClick={onConfirmBulkBulldoze}
                className="min-h-[48px] rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold cursor-pointer"
              >
                ยืนยันการทุบ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === PAUSE MODAL === */}
      {mode === 'paused' && (
        <div
          className="fixed inset-0 z-20 pointer-events-auto flex items-center justify-center safe-title-pad"
          style={{ backgroundColor: 'rgba(2, 6, 23, 0.72)' }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="พักเกม"
            className="w-full max-w-sm rounded-xl border border-slate-200/15 p-5 sm:p-6 text-slate-100 max-h-[90vh] overflow-y-auto"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.96)' }}
          >
            <h2 className="font-display text-xl font-bold text-slate-50">พักเกม · {telemetry.cityName}</h2>
            <p className="text-sm text-slate-300 mt-1">
              ระบบบันทึกอัตโนมัติทุก 60 วินาทีและเมื่อพักเกม
            </p>

            <div className="grid grid-cols-3 gap-2 my-4 text-center border-y border-slate-200/10 py-3">
              <div>
                <div className="text-xs text-slate-400">อาคาร</div>
                <div className="font-mono-tabular text-base font-semibold">{telemetry.buildingCount}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">ประชากร</div>
                <div className="font-mono-tabular text-base font-semibold">
                  {telemetry.population.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">เงินทุน</div>
                <div className="font-mono-tabular text-base font-semibold">
                  ${telemetry.funds.toLocaleString()}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={onResume}
                className="w-full min-h-[48px] rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm cursor-pointer"
              >
                เล่นต่อ
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="pause-save-btn"
                  onClick={onSaveNow}
                  className="min-h-[48px] rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm cursor-pointer"
                >
                  บันทึกเมือง
                </button>
                <button
                  type="button"
                  data-testid="pause-load-btn"
                  disabled={!hasSave}
                  onClick={() => {
                    onLoadSave();
                    onResume();
                  }}
                  className="min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-100 font-medium text-sm cursor-pointer"
                >
                  โหลดเซฟ
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="new-city-btn"
                  onClick={openNewCityDialog}
                  className="min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium text-sm cursor-pointer"
                >
                  เมืองใหม่
                </button>
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(true)}
                  className="min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium text-sm cursor-pointer"
                >
                  ตั้งค่า
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  onResetCamera();
                  onResume();
                }}
                className="w-full min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium text-sm cursor-pointer"
              >
                รีเซ็ตกล้องและเล่นต่อ
              </button>
              <button
                type="button"
                onClick={onReturnTitle}
                className="w-full min-h-[48px] rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 font-medium text-sm border border-slate-200/10 cursor-pointer"
              >
                กลับเมนูหลัก
              </button>
            </div>
          </div>
        </div>
      )}

      {renderNewCityModal()}
      {renderSettingsModal()}
      {renderAssetReportModal()}
    </div>
  );
};

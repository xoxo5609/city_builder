import {
  BALANCE,
  getPlaceBalance,
  getScaledBuildingStats,
} from './balance';
import { SeededRng } from './rng';
import { computeRoadMask } from './roadAutotile';
import {
  ABANDON_DEMAND_MIN_POP,
  ABANDON_GRACE_SEC,
  CONSTRUCTION_DURATION_SEC,
  CityEconomyStats,
  RECOVER_GRACE_SEC,
  SIM_CYCLE_SECONDS,
  SIM_TICK_SECONDS,
  TRAFFIC_RECALC_COOLDOWN_SEC,
  TaxRates,
  applyBuildingStatsDelta,
  canBuildingUpgrade,
  computeBudgetCycle,
  computeCityHappiness,
  computeTargetRciDemand,
  createEmptyCityStats,
  deriveEconomyAggregates,
  rebuildCityStatsFromGrid,
  recalculateTrafficGrid,
} from './economyAndTraffic';
import {
  FACILITY_CATALOG,
  FacilityType,
  PowerNetworkSummary,
  UtilityScratchBuffers,
  WaterSewageSummary,
  findNearestFireStationRoadPath,
  recalculatePowerGrid,
  recalculateServicesAndEnvironment,
  recalculateWaterAndSewage,
} from './utilitiesAndServices';

export const GRID_SIZE = BALANCE.grid.size;
export const CHUNK_SIZE = BALANCE.grid.chunkSize;
export const CHUNKS_PER_AXIS = Math.floor(GRID_SIZE / CHUNK_SIZE); // 8 * 16 = 128
export const TOTAL_CHUNKS = CHUNKS_PER_AXIS * CHUNKS_PER_AXIS; // 64 chunks

export const enum Terrain {
  Grass = 0,
  Water = 1,
  Mountain = 2,
}

export const enum Zone {
  None = 0,
  Residential = 1,
  Commercial = 2,
  Industrial = 3,
}

export const enum CellFlags {
  None = 0,
  Road = 1,
  Power = 2,
  Water = 4,
  PowerLine = 8,
}

export const enum BuildingState {
  Constructing = 0,
  Active = 1,
  Abandoned = 2,
  Ruined = 3,
}

export type ZoneType = 'R' | 'C' | 'I';
export type CellTerrain = 'land' | 'road' | 'water' | 'park' | 'mountain';

export interface GridCoord {
  x: number;
  y: number;
}

export interface BuildingRecord {
  id: number;
  typeId: number;
  x: number;
  y: number;
  /** Footprint width in tiles (1, 2, or 3) */
  width: number;
  /** Footprint depth in tiles (1, 2, or 3) */
  depth: number;
  /** Vertical 3D building height */
  height: number;
  level: number;
  state: BuildingState;
  zone: ZoneType;
  residents: number;
  jobs: number;
  variant: number;
  tintHex: number;
  seed: number;
  hasPower: boolean;
  hasWater: boolean;
  hasRoadAccess: boolean;
  facilityType?: FacilityType;
  onFire?: boolean;
  stateTimer?: number;
  badTimer?: number;
  goodTimer?: number;
  badConditionSec?: number;
  lastEvaluatedAtSec?: number;
  constructRemainingSec?: number;
  pendingLevel?: number;
  overlayState: number;
}

export interface TreeRecord {
  x: number;
  y: number;
  scale: number;
  tintHex: number;
  seed: number;
}

export interface StreetLightRecord {
  x: number;
  y: number;
  facingX: number;
  facingY: number;
}

export interface VehicleRecord {
  id: number;
  axis: 'x' | 'y';
  laneCoord: number;
  pos: number;
  dir: 1 | -1;
  speed: number;
  tintHex: number;
}

export interface DemandState {
  R: number; // 0..100
  C: number;
  I: number;
}

export interface CellChangedEvent {
  coord: GridCoord;
  index: number;
  indices: number[];
}

export interface ChunkDirtyEvent {
  chunkIndices: number[];
}

export type NetworkDirtyKind = 'power' | 'water' | 'road' | 'services' | 'traffic';

export interface NetworkDirtyEvent {
  network: NetworkDirtyKind;
}

export type BuildingChangeAction =
  | 'added'
  | 'upgraded'
  | 'abandoned'
  | 'recovered'
  | 'ruined'
  | 'removed';

export interface BuildingChangedEvent {
  id: number;
  action: BuildingChangeAction;
}

export interface CommandReasonOut {
  reason: string;
}

export function zoneEnumToType(z: Zone): ZoneType | null {
  if (z === Zone.Residential) return 'R';
  if (z === Zone.Commercial) return 'C';
  if (z === Zone.Industrial) return 'I';
  return null;
}

export function zoneTypeToEnum(z: ZoneType): Zone {
  if (z === 'R') return Zone.Residential;
  if (z === 'C') return Zone.Commercial;
  return Zone.Industrial;
}

export function coordToKey(x: number, y: number): number {
  return y * GRID_SIZE + x;
}

export function getChunkIndex(x: number, y: number): number {
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  return cy * CHUNKS_PER_AXIS + cx;
}

export class SimulationEventBus {
  private cellChangedListeners = new Set<(e: CellChangedEvent) => void>();
  private chunkDirtyListeners = new Set<(e: ChunkDirtyEvent) => void>();
  private roadDirtyListeners = new Set<(coords: GridCoord[]) => void>();
  private zoneDirtyListeners = new Set<(coords: GridCoord[]) => void>();
  private networkDirtyListeners = new Set<(e: NetworkDirtyEvent) => void>();
  private buildingChangedListeners = new Set<(e: BuildingChangedEvent) => void>();
  private statsUpdatedListeners = new Set<(stats: CityEconomyStats) => void>();
  private commandRejectedListeners = new Set<(reason: string) => void>();

  onCellChanged(fn: (e: CellChangedEvent) => void): () => void {
    this.cellChangedListeners.add(fn);
    return () => this.cellChangedListeners.delete(fn);
  }

  onChunkDirty(fn: (e: ChunkDirtyEvent) => void): () => void {
    this.chunkDirtyListeners.add(fn);
    return () => this.chunkDirtyListeners.delete(fn);
  }

  onRoadDirty(fn: (coords: GridCoord[]) => void): () => void {
    this.roadDirtyListeners.add(fn);
    return () => this.roadDirtyListeners.delete(fn);
  }

  onZoneDirty(fn: (coords: GridCoord[]) => void): () => void {
    this.zoneDirtyListeners.add(fn);
    return () => this.zoneDirtyListeners.delete(fn);
  }

  onNetworkDirty(fn: (e: NetworkDirtyEvent) => void): () => void {
    this.networkDirtyListeners.add(fn);
    return () => this.networkDirtyListeners.delete(fn);
  }

  onBuildingChanged(fn: (e: BuildingChangedEvent) => void): () => void {
    this.buildingChangedListeners.add(fn);
    return () => this.buildingChangedListeners.delete(fn);
  }

  onStatsUpdated(fn: (stats: CityEconomyStats) => void): () => void {
    this.statsUpdatedListeners.add(fn);
    return () => this.statsUpdatedListeners.delete(fn);
  }

  onCommandRejected(fn: (reason: string) => void): () => void {
    this.commandRejectedListeners.add(fn);
    return () => this.commandRejectedListeners.delete(fn);
  }

  publishCellChanged(coord: GridCoord, indices?: number[]): void {
    const safeCoord = coord ?? { x: 0, y: 0 };
    const idx = coordToKey(safeCoord.x, safeCoord.y);
    const evt: CellChangedEvent = {
      coord: safeCoord,
      index: idx,
      indices: indices && indices.length > 0 ? indices : [idx],
    };
    this.cellChangedListeners.forEach((fn) => fn(evt));
  }

  publishChunkDirty(chunkIndices: number[]): void {
    const evt: ChunkDirtyEvent = { chunkIndices };
    this.chunkDirtyListeners.forEach((fn) => fn(evt));
  }

  publishRoadDirty(coords: GridCoord[]): void {
    this.roadDirtyListeners.forEach((fn) => fn(coords));
  }

  publishZoneDirty(coords: GridCoord[]): void {
    this.zoneDirtyListeners.forEach((fn) => fn(coords));
  }

  publishNetworkDirty(network: NetworkDirtyKind): void {
    const evt: NetworkDirtyEvent = { network };
    this.networkDirtyListeners.forEach((fn) => fn(evt));
  }

  publishBuildingChanged(id: number, action: BuildingChangeAction): void {
    const evt: BuildingChangedEvent = { id, action };
    this.buildingChangedListeners.forEach((fn) => fn(evt));
  }

  publishStatsUpdated(stats?: CityEconomyStats): void {
    const copy = stats ? { ...stats } : createEmptyCityStats();
    this.statsUpdatedListeners.forEach((fn) => fn(copy));
  }

  publishCommandRejected(reason: string): void {
    this.commandRejectedListeners.forEach((fn) => fn(reason));
  }
}

export interface ICityCommand {
  canExecute(sim: SimulationCore, out?: CommandReasonOut): boolean;
  cost(sim: SimulationCore): number;
  execute(sim: SimulationCore): void;
  undo(sim: SimulationCore): void;
}

/**
 * Compact 128x128 City Grid (~10 bytes/cell across typed arrays = ~160 KB).
 * Spec 02 §1, §3, §4, §5, §6.
 */
export class CityGrid {
  readonly size = GRID_SIZE;
  readonly cellCount = GRID_SIZE * GRID_SIZE;

  // Compact contiguous typed arrays (index = y * GRID_SIZE + x)
  readonly terrains = new Uint8Array(this.cellCount);
  readonly zones = new Uint8Array(this.cellCount);
  readonly flags = new Uint8Array(this.cellCount);
  readonly pollution = new Uint8Array(this.cellCount);
  readonly landValue = new Uint8Array(this.cellCount);
  readonly crime = new Uint8Array(this.cellCount);
  readonly fire = new Uint8Array(this.cellCount);
  readonly fireCoverage = new Uint8Array(this.cellCount);
  readonly policeCoverage = new Uint8Array(this.cellCount);
  readonly healthCoverage = new Uint8Array(this.cellCount);
  readonly educationCoverage = new Uint8Array(this.cellCount);
  readonly traffic = new Uint8Array(this.cellCount);
  readonly buildingIds = new Uint16Array(this.cellCount);

  /** Building registry keyed by buildingId (1..65535) */
  readonly buildingsById = new Map<number, BuildingRecord>();
  /** Dense array of active buildings for O(1) round-robin cursor iteration */
  readonly buildingList: BuildingRecord[] = [];
  /** Chunk building list keyed by anchor chunkIndex */
  readonly chunkBuildings: BuildingRecord[][] = Array.from({ length: TOTAL_CHUNKS }, () => []);

  /** Incremental candidate lists per zone (Spec 02 §3): cells that are zoned, empty, and road-adjacent */
  readonly candidates: Record<ZoneType, Set<number>> = {
    R: new Set<number>(),
    C: new Set<number>(),
    I: new Set<number>(),
  };

  readonly trees: TreeRecord[] = [];
  readonly streetLights: StreetLightRecord[] = [];
  readonly vehicles: VehicleRecord[] = [];
  readonly parks = new Set<number>();

  nextBuildingId = 1;

  constructor() {
    // Baseline land value from balance.json (higher near center/waterfront)
    this.landValue.fill(BALANCE.grid.initialLandValue);
  }

  /** Compatibility accessor for existing Step 01 checks */
  get buildings(): Map<number, BuildingRecord> {
    return this.buildingsById;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.size && y < this.size;
  }

  isRoad(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    return (this.flags[coordToKey(x, y)] & CellFlags.Road) !== 0;
  }

  hasPowerLine(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    return (this.flags[coordToKey(x, y)] & CellFlags.PowerLine) !== 0;
  }

  getRoadMask(x: number, y: number): number {
    return computeRoadMask(x, y, this.size, this.size, (cx, cy) => this.isRoad(cx, cy));
  }

  getTerrainEnum(x: number, y: number): Terrain {
    if (!this.inBounds(x, y)) return Terrain.Water;
    return this.terrains[coordToKey(x, y)] as Terrain;
  }

  getZoneEnum(x: number, y: number): Zone {
    if (!this.inBounds(x, y)) return Zone.None;
    return this.zones[coordToKey(x, y)] as Zone;
  }

  getTerrain(x: number, y: number): CellTerrain {
    if (!this.inBounds(x, y)) return 'water';
    const key = coordToKey(x, y);
    if ((this.flags[key] & CellFlags.Road) !== 0) return 'road';
    const t = this.terrains[key];
    if (t === Terrain.Water) return 'water';
    if (t === Terrain.Mountain) return 'mountain';
    if (this.parks.has(key)) return 'park';
    return 'land';
  }

  setTerrain(x: number, y: number, type: CellTerrain): void {
    if (!this.inBounds(x, y)) return;
    const key = coordToKey(x, y);
    if (type === 'water') {
      this.terrains[key] = Terrain.Water;
      this.flags[key] &= ~CellFlags.Road;
      this.parks.delete(key);
    } else if (type === 'mountain') {
      this.terrains[key] = Terrain.Mountain;
      this.flags[key] &= ~CellFlags.Road;
      this.parks.delete(key);
    } else if (type === 'road') {
      this.terrains[key] = Terrain.Grass;
      this.flags[key] |= CellFlags.Road | CellFlags.Power | CellFlags.Water;
      this.zones[key] = Zone.None;
      this.parks.delete(key);
    } else if (type === 'park') {
      this.terrains[key] = Terrain.Grass;
      this.flags[key] &= ~CellFlags.Road;
      this.parks.add(key);
    } else {
      this.terrains[key] = Terrain.Grass;
      this.flags[key] &= ~CellFlags.Road;
      this.parks.delete(key);
    }
    this.refreshCandidatesAround(x, y);
  }

  hasRoadNeighbor4(x: number, y: number): boolean {
    return (
      this.isRoad(x, y + 1) ||
      this.isRoad(x + 1, y) ||
      this.isRoad(x, y - 1) ||
      this.isRoad(x - 1, y)
    );
  }

  hasFootprintRoadAccess(x: number, y: number, width: number, depth: number): boolean {
    for (let dx = 0; dx < width; dx++) {
      if (this.isRoad(x + dx, y - 1) || this.isRoad(x + dx, y + depth)) return true;
    }
    for (let dy = 0; dy < depth; dy++) {
      if (this.isRoad(x - 1, y + dy) || this.isRoad(x + width, y + dy)) return true;
    }
    return false;
  }

  refreshCandidateCell(x: number, y: number): void {
    if (!this.inBounds(x, y)) return;
    const key = coordToKey(x, y);
    this.candidates.R.delete(key);
    this.candidates.C.delete(key);
    this.candidates.I.delete(key);

    if (this.terrains[key] !== Terrain.Grass) return;
    if ((this.flags[key] & CellFlags.Road) !== 0) return;
    if (this.buildingIds[key] !== 0) return;
    if (!this.hasRoadNeighbor4(x, y)) return;

    const zt = zoneEnumToType(this.zones[key] as Zone);
    if (zt) {
      this.candidates[zt].add(key);
    }
  }

  refreshCandidatesAround(x: number, y: number): void {
    this.refreshCandidateCell(x, y);
    this.refreshCandidateCell(x, y + 1);
    this.refreshCandidateCell(x + 1, y);
    this.refreshCandidateCell(x, y - 1);
    this.refreshCandidateCell(x - 1, y);
  }

  getBuildingAt(x: number, y: number): BuildingRecord | undefined {
    if (!this.inBounds(x, y)) return undefined;
    const id = this.buildingIds[coordToKey(x, y)];
    if (id === 0) return undefined;
    return this.buildingsById.get(id);
  }

  canPlaceBuildingFootprint(x: number, y: number, width: number, depth: number): boolean {
    if (x < 0 || y < 0 || x + width > this.size || y + depth > this.size) return false;
    for (let dy = 0; dy < depth; dy++) {
      for (let dx = 0; dx < width; dx++) {
        const key = coordToKey(x + dx, y + dy);
        if (this.terrains[key] !== Terrain.Grass) return false;
        if ((this.flags[key] & CellFlags.Road) !== 0) return false;
        if (this.buildingIds[key] !== 0) return false;
      }
    }
    return true;
  }

  addBuilding(
    record: Omit<BuildingRecord, 'id' | 'typeId' | 'width' | 'depth' | 'level' | 'state' | 'residents' | 'jobs' | 'hasRoadAccess' | 'hasWater'> &
      Partial<Pick<BuildingRecord, 'id' | 'typeId' | 'width' | 'depth' | 'level' | 'state' | 'residents' | 'jobs' | 'hasRoadAccess' | 'hasWater'>>,
  ): BuildingRecord {
    const id = record.id ?? this.nextBuildingId++;
    if (id >= this.nextBuildingId) {
      this.nextBuildingId = id + 1;
    }

    const width = record.width ?? 1;
    const depth = record.depth ?? 1;
    const level = record.level ?? Math.max(1, Math.min(3, width));

    // Remove any overlapping buildings cleanly first
    for (let dy = 0; dy < depth; dy++) {
      for (let dx = 0; dx < width; dx++) {
        const existing = this.getBuildingAt(record.x + dx, record.y + dy);
        if (existing) {
          this.removeBuildingById(existing.id);
        }
      }
    }

    const isFacility = Boolean(record.facilityType);
    const scaledStats = !isFacility ? getScaledBuildingStats(record.zone, level, width, depth) : null;
    const full: BuildingRecord = {
      id,
      typeId: record.typeId ?? (record.variant + level * 4),
      x: record.x,
      y: record.y,
      width,
      depth,
      height: record.height,
      level,
      state: record.state ?? BuildingState.Active,
      zone: record.zone,
      residents: record.residents ?? (scaledStats ? scaledStats.residents : 0),
      jobs: record.jobs ?? (scaledStats ? scaledStats.jobs : 0),
      variant: record.variant,
      tintHex: record.tintHex,
      seed: record.seed,
      hasPower: record.hasPower,
      hasWater: record.hasWater ?? true,
      hasRoadAccess: record.hasRoadAccess ?? this.hasFootprintRoadAccess(record.x, record.y, width, depth),
      facilityType: record.facilityType,
      onFire: record.onFire ?? false,
      stateTimer: record.stateTimer ?? record.constructRemainingSec ?? 0,
      badTimer: record.badTimer ?? record.badConditionSec ?? 0,
      goodTimer: record.goodTimer ?? 0,
      badConditionSec: record.badTimer ?? record.badConditionSec ?? 0,
      lastEvaluatedAtSec: record.lastEvaluatedAtSec,
      constructRemainingSec: record.stateTimer ?? record.constructRemainingSec ?? 0,
      pendingLevel: record.pendingLevel ?? level,
      overlayState: record.overlayState,
    };

    const zoneEnum = zoneTypeToEnum(full.zone);
    for (let dy = 0; dy < depth; dy++) {
      for (let dx = 0; dx < width; dx++) {
        const cx = full.x + dx;
        const cy = full.y + dy;
        const key = coordToKey(cx, cy);
        this.buildingIds[key] = full.id;
        if (!isFacility) {
          this.zones[key] = zoneEnum;
        }
        this.parks.delete(key);
        this.refreshCandidateCell(cx, cy);
      }
    }

    this.buildingsById.set(full.id, full);
    this.buildingList.push(full);
    const chunkIdx = getChunkIndex(full.x, full.y);
    this.chunkBuildings[chunkIdx].push(full);
    return full;
  }

  removeBuildingAt(x: number, y: number): BuildingRecord | undefined {
    const existing = this.getBuildingAt(x, y);
    if (!existing) return undefined;
    return this.removeBuildingById(existing.id);
  }

  removeBuildingById(id: number): BuildingRecord | undefined {
    const existing = this.buildingsById.get(id);
    if (!existing) return undefined;

    for (let dy = 0; dy < existing.depth; dy++) {
      for (let dx = 0; dx < existing.width; dx++) {
        const cx = existing.x + dx;
        const cy = existing.y + dy;
        if (this.inBounds(cx, cy)) {
          const key = coordToKey(cx, cy);
          if (this.buildingIds[key] === existing.id) {
            this.buildingIds[key] = 0;
          }
          this.refreshCandidateCell(cx, cy);
        }
      }
    }

    this.buildingsById.delete(id);
    const listIdx = this.buildingList.indexOf(existing);
    if (listIdx !== -1) {
      const last = this.buildingList.length - 1;
      if (listIdx !== last) {
        this.buildingList[listIdx] = this.buildingList[last];
      }
      this.buildingList.pop();
    }
    const chunkIdx = getChunkIndex(existing.x, existing.y);
    const list = this.chunkBuildings[chunkIdx];
    const idx = list.indexOf(existing);
    if (idx !== -1) {
      list.splice(idx, 1);
    }
    return existing;
  }

  /**
   * Updates road-access flags on buildings adjacent to (x, y) when a road is added/removed.
   */
  updateNeighborBuildingRoadAccess(x: number, y: number): BuildingRecord[] {
    const affected = new Map<number, BuildingRecord>();
    const dirs = [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ];
    for (const [dx, dy] of dirs) {
      const b = this.getBuildingAt(x + dx, y + dy);
      if (b && !affected.has(b.id)) {
        b.hasRoadAccess = this.hasFootprintRoadAccess(b.x, b.y, b.width, b.depth);
        affected.set(b.id, b);
      }
    }
    return Array.from(affected.values());
  }

  /**
   * Spec 02 §4: Lot Merging.
   * Checks 3x3 (landValue >= 180) first, then 2x2 (landValue >= 120).
   * - All cells must share the same Zone.
   * - Existing buildings overlapping the box must be completely inside the box (never cut in half).
   * - At least one side must touch a Road.
   */
  tryFindMergeLot(
    anchorX: number,
    anchorY: number,
    zone: ZoneType,
  ): { x: number; y: number; width: number; depth: number; avgLandValue: number; containedBuildings: BuildingRecord[] } | null {
    const targetZone = zoneTypeToEnum(zone);
    const sizes: Array<{ w: number; d: number; minLandValue: number }> = [
      { w: 3, d: 3, minLandValue: BALANCE.upgrades.lotMerge.size3x3MinLandValue },
      { w: 2, d: 2, minLandValue: BALANCE.upgrades.lotMerge.size2x2MinLandValue },
    ];

    for (const { w, d, minLandValue } of sizes) {
      // Try offsets so anchorX, anchorY can sit at any corner/cell of the candidate box
      for (let oy = 0; oy < d; oy++) {
        for (let ox = 0; ox < w; ox++) {
          const x0 = anchorX - ox;
          const y0 = anchorY - oy;
          if (x0 < 0 || y0 < 0 || x0 + w > this.size || y0 + d > this.size) continue;
          if (!this.hasFootprintRoadAccess(x0, y0, w, d)) continue;

          let valid = true;
          let lvSum = 0;
          const containedMap = new Map<number, BuildingRecord>();

          for (let dy = 0; dy < d && valid; dy++) {
            for (let dx = 0; dx < w; dx++) {
              const cx = x0 + dx;
              const cy = y0 + dy;
              const key = coordToKey(cx, cy);
              if (
                this.terrains[key] !== Terrain.Grass ||
                (this.flags[key] & CellFlags.Road) !== 0 ||
                this.zones[key] !== targetZone
              ) {
                valid = false;
                break;
              }
              lvSum += this.landValue[key];

              const bId = this.buildingIds[key];
              if (bId !== 0) {
                const b = this.buildingsById.get(bId);
                if (!b || b.facilityType || b.state === BuildingState.Ruined) {
                  valid = false;
                  break;
                }
                // Rule: Existing building must fit COMPLETELY inside [x0..x0+w, y0..y0+d]
                if (b.x < x0 || b.y < y0 || b.x + b.width > x0 + w || b.y + b.depth > y0 + d) {
                  valid = false;
                  break;
                }
                // Don't merge into an already equal/larger lot
                if (b.width >= w && b.depth >= d) {
                  valid = false;
                  break;
                }
                containedMap.set(b.id, b);
              }
            }
          }

          if (!valid) continue;
          const avgLandValue = lvSum / (w * d);
          if (avgLandValue < minLandValue) continue;

          return {
            x: x0,
            y: y0,
            width: w,
            depth: d,
            avgLandValue,
            containedBuildings: Array.from(containedMap.values()),
          };
        }
      }
    }

    return null;
  }
}

export interface FireIncident {
  buildingId: number;
  x: number;
  y: number;
  width: number;
  depth: number;
  height: number;
  remainingSec: number;
  totalDurationSec: number;
  hasFireDispatch: boolean;
  truckPath: GridCoord[];
  truckProgress: number; // 0..1 along truckPath
}

interface UndoEntry {
  cmd: ICityCommand;
  executedAtMs: number;
}

export class SimulationCore {
  readonly events = new SimulationEventBus();
  readonly grid: CityGrid;
  readonly rng = new SeededRng(BALANCE.grid.defaultRngSeed);

  funds = BALANCE.start.money;
  demand: DemandState = { R: BALANCE.economy.emptyCityAttractionR, C: 0, I: 0 };
  taxes: TaxRates = {
    R: BALANCE.start.tax,
    C: BALANCE.start.tax,
    I: BALANCE.start.tax,
  };
  techLevel = 1.0;
  stats: CityEconomyStats = createEmptyCityStats();
  autoGrowthEnabled = true;
  serviceBudgetPct = BALANCE.economy.defaultServiceBudgetPct;
  simSpeedMultiplier = 1;
  cityName = 'เมโทรคอร์';
  loanRemainingMonths = 0;
  negativeFundsMonths = 0;

  powerDirty = false;
  waterDirty = false;
  servicesDirty = false;
  trafficDirty = false;
  trafficCooldownSec = 0;
  avgTrafficLoad = 0;

  powerSummary: PowerNetworkSummary = {
    totalSupplyMW: 0,
    totalDemandMW: 0,
    poweredCount: 0,
    blackoutCount: 0,
    networkCount: 0,
  };
  waterSummary: WaterSewageSummary = {
    waterSupply: 0,
    waterUsed: 0,
    wateredCount: 0,
    unwateredCount: 0,
    sewageProduced: 0,
    treatmentCapacity: 0,
    sewageOverflow: 0,
  };

  readonly activeFires = new Map<number, FireIncident>();
  fireCheckIntervalSec = BALANCE.loop.fireCheckIntervalSec;
  private fireTimer = 0;

  private readonly scratch = new UtilityScratchBuffers();
  private readonly commandQueue: ICityCommand[] = [];
  private readonly undoStack: UndoEntry[] = [];
  private readonly maxUndoHistory: number;
  private readonly fireCandidateScratch: BuildingRecord[] = [];
  private readonly growthCandScratch: number[] = [];

  private readonly dirtyChunks = new Set<number>();
  private readonly dirtyRoads = new Map<number, GridCoord>();
  private readonly dirtyZones = new Map<number, GridCoord>();
  private isStatsDirty = false;
  private growthTimer = 0;
  private simTimeSec = 0;
  private roundRobinTimer = 0;
  private roundRobinCursor = 0;
  private budgetTimer = 0;
  private growthSeedCounter = 1;
  private simAccumulatorSec = 0;

  constructor(grid?: CityGrid, maxUndoHistory = BALANCE.commands.maxUndoHistory) {
    this.grid = grid ?? createInitialCityGrid(500);
    this.maxUndoHistory = Math.max(1, maxUndoHistory);
    this.recalculateAllUtilities();
    this.rebuildIncrementalStats();
    this.avgTrafficLoad = recalculateTrafficGrid(this.grid, this.scratch);
    this.refreshEconomyState(1.0);
  }

  get rngSeed(): number {
    return this.rng.getState();
  }

  set rngSeed(seed: number) {
    this.rng.setState(seed);
  }

  get undoAvailableCount(): number {
    return this.undoStack.length;
  }

  getSimAccumulatorSec(): number {
    return this.simAccumulatorSec;
  }

  getSimTimeSec(): number {
    return this.simTimeSec;
  }

  setSimTimeSec(sec: number): void {
    this.simTimeSec = Math.max(0, sec);
  }

  getGrowthSeedCounter(): number {
    return this.growthSeedCounter;
  }

  setGrowthSeedCounter(val: number): void {
    this.growthSeedCounter = Math.max(1, Math.floor(val));
  }

  getRoundRobinCursor(): number {
    return this.roundRobinCursor;
  }

  setRoundRobinCursor(val: number): void {
    this.roundRobinCursor = Math.max(0, Math.floor(val));
  }

  getBudgetTimer(): number {
    return this.budgetTimer;
  }

  setBudgetTimer(sec: number): void {
    this.budgetTimer = Math.max(0, sec);
  }

  getRoundRobinTimer(): number {
    return this.roundRobinTimer;
  }

  setRoundRobinTimer(sec: number): void {
    this.roundRobinTimer = Math.max(0, sec);
  }

  getGrowthTimer(): number {
    return this.growthTimer;
  }

  setGrowthTimer(sec: number): void {
    this.growthTimer = Math.max(0, sec);
  }

  getFireTimer(): number {
    return this.fireTimer;
  }

  setFireTimer(sec: number): void {
    this.fireTimer = Math.max(0, sec);
  }

  clearUndoHistory(): void {
    this.undoStack.length = 0;
    this.commandQueue.length = 0;
  }

  pruneExpiredUndo(nowMs = Date.now()): void {
    if (this.undoStack.length === 0) return;
    const expireMs = BALANCE.commands.undoExpireSec * 1000;
    let firstValid = 0;
    while (firstValid < this.undoStack.length && nowMs - this.undoStack[firstValid].executedAtMs > expireMs) {
      firstValid++;
    }
    if (firstValid > 0) {
      this.undoStack.splice(0, firstValid);
    }
  }

  markAllForReload(): void {
    for (let i = 0; i < TOTAL_CHUNKS; i++) {
      this.dirtyChunks.add(i);
    }
    this.dirtyRoads.set(0, { x: 0, y: 0 });
    this.dirtyZones.set(0, { x: 0, y: 0 });
    this.markAllUtilitiesDirty();
    this.isStatsDirty = true;
  }

  enqueueCommand(command: ICityCommand): void {
    this.commandQueue.push(command);
  }

  tryUndo(nowMs = Date.now()): boolean {
    this.pruneExpiredUndo(nowMs);
    if (this.undoStack.length === 0) return false;
    const entry = this.undoStack.pop()!;
    entry.cmd.undo(this);
    return true;
  }

  markChunkDirty(chunkIndex: number): void {
    if (chunkIndex >= 0 && chunkIndex < TOTAL_CHUNKS) {
      this.dirtyChunks.add(chunkIndex);
    }
  }

  markRoadDirty(x: number, y: number): void {
    if (this.grid.inBounds(x, y)) {
      if (this.dirtyRoads.size === 0) {
        this.events.publishNetworkDirty('road');
      }
      this.dirtyRoads.set(coordToKey(x, y), { x, y });
    }
  }

  markZoneDirty(x: number, y: number): void {
    if (this.grid.inBounds(x, y)) {
      this.dirtyZones.set(coordToKey(x, y), { x, y });
    }
  }

  markStatsDirty(): void {
    this.isStatsDirty = true;
  }

  markPowerDirty(): void {
    if (!this.powerDirty) {
      this.powerDirty = true;
      this.events.publishNetworkDirty('power');
    }
  }

  markWaterDirty(): void {
    if (!this.waterDirty) {
      this.waterDirty = true;
      this.events.publishNetworkDirty('water');
    }
  }

  markServicesDirty(): void {
    if (!this.servicesDirty) {
      this.servicesDirty = true;
      this.events.publishNetworkDirty('services');
    }
  }

  markTrafficDirty(): void {
    if (!this.trafficDirty) {
      this.trafficDirty = true;
      this.events.publishNetworkDirty('traffic');
    }
  }

  markAllUtilitiesDirty(): void {
    this.markPowerDirty();
    this.markWaterDirty();
    this.markServicesDirty();
    this.markTrafficDirty();
  }

  setServiceBudget(pct: number): void {
    const clamped = Math.max(
      BALANCE.economy.minServiceBudgetPct,
      Math.min(BALANCE.economy.maxServiceBudgetPct, Math.round(pct)),
    );
    if (clamped === this.serviceBudgetPct) return;
    this.serviceBudgetPct = clamped;
    this.markServicesDirty();
    this.isStatsDirty = true;
  }

  setTaxRate(zone: ZoneType, pct: number): void {
    const clamped = Math.max(
      BALANCE.economy.minTaxRate,
      Math.min(BALANCE.economy.maxTaxRate, Math.round(pct)),
    );
    if (this.taxes[zone] === clamped) return;
    this.taxes[zone] = clamped;
    this.refreshEconomyState(0.35);
    this.isStatsDirty = true;
  }

  setSimSpeed(mult: number): void {
    const allowed = BALANCE.loop.speeds;
    let next = 1;
    if (mult <= 0) {
      next = allowed[0] ?? 0;
    } else if (allowed.includes(mult)) {
      next = mult;
    } else {
      next = mult >= 2 ? (allowed[allowed.length - 1] ?? 3) : 1;
    }
    this.simSpeedMultiplier = next;
    this.isStatsDirty = true;
  }

  getEffectiveServiceBudgetPct(): number {
    return this.negativeFundsMonths > BALANCE.economy.negativeFundsPenaltyMonths
      ? 50
      : this.serviceBudgetPct;
  }

  isServicePenaltyActive(): boolean {
    return this.negativeFundsMonths > BALANCE.economy.negativeFundsPenaltyMonths;
  }

  canTakeLoan(): boolean {
    return this.loanRemainingMonths <= 0;
  }

  takeLoan(): boolean {
    if (this.loanRemainingMonths > 0) {
      this.events.publishCommandRejected('มีสินเชื่อค้างชำระอยู่แล้ว สามารถกู้ได้ครั้งละ 1 ก้อน');
      return false;
    }
    this.funds += BALANCE.economy.loanAmount;
    this.loanRemainingMonths = BALANCE.economy.loanMonths;
    if (this.funds >= 0 && this.negativeFundsMonths > 0) {
      this.negativeFundsMonths = 0;
      this.markServicesDirty();
    }
    this.refreshEconomyState(0.2);
    this.isStatsDirty = false;
    this.events.publishStatsUpdated(this.stats);
    return true;
  }

  /**
   * Resets simulation in-place for a brand-new seeded city (Spec 12 §1 เมืองใหม่ + §4 สอนเล่น).
   */
  resetForNewCity(cityName: string, seed: number): void {
    const cleanSeed = ((Math.floor(seed) || 12345) >>> 0) || 1;
    const blank = createStarterBlankCityGrid(cleanSeed);
    const g = this.grid;

    g.terrains.set(blank.terrains);
    g.zones.set(blank.zones);
    g.flags.set(blank.flags);
    g.pollution.fill(0);
    g.landValue.set(blank.landValue);
    g.crime.fill(0);
    g.fire.fill(0);
    g.fireCoverage.fill(0);
    g.policeCoverage.fill(0);
    g.healthCoverage.fill(0);
    g.educationCoverage.fill(0);
    g.traffic.fill(0);
    g.buildingIds.fill(0);

    g.buildingsById.clear();
    g.buildingList.length = 0;
    for (let i = 0; i < TOTAL_CHUNKS; i++) {
      g.chunkBuildings[i].length = 0;
    }
    g.candidates.R.clear();
    g.candidates.C.clear();
    g.candidates.I.clear();
    g.parks.clear();
    g.trees.length = 0;
    g.trees.push(...blank.trees);
    g.streetLights.length = 0;
    g.vehicles.length = 0;
    g.nextBuildingId = 1;

    this.cityName = cityName.trim() || 'นครใหม่';
    this.rng.setState(cleanSeed);
    this.funds = BALANCE.start.money;
    this.taxes = {
      R: BALANCE.start.tax,
      C: BALANCE.start.tax,
      I: BALANCE.start.tax,
    };
    this.serviceBudgetPct = BALANCE.economy.defaultServiceBudgetPct;
    this.techLevel = 1.0;
    this.autoGrowthEnabled = true;
    this.simSpeedMultiplier = 1;
    this.loanRemainingMonths = 0;
    this.negativeFundsMonths = 0;
    this.activeFires.clear();
    this.clearUndoHistory();
    this.simTimeSec = 0;
    this.budgetTimer = 0;
    this.roundRobinTimer = 0;
    this.roundRobinCursor = 0;
    this.growthTimer = 0;
    this.fireTimer = 0;
    this.growthSeedCounter = 1;
    this.simAccumulatorSec = 0;

    this.demand = { R: BALANCE.economy.emptyCityAttractionR, C: 0, I: 0 };
    this.recalculateAllUtilities();
    this.rebuildIncrementalStats();
    this.avgTrafficLoad = recalculateTrafficGrid(this.grid, this.scratch);
    this.refreshEconomyState(1.0);
    this.markAllForReload();
    this.events.publishStatsUpdated(this.stats);
  }

  rebuildIncrementalStats(): void {
    this.stats = rebuildCityStatsFromGrid(this.grid, this.techLevel);
  }

  refreshEconomyState(lerpFactor = BALANCE.economy.demandLerpFactor): void {
    deriveEconomyAggregates(this.stats);
    const hLerp = lerpFactor >= 1 ? 1 : BALANCE.economy.happinessLerpFactor;
    this.stats.happiness = computeCityHappiness(
      this.grid,
      this.stats,
      this.taxes,
      this.stats.happiness,
      hLerp,
    );
    const target = computeTargetRciDemand(this.stats, this.taxes);
    const clampD = (v: number) => (Number.isFinite(v) ? Math.max(-100, Math.min(100, v)) : 0);
    this.demand.R = clampD(this.demand.R + (target.R - this.demand.R) * lerpFactor);
    this.demand.C = clampD(this.demand.C + (target.C - this.demand.C) * lerpFactor);
    this.demand.I = clampD(this.demand.I + (target.I - this.demand.I) * lerpFactor);

    const budget = computeBudgetCycle(
      this.grid,
      this.stats,
      this.taxes,
      this.getEffectiveServiceBudgetPct(),
      this.loanRemainingMonths,
    );
    this.stats.taxIncome = budget.taxIncome;
    this.stats.upkeepCost = budget.upkeepCost;
    this.stats.loanPayment = budget.loanPayment;
    this.stats.netIncome = budget.netIncome;
    this.stats.loanRemainingMonths = this.loanRemainingMonths;
    this.stats.negativeFundsMonths = this.negativeFundsMonths;
    this.stats.servicePenaltyActive = this.isServicePenaltyActive();
  }

  recalculatePower(): void {
    const prevPower = new Map<number, boolean>();
    for (const b of this.grid.buildingsById.values()) {
      prevPower.set(b.id, b.hasPower);
    }
    this.powerSummary = recalculatePowerGrid(this.grid, this.scratch);
    this.powerDirty = false;
    let factoryChanged = false;
    for (const b of this.grid.buildingsById.values()) {
      if (prevPower.get(b.id) !== b.hasPower) {
        this.markChunkDirty(getChunkIndex(b.x, b.y));
        if (b.zone === 'I' && !b.facilityType) factoryChanged = true;
      }
    }
    if (factoryChanged) {
      this.rebuildIncrementalStats();
    }
    this.isStatsDirty = true;
  }

  recalculateWater(): void {
    const prevOverflow = this.waterSummary.sewageOverflow;
    const prevWater = new Map<number, boolean>();
    for (const b of this.grid.buildingsById.values()) {
      prevWater.set(b.id, b.hasWater);
    }
    this.waterSummary = recalculateWaterAndSewage(this.grid, this.scratch);
    this.waterDirty = false;
    let factoryChanged = false;
    for (const b of this.grid.buildingsById.values()) {
      if (prevWater.get(b.id) !== b.hasWater) {
        this.markChunkDirty(getChunkIndex(b.x, b.y));
        if (b.zone === 'I' && !b.facilityType) factoryChanged = true;
      }
    }
    if (factoryChanged) {
      this.rebuildIncrementalStats();
    }
    if (this.waterSummary.sewageOverflow > 0 || this.waterSummary.sewageOverflow !== prevOverflow) {
      this.markServicesDirty();
    }
    this.isStatsDirty = true;
  }

  recalculateServices(): void {
    recalculateServicesAndEnvironment(
      this.grid,
      this.getEffectiveServiceBudgetPct(),
      this.waterSummary.sewageOverflow,
      this.waterSummary.sewageProduced,
      this.scratch,
    );
    this.servicesDirty = false;
    this.isStatsDirty = true;
  }

  recalculateAllUtilities(): void {
    this.recalculatePower();
    this.recalculateWater();
    this.recalculateServices();
  }

  processCommandQueue(nowMs = Date.now()): void {
    const reasonOut: CommandReasonOut = { reason: '' };
    while (this.commandQueue.length > 0) {
      const cmd = this.commandQueue.shift()!;
      reasonOut.reason = '';
      if (cmd.canExecute(this, reasonOut)) {
        cmd.execute(this);
        this.pushUndo(cmd, nowMs);
      } else {
        this.events.publishCommandRejected(reasonOut.reason || 'ไม่สามารถดำเนินการได้');
      }
    }
  }

  /**
   * Spec 07 §3 Fixed-step game loop accumulator:
   * - acc += deltaTime * speed (speed = 0, 1, 3)
   * - while acc >= 2.0 and steps < 3: tick(2.0); acc -= 2.0
   * - if acc >= 2.0 remaining, discard to prevent spiral-of-death after app pause.
   */
  stepFrame(rawDeltaSec: number, nowMs = Date.now()): number {
    this.processCommandQueue(nowMs);
    this.pruneExpiredUndo(nowMs);

    if (this.simSpeedMultiplier <= 0) {
      return 0;
    }

    this.simAccumulatorSec += Math.max(0, rawDeltaSec) * this.simSpeedMultiplier;
    const stepSec = BALANCE.loop.fixedStepSec;
    const maxSteps = BALANCE.loop.maxStepsPerFrame;
    let steps = 0;

    while (this.simAccumulatorSec >= stepSec && steps < maxSteps) {
      this.tickFixed(stepSec);
      this.simAccumulatorSec -= stepSec;
      steps++;
    }

    if (this.simAccumulatorSec >= stepSec) {
      this.simAccumulatorSec = 0;
    }
    return steps;
  }

  /**
   * Advances simulation time by rawDt * simSpeedMultiplier (direct stepping for tests & fixed ticks).
   */
  tick(rawDt: number): void {
    const dt = Math.max(0, rawDt) * this.simSpeedMultiplier;
    this.tickFixed(dt);
  }

  private tickFixed(dt: number): void {
    if (dt <= 0) return;

    this.simTimeSec += dt;

    if (this.trafficCooldownSec > 0) {
      this.trafficCooldownSec = Math.max(0, this.trafficCooldownSec - dt);
    }

    this.stepActiveFires(dt);

    const tickSec = BALANCE.time.tickSec;
    const budgetInterval = BALANCE.time.monthSec;

    this.roundRobinTimer += dt;
    while (this.roundRobinTimer >= tickSec) {
      this.roundRobinTimer -= tickSec;

      // Spec 09 §2 Step 1: Dirty networks: power -> water -> services -> pollution -> landValue
      if (this.powerDirty) {
        this.recalculatePower();
      }
      if (this.waterDirty) {
        this.recalculateWater();
      }
      if (this.servicesDirty) {
        this.recalculateServices();
      }
      if (this.trafficDirty && this.trafficCooldownSec <= 0) {
        this.avgTrafficLoad = recalculateTrafficGrid(this.grid, this.scratch);
        this.trafficDirty = false;
        this.trafficCooldownSec = TRAFFIC_RECALC_COOLDOWN_SEC;
      }

      // Spec 09 §2 Step 2: Round-robin (abandon/recover/upgrade/finish construction using game time)
      this.stepConstructions(tickSec);
      this.runRoundRobinTick();

      // Spec 09 §2 Steps 3 & 4: Aggregate city stats + Happiness & Demand
      this.refreshEconomyState(BALANCE.economy.demandLerpFactor);

      // Spec 09 §2 Step 5: Spawn new buildings
      if (this.autoGrowthEnabled) {
        this.runGrowthTick();
      }

      // Spec 09 §2 Step 6: Monthly cycle: tax -> upkeep -> loan -> neg-funds check -> random fire
      this.budgetTimer += tickSec;
      while (this.budgetTimer >= budgetInterval) {
        this.budgetTimer -= budgetInterval;
        const budget = computeBudgetCycle(
          this.grid,
          this.stats,
          this.taxes,
          this.getEffectiveServiceBudgetPct(),
          this.loanRemainingMonths,
        );
        this.funds += budget.netIncome;
        if (this.loanRemainingMonths > 0) {
          this.loanRemainingMonths--;
        }
        const wasPenalty = this.isServicePenaltyActive();
        if (this.funds < 0) {
          this.negativeFundsMonths++;
        } else {
          this.negativeFundsMonths = 0;
        }
        const isPenalty = this.isServicePenaltyActive();
        if (wasPenalty !== isPenalty) {
          this.markServicesDirty();
        }
        this.stats.taxIncome = budget.taxIncome;
        this.stats.upkeepCost = budget.upkeepCost;
        this.stats.loanPayment = budget.loanPayment;
        this.stats.netIncome = budget.netIncome;
        this.stats.loanRemainingMonths = this.loanRemainingMonths;
        this.stats.negativeFundsMonths = this.negativeFundsMonths;
        this.stats.servicePenaltyActive = isPenalty;
      }

      this.fireTimer += tickSec;
      while (this.fireTimer >= this.fireCheckIntervalSec) {
        this.fireTimer -= this.fireCheckIntervalSec;
        this.runFireCheck();
      }

      // Spec 09 §2 Step 7: Emit StatsUpdated
      this.isStatsDirty = false;
      this.events.publishStatsUpdated(this.stats);
    }
  }

  private stepConstructions(dt: number): void {
    const list = this.grid.buildingList;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.state !== BuildingState.Constructing) continue;
      const nextTimer = (b.stateTimer ?? b.constructRemainingSec ?? 0) - dt;
      b.stateTimer = nextTimer;
      b.constructRemainingSec = nextTimer;
      if (nextTimer <= 0) {
        const nextLvl = Math.min(3, b.pendingLevel ?? b.level + 1);
        b.state = BuildingState.Active;
        b.stateTimer = 0;
        b.constructRemainingSec = 0;
        b.badTimer = 0;
        b.badConditionSec = 0;
        b.goodTimer = 0;
        b.level = nextLvl;
        b.height += 0.95;
        const scaled = getScaledBuildingStats(b.zone, b.level, b.width, b.depth);
        b.residents = scaled.residents;
        b.jobs = scaled.jobs;
        applyBuildingStatsDelta(this.stats, b, 1, this.techLevel);
        this.markChunkDirty(getChunkIndex(b.x, b.y));
        this.markPowerDirty();
        this.markWaterDirty();
        if (b.zone === 'I') {
          this.markServicesDirty();
        }
        this.markTrafficDirty();
        this.markStatsDirty();
        this.events.publishBuildingChanged(b.id, 'upgraded');
      }
    }
  }

  /**
   * Spec 04 §6: Round-robin evaluation across buildingList (30s full cycle, 2s tick).
   */
  runRoundRobinTick(): void {
    const list = this.grid.buildingList;
    if (list.length === 0) return;

    const batch = Math.ceil((list.length * SIM_TICK_SECONDS) / SIM_CYCLE_SECONDS);
    for (let k = 0; k < batch && list.length > 0; k++) {
      this.roundRobinCursor = (this.roundRobinCursor + 1) % list.length;
      const b = list[this.roundRobinCursor];
      if (b) {
        this.evaluateBuilding(b);
      }
    }
  }

  private evaluateBuilding(b: BuildingRecord): void {
    if (b.facilityType || b.state === BuildingState.Ruined || b.state === BuildingState.Constructing) {
      return;
    }

    if (b.lastEvaluatedAtSec === undefined) {
      b.lastEvaluatedAtSec = this.simTimeSec;
    }
    const elapsed = Math.max(0, this.simTimeSec - b.lastEvaluatedAtSec);
    b.lastEvaluatedAtSec = this.simTimeSec;

    const idx = coordToKey(b.x, b.y);
    const pol = this.grid.pollution[idx];
    const zoneDemand = this.demand[b.zone];
    // Spec 06 §3: demand < -30 only triggers abandonment when totalPopulation >= 100
    const lowDemandBad =
      this.stats.totalPopulation >= ABANDON_DEMAND_MIN_POP &&
      zoneDemand < BALANCE.buildingRules.abandonDemandThreshold;
    const badCondition =
      !b.hasPower ||
      !b.hasWater ||
      !b.hasRoadAccess ||
      lowDemandBad ||
      (b.zone === 'R' && pol > BALANCE.buildingRules.abandonPollutionR);

    if (b.state === BuildingState.Active) {
      if (badCondition) {
        b.badTimer = (b.badTimer ?? b.badConditionSec ?? 0) + elapsed;
        b.badConditionSec = b.badTimer;
        b.goodTimer = 0;
        if (b.badTimer >= ABANDON_GRACE_SEC) {
          applyBuildingStatsDelta(this.stats, b, -1, this.techLevel);
          b.state = BuildingState.Abandoned;
          b.badTimer = 0;
          b.badConditionSec = 0;
          b.goodTimer = 0;
          this.markChunkDirty(getChunkIndex(b.x, b.y));
          this.markPowerDirty();
          this.markWaterDirty();
          this.markTrafficDirty();
          this.markStatsDirty();
          this.events.publishBuildingChanged(b.id, 'abandoned');
        }
      } else {
        b.badTimer = 0;
        b.badConditionSec = 0;
        if (b.level < 3) {
          const nextLevel = (b.level + 1) as 2 | 3;
          if (canBuildingUpgrade(this.grid, b, nextLevel, zoneDemand)) {
            applyBuildingStatsDelta(this.stats, b, -1, this.techLevel);
            b.state = BuildingState.Constructing;
            b.stateTimer = CONSTRUCTION_DURATION_SEC;
            b.constructRemainingSec = CONSTRUCTION_DURATION_SEC;
            b.badTimer = 0;
            b.badConditionSec = 0;
            b.goodTimer = 0;
            b.pendingLevel = nextLevel;
            this.markChunkDirty(getChunkIndex(b.x, b.y));
            this.markStatsDirty();
          }
        }
      }
    } else if (b.state === BuildingState.Abandoned) {
      if (!badCondition) {
        b.badTimer = 0;
        b.badConditionSec = 0;
        b.goodTimer = (b.goodTimer ?? 0) + elapsed;
        // Spec 06 §3: Abandoned buildings recover after 60s of continuous good conditions
        if (b.goodTimer >= RECOVER_GRACE_SEC) {
          b.state = BuildingState.Active;
          b.goodTimer = 0;
          b.badTimer = 0;
          b.badConditionSec = 0;
          applyBuildingStatsDelta(this.stats, b, 1, this.techLevel);
          this.markChunkDirty(getChunkIndex(b.x, b.y));
          this.markPowerDirty();
          this.markWaterDirty();
          this.markTrafficDirty();
          this.markStatsDirty();
          this.events.publishBuildingChanged(b.id, 'recovered');
        }
      } else {
        b.goodTimer = 0;
      }
    }
  }

  /**
   * Spec 03 §5 + Spec 07 §4: Uses single seedable RNG for fire check.
   */
  runFireCheck(options?: { forced?: boolean; roll?: number; targetId?: number }): FireIncident | null {
    const candidates = this.fireCandidateScratch;
    candidates.length = 0;
    for (let i = 0; i < this.grid.buildingList.length; i++) {
      const b = this.grid.buildingList[i];
      if (b.state === BuildingState.Active && !b.facilityType && !b.onFire) {
        candidates.push(b);
      }
    }
    if (candidates.length === 0) return null;

    let target: BuildingRecord | undefined;
    if (options?.targetId !== undefined) {
      target = this.grid.buildingsById.get(options.targetId);
    } else {
      const idx = this.rng.nextInt(candidates.length);
      target = candidates[idx];
      this.growthSeedCounter++;
    }
    if (!target || target.state !== BuildingState.Active || target.onFire) return null;

    const cov = this.grid.fireCoverage[coordToKey(target.x, target.y)];
    const baseRisk = BALANCE.economy.fireBaseRisk[target.zone];
    const probability = baseRisk * (1 - cov / 255);
    const roll = options?.roll ?? this.rng.next();
    if (!options?.forced && roll >= probability) {
      return null;
    }

    const dispatch = findNearestFireStationRoadPath(this.grid, target, this.scratch);
    const hasFireDispatch = dispatch !== null;
    const truckPath = dispatch ? dispatch.path : [];
    const totalDurationSec = hasFireDispatch
      ? Math.max(4, Math.min(12, 3 + truckPath.length * 0.25))
      : 8;

    target.onFire = true;
    const incident: FireIncident = {
      buildingId: target.id,
      x: target.x,
      y: target.y,
      width: target.width,
      depth: target.depth,
      height: target.height,
      remainingSec: totalDurationSec,
      totalDurationSec,
      hasFireDispatch,
      truckPath,
      truckProgress: 0,
    };
    this.activeFires.set(target.id, incident);
    this.markChunkDirty(getChunkIndex(target.x, target.y));
    this.markStatsDirty();
    return incident;
  }

  stepActiveFires(dt: number): void {
    if (this.activeFires.size === 0) return;

    for (const [id, fire] of this.activeFires.entries()) {
      const b = this.grid.buildingsById.get(id);
      if (!b || b.state === BuildingState.Ruined) {
        this.activeFires.delete(id);
        continue;
      }

      fire.remainingSec -= dt;
      if (fire.hasFireDispatch) {
        const elapsed = fire.totalDurationSec - Math.max(0, fire.remainingSec);
        fire.truckProgress = Math.min(1, elapsed / Math.max(0.1, fire.totalDurationSec * 0.72));
      }

      if (fire.remainingSec <= 0) {
        b.onFire = false;
        this.activeFires.delete(id);
        if (!fire.hasFireDispatch) {
          // No Fire Station road connection: building burns down to ruins
          applyBuildingStatsDelta(this.stats, b, -1, this.techLevel);
          b.state = BuildingState.Ruined;
          b.hasPower = false;
          b.hasWater = false;
          b.residents = 0;
          b.jobs = 0;
          b.tintHex = 0x292524;
          b.height = Math.max(0.45, b.height * 0.35);
          this.markAllUtilitiesDirty();
          this.events.publishBuildingChanged(b.id, 'ruined');
        }
        this.markChunkDirty(getChunkIndex(b.x, b.y));
        this.markStatsDirty();
      }
    }
  }

  /**
   * Spec 02 §3 & §4 + Spec 06 §1 + Spec 07 §4:
   * Spawns up to demand > 0 ? min(5, ceil(demand / 20.0)) : 0 buildings per zone using single seedable RNG.
   */
  runGrowthTick(): number {
    let spawned = 0;
    const zones: ZoneType[] = ['R', 'C', 'I'];
    const candList = this.growthCandScratch;

    for (let zi = 0; zi < zones.length; zi++) {
      const zone = zones[zi];
      const dVal = this.demand[zone];
      if (dVal <= 0) continue;
      const budget = Math.min(
        BALANCE.buildingRules.maxGrowthPerZonePerTick,
        Math.ceil(dVal / BALANCE.buildingRules.growthDemandDivisor),
      );
      const candSet = this.grid.candidates[zone];
      if (candSet.size === 0 || budget === 0) continue;

      candList.length = 0;
      for (const k of candSet) {
        candList.push(k);
      }
      for (let i = 0; i < budget && candList.length > 0; i++) {
        const pickIdx = this.rng.nextInt(candList.length);
        const lastIdx = candList.length - 1;
        const key = candList[pickIdx];
        candList[pickIdx] = candList[lastIdx];
        candList.pop();
        this.growthSeedCounter++;

        const cx = key % GRID_SIZE;
        const cy = Math.floor(key / GRID_SIZE);

        if (!this.grid.canPlaceBuildingFootprint(cx, cy, 1, 1)) {
          this.grid.refreshCandidateCell(cx, cy);
          continue;
        }
        if (!this.grid.hasRoadNeighbor4(cx, cy)) {
          this.grid.refreshCandidateCell(cx, cy);
          continue;
        }

        // Check lot merging first (3x3 then 2x2)
        const merge = this.grid.tryFindMergeLot(cx, cy, zone);
        const frac = this.rng.next();

        if (merge) {
          for (let m = 0; m < merge.containedBuildings.length; m++) {
            const prevB = merge.containedBuildings[m];
            this.markChunkDirty(getChunkIndex(prevB.x, prevB.y));
            applyBuildingStatsDelta(this.stats, prevB, -1, this.techLevel);
            this.grid.removeBuildingById(prevB.id);
            this.events.publishBuildingChanged(prevB.id, 'removed');
          }
          const heightBonus = merge.width === 3 ? 2.4 : 1.3;
          const b = this.grid.addBuilding({
            x: merge.x,
            y: merge.y,
            width: merge.width,
            depth: merge.depth,
            level: merge.width,
            zone,
            variant: Math.floor(frac * 4),
            height: pickHeightForZone(zone, frac) + heightBonus,
            tintHex: pickTintForZone(zone, frac),
            seed: Math.round(frac * 10000) / 100,
            hasPower: true,
            lastEvaluatedAtSec: this.simTimeSec,
            overlayState: 0,
          });
          applyBuildingStatsDelta(this.stats, b, 1, this.techLevel);
          this.markChunkDirty(getChunkIndex(b.x, b.y));
          this.events.publishBuildingChanged(b.id, 'added');
          spawned++;
        } else {
          const b = this.grid.addBuilding({
            x: cx,
            y: cy,
            width: 1,
            depth: 1,
            level: 1,
            zone,
            variant: Math.floor(frac * 4),
            height: pickHeightForZone(zone, frac),
            tintHex: pickTintForZone(zone, frac),
            seed: Math.round(frac * 10000) / 100,
            hasPower: true,
            lastEvaluatedAtSec: this.simTimeSec,
            overlayState: 0,
          });
          applyBuildingStatsDelta(this.stats, b, 1, this.techLevel);
          this.markChunkDirty(getChunkIndex(b.x, b.y));
          this.events.publishBuildingChanged(b.id, 'added');
          spawned++;
        }
      }
    }

    if (spawned > 0) {
      this.markAllUtilitiesDirty();
      this.markStatsDirty();
    }
    return spawned;
  }

  /**
   * Attempts to upgrade an existing building by +1 level if it still has road access.
   */
  tryUpgradeBuilding(x: number, y: number): boolean {
    const b = this.grid.getBuildingAt(x, y);
    if (!b || b.facilityType) return false;
    b.hasRoadAccess = this.grid.hasFootprintRoadAccess(b.x, b.y, b.width, b.depth);
    if (!b.hasRoadAccess || b.state === BuildingState.Abandoned || b.state === BuildingState.Ruined || b.level >= 3) {
      return false;
    }
    applyBuildingStatsDelta(this.stats, b, -1, this.techLevel);
    b.level += 1;
    b.height += 0.9;
    const scaled = getScaledBuildingStats(b.zone, b.level, b.width, b.depth);
    b.residents = scaled.residents;
    b.jobs = scaled.jobs;
    applyBuildingStatsDelta(this.stats, b, 1, this.techLevel);
    this.markChunkDirty(getChunkIndex(b.x, b.y));
    this.markPowerDirty();
    this.markWaterDirty();
    if (b.zone === 'I') {
      this.markServicesDirty();
    }
    this.markTrafficDirty();
    this.markStatsDirty();
    this.events.publishBuildingChanged(b.id, 'upgraded');
    return true;
  }

  /**
   * Spec 03 §1 & Spec 04 §8 & Spec 07 §3:
   * Event-Driven LateUpdate recalculation of dirty networks, layers & throttled traffic BFS.
   */
  flushEndOfFrame(forceTraffic = false): void {
    if (this.powerDirty) {
      this.recalculatePower();
    }
    if (this.waterDirty) {
      this.recalculateWater();
    }
    if (this.servicesDirty) {
      this.recalculateServices();
    }
    if (this.trafficDirty && (forceTraffic || this.trafficCooldownSec <= 0)) {
      this.avgTrafficLoad = recalculateTrafficGrid(this.grid, this.scratch);
      this.trafficDirty = false;
      this.trafficCooldownSec = TRAFFIC_RECALC_COOLDOWN_SEC;
      this.isStatsDirty = true;
    }

    if (this.dirtyRoads.size > 0) {
      const coords = Array.from(this.dirtyRoads.values());
      this.dirtyRoads.clear();
      this.events.publishRoadDirty(coords);
      this.isStatsDirty = true;
    }
    if (this.dirtyZones.size > 0) {
      const coords = Array.from(this.dirtyZones.values());
      this.dirtyZones.clear();
      this.events.publishZoneDirty(coords);
      this.isStatsDirty = true;
    }
    if (this.dirtyChunks.size > 0) {
      const indices = Array.from(this.dirtyChunks);
      this.dirtyChunks.clear();
      this.events.publishChunkDirty(indices);
      this.isStatsDirty = true;
    }
    if (this.isStatsDirty) {
      this.isStatsDirty = false;
      this.refreshEconomyState(BALANCE.economy.demandLerpFactor);
      this.events.publishStatsUpdated(this.stats);
    }
  }

  private pushUndo(cmd: ICityCommand, nowMs = Date.now()): void {
    this.pruneExpiredUndo(nowMs);
    this.undoStack.push({ cmd, executedAtMs: nowMs });
    while (this.undoStack.length > this.maxUndoHistory) {
      this.undoStack.shift();
    }
  }
}

interface ZoneCellBackup {
  x: number;
  y: number;
  prevZone: number;
  prevPark: boolean;
}

function hasEnoughFunds(sim: SimulationCore, amount: number, out?: CommandReasonOut): boolean {
  if (sim.funds < 0) {
    if (out) {
      out.reason = `เงินติดลบ ($${Math.floor(sim.funds)}) ไม่สามารถสร้างของใหม่ได้`;
    }
    return false;
  }
  if (sim.funds < amount) {
    if (out) {
      out.reason = `เงินไม่พอ (ต้องการ $${amount} มี $${Math.floor(sim.funds)})`;
    }
    return false;
  }
  return true;
}

/**
 * Spec 02 §2: Drag-rectangle zone painting command.
 * Skips roads, water, mountains, and existing buildings; stores exact cell backups for Undo.
 */
export class PaintZoneCommand implements ICityCommand {
  private readonly x0: number;
  private readonly y0: number;
  private readonly x1: number;
  private readonly y1: number;
  private readonly targetZone: Zone;
  private backups: ZoneCellBackup[] = [];
  private totalCost = 0;

  constructor(x0: number, y0: number, x1: number, y1: number, zone: ZoneType | null) {
    this.x0 = Math.max(0, Math.min(x0, x1));
    this.y0 = Math.max(0, Math.min(y0, y1));
    this.x1 = Math.min(GRID_SIZE - 1, Math.max(x0, x1));
    this.y1 = Math.min(GRID_SIZE - 1, Math.max(y0, y1));
    this.targetZone = zone ? zoneTypeToEnum(zone) : Zone.None;
  }

  static previewCost(grid: CityGrid, x0: number, y0: number, x1: number, y1: number): { validTiles: number; cost: number } {
    const minX = Math.max(0, Math.min(x0, x1));
    const minY = Math.max(0, Math.min(y0, y1));
    const maxX = Math.min(GRID_SIZE - 1, Math.max(x0, x1));
    const maxY = Math.min(GRID_SIZE - 1, Math.max(y0, y1));
    let validTiles = 0;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const key = coordToKey(x, y);
        if (
          grid.terrains[key] === Terrain.Grass &&
          (grid.flags[key] & CellFlags.Road) === 0 &&
          grid.buildingIds[key] === 0
        ) {
          validTiles++;
        }
      }
    }
    return { validTiles, cost: validTiles * getPlaceBalance('zone').cost };
  }

  cost(sim: SimulationCore): number {
    let changed = 0;
    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        if (
          sim.grid.terrains[key] !== Terrain.Grass ||
          (sim.grid.flags[key] & CellFlags.Road) !== 0 ||
          sim.grid.buildingIds[key] !== 0
        ) {
          continue;
        }
        const prevZone = sim.grid.zones[key];
        const prevPark = sim.grid.parks.has(key);
        if (prevZone === this.targetZone && !prevPark) continue;
        changed++;
      }
    }
    return changed * getPlaceBalance('zone').cost;
  }

  canExecute(sim: SimulationCore, out?: CommandReasonOut): boolean {
    const cmdCost = this.cost(sim);
    if (cmdCost <= 0) {
      if (out) out.reason = 'ไม่มีพื้นที่ว่างสำหรับกำหนดโซน';
      return false;
    }
    return hasEnoughFunds(sim, cmdCost, out);
  }

  execute(sim: SimulationCore): void {
    this.backups = [];
    let changed = 0;
    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        if (
          sim.grid.terrains[key] !== Terrain.Grass ||
          (sim.grid.flags[key] & CellFlags.Road) !== 0 ||
          sim.grid.buildingIds[key] !== 0
        ) {
          continue;
        }
        const prevZone = sim.grid.zones[key];
        const prevPark = sim.grid.parks.has(key);
        if (prevZone === this.targetZone && !prevPark) continue;

        this.backups.push({ x, y, prevZone, prevPark });
        sim.grid.zones[key] = this.targetZone;
        if (this.targetZone !== Zone.None) {
          sim.grid.parks.delete(key);
        }
        sim.grid.refreshCandidateCell(x, y);
        sim.markZoneDirty(x, y);
        changed++;
      }
    }
    this.totalCost = changed * getPlaceBalance('zone').cost;
    sim.funds -= this.totalCost;
    sim.markStatsDirty();
  }

  undo(sim: SimulationCore): void {
    for (const b of this.backups) {
      const key = coordToKey(b.x, b.y);
      sim.grid.zones[key] = b.prevZone;
      if (b.prevPark) sim.grid.parks.add(key);
      else sim.grid.parks.delete(key);
      sim.grid.refreshCandidateCell(b.x, b.y);
      sim.markZoneDirty(b.x, b.y);
    }
    sim.funds += this.totalCost;
    sim.markStatsDirty();
  }
}

interface RoadCellBackup {
  x: number;
  y: number;
  prevFlags: number;
  prevZone: number;
  prevPark: boolean;
}

/**
 * Spec 02 §5 & §6: Places road tiles (conducting power & water) and updates only tile + 4 neighbors.
 */
export class PlaceRoadCommand implements ICityCommand {
  private readonly x0: number;
  private readonly y0: number;
  private readonly x1: number;
  private readonly y1: number;
  private backups: RoadCellBackup[] = [];
  private totalCost = 0;

  constructor(x0: number, y0: number, x1: number, y1: number) {
    this.x0 = Math.max(0, Math.min(x0, x1));
    this.y0 = Math.max(0, Math.min(y0, y1));
    this.x1 = Math.min(GRID_SIZE - 1, Math.max(x0, x1));
    this.y1 = Math.min(GRID_SIZE - 1, Math.max(y0, y1));
  }

  cost(sim: SimulationCore): number {
    let tiles = 0;
    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        if (
          sim.grid.terrains[key] === Terrain.Grass &&
          (sim.grid.flags[key] & CellFlags.Road) === 0 &&
          sim.grid.buildingIds[key] === 0
        ) {
          tiles++;
        }
      }
    }
    return tiles * getPlaceBalance('road').cost;
  }

  canExecute(sim: SimulationCore, out?: CommandReasonOut): boolean {
    const cmdCost = this.cost(sim);
    if (cmdCost <= 0) {
      if (out) out.reason = 'ไม่มีพื้นที่ว่างสำหรับสร้างถนน';
      return false;
    }
    return hasEnoughFunds(sim, cmdCost, out);
  }

  execute(sim: SimulationCore): void {
    this.backups = [];
    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        if (
          sim.grid.terrains[key] !== Terrain.Grass ||
          (sim.grid.flags[key] & CellFlags.Road) !== 0 ||
          sim.grid.buildingIds[key] !== 0
        ) {
          continue;
        }
        const hadPowerLine = (sim.grid.flags[key] & CellFlags.PowerLine) !== 0;
        if (hadPowerLine) {
          sim.stats.powerLineTileCount = Math.max(0, sim.stats.powerLineTileCount - 1);
        }
        this.backups.push({
          x,
          y,
          prevFlags: sim.grid.flags[key],
          prevZone: sim.grid.zones[key],
          prevPark: sim.grid.parks.has(key),
        });
        sim.grid.flags[key] = (sim.grid.flags[key] & ~CellFlags.PowerLine) | CellFlags.Road | CellFlags.Power | CellFlags.Water;
        sim.grid.zones[key] = Zone.None;
        sim.grid.parks.delete(key);
        sim.grid.refreshCandidatesAround(x, y);
        sim.grid.updateNeighborBuildingRoadAccess(x, y);

        this.markRoadAndNeighbors(sim, x, y);
        sim.markZoneDirty(x, y);
      }
    }
    this.totalCost = this.backups.length * getPlaceBalance('road').cost;
    sim.stats.roadTileCount += this.backups.length;
    sim.funds -= this.totalCost;
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
  }

  undo(sim: SimulationCore): void {
    for (const b of this.backups) {
      const key = coordToKey(b.x, b.y);
      sim.grid.flags[key] = b.prevFlags;
      if ((b.prevFlags & CellFlags.PowerLine) !== 0) {
        sim.stats.powerLineTileCount++;
      }
      sim.grid.zones[key] = b.prevZone;
      if (b.prevPark) sim.grid.parks.add(b.x * 1 + b.y * GRID_SIZE);
      sim.grid.refreshCandidatesAround(b.x, b.y);
      sim.grid.updateNeighborBuildingRoadAccess(b.x, b.y);
      this.markRoadAndNeighbors(sim, b.x, b.y);
      sim.markZoneDirty(b.x, b.y);
    }
    sim.stats.roadTileCount = Math.max(0, sim.stats.roadTileCount - this.backups.length);
    sim.funds += this.totalCost;
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
  }

  private markRoadAndNeighbors(sim: SimulationCore, x: number, y: number): void {
    sim.markRoadDirty(x, y);
    sim.markRoadDirty(x, y + 1);
    sim.markRoadDirty(x + 1, y);
    sim.markRoadDirty(x, y - 1);
    sim.markRoadDirty(x - 1, y);
  }
}

export class PlacePowerLineCommand implements ICityCommand {
  private readonly x: number;
  private readonly y: number;

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  cost(_sim: SimulationCore): number {
    return getPlaceBalance('powerline').cost;
  }

  canExecute(sim: SimulationCore, out?: CommandReasonOut): boolean {
    if (!sim.grid.inBounds(this.x, this.y)) {
      if (out) out.reason = 'ตำแหน่งอยู่นอกแผนที่';
      return false;
    }
    const key = coordToKey(this.x, this.y);
    const valid =
      sim.grid.terrains[key] === Terrain.Grass &&
      (sim.grid.flags[key] & (CellFlags.Road | CellFlags.PowerLine)) === 0 &&
      sim.grid.buildingIds[key] === 0;
    if (!valid) {
      if (out) out.reason = 'ไม่สามารถวางเสาไฟฟ้าในตำแหน่งนี้';
      return false;
    }
    return hasEnoughFunds(sim, this.cost(sim), out);
  }

  execute(sim: SimulationCore): void {
    const key = coordToKey(this.x, this.y);
    sim.grid.flags[key] |= CellFlags.PowerLine | CellFlags.Power;
    sim.stats.powerLineTileCount++;
    sim.funds -= getPlaceBalance('powerline').cost;
    sim.markRoadDirty(this.x, this.y);
    sim.markPowerDirty();
    sim.markStatsDirty();
  }

  undo(sim: SimulationCore): void {
    const key = coordToKey(this.x, this.y);
    sim.grid.flags[key] &= ~(CellFlags.PowerLine | CellFlags.Power);
    sim.stats.powerLineTileCount = Math.max(0, sim.stats.powerLineTileCount - 1);
    sim.funds += getPlaceBalance('powerline').cost;
    sim.markRoadDirty(this.x, this.y);
    sim.markPowerDirty();
    sim.markStatsDirty();
  }
}

export class PlaceFacilityCommand implements ICityCommand {
  private placedRecord: BuildingRecord | null = null;
  private readonly x: number;
  private readonly y: number;
  private readonly facilityType: FacilityType;

  constructor(x: number, y: number, facilityType: FacilityType) {
    this.x = x;
    this.y = y;
    this.facilityType = facilityType;
  }

  cost(_sim: SimulationCore): number {
    return FACILITY_CATALOG[this.facilityType].cost;
  }

  canExecute(sim: SimulationCore, out?: CommandReasonOut): boolean {
    const spec = FACILITY_CATALOG[this.facilityType];
    if (!sim.grid.canPlaceBuildingFootprint(this.x, this.y, spec.width, spec.depth)) {
      if (out) out.reason = 'พื้นที่ไม่ว่างหรือไม่สามารถสร้างได้';
      return false;
    }
    if (spec.requiresRoad && !sim.grid.hasFootprintRoadAccess(this.x, this.y, spec.width, spec.depth)) {
      if (out) out.reason = 'สิ่งปลูกสร้างนี้ต้องสร้างติดถนน';
      return false;
    }
    return hasEnoughFunds(sim, spec.cost, out);
  }

  execute(sim: SimulationCore): void {
    const spec = FACILITY_CATALOG[this.facilityType];
    const zone: ZoneType =
      this.facilityType === 'coalPlant' || this.facilityType === 'windTurbine' || this.facilityType === 'sewagePlant'
        ? 'I'
        : 'C';
    this.placedRecord = sim.grid.addBuilding({
      x: this.x,
      y: this.y,
      width: spec.width,
      depth: spec.depth,
      level: 1,
      zone,
      variant: 0,
      height: spec.height,
      tintHex: spec.tintHex,
      seed: ((this.x * 17 + this.y * 31) % 97) + 1,
      hasPower: true,
      hasWater: true,
      facilityType: this.facilityType,
      overlayState: 0,
    });
    applyBuildingStatsDelta(sim.stats, this.placedRecord, 1, sim.techLevel);
    sim.funds -= spec.cost;
    sim.markChunkDirty(getChunkIndex(this.x, this.y));
    sim.markZoneDirty(this.x, this.y);
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishBuildingChanged(this.placedRecord.id, 'added');
    sim.events.publishCellChanged({ x: this.x, y: this.y });
  }

  undo(sim: SimulationCore): void {
    if (!this.placedRecord) return;
    const spec = FACILITY_CATALOG[this.facilityType];
    applyBuildingStatsDelta(sim.stats, this.placedRecord, -1, sim.techLevel);
    sim.grid.removeBuildingById(this.placedRecord.id);
    sim.funds += spec.cost;
    sim.markChunkDirty(getChunkIndex(this.x, this.y));
    sim.markZoneDirty(this.x, this.y);
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishBuildingChanged(this.placedRecord.id, 'removed');
    sim.events.publishCellChanged({ x: this.x, y: this.y });
  }
}

export class PlaceBuildingCommand implements ICityCommand {
  private placedRecord: BuildingRecord | null = null;
  private readonly x: number;
  private readonly y: number;
  private readonly zone: ZoneType;
  private readonly variant: number;
  private readonly width: number;
  private readonly depth: number;
  private readonly height: number;
  private readonly tintHex: number;
  private readonly seed: number;

  constructor(params: {
    x: number;
    y: number;
    zone: ZoneType;
    width?: number;
    depth?: number;
    variant?: number;
    height?: number;
    tintHex?: number;
    seed?: number;
  }) {
    this.x = params.x;
    this.y = params.y;
    this.zone = params.zone;
    this.width = params.width ?? 1;
    this.depth = params.depth ?? 1;
    const hash = Math.abs(Math.sin(params.x * 12.9898 + params.y * 78.233) * 43758.5453);
    const frac = hash - Math.floor(hash);
    this.variant = params.variant ?? Math.floor(frac * 4);
    this.height = params.height ?? pickHeightForZone(params.zone, frac);
    this.tintHex = params.tintHex ?? pickTintForZone(params.zone, frac);
    this.seed = params.seed ?? Math.round(frac * 10000) / 100;
  }

  cost(_sim: SimulationCore): number {
    return 0;
  }

  canExecute(sim: SimulationCore, out?: CommandReasonOut): boolean {
    if (sim.funds < 0) {
      if (out) out.reason = `เงินติดลบ ($${Math.floor(sim.funds)}) ไม่สามารถสร้างของใหม่ได้`;
      return false;
    }
    if (!sim.grid.canPlaceBuildingFootprint(this.x, this.y, this.width, this.depth)) {
      if (out) out.reason = 'ไม่สามารถวางอาคารในตำแหน่งนี้';
      return false;
    }
    return true;
  }

  execute(sim: SimulationCore): void {
    this.placedRecord = sim.grid.addBuilding({
      x: this.x,
      y: this.y,
      width: this.width,
      depth: this.depth,
      zone: this.zone,
      variant: this.variant,
      height: this.height,
      tintHex: this.tintHex,
      seed: this.seed,
      hasPower: true,
      lastEvaluatedAtSec: sim.getSimTimeSec(),
      overlayState: 0,
    });
    applyBuildingStatsDelta(sim.stats, this.placedRecord, 1, sim.techLevel);
    sim.markChunkDirty(getChunkIndex(this.x, this.y));
    sim.markZoneDirty(this.x, this.y);
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishBuildingChanged(this.placedRecord.id, 'added');
    sim.events.publishCellChanged({ x: this.x, y: this.y });
  }

  undo(sim: SimulationCore): void {
    if (!this.placedRecord) return;
    applyBuildingStatsDelta(sim.stats, this.placedRecord, -1, sim.techLevel);
    sim.grid.removeBuildingById(this.placedRecord.id);
    sim.markChunkDirty(getChunkIndex(this.x, this.y));
    sim.markZoneDirty(this.x, this.y);
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishBuildingChanged(this.placedRecord.id, 'removed');
    sim.events.publishCellChanged({ x: this.x, y: this.y });
  }
}

export class BulldozeBuildingCommand implements ICityCommand {
  private removedBuildings: BuildingRecord[] = [];
  private removedRoads: RoadCellBackup[] = [];
  private removedZones: ZoneCellBackup[] = [];
  private totalCost = 0;
  private readonly x0: number;
  private readonly y0: number;
  private readonly x1: number;
  private readonly y1: number;

  constructor(x0: number, y0: number, x1 = x0, y1 = y0) {
    this.x0 = Math.max(0, Math.min(x0, x1));
    this.y0 = Math.max(0, Math.min(y0, y1));
    this.x1 = Math.min(GRID_SIZE - 1, Math.max(x0, x1));
    this.y1 = Math.min(GRID_SIZE - 1, Math.max(y0, y1));
  }

  cost(sim: SimulationCore): number {
    const seenIds = new Set<number>();
    let targetCount = 0;
    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        const bId = sim.grid.buildingIds[key];
        if (bId !== 0 && !seenIds.has(bId)) {
          seenIds.add(bId);
          targetCount++;
        }
        if ((sim.grid.flags[key] & (CellFlags.Road | CellFlags.PowerLine)) !== 0) {
          targetCount++;
        }
      }
    }
    return targetCount * BALANCE.commands.bulldozeCost;
  }

  canExecute(sim: SimulationCore, out?: CommandReasonOut): boolean {
    let hasTarget = false;
    for (let y = this.y0; y <= this.y1 && !hasTarget; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        if (
          sim.grid.buildingIds[key] !== 0 ||
          (sim.grid.flags[key] & (CellFlags.Road | CellFlags.PowerLine)) !== 0 ||
          sim.grid.zones[key] !== Zone.None
        ) {
          hasTarget = true;
          break;
        }
      }
    }
    if (!hasTarget) {
      if (out) out.reason = 'ไม่มีเป้าหมายให้ทุบทำลาย';
      return false;
    }
    return hasEnoughFunds(sim, this.cost(sim), out);
  }

  execute(sim: SimulationCore): void {
    this.removedBuildings = [];
    this.removedRoads = [];
    this.removedZones = [];
    const seenIds = new Set<number>();

    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        const bId = sim.grid.buildingIds[key];
        if (bId !== 0 && !seenIds.has(bId)) {
          seenIds.add(bId);
          sim.activeFires.delete(bId);
          const removed = sim.grid.removeBuildingById(bId);
          if (removed) {
            applyBuildingStatsDelta(sim.stats, removed, -1, sim.techLevel);
            this.removedBuildings.push(removed);
            sim.markChunkDirty(getChunkIndex(removed.x, removed.y));
            sim.events.publishBuildingChanged(removed.id, 'removed');
          }
        }

        if ((sim.grid.flags[key] & (CellFlags.Road | CellFlags.PowerLine)) !== 0) {
          const wasRoad = (sim.grid.flags[key] & CellFlags.Road) !== 0;
          const wasPowerLine = (sim.grid.flags[key] & CellFlags.PowerLine) !== 0;
          if (wasRoad) {
            sim.stats.roadTileCount = Math.max(0, sim.stats.roadTileCount - 1);
          }
          if (wasPowerLine) {
            sim.stats.powerLineTileCount = Math.max(0, sim.stats.powerLineTileCount - 1);
          }
          this.removedRoads.push({
            x,
            y,
            prevFlags: sim.grid.flags[key],
            prevZone: sim.grid.zones[key],
            prevPark: sim.grid.parks.has(key),
          });
          sim.grid.flags[key] &= ~(CellFlags.Road | CellFlags.PowerLine | CellFlags.Power | CellFlags.Water);
          sim.grid.refreshCandidatesAround(x, y);
          sim.grid.updateNeighborBuildingRoadAccess(x, y);
          sim.markRoadDirty(x, y);
          sim.markRoadDirty(x, y + 1);
          sim.markRoadDirty(x + 1, y);
          sim.markRoadDirty(x, y - 1);
          sim.markRoadDirty(x - 1, y);
        }

        if (sim.grid.zones[key] !== Zone.None) {
          this.removedZones.push({
            x,
            y,
            prevZone: sim.grid.zones[key],
            prevPark: sim.grid.parks.has(key),
          });
          sim.grid.zones[key] = Zone.None;
          sim.grid.refreshCandidateCell(x, y);
          sim.markZoneDirty(x, y);
        }
      }
    }
    this.totalCost = (this.removedBuildings.length + this.removedRoads.length) * BALANCE.commands.bulldozeCost;
    sim.funds -= this.totalCost;
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishCellChanged({ x: this.x0, y: this.y0 });
  }

  undo(sim: SimulationCore): void {
    for (const z of this.removedZones) {
      const key = coordToKey(z.x, z.y);
      sim.grid.zones[key] = z.prevZone;
      sim.grid.refreshCandidateCell(z.x, z.y);
      sim.markZoneDirty(z.x, z.y);
    }
    for (const r of this.removedRoads) {
      const key = coordToKey(r.x, r.y);
      sim.grid.flags[key] = r.prevFlags;
      if ((r.prevFlags & CellFlags.Road) !== 0) {
        sim.stats.roadTileCount++;
      }
      if ((r.prevFlags & CellFlags.PowerLine) !== 0) {
        sim.stats.powerLineTileCount++;
      }
      sim.grid.refreshCandidatesAround(r.x, r.y);
      sim.grid.updateNeighborBuildingRoadAccess(r.x, r.y);
      sim.markRoadDirty(r.x, r.y);
      sim.markRoadDirty(r.x, r.y + 1);
      sim.markRoadDirty(r.x + 1, r.y);
      sim.markRoadDirty(r.x, r.y - 1);
      sim.markRoadDirty(r.x - 1, r.y);
    }
    for (const b of this.removedBuildings) {
      const restored = sim.grid.addBuilding(b);
      applyBuildingStatsDelta(sim.stats, restored, 1, sim.techLevel);
      sim.markChunkDirty(getChunkIndex(b.x, b.y));
      sim.events.publishBuildingChanged(restored.id, 'added');
    }
    sim.funds += this.totalCost;
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishCellChanged({ x: this.x0, y: this.y0 });
  }
}

export class TogglePowerCommand implements ICityCommand {
  private readonly x: number;
  private readonly y: number;

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  cost(_sim: SimulationCore): number {
    return 0;
  }

  canExecute(sim: SimulationCore, out?: CommandReasonOut): boolean {
    if (!sim.grid.getBuildingAt(this.x, this.y)) {
      if (out) out.reason = 'ไม่พบอาคารในตำแหน่งนี้';
      return false;
    }
    return true;
  }

  execute(sim: SimulationCore): void {
    const b = sim.grid.getBuildingAt(this.x, this.y);
    if (!b) return;
    b.hasPower = !b.hasPower;
    sim.markChunkDirty(getChunkIndex(b.x, b.y));
    sim.markStatsDirty();
    sim.events.publishCellChanged({ x: this.x, y: this.y });
  }

  undo(sim: SimulationCore): void {
    this.execute(sim);
  }
}

const RES_TINTS = [0xd97757, 0xc26d53, 0x8d99ae, 0xe09f67, 0x6b9080, 0xbc6c25];
const COM_TINTS = [0x38bdf8, 0x0284c7, 0x64748b, 0x818cf8, 0x2dd4bf, 0x475569];
const IND_TINTS = [0x94a3b8, 0xd97706, 0x78716c, 0xb45309, 0x57534e];

export function pickTintForZone(zone: ZoneType, frac: number): number {
  const palette = zone === 'R' ? RES_TINTS : zone === 'C' ? COM_TINTS : IND_TINTS;
  const idx = Math.min(palette.length - 1, Math.floor(frac * palette.length));
  return palette[idx];
}

export function pickHeightForZone(zone: ZoneType, frac: number): number {
  if (zone === 'C') return 2.2 + frac * 4.4;
  if (zone === 'R') return 1.1 + frac * 2.0;
  return 0.85 + frac * 1.1;
}

export function createInitialCityGrid(targetBuildings = 500): CityGrid {
  const grid = new CityGrid();
  const seeded = new SeededRng(BALANCE.grid.defaultRngSeed);
  const rng = () => seeded.next();

  // 1. Winding river along the southern waterfront
  for (let x = 0; x < GRID_SIZE; x++) {
    const riverCenter = 90 + Math.round(Math.sin(x * 0.065) * 5 + Math.cos(x * 0.03) * 3);
    for (let y = riverCenter; y < GRID_SIZE; y++) {
      grid.setTerrain(x, y, 'water');
    }
  }

  // 2. Land Value gradient (high near downtown core & waterfront)
  const coreX = 64;
  const coreY = 58;
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const key = coordToKey(x, y);
      const distCore = Math.hypot(x - coreX, y - coreY);
      const lv = Math.max(40, Math.min(240, Math.round(215 - distCore * 3.2)));
      grid.landValue[key] = lv;
    }
  }

  // 3. Road grid every 6 tiles (5x5 city blocks)
  const majorRoadsX = new Set<number>();
  const majorRoadsY = new Set<number>();
  for (let i = 10; i < GRID_SIZE - 8; i += 6) {
    majorRoadsX.add(i);
    if (i < 88) majorRoadsY.add(i);
  }

  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      if (grid.getTerrainEnum(x, y) === Terrain.Water) continue;
      if (majorRoadsX.has(x) || majorRoadsY.has(y)) {
        grid.setTerrain(x, y, 'road');
      }
    }
  }

  // 4. Landmark 3x3 & 2x2 downtown skyscrapers + Starter Power, Water & Civic Services
  let placed = 0;
  const megaLots: Array<{ x: number; y: number; w: number; d: number; z: ZoneType; h: number }> = [
    { x: 59, y: 53, w: 3, d: 3, z: 'C', h: 7.4 },
    { x: 65, y: 53, w: 2, d: 2, z: 'C', h: 6.2 },
    { x: 59, y: 59, w: 2, d: 2, z: 'C', h: 5.8 },
    { x: 65, y: 59, w: 3, d: 3, z: 'C', h: 6.9 },
  ];
  for (const lot of megaLots) {
    if (grid.canPlaceBuildingFootprint(lot.x, lot.y, lot.w, lot.d)) {
      grid.addBuilding({
        x: lot.x,
        y: lot.y,
        width: lot.w,
        depth: lot.d,
        level: lot.w,
        zone: lot.z,
        variant: 0,
        height: lot.h,
        tintHex: 0x38bdf8,
        seed: Math.round(rng() * 10000) / 100,
        hasPower: true,
        overlayState: 0,
      });
      placed++;
    }
  }

  const starterFacilities: Array<{ x: number; y: number; type: FacilityType }> = [
    // Power (3x Coal = 600MW + 2x Wind = 40MW => 640MW total)
    { x: 95, y: 71, type: 'coalPlant' },
    { x: 89, y: 71, type: 'coalPlant' },
    { x: 89, y: 41, type: 'coalPlant' },
    { x: 41, y: 29, type: 'windTurbine' },
    { x: 47, y: 29, type: 'windTurbine' },
    // Water Pumps (4x140 = 560 kL) & Sewage Plants (3x120 = 360 kL)
    { x: 41, y: 77, type: 'waterPump' },
    { x: 65, y: 77, type: 'waterPump' },
    { x: 53, y: 41, type: 'waterPump' },
    { x: 77, y: 41, type: 'waterPump' },
    { x: 47, y: 77, type: 'sewagePlant' },
    { x: 77, y: 77, type: 'sewagePlant' },
    { x: 95, y: 77, type: 'sewagePlant' },
    // Public Services (Fire, Police, Hospital, School)
    { x: 47, y: 53, type: 'fireStation' },
    { x: 71, y: 53, type: 'fireStation' },
    { x: 53, y: 53, type: 'policeStation' },
    { x: 71, y: 65, type: 'policeStation' },
    { x: 53, y: 65, type: 'hospital' },
    { x: 47, y: 65, type: 'school' },
    { x: 71, y: 47, type: 'school' },
  ];
  for (const fac of starterFacilities) {
    const spec = FACILITY_CATALOG[fac.type];
    if (grid.canPlaceBuildingFootprint(fac.x, fac.y, spec.width, spec.depth)) {
      const zone: ZoneType =
        fac.type === 'coalPlant' || fac.type === 'windTurbine' || fac.type === 'sewagePlant' ? 'I' : 'C';
      grid.addBuilding({
        x: fac.x,
        y: fac.y,
        width: spec.width,
        depth: spec.depth,
        level: 1,
        zone,
        variant: 0,
        height: spec.height,
        tintHex: spec.tintHex,
        seed: Math.round(rng() * 10000) / 100,
        hasPower: true,
        hasWater: true,
        facilityType: fac.type,
        overlayState: 0,
      });
      placed++;
    }
  }

  // 5. Collect remaining buildable slots sorted around downtown core
  const candidateSlots: { x: number; y: number; dist: number }[] = [];
  for (let y = 12; y < 86; y++) {
    for (let x = 14; x < 114; x++) {
      if (grid.getTerrain(x, y) !== 'land') continue;
      if (grid.getBuildingAt(x, y)) continue;
      const dist = Math.hypot(x - coreX, y - coreY);
      if (dist <= 46) {
        candidateSlots.push({ x, y, dist });
      }
    }
  }

  candidateSlots.sort((a, b) => a.dist - b.dist + (rng() - 0.5) * 8);

  const isConnectedToStarterGrid = (x: number, y: number): boolean => {
    return (
      grid.isRoad(x, y + 1) ||
      grid.isRoad(x + 1, y) ||
      grid.isRoad(x, y - 1) ||
      grid.isRoad(x - 1, y) ||
      grid.getBuildingAt(x, y + 1) !== undefined ||
      grid.getBuildingAt(x + 1, y) !== undefined ||
      grid.getBuildingAt(x, y - 1) !== undefined ||
      grid.getBuildingAt(x - 1, y) !== undefined
    );
  };

  let remainingSlots = candidateSlots;
  for (let pass = 0; pass < 4 && placed < targetBuildings && remainingSlots.length > 0; pass++) {
    const deferred: { x: number; y: number; dist: number }[] = [];
    for (let i = 0; i < remainingSlots.length && placed < targetBuildings; i++) {
      const slot = remainingSlots[i];
      if (grid.getTerrain(slot.x, slot.y) !== 'land' || grid.getBuildingAt(slot.x, slot.y)) continue;

      if (pass === 0 && rng() < 0.16) {
        grid.setTerrain(slot.x, slot.y, 'park');
        continue;
      }

      if (!isConnectedToStarterGrid(slot.x, slot.y)) {
        deferred.push(slot);
        continue;
      }

      let zone: ZoneType;
      if (slot.dist < 13) {
        zone = rng() < 0.26 ? 'C' : 'R';
      } else if (slot.x >= 76 || slot.y >= 68) {
        zone = rng() < 0.55 ? 'I' : 'R';
      } else if (slot.dist < 28) {
        const p = rng();
        zone = p < 0.16 ? 'C' : p < 0.72 ? 'R' : 'I';
      } else {
        zone = rng() < 0.72 ? 'R' : 'I';
      }

      const r1 = rng();
      const r2 = rng();
      const coreBonus = Math.max(0, 1 - slot.dist / 26);
      const baseHeight = pickHeightForZone(zone, r1);
      const height = zone === 'C' ? baseHeight + coreBonus * 2.5 : baseHeight;

      grid.addBuilding({
        x: slot.x,
        y: slot.y,
        width: 1,
        depth: 1,
        level: 1,
        zone,
        variant: Math.floor(r2 * 4),
        height,
        tintHex: pickTintForZone(zone, rng()),
        seed: Math.round(rng() * 10000) / 100,
        hasPower: true,
        overlayState: 0,
      });
      placed++;
    }
    remainingSlots = deferred;
  }

  // 6. Add a few ready-to-grow empty zoned blocks along the outer avenues so Auto Growth works right away!
  for (let y = 23; y <= 27; y++) {
    for (let x = 23; x <= 27; x++) {
      const key = coordToKey(x, y);
      if (grid.terrains[key] === Terrain.Grass && !grid.isRoad(x, y) && grid.buildingIds[key] === 0) {
        grid.zones[key] = Zone.Residential;
        grid.refreshCandidateCell(x, y);
      }
    }
  }
  for (let y = 71; y <= 75; y++) {
    for (let x = 71; x <= 75; x++) {
      const key = coordToKey(x, y);
      if (grid.terrains[key] === Terrain.Grass && !grid.isRoad(x, y) && grid.buildingIds[key] === 0) {
        grid.zones[key] = Zone.Commercial;
        grid.refreshCandidateCell(x, y);
      }
    }
  }

  // 7. Trees, Streetlights & Vehicles
  const treeTints = [0x3f7d44, 0x4b8f4c, 0x2f6b3a, 0x5c9e52];
  for (let y = 8; y < 86; y += 2) {
    for (let x = 8; x < GRID_SIZE - 8; x += 2) {
      const t = grid.getTerrain(x, y);
      if ((t === 'park' || (t === 'land' && !grid.getBuildingAt(x, y))) && rng() < 0.30) {
        if (grid.trees.length < 380) {
          grid.trees.push({
            x: x + (rng() - 0.5) * 0.35,
            y: y + (rng() - 0.5) * 0.35,
            scale: 0.85 + rng() * 0.3,
            tintHex: treeTints[Math.floor(rng() * treeTints.length)],
            seed: rng() * 100,
          });
        }
      }
    }
  }

  for (const rx of majorRoadsX) {
    if (rx < 24 || rx > 104) continue;
    for (let y = 20; y < 84; y += 6) {
      if (grid.isRoad(rx, y) && !majorRoadsY.has(y)) {
        grid.streetLights.push({ x: rx + 0.44, y, facingX: -1, facingY: 0 });
      }
    }
  }

  const carTints = [0xe2e8f0, 0xf59e0b, 0xef4444, 0x38bdf8, 0x94a3b8];
  let carId = 1;
  for (const ry of majorRoadsY) {
    if (ry < 22 || ry > 84) continue;
    for (let k = 0; k < 3; k++) {
      grid.vehicles.push({
        id: carId++,
        axis: 'x',
        laneCoord: ry + (k % 2 === 0 ? 0.18 : -0.18),
        pos: 14 + rng() * 92,
        dir: k % 2 === 0 ? 1 : -1,
        speed: 3.2 + rng() * 2.2,
        tintHex: carTints[Math.floor(rng() * carTints.length)],
      });
    }
  }
  for (const rx of majorRoadsX) {
    if (rx < 22 || rx > 104) continue;
    for (let k = 0; k < 2; k++) {
      grid.vehicles.push({
        id: carId++,
        axis: 'y',
        laneCoord: rx + (k % 2 === 0 ? 0.18 : -0.18),
        pos: 16 + rng() * 68,
        dir: k % 2 === 0 ? 1 : -1,
        speed: 2.8 + rng() * 2.0,
        tintHex: carTints[Math.floor(rng() * carTints.length)],
      });
    }
  }

  return grid;
}

/**
 * Generates an unbuilt 128x128 landscape seeded by `seed` with winding southern river,
 * high-value downtown hill gradient, and natural trees ready for New City + Tutorial.
 */
export function createStarterBlankCityGrid(seed: number): CityGrid {
  const grid = new CityGrid();
  const seeded = new SeededRng((seed >>> 0) || 12345);
  const rng = () => seeded.next();
  const phaseA = rng() * Math.PI * 2;
  const phaseB = rng() * Math.PI * 2;

  for (let x = 0; x < GRID_SIZE; x++) {
    const riverCenter =
      88 +
      Math.round(
        Math.sin(x * 0.065 + phaseA) * 5 + Math.cos(x * 0.032 + phaseB) * 3,
      );
    for (let y = riverCenter; y < GRID_SIZE; y++) {
      grid.setTerrain(x, y, 'water');
    }
  }

  const coreX = 64 + Math.round((rng() - 0.5) * 14);
  const coreY = 58 + Math.round((rng() - 0.5) * 10);
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const key = coordToKey(x, y);
      const distCore = Math.hypot(x - coreX, y - coreY);
      grid.landValue[key] = Math.max(55, Math.min(230, Math.round(190 - distCore * 2.6)));
    }
  }

  const treeTints = [0x3f7d44, 0x4b8f4c, 0x2f6b3a, 0x5c9e52];
  for (let y = 8; y < 86; y += 2) {
    for (let x = 8; x < GRID_SIZE - 8; x += 2) {
      if (grid.getTerrain(x, y) === 'land' && rng() < 0.24 && grid.trees.length < 340) {
        grid.trees.push({
          x: x + (rng() - 0.5) * 0.35,
          y: y + (rng() - 0.5) * 0.35,
          scale: 0.85 + rng() * 0.3,
          tintHex: treeTints[Math.floor(rng() * treeTints.length)],
          seed: rng() * 100,
        });
      }
    }
  }

  return grid;
}


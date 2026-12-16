import {
  BALANCE,
  PlaceBalanceEntry,
  getFacilityPlaceBalance,
  getPlaceBalance,
  getScaledBuildingStats,
} from './balance';
import type { BuildingRecord, CityGrid, GridCoord } from './core';
import { BuildingState, CellFlags, GRID_SIZE, Terrain, coordToKey } from './core';

export type FacilityType =
  | 'coalPlant'
  | 'windTurbine'
  | 'waterPump'
  | 'sewagePlant'
  | 'fireStation'
  | 'policeStation'
  | 'hospital'
  | 'school'
  | 'park';

export type ServiceLayerKind = 'fire' | 'police' | 'health' | 'education';

export interface FacilitySpec {
  type: FacilityType;
  label: string;
  shortLabel: string;
  cost: number;
  upkeep: number;
  width: number;
  depth: number;
  height: number;
  tintHex: number;
  powerMW: number;
  waterCapacity: number;
  sewageCapacity: number;
  requiresRoad: boolean;
  serviceLayer?: ServiceLayerKind;
  serviceRadius?: number;
  serviceStrength?: number;
  pollutionRadius?: number;
  pollutionAmount?: number;
}

function toFacilitySpec(type: FacilityType, p: PlaceBalanceEntry): FacilitySpec {
  return {
    type,
    label: p.name ?? type,
    shortLabel: p.shortLabel ?? p.name ?? type,
    cost: p.cost,
    upkeep: p.upkeep,
    width: p.w,
    depth: p.h,
    height: p.height ?? 1.5,
    tintHex: p.tintHex ?? 0x94a3b8,
    powerMW: p.powerMW ?? 0,
    waterCapacity: p.waterCap ?? 0,
    sewageCapacity: p.treatCap ?? 0,
    requiresRoad: p.requiresRoad ?? false,
    serviceLayer: p.serviceLayer,
    serviceRadius: p.radius,
    serviceStrength: p.strength,
    pollutionRadius: p.pollutionRadius,
    pollutionAmount: p.pollution,
  };
}

export const FACILITY_CATALOG: Record<FacilityType, FacilitySpec> = {
  coalPlant: toFacilitySpec('coalPlant', getFacilityPlaceBalance('coalPlant')),
  windTurbine: toFacilitySpec('windTurbine', getFacilityPlaceBalance('windTurbine')),
  waterPump: toFacilitySpec('waterPump', getFacilityPlaceBalance('waterPump')),
  sewagePlant: toFacilitySpec('sewagePlant', getFacilityPlaceBalance('sewagePlant')),
  fireStation: toFacilitySpec('fireStation', getFacilityPlaceBalance('fireStation')),
  policeStation: toFacilitySpec('policeStation', getFacilityPlaceBalance('policeStation')),
  hospital: toFacilitySpec('hospital', getFacilityPlaceBalance('hospital')),
  school: toFacilitySpec('school', getFacilityPlaceBalance('school')),
  park: toFacilitySpec('park', getFacilityPlaceBalance('park')),
};

export const WATER_MAX_ROAD_DISTANCE = getPlaceBalance('pump').roadDist ?? 40;

export interface PowerNetworkSummary {
  totalSupplyMW: number;
  totalDemandMW: number;
  poweredCount: number;
  blackoutCount: number;
  networkCount: number;
}

export interface WaterSewageSummary {
  waterSupply: number;
  waterUsed: number;
  wateredCount: number;
  unwateredCount: number;
  sewageProduced: number;
  treatmentCapacity: number;
  sewageOverflow: number;
}

/**
 * Reusable pre-allocated BFS buffers (zero GC allocation during recalculations).
 * Spec 03 §2: Queue and visited allocated once and reused.
 */
export class UtilityScratchBuffers {
  readonly cellCount = GRID_SIZE * GRID_SIZE;
  readonly queue = new Int32Array(this.cellCount);
  readonly visited = new Uint8Array(this.cellCount);
  readonly dist = new Int16Array(this.cellCount);
  readonly parentRoad = new Int32Array(this.cellCount);
  readonly trafficLoadAccum = new Float32Array(this.cellCount);
  readonly residentTile = new Float32Array(this.cellCount);
  readonly residentSat = new Float32Array((GRID_SIZE + 1) * (GRID_SIZE + 1));
  readonly parkBonus = new Uint8Array(this.cellCount);
  readonly bfsOrder = new Int32Array(this.cellCount);
  readonly bfsFlow = new Float32Array(this.cellCount);
  /** Building stamp array indexed by buildingId up to 65535 */
  readonly buildingStamp = new Uint32Array(65536);
  currentStamp = 1;

  nextStamp(): number {
    this.currentStamp++;
    if (this.currentStamp >= 0xffffffff) {
      this.buildingStamp.fill(0);
      this.currentStamp = 1;
    }
    return this.currentStamp;
  }
}

export function isPowerPlantBuilding(b: BuildingRecord): boolean {
  return b.facilityType === 'coalPlant' || b.facilityType === 'windTurbine';
}

export function getBuildingPowerDemandMW(b: BuildingRecord): number {
  if (b.state === BuildingState.Abandoned || b.state === BuildingState.Ruined) return 0;
  if (isPowerPlantBuilding(b) || b.facilityType === 'park') return 0;
  if (b.facilityType) return BALANCE.utilities.facilityPowerDemandMW;
  return getScaledBuildingStats(b.zone, b.level, b.width, b.depth).power;
}

export function getBuildingWaterDemand(b: BuildingRecord): number {
  if (b.state === BuildingState.Abandoned || b.state === BuildingState.Ruined) return 0;
  if (
    b.facilityType === 'waterPump' ||
    b.facilityType === 'sewagePlant' ||
    b.facilityType === 'windTurbine' ||
    b.facilityType === 'park'
  ) {
    return 0;
  }
  if (b.facilityType) return BALANCE.utilities.facilityWaterDemand;
  return getScaledBuildingStats(b.zone, b.level, b.width, b.depth).water;
}

function cellConductsPower(grid: CityGrid, idx: number): boolean {
  return (grid.flags[idx] & (CellFlags.Road | CellFlags.PowerLine)) !== 0 || grid.buildingIds[idx] !== 0;
}

/**
 * Spec 03 §2 & Spec 06 §4: Event-driven 2-Pass Power Grid BFS per connected component.
 * Pass 1: BFS from an unvisited plant to find all connected network cells, all plants, and sum total MW supply (deduped by buildingId).
 * Pass 2: Enqueue ALL cells of ALL plants in the component simultaneously and distribute power nearest-first (all-or-nothing per buildingId).
 * Adjacent buildings conduct power to each other.
 */
export function recalculatePowerGrid(
  grid: CityGrid,
  scratch: UtilityScratchBuffers,
): PowerNetworkSummary {
  const size = grid.size;
  const count = grid.cellCount;

  // 1. Clear Power flag on all cells & reset visited
  for (let i = 0; i < count; i++) {
    grid.flags[i] &= ~CellFlags.Power;
  }
  scratch.visited.fill(0);

  let totalSupplyMW = 0;
  let totalDemandMW = 0;
  let poweredCount = 0;
  let blackoutCount = 0;
  let networkCount = 0;

  const plants: BuildingRecord[] = [];
  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined) {
      b.hasPower = false;
      continue;
    }
    if (isPowerPlantBuilding(b)) {
      plants.push(b);
      b.hasPower = true;
    } else if (b.facilityType === 'park') {
      b.hasPower = true;
    } else {
      b.hasPower = false;
      totalDemandMW += getBuildingPowerDemandMW(b);
    }
  }

  const dx4 = [0, 1, 0, -1];
  const dy4 = [1, 0, -1, 0];
  const networkCells: number[] = [];
  const networkPlants: BuildingRecord[] = [];

  for (let pIdx = 0; pIdx < plants.length; pIdx++) {
    const startPlant = plants[pIdx];
    const startKey = coordToKey(startPlant.x, startPlant.y);
    if (scratch.visited[startKey]) continue;

    networkCount++;
    networkCells.length = 0;
    networkPlants.length = 0;
    let networkSupply = 0;

    const supplyStamp = scratch.nextStamp();
    const consumerStamp = scratch.nextStamp();

    // Pass 1 BFS: discover all conducting cells & all power plants in this component
    let head = 0;
    let tail = 0;
    scratch.visited[startKey] = 1;
    scratch.queue[tail++] = startKey;

    while (head < tail) {
      const i = scratch.queue[head++];
      networkCells.push(i);

      const bId = grid.buildingIds[i];
      if (bId !== 0) {
        const b = grid.buildingsById.get(bId);
        if (b && b.state !== BuildingState.Ruined && isPowerPlantBuilding(b)) {
          if (scratch.buildingStamp[bId] !== supplyStamp) {
            scratch.buildingStamp[bId] = supplyStamp;
            networkPlants.push(b);
            const spec = b.facilityType ? FACILITY_CATALOG[b.facilityType] : null;
            networkSupply += spec ? spec.powerMW : BALANCE.utilities.defaultPlantPowerMW;
          }
        }
      }

      const cx = i % size;
      const cy = (i - cx) / size;
      for (let dir = 0; dir < 4; dir++) {
        const nx = cx + dx4[dir];
        const ny = cy + dy4[dir];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const nIdx = ny * size + nx;
        if (!scratch.visited[nIdx] && cellConductsPower(grid, nIdx)) {
          scratch.visited[nIdx] = 1;
          scratch.queue[tail++] = nIdx;
        }
      }
    }

    totalSupplyMW += networkSupply;

    if (networkSupply > 0) {
      for (let k = 0; k < networkCells.length; k++) {
        const cellIdx = networkCells[k];
        if ((grid.flags[cellIdx] & (CellFlags.Road | CellFlags.PowerLine)) !== 0) {
          grid.flags[cellIdx] |= CellFlags.Power;
        }
      }
    }

    // Pass 2 BFS: reset visited ONLY for this component's cells, enqueue ALL plant cells simultaneously
    for (let k = 0; k < networkCells.length; k++) {
      scratch.visited[networkCells[k]] = 0;
    }

    head = 0;
    tail = 0;
    for (let k = 0; k < networkPlants.length; k++) {
      const plant = networkPlants[k];
      for (let dy = 0; dy < plant.depth; dy++) {
        for (let dx = 0; dx < plant.width; dx++) {
          const pCell = coordToKey(plant.x + dx, plant.y + dy);
          if (!scratch.visited[pCell]) {
            scratch.visited[pCell] = 1;
            scratch.queue[tail++] = pCell;
            if (networkSupply > 0) {
              grid.flags[pCell] |= CellFlags.Power;
            }
          }
        }
      }
    }

    let remainingMW = networkSupply;
    while (head < tail) {
      const i = scratch.queue[head++];
      const bId = grid.buildingIds[i];
      if (bId !== 0) {
        const b = grid.buildingsById.get(bId);
        if (b && b.state !== BuildingState.Ruined && !isPowerPlantBuilding(b) && b.facilityType !== 'park') {
          if (scratch.buildingStamp[bId] !== consumerStamp) {
            scratch.buildingStamp[bId] = consumerStamp;
            const demand = getBuildingPowerDemandMW(b);
            if (remainingMW + 1e-6 >= demand) {
              remainingMW = Math.max(0, remainingMW - demand);
              b.hasPower = true;
              for (let dy = 0; dy < b.depth; dy++) {
                for (let dx = 0; dx < b.width; dx++) {
                  grid.flags[coordToKey(b.x + dx, b.y + dy)] |= CellFlags.Power;
                }
              }
            } else {
              b.hasPower = false;
            }
          }
        }
      }

      const cx = i % size;
      const cy = (i - cx) / size;
      for (let dir = 0; dir < 4; dir++) {
        const nx = cx + dx4[dir];
        const ny = cy + dy4[dir];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const nIdx = ny * size + nx;
        if (!scratch.visited[nIdx] && cellConductsPower(grid, nIdx)) {
          scratch.visited[nIdx] = 1;
          scratch.queue[tail++] = nIdx;
        }
      }
    }
  }

  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined || isPowerPlantBuilding(b) || b.facilityType === 'park') continue;
    if (b.hasPower) poweredCount++;
    else blackoutCount++;
  }

  return {
    totalSupplyMW: Math.round(totalSupplyMW * 100) / 100,
    totalDemandMW: Math.round(totalDemandMW * 100) / 100,
    poweredCount,
    blackoutCount,
    networkCount,
  };
}

/**
 * Collects unique road tile indices adjacent to a building footprint.
 */
export function getAdjacentRoadKeys(grid: CityGrid, b: BuildingRecord): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  const tryPush = (x: number, y: number) => {
    if (!grid.isRoad(x, y)) return;
    const key = coordToKey(x, y);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  };
  for (let dx = 0; dx < b.width; dx++) {
    tryPush(b.x + dx, b.y - 1);
    tryPush(b.x + dx, b.y + b.depth);
  }
  for (let dy = 0; dy < b.depth; dy++) {
    tryPush(b.x - 1, b.y + dy);
    tryPush(b.x + b.width, b.y + dy);
  }
  return out;
}

/**
 * Spec 03 §3: Water Supply (road-network BFS <= 40 road tiles) & Sewage Overflow.
 */
export function recalculateWaterAndSewage(
  grid: CityGrid,
  scratch: UtilityScratchBuffers,
): WaterSewageSummary {
  const size = grid.size;
  const count = grid.cellCount;

  for (let i = 0; i < count; i++) {
    grid.flags[i] &= ~CellFlags.Water;
  }
  scratch.visited.fill(0);
  scratch.dist.fill(-1);

  const pumps: BuildingRecord[] = [];
  const sewagePlants: BuildingRecord[] = [];
  let totalTreatmentCapacity = 0;

  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined) {
      b.hasWater = false;
      continue;
    }
    if (b.facilityType === 'waterPump') {
      pumps.push(b);
      b.hasWater = true;
    } else if (b.facilityType === 'sewagePlant') {
      sewagePlants.push(b);
      totalTreatmentCapacity += FACILITY_CATALOG.sewagePlant.sewageCapacity;
      b.hasWater = true;
    } else if (b.facilityType === 'park') {
      b.hasWater = true;
    } else {
      b.hasWater = false;
    }
  }

  let totalWaterSupply = 0;
  let totalWaterUsed = 0;

  const dx4 = [0, 1, 0, -1];
  const dy4 = [1, 0, -1, 0];

  const componentStamp = scratch.nextStamp();
  const consumerStamp = scratch.nextStamp();

  const maxDist = getPlaceBalance('pump').roadDist ?? WATER_MAX_ROAD_DISTANCE;

  // Multi-pump BFS per connected road component so pumps on same road network pool quota cleanly
  for (let pIdx = 0; pIdx < pumps.length; pIdx++) {
    const rootPump = pumps[pIdx];
    const rootRoads = getAdjacentRoadKeys(grid, rootPump);
    if (rootRoads.length === 0) {
      rootPump.hasWater = false;
      continue;
    }
    if (scratch.buildingStamp[rootPump.id] === componentStamp) continue;

    // Step A: Find all road-connected pumps in this road network component
    let head = 0;
    let tail = 0;
    for (const rk of rootRoads) {
      if (!scratch.visited[rk]) {
        scratch.visited[rk] = 1;
        scratch.queue[tail++] = rk;
      }
    }

    const networkPumps: BuildingRecord[] = [rootPump];
    scratch.buildingStamp[rootPump.id] = componentStamp;
    const compRoads: number[] = [];

    while (head < tail) {
      const roadIdx = scratch.queue[head++];
      compRoads.push(roadIdx);
      const rx = roadIdx % size;
      const ry = (roadIdx - rx) / size;

      for (let dir = 0; dir < 4; dir++) {
        const nx = rx + dx4[dir];
        const ny = ry + dy4[dir];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const nIdx = ny * size + nx;
        const adjId = grid.buildingIds[nIdx];
        if (adjId !== 0 && scratch.buildingStamp[adjId] !== componentStamp) {
          const adjB = grid.buildingsById.get(adjId);
          if (adjB && adjB.facilityType === 'waterPump' && adjB.state !== BuildingState.Ruined) {
            scratch.buildingStamp[adjId] = componentStamp;
            networkPumps.push(adjB);
          }
        }
        if ((grid.flags[nIdx] & CellFlags.Road) !== 0 && !scratch.visited[nIdx]) {
          scratch.visited[nIdx] = 1;
          scratch.queue[tail++] = nIdx;
        }
      }
    }

    // Reset visited ONLY for compRoads so Step B runs exact multi-source distance <= maxDist
    for (let k = 0; k < compRoads.length; k++) {
      scratch.visited[compRoads[k]] = 0;
    }

    let compSupply = 0;
    head = 0;
    tail = 0;
    for (const np of networkPumps) {
      compSupply += FACILITY_CATALOG.waterPump.waterCapacity;
      const adj = getAdjacentRoadKeys(grid, np);
      for (const rk of adj) {
        if (!scratch.visited[rk]) {
          scratch.visited[rk] = 1;
          scratch.dist[rk] = 0;
          scratch.queue[tail++] = rk;
        }
      }
    }

    totalWaterSupply += compSupply;
    let remainingQuota = compSupply;
    const orderedConsumers: BuildingRecord[] = [];

    while (head < tail) {
      const roadIdx = scratch.queue[head++];
      const d = scratch.dist[roadIdx];
      if (d > maxDist) continue;

      grid.flags[roadIdx] |= CellFlags.Water;

      const rx = roadIdx % size;
      const ry = (roadIdx - rx) / size;
      for (let dir = 0; dir < 4; dir++) {
        const nx = rx + dx4[dir];
        const ny = ry + dy4[dir];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const nIdx = ny * size + nx;

        const bId = grid.buildingIds[nIdx];
        if (bId !== 0 && scratch.buildingStamp[bId] !== consumerStamp) {
          const b = grid.buildingsById.get(bId);
          if (
            b &&
            b.state !== BuildingState.Ruined &&
            b.facilityType !== 'waterPump' &&
            b.facilityType !== 'sewagePlant' &&
            b.facilityType !== 'park'
          ) {
            scratch.buildingStamp[bId] = consumerStamp;
            orderedConsumers.push(b);
          }
        }

        if (d < maxDist && (grid.flags[nIdx] & CellFlags.Road) !== 0 && !scratch.visited[nIdx]) {
          scratch.visited[nIdx] = 1;
          scratch.dist[nIdx] = d + 1;
          scratch.queue[tail++] = nIdx;
        }
      }
    }

    for (let k = 0; k < orderedConsumers.length; k++) {
      const b = orderedConsumers[k];
      const demand = getBuildingWaterDemand(b);
      if (remainingQuota >= demand) {
        remainingQuota -= demand;
        totalWaterUsed += demand;
        b.hasWater = true;
        for (let dy = 0; dy < b.depth; dy++) {
          for (let dx = 0; dx < b.width; dx++) {
            grid.flags[coordToKey(b.x + dx, b.y + dy)] |= CellFlags.Water;
          }
        }
      } else {
        b.hasWater = false;
      }
    }
  }

  let wateredCount = 0;
  let unwateredCount = 0;
  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined || getBuildingWaterDemand(b) === 0) continue;
    if (b.hasWater) wateredCount++;
    else unwateredCount++;
  }

  // Sewage ~80% of water used (overflow pollution is applied in recalculateServicesAndEnvironment)
  const sewageProduced = Math.round(totalWaterUsed * BALANCE.utilities.sewageRatio);
  const sewageOverflow = Math.max(0, sewageProduced - totalTreatmentCapacity);

  return {
    waterSupply: totalWaterSupply,
    waterUsed: totalWaterUsed,
    wateredCount,
    unwateredCount,
    sewageProduced,
    treatmentCapacity: totalTreatmentCapacity,
    sewageOverflow,
  };
}

/**
 * Spec 09 §6 & §7:
 * - Same-type service coverage takes MAX (never additive)
 * - Sewage overflow adds min(100, overflow / max(1, sewageProduced) * 100) radius 6 around water pumps
 * - populationDensity = min(150, floor(sum_5x5_residents / 2))
 * - crime = clamp(20 + populationDensity - policeCoverage, 0, 255)
 * - landValue = clamp(40 + park + school + hospital + (nearWater <= 3 ? 30 : 0) - pollution*0.5 - crime*0.3, 0, 255)
 */
export function recalculateServicesAndEnvironment(
  grid: CityGrid,
  serviceBudgetPct: number,
  sewageOverflow = 0,
  sewageProduced = 0,
  scratch?: UtilityScratchBuffers,
): void {
  const budgetScale = Math.max(
    BALANCE.economy.minServiceBudgetPct / 100,
    Math.min(BALANCE.economy.maxServiceBudgetPct / 100, serviceBudgetPct / 100),
  );

  grid.fireCoverage.fill(0);
  grid.policeCoverage.fill(0);
  grid.healthCoverage.fill(0);
  grid.educationCoverage.fill(0);
  grid.pollution.fill(0);

  const parkSpec = FACILITY_CATALOG.park;
  const parkBonusArr = scratch ? scratch.parkBonus : new Uint8Array(grid.cellCount);
  parkBonusArr.fill(0);
  const residentTile = scratch ? scratch.residentTile : new Float32Array(grid.cellCount);
  residentTile.fill(0);
  const sat = scratch ? scratch.residentSat : new Float32Array((GRID_SIZE + 1) * (GRID_SIZE + 1));
  sat.fill(0);

  const activePumps: BuildingRecord[] = [];

  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined) continue;
    const cx = Math.floor(b.x + b.width * 0.5);
    const cy = Math.floor(b.y + b.depth * 0.5);

    if (b.facilityType === 'park') {
      const pr = parkSpec.serviceRadius ?? 5;
      const str = parkSpec.serviceStrength ?? 40;
      applyRadialLayerMax(parkBonusArr, cx, cy, pr, str);
      continue;
    }

    if (b.facilityType === 'waterPump') {
      activePumps.push(b);
    }

    if (b.facilityType) {
      const spec = FACILITY_CATALOG[b.facilityType];
      if (spec.serviceLayer && spec.serviceRadius && spec.serviceStrength) {
        const layer =
          spec.serviceLayer === 'fire'
            ? grid.fireCoverage
            : spec.serviceLayer === 'police'
              ? grid.policeCoverage
              : spec.serviceLayer === 'health'
                ? grid.healthCoverage
                : grid.educationCoverage;
        // Spec 09 §6: Same-type service coverage takes MAX, scaled by service budget
        applyRadialLayerMax(layer, cx, cy, spec.serviceRadius, spec.serviceStrength * budgetScale);
      }
      if (spec.pollutionRadius && spec.pollutionAmount) {
        applyPollutionLayer(grid.pollution, cx, cy, spec.pollutionRadius, spec.pollutionAmount);
      }
    } else if (b.zone === 'I') {
      const stats = getScaledBuildingStats('I', b.level, 1, 1);
      if (stats.pollution > 0 && stats.pollutionRadius > 0) {
        applyPollutionLayer(grid.pollution, cx, cy, stats.pollutionRadius, stats.pollution);
      }
    } else if (b.zone === 'R' && b.state === BuildingState.Active && b.residents > 0) {
      const perCell = b.residents / Math.max(1, b.width * b.depth);
      for (let dy = 0; dy < b.depth; dy++) {
        for (let dx = 0; dx < b.width; dx++) {
          const rx = b.x + dx;
          const ry = b.y + dy;
          if (grid.inBounds(rx, ry)) {
            residentTile[coordToKey(rx, ry)] += perCell;
          }
        }
      }
    }
  }

  // Spec 09 §7: Sewage overflow pollution around water pumps (radius 6)
  if (sewageOverflow > 0 && activePumps.length > 0) {
    const overflowStrength = Math.min(
      100,
      Math.round((sewageOverflow / Math.max(1, sewageProduced)) * 100),
    );
    const overflowRadius = BALANCE.utilities.sewageOverflowRadius;
    if (overflowStrength > 0) {
      for (let i = 0; i < activePumps.length; i++) {
        const pump = activePumps[i];
        const px = Math.floor(pump.x + pump.width * 0.5);
        const py = Math.floor(pump.y + pump.depth * 0.5);
        applyPollutionLayer(grid.pollution, px, py, overflowRadius, overflowStrength);
      }
    }
  }

  // Natural decorative starter parks also apply park land-value radius bonus
  const starterParkR = parkSpec.serviceRadius ?? 5;
  const starterParkStr = parkSpec.serviceStrength ?? 40;
  for (const parkKey of grid.parks) {
    const px = parkKey % GRID_SIZE;
    const py = (parkKey - px) / GRID_SIZE;
    applyRadialLayerMax(parkBonusArr, px, py, starterParkR, starterParkStr);
  }

  // Build 2D summed-area table for 5x5 residential population density lookup
  const stride = GRID_SIZE + 1;
  for (let y = 0; y < GRID_SIZE; y++) {
    let rowSum = 0;
    for (let x = 0; x < GRID_SIZE; x++) {
      rowSum += residentTile[y * GRID_SIZE + x];
      sat[(y + 1) * stride + (x + 1)] = sat[y * stride + (x + 1)] + rowSum;
    }
  }

  for (let y = 0; y < GRID_SIZE; y++) {
    const y0 = Math.max(0, y - 2);
    const y1 = Math.min(GRID_SIZE - 1, y + 2);
    for (let x = 0; x < GRID_SIZE; x++) {
      const idx = coordToKey(x, y);
      if (grid.terrains[idx] !== Terrain.Grass) {
        grid.crime[idx] = 0;
        grid.landValue[idx] = 0;
        continue;
      }

      const x0 = Math.max(0, x - 2);
      const x1 = Math.min(GRID_SIZE - 1, x + 2);
      const res5x5 =
        sat[(y1 + 1) * stride + (x1 + 1)] -
        sat[y0 * stride + (x1 + 1)] -
        sat[(y1 + 1) * stride + x0] +
        sat[y0 * stride + x0];
      const popDensity = Math.min(150, Math.floor(res5x5 / 2));

      grid.crime[idx] = Math.max(
        0,
        Math.min(255, Math.round(20 + popDensity - grid.policeCoverage[idx])),
      );

      // Waterfront bonus: within 3 tiles (euclidean <= 3) -> +30
      let nearWater = false;
      for (let wy = Math.max(0, y - 3); wy <= Math.min(GRID_SIZE - 1, y + 3) && !nearWater; wy++) {
        const dy = wy - y;
        for (let wx = Math.max(0, x - 3); wx <= Math.min(GRID_SIZE - 1, x + 3); wx++) {
          const dx = wx - x;
          if (dx * dx + dy * dy <= 9 && grid.terrains[wy * GRID_SIZE + wx] === Terrain.Water) {
            nearWater = true;
            break;
          }
        }
      }
      const waterBonus = nearWater ? 30 : 0;

      const schoolBonus = grid.educationCoverage[idx];
      const hospitalBonus = grid.healthCoverage[idx];
      const parkBonus = parkBonusArr[idx];
      const polPenalty = grid.pollution[idx] * 0.5;
      const crimePenalty = grid.crime[idx] * 0.3;

      const lv = Math.round(
        40 + parkBonus + schoolBonus + hospitalBonus + waterBonus - polPenalty - crimePenalty,
      );
      grid.landValue[idx] = Math.max(0, Math.min(255, lv));
    }
  }
}

function applyPollutionLayer(
  layer: Uint8Array,
  cx: number,
  cy: number,
  r: number,
  strength: number,
): void {
  const r2 = r * r;
  const minX = Math.max(0, cx - r);
  const maxX = Math.min(GRID_SIZE - 1, cx + r);
  const minY = Math.max(0, cy - r);
  const maxY = Math.min(GRID_SIZE - 1, cy + r);

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 <= r2) {
        const d = Math.sqrt(d2);
        const k = Math.max(0, 1 - d / r);
        const idx = coordToKey(x, y);
        layer[idx] = Math.min(255, Math.round(layer[idx] + strength * k));
      }
    }
  }
}

function applyRadialLayerMax(
  layer: Uint8Array,
  cx: number,
  cy: number,
  r: number,
  strength: number,
): void {
  const r2 = r * r;
  const minX = Math.max(0, cx - r);
  const maxX = Math.min(GRID_SIZE - 1, cx + r);
  const minY = Math.max(0, cy - r);
  const maxY = Math.min(GRID_SIZE - 1, cy + r);

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 <= r2) {
        const k = 1 - Math.sqrt(d2) / (r + 1);
        const idx = coordToKey(x, y);
        const val = Math.min(255, Math.round(strength * k));
        if (val > layer[idx]) layer[idx] = val;
      }
    }
  }
}

/**
 * Spec 03 §5: Finds the nearest road-connected Fire Station and returns the road path
 * from that Fire Station's adjacent road to the burning building's adjacent road.
 * Returns null if no Fire Station can reach the building via roads.
 */
export function findNearestFireStationRoadPath(
  grid: CityGrid,
  target: BuildingRecord,
  scratch: UtilityScratchBuffers,
): { station: BuildingRecord; path: GridCoord[] } | null {
  const targetRoads = getAdjacentRoadKeys(grid, target);
  if (targetRoads.length === 0) return null;

  const size = grid.size;
  scratch.visited.fill(0);
  scratch.parentRoad.fill(-1);

  const stationByRoadKey = new Map<number, BuildingRecord>();
  for (const b of grid.buildingsById.values()) {
    if (b.facilityType === 'fireStation' && b.state !== BuildingState.Ruined) {
      const adj = getAdjacentRoadKeys(grid, b);
      for (const rk of adj) {
        if (!stationByRoadKey.has(rk)) {
          stationByRoadKey.set(rk, b);
        }
      }
    }
  }
  if (stationByRoadKey.size === 0) return null;

  // BFS outward from target building's adjacent roads until hitting a Fire Station road
  let head = 0;
  let tail = 0;
  for (const rk of targetRoads) {
    scratch.visited[rk] = 1;
    scratch.parentRoad[rk] = -1;
    scratch.queue[tail++] = rk;
  }

  const dx4 = [0, 1, 0, -1];
  const dy4 = [1, 0, -1, 0];

  while (head < tail) {
    const roadIdx = scratch.queue[head++];
    const hitStation = stationByRoadKey.get(roadIdx);
    if (hitStation) {
      // Trace parentRoad backwards from station road -> target road so path runs Station -> Target!
      const path: GridCoord[] = [];
      let cur = roadIdx;
      while (cur !== -1) {
        path.push({ x: cur % size, y: Math.floor(cur / size) });
        cur = scratch.parentRoad[cur];
      }
      return { station: hitStation, path };
    }

    const rx = roadIdx % size;
    const ry = (roadIdx - rx) / size;
    for (let dir = 0; dir < 4; dir++) {
      const nx = rx + dx4[dir];
      const ny = ry + dy4[dir];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const nIdx = ny * size + nx;
      if ((grid.flags[nIdx] & CellFlags.Road) !== 0 && !scratch.visited[nIdx]) {
        scratch.visited[nIdx] = 1;
        scratch.parentRoad[nIdx] = roadIdx;
        scratch.queue[tail++] = nIdx;
      }
    }
  }

  return null;
}

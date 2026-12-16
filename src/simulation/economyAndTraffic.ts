import {
  BALANCE,
  getPlaceBalance,
  getScaledBuildingStats,
} from './balance';
import type { BuildingRecord, CityGrid, DemandState } from './core';
import { BuildingState, CellFlags, GRID_SIZE, Terrain, coordToKey } from './core';
import {
  FACILITY_CATALOG,
  UtilityScratchBuffers,
  getAdjacentRoadKeys,
} from './utilitiesAndServices';

export interface TaxRates {
  R: number; // percentage e.g. 9
  C: number;
  I: number;
}

export interface CityEconomyStats {
  totalPopulation: number;
  availableWorkers: number;
  totalJobs: number;
  unemploymentRate: number; // 0..1
  commercialCapacity: number;
  industrialCapacity: number;
  goodsProduced: number;
  goodsDemanded: number;
  retailFulfillment: number; // 0..1
  happiness: number; // 0..1
  staffRatio: number; // 0..1
  taxIncome: number;
  upkeepCost: number;
  loanPayment: number;
  netIncome: number;
  loanRemainingMonths: number;
  negativeFundsMonths: number;
  servicePenaltyActive: boolean;
  activeFactoryOutputSum: number;
  activeCommercialGoodsUsed: number;
  totalPropertyValueR: number;
  totalPropertyValueC: number;
  totalPropertyValueI: number;
  roadTileCount: number;
  powerLineTileCount: number;
  serviceFacilityCount: number;
  powerPlantCount: number;
  waterPumpCount: number;
  sewagePlantCount: number;
}

export interface UpgradeThresholds {
  minLandValue: number;
  maxPollution: number;
  maxCrime: number;
  maxTraffic: number;
}

export const UPGRADE_THRESHOLDS: Record<2 | 3, UpgradeThresholds> = {
  2: BALANCE.upgrades.level2,
  3: BALANCE.upgrades.level3,
};

export const CONSTRUCTION_DURATION_SEC = BALANCE.buildingRules.constructionDurationSec;
export const ABANDON_GRACE_SEC = BALANCE.buildingRules.abandonGraceSec;
export const RECOVER_GRACE_SEC = BALANCE.buildingRules.recoverGraceSec;
export const ABANDON_DEMAND_MIN_POP = BALANCE.buildingRules.abandonDemandMinPop;
export const SIM_CYCLE_SECONDS = BALANCE.time.evalCycleSec;
export const SIM_TICK_SECONDS = BALANCE.time.tickSec;
export const TRAFFIC_RECALC_COOLDOWN_SEC = BALANCE.loop.trafficCooldownSec;

export function createEmptyCityStats(): CityEconomyStats {
  return {
    totalPopulation: 0,
    availableWorkers: 0,
    totalJobs: 0,
    unemploymentRate: 0,
    commercialCapacity: 0,
    industrialCapacity: 0,
    goodsProduced: 0,
    goodsDemanded: 0,
    retailFulfillment: 1,
    happiness: BALANCE.start.happiness,
    staffRatio: 1,
    taxIncome: 0,
    upkeepCost: 0,
    loanPayment: 0,
    netIncome: 0,
    loanRemainingMonths: 0,
    negativeFundsMonths: 0,
    servicePenaltyActive: false,
    activeFactoryOutputSum: 0,
    activeCommercialGoodsUsed: 0,
    totalPropertyValueR: 0,
    totalPropertyValueC: 0,
    totalPropertyValueI: 0,
    roadTileCount: 0,
    powerLineTileCount: 0,
    serviceFacilityCount: 0,
    powerPlantCount: 0,
    waterPumpCount: 0,
    sewagePlantCount: 0,
  };
}

export function getBuildingPropertyValue(b: BuildingRecord): number {
  if (b.facilityType) return 0;
  return getScaledBuildingStats(b.zone, b.level, b.width, b.depth).value;
}

export function getFactoryRawOutput(b: BuildingRecord, techLevel = 1): number {
  if (b.facilityType || b.zone !== 'I') return 0;
  if (b.state !== BuildingState.Active) return 0;
  if (!b.hasPower || !b.hasWater) return 0;
  return getScaledBuildingStats('I', b.level, b.width, b.depth).goodsProduced * techLevel;
}

/**
 * Incrementally adjusts CityEconomyStats by +1 (sign = 1) or -1 (sign = -1)
 * when a single building is added, removed, upgraded, or changes active state.
 */
export function applyBuildingStatsDelta(
  stats: CityEconomyStats,
  b: BuildingRecord,
  sign: 1 | -1,
  techLevel = 1,
): void {
  if (b.facilityType) {
    if (b.state !== BuildingState.Ruined) {
      if (b.facilityType === 'coalPlant' || b.facilityType === 'windTurbine') {
        stats.powerPlantCount = Math.max(0, stats.powerPlantCount + sign);
      } else if (b.facilityType === 'waterPump') {
        stats.waterPumpCount = Math.max(0, stats.waterPumpCount + sign);
      } else if (b.facilityType === 'sewagePlant') {
        stats.sewagePlantCount = Math.max(0, stats.sewagePlantCount + sign);
      } else {
        stats.serviceFacilityCount = Math.max(0, stats.serviceFacilityCount + sign);
      }
    }
    return;
  }

  if (b.state !== BuildingState.Active) {
    return;
  }

  const scaled = getScaledBuildingStats(b.zone, b.level, b.width, b.depth);
  if (b.zone === 'R') {
    stats.totalPopulation = Math.max(0, stats.totalPopulation + sign * b.residents);
    stats.totalPropertyValueR = Math.max(0, stats.totalPropertyValueR + sign * scaled.value);
  } else if (b.zone === 'C') {
    stats.totalJobs = Math.max(0, stats.totalJobs + sign * b.jobs);
    stats.commercialCapacity = Math.max(0, stats.commercialCapacity + sign * scaled.customerCap);
    stats.activeCommercialGoodsUsed = Math.max(
      0,
      stats.activeCommercialGoodsUsed + sign * (b.state === BuildingState.Active ? scaled.goodsUsed : 0),
    );
    stats.totalPropertyValueC = Math.max(0, stats.totalPropertyValueC + sign * scaled.value);
  } else {
    stats.totalJobs = Math.max(0, stats.totalJobs + sign * b.jobs);
    stats.industrialCapacity = Math.max(0, stats.industrialCapacity + sign * b.jobs);
    stats.totalPropertyValueI = Math.max(0, stats.totalPropertyValueI + sign * scaled.value);
    const rawOut = getFactoryRawOutput(b, techLevel);
    stats.activeFactoryOutputSum = Math.max(0, stats.activeFactoryOutputSum + sign * rawOut);
  }
}

/**
 * Rebuilds stats once from scratch (used on initial world load or after bulk utility power/water shifts).
 */
export function rebuildCityStatsFromGrid(grid: CityGrid, techLevel = 1): CityEconomyStats {
  const stats = createEmptyCityStats();
  for (let i = 0; i < grid.cellCount; i++) {
    if ((grid.flags[i] & CellFlags.Road) !== 0) {
      stats.roadTileCount++;
    }
    if ((grid.flags[i] & CellFlags.PowerLine) !== 0) {
      stats.powerLineTileCount++;
    }
  }
  for (const b of grid.buildingsById.values()) {
    applyBuildingStatsDelta(stats, b, 1, techLevel);
  }
  deriveEconomyAggregates(stats);
  return stats;
}

export function deriveEconomyAggregates(stats: CityEconomyStats): void {
  stats.availableWorkers = Math.floor(stats.totalPopulation * BALANCE.economy.workerRatio);
  stats.staffRatio =
    stats.totalJobs <= 0
      ? 1
      : Math.min(1, stats.availableWorkers / Math.max(1, stats.totalJobs));
  stats.unemploymentRate =
    Math.max(0, stats.availableWorkers - stats.totalJobs) / Math.max(1, stats.availableWorkers);
  stats.goodsProduced = stats.activeFactoryOutputSum * stats.staffRatio;
  stats.goodsDemanded =
    stats.activeCommercialGoodsUsed + stats.totalPopulation * BALANCE.economy.goodsDemandPerPop;
  stats.retailFulfillment =
    stats.goodsDemanded <= 0
      ? 1
      : Math.min(1, stats.goodsProduced / Math.max(1, stats.goodsDemanded));
}

export function ratioSigned(a: number, b: number): number {
  return (a - b) / Math.max(1, a + b);
}

/**
 * Spec 04 §4: Piecewise tax penalty
 * taxPenalty(t) = (t - 9) * 5         if t <= 12
 *               = 15 + (t - 12) * 30  if t > 12
 */
export function computeTaxPenalty(taxRate: number): number {
  if (taxRate <= 12) {
    return (taxRate - 9) * 5;
  }
  return 15 + (taxRate - 12) * 30;
}

/**
 * Spec 09 §4:
 * h = 0.6
 *   - max(0, taxR - 9) * 0.03
 *   - avgPollutionR / 255 * 0.3
 *   - Unemployment * 0.3
 *   + serviceRatio * 0.2
 * Happiness = lerp(Happiness, clamp01(h), 0.2)
 */
export function computeCityHappiness(
  grid: CityGrid,
  stats: CityEconomyStats,
  taxes: TaxRates,
  prevHappiness = BALANCE.start.happiness,
  lerpFactor = BALANCE.economy.happinessLerpFactor,
): number {
  let resCount = 0;
  let polSum = 0;
  let svcRatioSum = 0;

  for (const b of grid.buildingsById.values()) {
    if (b.facilityType || b.state !== BuildingState.Active) continue;
    if (b.zone === 'R') {
      const idx = coordToKey(b.x, b.y);
      polSum += grid.pollution[idx];
      let covered = 0;
      if (grid.fireCoverage[idx] > 0) covered++;
      if (grid.policeCoverage[idx] > 0) covered++;
      if (grid.healthCoverage[idx] > 0) covered++;
      if (grid.educationCoverage[idx] > 0) covered++;
      svcRatioSum += covered * 0.25;
      resCount++;
    }
  }

  if (resCount === 0) {
    return BALANCE.start.happiness;
  }

  const avgPollutionR = polSum / resCount;
  const serviceRatio = svcRatioSum / resCount;
  const workers = stats.availableWorkers;
  const unemployment =
    Math.max(0, workers - stats.totalJobs) / Math.max(1, workers);

  const raw =
    0.6 -
    Math.max(0, taxes.R - 9) * 0.03 -
    (avgPollutionR / 255) * 0.3 -
    unemployment * 0.3 +
    serviceRatio * 0.2;

  const target = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : BALANCE.start.happiness;
  return prevHappiness + (target - prevHappiness) * lerpFactor;
}

export interface DemandTargets {
  R: number;
  C: number;
  I: number;
}

/**
 * Spec 04 §4: RCI Demand targets clamped to [-100, 100].
 * Empty city returns R > 0 thanks to the +10 baseline attraction.
 */
export function computeTargetRciDemand(
  stats: CityEconomyStats,
  taxes: TaxRates,
): DemandTargets {
  const rRaw =
    100 * ratioSigned(stats.totalJobs, stats.availableWorkers) +
    30 * (stats.happiness - 0.5) +
    BALANCE.economy.emptyCityAttractionR -
    computeTaxPenalty(taxes.R);

  const cRaw =
    100 * ratioSigned(stats.totalPopulation * BALANCE.economy.commercialDemandPopRatio, stats.commercialCapacity) -
    computeTaxPenalty(taxes.C);

  const iRaw =
    70 * ratioSigned(stats.goodsDemanded, stats.goodsProduced) +
    30 * ratioSigned(stats.availableWorkers, stats.totalJobs) -
    computeTaxPenalty(taxes.I);

  const clampDemand = (v: number) =>
    Number.isFinite(v) ? Math.max(-100, Math.min(100, v)) : 0;

  return {
    R: clampDemand(rRaw),
    C: clampDemand(cRaw),
    I: clampDemand(iRaw),
  };
}

/**
 * Spec 09 §5: Monthly (60s) tax revenue (with C goods multiplier clamped [0.5..1])
 * minus road, powerline, utility, service upkeep, and optional loan installment.
 */
export function computeBudgetCycle(
  grid: CityGrid,
  stats: CityEconomyStats,
  taxes: TaxRates,
  effectiveServiceBudgetPct: number,
  loanRemainingMonths = 0,
): { taxIncome: number; upkeepCost: number; loanPayment: number; netIncome: number } {
  const commercialFactor =
    stats.goodsDemanded <= 0
      ? 1
      : Math.max(0.5, Math.min(1, stats.goodsProduced / Math.max(1, stats.goodsDemanded)));

  const taxIncome = Math.round(
    (stats.totalPropertyValueR * (taxes.R / 100) +
      stats.totalPropertyValueC * (taxes.C / 100) * commercialFactor +
      stats.totalPropertyValueI * (taxes.I / 100)) *
      BALANCE.economy.taxIncomeMultiplier,
  );

  let serviceUpkeep = 0;
  let utilityUpkeep = 0;
  for (const b of grid.buildingsById.values()) {
    if (!b.facilityType || b.state === BuildingState.Ruined) continue;
    const spec = FACILITY_CATALOG[b.facilityType];
    if (
      b.facilityType === 'coalPlant' ||
      b.facilityType === 'windTurbine' ||
      b.facilityType === 'waterPump' ||
      b.facilityType === 'sewagePlant' ||
      b.facilityType === 'park'
    ) {
      utilityUpkeep += spec.upkeep;
    } else {
      serviceUpkeep += spec.upkeep * (effectiveServiceBudgetPct / 100);
    }
  }

  const roadUpkeep = stats.roadTileCount * getPlaceBalance('road').upkeep;
  const powerLineUpkeep = stats.powerLineTileCount * getPlaceBalance('powerline').upkeep;
  const upkeepCost = Math.round(roadUpkeep + powerLineUpkeep + serviceUpkeep + utilityUpkeep);
  const loanPayment = loanRemainingMonths > 0 ? BALANCE.economy.loanMonthlyPayment : 0;
  const netIncome = taxIncome - upkeepCost - loanPayment;

  return { taxIncome, upkeepCost, loanPayment, netIncome };
}

/**
 * Checks whether an active zone building qualifies for upgrade to nextLevel (2 or 3).
 * Spec 04 §7:
 * - Power + Water + Road required
 * - landValue >= 90 (L2) / >= 160 (L3)
 * - pollution (R/C only) < 100 (L2) / < 60 (L3)
 * - crime < 120 (L2) / < 80 (L3)
 * - traffic < 200 (L2) / < 160 (L3)
 */
export function canBuildingUpgrade(
  grid: CityGrid,
  b: BuildingRecord,
  nextLevel: 2 | 3,
  demandValue: number,
): boolean {
  if (b.facilityType || b.state !== BuildingState.Active) return false;
  if (!b.hasPower || !b.hasWater || !b.hasRoadAccess) return false;
  if (demandValue <= 0) return false;

  const th = UPGRADE_THRESHOLDS[nextLevel];
  const idx = coordToKey(b.x, b.y);

  if (grid.landValue[idx] < th.minLandValue) return false;
  if (b.zone !== 'I' && grid.pollution[idx] >= th.maxPollution) return false;
  if (grid.crime[idx] >= th.maxCrime) return false;

  // Check peak adjacent road traffic (0..255)
  const adjRoads = getAdjacentRoadKeys(grid, b);
  let maxTraffic = 0;
  for (let i = 0; i < adjRoads.length; i++) {
    const t = grid.traffic[adjRoads[i]];
    if (t > maxTraffic) maxTraffic = t;
  }
  if (maxTraffic >= th.maxTraffic) return false;

  return true;
}

/**
 * Spec 12 §1 Building Inspector: Returns clear Thai explanations for why a zone building
 * has not yet upgraded (or confirms max level / ready status).
 */
export function getBuildingUpgradeBlockers(
  grid: CityGrid,
  b: BuildingRecord,
  demand: DemandState,
): string[] {
  if (b.facilityType) {
    return ['อาคารสาธารณูปโภค/บริการไม่สามารถอัปเกรดได้'];
  }
  const blockers: string[] = [];
  if (b.onFire) {
    blockers.push('กำลังเกิดไฟไหม้');
  }
  if (b.state === BuildingState.Ruined) {
    blockers.push('ตึกพังเสียหาย (ต้องทุบทิ้ง)');
    return blockers;
  }
  if (b.state === BuildingState.Abandoned) {
    blockers.push('ตึกร้าง (ต้องฟื้นฟูระบบพื้นฐานก่อน)');
  } else if (b.state === BuildingState.Constructing) {
    blockers.push(`กำลังก่อสร้าง (${Math.ceil(b.stateTimer ?? b.constructRemainingSec ?? 0)} วินาที)`);
  }

  if (b.level >= 3) {
    if (blockers.length === 0) blockers.push('สูงสุดแล้ว (ระดับ 3)');
    return blockers;
  }

  const nextLevel = (b.level === 1 ? 2 : 3) as 2 | 3;
  const th = UPGRADE_THRESHOLDS[nextLevel];
  const idx = coordToKey(b.x, b.y);

  if (!b.hasPower) blockers.push('ขาดไฟฟ้า');
  if (!b.hasWater) blockers.push('ขาดน้ำประปา');
  if (!b.hasRoadAccess) blockers.push('ไม่ติดถนน');
  if (demand[b.zone] <= 0) {
    blockers.push(`อุปสงค์โซน ${b.zone} ยังไม่เป็นบวก (${Math.round(demand[b.zone])})`);
  }
  if (grid.landValue[idx] < th.minLandValue) {
    blockers.push(`มูลค่าที่ดินต่ำ (${grid.landValue[idx]} < ${th.minLandValue})`);
  }
  if (b.zone !== 'I' && grid.pollution[idx] >= th.maxPollution) {
    blockers.push(`มลพิษสูง (${grid.pollution[idx]} ≥ ${th.maxPollution})`);
  }
  if (grid.crime[idx] >= th.maxCrime) {
    blockers.push(`อาชญากรรมสูง (${grid.crime[idx]} ≥ ${th.maxCrime})`);
  }

  const adjRoads = getAdjacentRoadKeys(grid, b);
  let maxTraffic = 0;
  for (let i = 0; i < adjRoads.length; i++) {
    const t = grid.traffic[adjRoads[i]];
    if (t > maxTraffic) maxTraffic = t;
  }
  if (maxTraffic >= th.maxTraffic) {
    blockers.push(`จราจรติดขัด (${maxTraffic} ≥ ${th.maxTraffic})`);
  }

  if (blockers.length === 0) {
    blockers.push('เงื่อนไขครบแล้ว รอรอบประเมินอัปเกรด');
  }
  return blockers;
}

/**
 * Spec 10 §1: O(cells) multi-source BFS commuter traffic load:
 * 1. Enqueue all roads adjacent to active C & I job buildings
 * 2. Record parent[] and BFS visit order[]
 * 3. Add workers = floor(residents * 0.55) to flow[nearestRoad] for each reachable active R building
 * 4. Walk order[] backwards: flow[parent[i]] += flow[i]
 * 5. traffic = min(255, (flow[i] + adjacentBuildingDensity) * 2)
 */
export function recalculateTrafficGrid(
  grid: CityGrid,
  scratch: UtilityScratchBuffers,
): number {
  const size = grid.size;
  grid.traffic.fill(0);
  scratch.visited.fill(0);
  scratch.dist.fill(-1);
  scratch.parentRoad.fill(-1);

  const densityAccum = scratch.trafficLoadAccum;
  densityAccum.fill(0);
  const flow = scratch.bfsFlow;
  flow.fill(0);
  const order = scratch.bfsOrder;

  let head = 0;
  let tail = 0;

  // 1. Accumulate adjacent building density & seed BFS from C/I job-adjacent roads
  for (const b of grid.buildingsById.values()) {
    if (b.state !== BuildingState.Active) continue;
    const adj = getAdjacentRoadKeys(grid, b);
    if (adj.length === 0) continue;

    const densityWeight = b.facilityType
      ? 2
      : b.zone === 'R'
        ? Math.max(1, Math.round(b.residents * 0.25))
        : Math.max(1, Math.round(b.jobs * 0.35));

    const perRoad = densityWeight / adj.length;
    for (let i = 0; i < adj.length; i++) {
      densityAccum[adj[i]] += perRoad;
    }

    if (!b.facilityType && (b.zone === 'C' || b.zone === 'I')) {
      for (let i = 0; i < adj.length; i++) {
        const rk = adj[i];
        if (!scratch.visited[rk]) {
          scratch.visited[rk] = 1;
          scratch.dist[rk] = 0;
          scratch.parentRoad[rk] = -1;
          order[tail] = rk;
          scratch.queue[tail++] = rk;
        }
      }
    }
  }

  const dx4 = [0, 1, 0, -1];
  const dy4 = [1, 0, -1, 0];

  // 2. Multi-source BFS saving parent[] and order[] across connected road network
  while (head < tail) {
    const roadIdx = scratch.queue[head++];
    const d = scratch.dist[roadIdx];
    const rx = roadIdx % size;
    const ry = (roadIdx - rx) / size;
    for (let dir = 0; dir < 4; dir++) {
      const nx = rx + dx4[dir];
      const ny = ry + dy4[dir];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const nIdx = ny * size + nx;
      if ((grid.flags[nIdx] & CellFlags.Road) !== 0 && !scratch.visited[nIdx]) {
        scratch.visited[nIdx] = 1;
        scratch.dist[nIdx] = d + 1;
        scratch.parentRoad[nIdx] = roadIdx;
        order[tail] = nIdx;
        scratch.queue[tail++] = nIdx;
      }
    }
  }

  // 3. Add R workers to flow[bestRoad] (unreachable houses generate 0 flow)
  for (const b of grid.buildingsById.values()) {
    if (b.facilityType || b.zone !== 'R' || b.state !== BuildingState.Active) continue;
    const adj = getAdjacentRoadKeys(grid, b);
    if (adj.length === 0) continue;

    let bestRoad = -1;
    let bestDist = 32767;
    for (let i = 0; i < adj.length; i++) {
      const rk = adj[i];
      const d = scratch.dist[rk];
      if (d >= 0 && d < bestDist) {
        bestDist = d;
        bestRoad = rk;
      }
    }
    if (bestRoad === -1) continue;

    const workers = Math.floor(b.residents * BALANCE.economy.workerRatio);
    flow[bestRoad] += workers;
  }

  // 4. Reverse accumulate along order[] in O(cells)
  for (let k = tail - 1; k >= 0; k--) {
    const node = order[k];
    const p = scratch.parentRoad[node];
    if (p !== -1) {
      flow[p] += flow[node];
    }
  }

  // 5. traffic = min(255, (flow[i] + buildingDensity) * 2)
  let totalTrafficSum = 0;
  let activeRoads = 0;
  for (let i = 0; i < grid.cellCount; i++) {
    if ((grid.flags[i] & CellFlags.Road) === 0) continue;
    activeRoads++;
    const raw = (flow[i] + densityAccum[i]) * 2;
    const clamped = raw <= 0 ? 0 : Math.min(255, Math.round(raw));
    grid.traffic[i] = clamped;
    totalTrafficSum += clamped;
  }

  void Terrain.Grass;
  return activeRoads > 0 ? Math.round(totalTrafficSum / activeRoads) : 0;
}

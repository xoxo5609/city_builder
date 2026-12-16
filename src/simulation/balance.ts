import rawBalance from '../../public/balance.json';

export type PlaceId =
  | 'road'
  | 'powerline'
  | 'zone'
  | 'wind'
  | 'coal'
  | 'pump'
  | 'treat'
  | 'fire'
  | 'police'
  | 'hospital'
  | 'school'
  | 'park';

export type FacilityKey =
  | 'coalPlant'
  | 'windTurbine'
  | 'waterPump'
  | 'sewagePlant'
  | 'fireStation'
  | 'policeStation'
  | 'hospital'
  | 'school'
  | 'park';

export type ZoneKind = 'R' | 'C' | 'I';

export const REQUIRED_PLACE_IDS: ReadonlyArray<PlaceId> = [
  'road',
  'powerline',
  'zone',
  'wind',
  'coal',
  'pump',
  'treat',
  'fire',
  'police',
  'hospital',
  'school',
  'park',
];

export const FACILITY_TO_PLACE_ID: Record<FacilityKey, PlaceId> = {
  coalPlant: 'coal',
  windTurbine: 'wind',
  waterPump: 'pump',
  sewagePlant: 'treat',
  fireStation: 'fire',
  policeStation: 'police',
  hospital: 'hospital',
  school: 'school',
  park: 'park',
};

export interface PlaceBalanceEntry {
  id: PlaceId;
  name?: string;
  shortLabel?: string;
  w: number;
  h: number;
  cost: number;
  upkeep: number;
  powerMW?: number;
  waterCap?: number;
  treatCap?: number;
  roadDist?: number;
  radius?: number;
  strength?: number;
  pollution?: number;
  pollutionRadius?: number;
  serviceLayer?: 'fire' | 'police' | 'health' | 'education';
  height?: number;
  tintHex?: number;
  requiresRoad?: boolean;
}

export interface BuildingBalanceEntry {
  zone: ZoneKind;
  level: 1 | 2 | 3;
  residents?: number;
  jobs?: number;
  customerCap?: number;
  goodsProduced?: number;
  goodsUsed?: number;
  power: number;
  water: number;
  value: number;
  pollution?: number;
  pollutionRadius?: number;
}

export interface GameBalance {
  start: {
    money: number;
    tax: number;
    happiness: number;
  };
  time: {
    tickSec: number;
    monthSec: number;
    evalCycleSec: number;
    dayNightCycleSec: number;
  };
  places: PlaceBalanceEntry[];
  buildings: BuildingBalanceEntry[];
  grid: {
    size: number;
    chunkSize: number;
    defaultRngSeed: number;
    initialLandValue: number;
  };
  loop: {
    fixedStepSec: number;
    maxStepsPerFrame: number;
    speeds: number[];
    trafficCooldownSec: number;
    growthIntervalSec: number;
    fireCheckIntervalSec: number;
  };
  commands: {
    maxUndoHistory: number;
    undoExpireSec: number;
    bulldozeCost: number;
  };
  buildingRules: {
    mergeMultiplier: number;
    constructionDurationSec: number;
    abandonGraceSec: number;
    recoverGraceSec: number;
    abandonDemandMinPop: number;
    abandonDemandThreshold: number;
    abandonPollutionR: number;
    maxGrowthPerZonePerTick: number;
    growthDemandDivisor: number;
  };
  upgrades: {
    level2: {
      minLandValue: number;
      maxPollution: number;
      maxCrime: number;
      maxTraffic: number;
    };
    level3: {
      minLandValue: number;
      maxPollution: number;
      maxCrime: number;
      maxTraffic: number;
    };
    lotMerge: {
      size3x3MinLandValue: number;
      size2x2MinLandValue: number;
    };
  };
  utilities: {
    sewageRatio: number;
    sewageOverflowRadius: number;
    defaultPlantPowerMW: number;
    facilityPowerDemandMW: number;
    facilityWaterDemand: number;
  };
  economy: {
    minTaxRate: number;
    maxTaxRate: number;
    defaultServiceBudgetPct: number;
    minServiceBudgetPct: number;
    maxServiceBudgetPct: number;
    workerRatio: number;
    commercialDemandPopRatio: number;
    goodsDemandPerPop: number;
    demandLerpFactor: number;
    happinessLerpFactor: number;
    taxIncomeMultiplier: number;
    emptyCityAttractionR: number;
    loanAmount: number;
    loanMonths: number;
    loanMonthlyPayment: number;
    negativeFundsPenaltyMonths: number;
    fireBaseRisk: {
      R: number;
      C: number;
      I: number;
    };
  };
}

function assertNonNegativeNumber(val: unknown, fieldPath: string): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new Error(`balance.json validation failed: invalid or missing field "${fieldPath}"`);
  }
  if (val < 0) {
    throw new Error(`balance.json validation failed: negative value at field "${fieldPath}" (${val})`);
  }
  return val;
}

function assertPositiveNumber(val: unknown, fieldPath: string): number {
  const num = assertNonNegativeNumber(val, fieldPath);
  if (num <= 0) {
    throw new Error(`balance.json validation failed: field "${fieldPath}" must be > 0 (got ${num})`);
  }
  return num;
}

/**
 * Spec 08 §4: Validates balance data on load:
 * - Verifies all required place IDs and all 9 zone/level buildings (R/C/I 1..3)
 * - Verifies no negative numbers exist anywhere in balance values
 * - Throws an explicit error naming the offending field if invalid.
 */
export function validateBalance(data: unknown): asserts data is GameBalance {
  if (!data || typeof data !== 'object') {
    throw new Error('balance.json validation failed: root must be an object');
  }
  const obj = data as Record<string, unknown>;

  if (!obj.start || typeof obj.start !== 'object') {
    throw new Error('balance.json validation failed: missing section "start"');
  }
  const start = obj.start as Record<string, unknown>;
  assertNonNegativeNumber(start.money, 'start.money');
  assertNonNegativeNumber(start.tax, 'start.tax');
  const happiness = assertNonNegativeNumber(start.happiness, 'start.happiness');
  if (happiness > 1) {
    throw new Error(`balance.json validation failed: field "start.happiness" must be <= 1 (got ${happiness})`);
  }

  if (!obj.time || typeof obj.time !== 'object') {
    throw new Error('balance.json validation failed: missing section "time"');
  }
  const time = obj.time as Record<string, unknown>;
  assertPositiveNumber(time.tickSec, 'time.tickSec');
  assertPositiveNumber(time.monthSec, 'time.monthSec');
  assertPositiveNumber(time.evalCycleSec, 'time.evalCycleSec');
  if (time.dayNightCycleSec !== undefined) {
    assertPositiveNumber(time.dayNightCycleSec, 'time.dayNightCycleSec');
  }

  if (!Array.isArray(obj.places)) {
    throw new Error('balance.json validation failed: missing array "places"');
  }
  const seenPlaceIds = new Set<string>();
  const optionalPlaceNumFields = [
    'powerMW',
    'waterCap',
    'treatCap',
    'roadDist',
    'radius',
    'strength',
    'pollution',
    'pollutionRadius',
    'height',
    'tintHex',
  ] as const;

  for (let i = 0; i < obj.places.length; i++) {
    const rawPlace = obj.places[i];
    if (!rawPlace || typeof rawPlace !== 'object') {
      throw new Error(`balance.json validation failed: invalid entry at "places[${i}]"`);
    }
    const p = rawPlace as Record<string, unknown>;
    if (typeof p.id !== 'string' || p.id.length === 0) {
      throw new Error(`balance.json validation failed: missing field "places[${i}].id"`);
    }
    const idLabel = p.id;
    seenPlaceIds.add(idLabel);
    assertPositiveNumber(p.w, `places[${idLabel}].w`);
    assertPositiveNumber(p.h, `places[${idLabel}].h`);
    assertNonNegativeNumber(p.cost, `places[${idLabel}].cost`);
    assertNonNegativeNumber(p.upkeep, `places[${idLabel}].upkeep`);
    for (const field of optionalPlaceNumFields) {
      if (p[field] !== undefined) {
        assertNonNegativeNumber(p[field], `places[${idLabel}].${field}`);
      }
    }
  }

  for (const reqId of REQUIRED_PLACE_IDS) {
    if (!seenPlaceIds.has(reqId)) {
      throw new Error(`balance.json validation failed: missing required place id "places[${reqId}]"`);
    }
  }

  if (!Array.isArray(obj.buildings)) {
    throw new Error('balance.json validation failed: missing array "buildings"');
  }
  const seenBuildings = new Set<string>();
  const optionalBuildingNumFields = [
    'residents',
    'jobs',
    'customerCap',
    'goodsProduced',
    'goodsUsed',
    'pollution',
    'pollutionRadius',
  ] as const;

  for (let i = 0; i < obj.buildings.length; i++) {
    const rawB = obj.buildings[i];
    if (!rawB || typeof rawB !== 'object') {
      throw new Error(`balance.json validation failed: invalid entry at "buildings[${i}]"`);
    }
    const b = rawB as Record<string, unknown>;
    if (b.zone !== 'R' && b.zone !== 'C' && b.zone !== 'I') {
      throw new Error(`balance.json validation failed: invalid field "buildings[${i}].zone"`);
    }
    if (b.level !== 1 && b.level !== 2 && b.level !== 3) {
      throw new Error(`balance.json validation failed: invalid field "buildings[${i}].level"`);
    }
    const tag = `${b.zone}${b.level}`;
    seenBuildings.add(tag);

    assertNonNegativeNumber(b.power, `buildings[${tag}].power`);
    assertNonNegativeNumber(b.water, `buildings[${tag}].water`);
    assertNonNegativeNumber(b.value, `buildings[${tag}].value`);
    for (const field of optionalBuildingNumFields) {
      if (b[field] !== undefined) {
        assertNonNegativeNumber(b[field], `buildings[${tag}].${field}`);
      }
    }
  }

  const requiredZones: ZoneKind[] = ['R', 'C', 'I'];
  const requiredLevels: Array<1 | 2 | 3> = [1, 2, 3];
  for (const z of requiredZones) {
    for (const lvl of requiredLevels) {
      const key = `${z}${lvl}`;
      if (!seenBuildings.has(key)) {
        throw new Error(`balance.json validation failed: missing required building "buildings[${key}]"`);
      }
    }
  }

  if (obj.grid && typeof obj.grid === 'object') {
    const g = obj.grid as Record<string, unknown>;
    assertPositiveNumber(g.size, 'grid.size');
    assertPositiveNumber(g.chunkSize, 'grid.chunkSize');
    assertNonNegativeNumber(g.defaultRngSeed, 'grid.defaultRngSeed');
    assertNonNegativeNumber(g.initialLandValue, 'grid.initialLandValue');
  }

  if (obj.commands && typeof obj.commands === 'object') {
    const c = obj.commands as Record<string, unknown>;
    assertPositiveNumber(c.maxUndoHistory, 'commands.maxUndoHistory');
    assertNonNegativeNumber(c.undoExpireSec, 'commands.undoExpireSec');
    assertNonNegativeNumber(c.bulldozeCost, 'commands.bulldozeCost');
  }

  if (obj.buildingRules && typeof obj.buildingRules === 'object') {
    const br = obj.buildingRules as Record<string, unknown>;
    assertPositiveNumber(br.mergeMultiplier, 'buildingRules.mergeMultiplier');
    assertNonNegativeNumber(br.constructionDurationSec, 'buildingRules.constructionDurationSec');
    assertNonNegativeNumber(br.abandonGraceSec, 'buildingRules.abandonGraceSec');
    assertNonNegativeNumber(br.recoverGraceSec, 'buildingRules.recoverGraceSec');
    assertNonNegativeNumber(br.abandonDemandMinPop, 'buildingRules.abandonDemandMinPop');
    assertNonNegativeNumber(br.abandonPollutionR, 'buildingRules.abandonPollutionR');
    assertNonNegativeNumber(br.maxGrowthPerZonePerTick, 'buildingRules.maxGrowthPerZonePerTick');
    assertPositiveNumber(br.growthDemandDivisor, 'buildingRules.growthDemandDivisor');
  }
}

validateBalance(rawBalance);

export const BALANCE: GameBalance = rawBalance as GameBalance;

const placeIndex = new Map<PlaceId, PlaceBalanceEntry>();
const buildingIndex = new Map<string, BuildingBalanceEntry>();

function rebuildBalanceIndices(bal: GameBalance): void {
  placeIndex.clear();
  for (const p of bal.places) {
    placeIndex.set(p.id, p);
  }
  buildingIndex.clear();
  for (const b of bal.buildings) {
    buildingIndex.set(`${b.zone}${b.level}`, b);
  }
}

rebuildBalanceIndices(BALANCE);

export function getPlaceBalance(id: PlaceId): PlaceBalanceEntry {
  const entry = placeIndex.get(id);
  if (!entry) {
    throw new Error(`Missing place balance entry for "${id}"`);
  }
  return entry;
}

export function getFacilityPlaceBalance(facilityType: FacilityKey): PlaceBalanceEntry {
  return getPlaceBalance(FACILITY_TO_PLACE_ID[facilityType]);
}

export function getBuildingBaseBalance(zone: ZoneKind, level: number): BuildingBalanceEntry {
  const clamped = Math.max(1, Math.min(3, Math.round(level))) as 1 | 2 | 3;
  const entry = buildingIndex.get(`${zone}${clamped}`);
  if (!entry) {
    throw new Error(`Missing building balance entry for "${zone}${clamped}"`);
  }
  return entry;
}

export interface ScaledBuildingStats {
  residents: number;
  jobs: number;
  customerCap: number;
  goodsProduced: number;
  goodsUsed: number;
  power: number;
  water: number;
  value: number;
  pollution: number;
  pollutionRadius: number;
}

/**
 * Spec 08 §3: Returns exact 1x1 stats or merged-lot stats = floor(val_1x1 * area * 1.2).
 * Power MW preserves 2 decimals for sub-integer merged lots (e.g. 0.1 * 4 * 1.2 = 0.48 MW).
 */
export function getScaledBuildingStats(
  zone: ZoneKind,
  level: number,
  width = 1,
  depth = 1,
): ScaledBuildingStats {
  const base = getBuildingBaseBalance(zone, level);
  const area = Math.max(1, width * depth);
  const mult = area > 1 ? area * BALANCE.buildingRules.mergeMultiplier : 1;
  const scaleInt = (v: number | undefined): number => {
    if (!v) return 0;
    return area > 1 ? Math.floor(v * mult + 1e-6) : v;
  };
  const scalePower = (v: number): number => {
    if (area <= 1) return v;
    return Math.floor(v * mult * 100 + 1e-6) / 100;
  };

  return {
    residents: scaleInt(base.residents),
    jobs: scaleInt(base.jobs),
    customerCap: scaleInt(base.customerCap),
    goodsProduced: scaleInt(base.goodsProduced),
    goodsUsed: scaleInt(base.goodsUsed),
    power: scalePower(base.power),
    water: scaleInt(base.water),
    value: scaleInt(base.value),
    pollution: base.pollution ?? 0,
    pollutionRadius: base.pollutionRadius ?? 0,
  };
}

export async function loadBalanceFromUrl(url = '/balance.json'): Promise<GameBalance> {
  if (typeof fetch !== 'function') return BALANCE;
  const res = await fetch(url);
  if (!res.ok) return BALANCE;
  const parsed: unknown = await res.json();
  validateBalance(parsed);
  Object.assign(BALANCE, parsed);
  rebuildBalanceIndices(BALANCE);
  return BALANCE;
}

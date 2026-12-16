import {
  BuildingRecord,
  BuildingState,
  CellFlags,
  DemandState,
  GRID_SIZE,
  SimulationCore,
  ZoneType,
  coordToKey,
  getChunkIndex,
} from './core';
import { TaxRates } from './economyAndTraffic';
import { FacilityType } from './utilitiesAndServices';

export const SAVE_MAGIC = 'CITY';
export const SAVE_VERSION = 2;
export const SAVE_HEADER_SIZE = 14; // 4B magic + 2B version + 2B width + 2B height + 4B crc32

export const SAVE_KEY_MAIN = 'metrocore_city.sav';
export const SAVE_KEY_TMP = 'metrocore_city.tmp';
export const SAVE_KEY_BAK = 'metrocore_city.bak';

const FACILITY_LIST: ReadonlyArray<FacilityType> = [
  'coalPlant',
  'windTurbine',
  'waterPump',
  'sewagePlant',
  'fireStation',
  'policeStation',
  'hospital',
  'school',
  'park',
];

const ZONE_TO_BYTE: Record<ZoneType, number> = { R: 1, C: 2, I: 3 };
const BYTE_TO_ZONE: Record<number, ZoneType> = { 1: 'R', 2: 'C', 3: 'I' };

// Precomputed IEEE 802.3 CRC32 lookup table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function runTransformStream(
  input: Uint8Array,
  transform: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const writer = transform.writable.getWriter();
  const reader = transform.readable.getReader();

  const readAll = (async () => {
    const chunks: Uint8Array[] = [];
    let totalLen = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      totalLen += value.length;
    }
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const ch of chunks) {
      out.set(ch, offset);
      offset += ch.length;
    }
    return out;
  })();

  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  await writer.write(copy);
  await writer.close();
  return readAll;
}

export function gzipCompress(input: Uint8Array): Promise<Uint8Array> {
  return runTransformStream(input, new CompressionStream('gzip'));
}

export function gzipDecompress(input: Uint8Array): Promise<Uint8Array> {
  return runTransformStream(input, new DecompressionStream('gzip'));
}

export interface SerializedBuildingSnapshot {
  id: number;
  typeId: number;
  x: number;
  y: number;
  width: number;
  depth: number;
  height: number;
  level: number;
  state: BuildingState;
  zone: ZoneType;
  residents: number;
  jobs: number;
  variant: number;
  tintHex: number;
  seed: number;
  facilityType?: FacilityType;
  onFire: boolean;
  stateTimer: number;
  badTimer: number;
  goodTimer: number;
  badConditionSec: number;
  constructRemainingSec: number;
  pendingLevel: number;
}

export interface CitySaveSnapshot {
  width: number;
  height: number;
  funds: number;
  simTimeSec: number;
  taxes: TaxRates;
  serviceBudgetPct: number;
  techLevel: number;
  demand: DemandState;
  rngSeed: number;
  growthSeedCounter: number;
  nextBuildingId: number;
  monthAccumSec: number;
  roundRobinCursor: number;
  roundRobinTimer: number;
  growthTimer: number;
  fireTimer: number;
  loanRemainingMonths?: number;
  negativeFundsMonths?: number;
  terrains: Uint8Array;
  zones: Uint8Array;
  flags: Uint8Array;
  fire: Uint8Array;
  landValue: Uint8Array;
  buildingIds: Uint16Array;
  parks: Uint16Array;
  buildings: SerializedBuildingSnapshot[];
}

/**
 * Step 1 of Safe Save (Main Thread): captures an immutable snapshot synchronously.
 * Excludes derivable power/water/service coverage arrays (recalculated on load per Spec 05 §5),
 * while preserving accumulated landValue and all city cell/building records.
 */
export function captureCitySnapshot(sim: SimulationCore): CitySaveSnapshot {
  const g = sim.grid;
  const persistentFlags = new Uint8Array(g.cellCount);
  for (let i = 0; i < g.cellCount; i++) {
    persistentFlags[i] = g.flags[i] & (CellFlags.Road | CellFlags.PowerLine);
  }

  const parks = new Uint16Array(g.parks.size);
  let pi = 0;
  for (const k of g.parks) {
    parks[pi++] = k;
  }

  const buildings: SerializedBuildingSnapshot[] = [];
  for (let i = 0; i < g.buildingList.length; i++) {
    const b = g.buildingList[i];
    const stateTimer = b.stateTimer ?? b.constructRemainingSec ?? 0;
    const badTimer = b.badTimer ?? b.badConditionSec ?? 0;
    const goodTimer = b.goodTimer ?? 0;
    buildings.push({
      id: b.id,
      typeId: b.typeId,
      x: b.x,
      y: b.y,
      width: b.width,
      depth: b.depth,
      height: b.height,
      level: b.level,
      state: b.state,
      zone: b.zone,
      residents: b.residents,
      jobs: b.jobs,
      variant: b.variant,
      tintHex: b.tintHex,
      seed: b.seed,
      facilityType: b.facilityType,
      onFire: Boolean(b.onFire),
      stateTimer,
      badTimer,
      goodTimer,
      badConditionSec: badTimer,
      constructRemainingSec: stateTimer,
      pendingLevel: b.pendingLevel ?? b.level,
    });
  }

  return {
    width: g.size,
    height: g.size,
    funds: sim.funds,
    simTimeSec: sim.getSimTimeSec(),
    taxes: { ...sim.taxes },
    serviceBudgetPct: sim.serviceBudgetPct,
    techLevel: sim.techLevel,
    demand: { ...sim.demand },
    rngSeed: sim.rngSeed,
    growthSeedCounter: sim.getGrowthSeedCounter(),
    nextBuildingId: g.nextBuildingId,
    monthAccumSec: sim.getBudgetTimer(),
    roundRobinCursor: sim.getRoundRobinCursor(),
    roundRobinTimer: sim.getRoundRobinTimer(),
    growthTimer: sim.getGrowthTimer(),
    fireTimer: sim.getFireTimer(),
    loanRemainingMonths: sim.loanRemainingMonths,
    negativeFundsMonths: sim.negativeFundsMonths,
    terrains: new Uint8Array(g.terrains),
    zones: new Uint8Array(g.zones),
    flags: persistentFlags,
    fire: new Uint8Array(g.fire),
    landValue: new Uint8Array(g.landValue),
    buildingIds: new Uint16Array(g.buildingIds),
    parks,
    buildings,
  };
}

/**
 * Step 2 of Safe Save (Async / Off-blocking): binary pack + GZip compress + CRC32 + "CITY" header.
 */
export async function serializeSnapshotToBinary(snap: CitySaveSnapshot): Promise<Uint8Array> {
  const cellCount = snap.width * snap.height;
  const metaSize = 76;
  const cellsBytes = cellCount * 7; // terrain(1) + zone(1) + flags(1) + fire(1) + landValue(1) + buildingId(2)
  const parksBytes = 4 + snap.parks.length * 2;
  const buildingStride = 44;
  const buildingsBytes = 4 + snap.buildings.length * buildingStride;

  const raw = new Uint8Array(metaSize + cellsBytes + parksBytes + buildingsBytes);
  const view = new DataView(raw.buffer);
  let off = 0;

  view.setFloat64(off, snap.funds, true); off += 8;
  view.setFloat64(off, snap.simTimeSec, true); off += 8;
  view.setUint8(off++, snap.taxes.R);
  view.setUint8(off++, snap.taxes.C);
  view.setUint8(off++, snap.taxes.I);
  view.setUint8(off++, 0);
  view.setUint16(off, snap.serviceBudgetPct, true); off += 2;
  view.setUint16(off, snap.nextBuildingId, true); off += 2;
  view.setFloat32(off, snap.techLevel, true); off += 4;
  view.setFloat32(off, snap.demand.R, true); off += 4;
  view.setFloat32(off, snap.demand.C, true); off += 4;
  view.setFloat32(off, snap.demand.I, true); off += 4;
  view.setUint32(off, snap.rngSeed >>> 0, true); off += 4;
  view.setUint32(off, snap.growthSeedCounter >>> 0, true); off += 4;
  view.setFloat32(off, snap.monthAccumSec, true); off += 4;
  view.setUint32(off, snap.roundRobinCursor >>> 0, true); off += 4;
  view.setFloat32(off, snap.roundRobinTimer, true); off += 4;
  view.setFloat32(off, snap.growthTimer, true); off += 4;
  view.setFloat32(off, snap.fireTimer, true); off += 4;
  view.setUint8(off++, Math.max(0, Math.min(255, snap.loanRemainingMonths ?? 0)));
  view.setUint8(off++, Math.max(0, Math.min(255, snap.negativeFundsMonths ?? 0)));
  off = metaSize;

  // Cells (packed sequentially for strong GZip compression ratio; excludes traffic/pollution/coverage/power/water)
  raw.set(snap.terrains, off); off += cellCount;
  raw.set(snap.zones, off); off += cellCount;
  raw.set(snap.flags, off); off += cellCount;
  raw.set(snap.fire, off); off += cellCount;
  raw.set(snap.landValue, off); off += cellCount;
  for (let i = 0; i < cellCount; i++) {
    view.setUint16(off, snap.buildingIds[i], true);
    off += 2;
  }

  // Parks
  view.setUint32(off, snap.parks.length, true); off += 4;
  for (let i = 0; i < snap.parks.length; i++) {
    view.setUint16(off, snap.parks[i], true);
    off += 2;
  }

  // Buildings
  view.setUint32(off, snap.buildings.length, true); off += 4;
  for (let i = 0; i < snap.buildings.length; i++) {
    const b = snap.buildings[i];
    const start = off;
    view.setUint16(off, b.id, true); off += 2;
    view.setUint16(off, b.typeId, true); off += 2;
    view.setUint8(off++, b.x);
    view.setUint8(off++, b.y);
    view.setUint8(off++, b.width);
    view.setUint8(off++, b.depth);
    view.setFloat32(off, b.height, true); off += 4;
    view.setUint8(off++, b.level);
    view.setUint8(off++, b.state);
    view.setUint8(off++, ZONE_TO_BYTE[b.zone] ?? 1);
    view.setUint8(off++, b.variant);
    view.setUint16(off, b.residents, true); off += 2;
    view.setUint16(off, b.jobs, true); off += 2;
    view.setUint32(off, b.tintHex >>> 0, true); off += 4;
    view.setFloat32(off, b.seed, true); off += 4;
    const facIdx = b.facilityType ? FACILITY_LIST.indexOf(b.facilityType) : -1;
    view.setInt8(off++, facIdx);
    view.setUint8(off++, b.onFire ? 1 : 0);
    view.setUint8(off++, b.pendingLevel);
    view.setUint8(off++, 0);
    view.setFloat32(off, b.stateTimer, true); off += 4;
    view.setFloat32(off, b.badTimer, true); off += 4;
    view.setFloat32(off, b.goodTimer, true); off += 4;
    off = start + buildingStride;
  }

  const compressedBody = await gzipCompress(raw);
  const checksum = computeCrc32(compressedBody);

  const packet = new Uint8Array(SAVE_HEADER_SIZE + compressedBody.length);
  const hdr = new DataView(packet.buffer);
  packet[0] = SAVE_MAGIC.charCodeAt(0);
  packet[1] = SAVE_MAGIC.charCodeAt(1);
  packet[2] = SAVE_MAGIC.charCodeAt(2);
  packet[3] = SAVE_MAGIC.charCodeAt(3);
  hdr.setUint16(4, SAVE_VERSION, true);
  hdr.setUint16(6, snap.width, true);
  hdr.setUint16(8, snap.height, true);
  hdr.setUint32(10, checksum, true);
  packet.set(compressedBody, SAVE_HEADER_SIZE);

  return packet;
}

export function verifySavePacketHeader(packet: Uint8Array): {
  valid: boolean;
  version: number;
  width: number;
  height: number;
  checksum: number;
  reason?: string;
} {
  if (packet.length <= SAVE_HEADER_SIZE) {
    return { valid: false, version: 0, width: 0, height: 0, checksum: 0, reason: 'Packet too short' };
  }
  const magic = String.fromCharCode(packet[0], packet[1], packet[2], packet[3]);
  if (magic !== SAVE_MAGIC) {
    return { valid: false, version: 0, width: 0, height: 0, checksum: 0, reason: 'Invalid magic' };
  }
  const hdr = new DataView(packet.buffer, packet.byteOffset, SAVE_HEADER_SIZE);
  const version = hdr.getUint16(4, true);
  const width = hdr.getUint16(6, true);
  const height = hdr.getUint16(8, true);
  const checksum = hdr.getUint32(10, true);

  if (version < 1 || version > SAVE_VERSION) {
    return { valid: false, version, width, height, checksum, reason: 'Unsupported version' };
  }
  if (width !== GRID_SIZE || height !== GRID_SIZE) {
    return { valid: false, version, width, height, checksum, reason: 'Dimension mismatch' };
  }
  const body = packet.subarray(SAVE_HEADER_SIZE);
  const actualCrc = computeCrc32(body);
  if (actualCrc !== checksum) {
    return { valid: false, version, width, height, checksum, reason: 'Checksum mismatch' };
  }
  return { valid: true, version, width, height, checksum };
}

export async function deserializeBinaryToSnapshot(packet: Uint8Array): Promise<CitySaveSnapshot> {
  const hdrInfo = verifySavePacketHeader(packet);
  if (!hdrInfo.valid) {
    throw new Error(`Invalid save file: ${hdrInfo.reason}`);
  }

  const raw = await gzipDecompress(packet.subarray(SAVE_HEADER_SIZE));
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const cellCount = hdrInfo.width * hdrInfo.height;
  const isV2 = hdrInfo.version >= 2;
  const metaSize = isV2 ? 76 : 56;
  let off = 0;

  const funds = view.getFloat64(off, true); off += 8;
  const simTimeSec = view.getFloat64(off, true); off += 8;
  const taxR = view.getUint8(off++);
  const taxC = view.getUint8(off++);
  const taxI = view.getUint8(off++);
  off++; // reserved
  const serviceBudgetPct = view.getUint16(off, true); off += 2;
  const nextBuildingId = view.getUint16(off, true); off += 2;
  const techLevel = view.getFloat32(off, true); off += 4;
  const demandR = view.getFloat32(off, true); off += 4;
  const demandC = view.getFloat32(off, true); off += 4;
  const demandI = view.getFloat32(off, true); off += 4;
  const rngSeed = view.getUint32(off, true); off += 4;
  const growthSeedCounter = view.getUint32(off, true); off += 4;
  let monthAccumSec = 0;
  let roundRobinCursor = 0;
  let roundRobinTimer = 0;
  let growthTimer = 0;
  let fireTimer = 0;
  let loanRemainingMonths = 0;
  let negativeFundsMonths = 0;
  if (isV2) {
    monthAccumSec = view.getFloat32(off, true); off += 4;
    roundRobinCursor = view.getUint32(off, true); off += 4;
    roundRobinTimer = view.getFloat32(off, true); off += 4;
    growthTimer = view.getFloat32(off, true); off += 4;
    fireTimer = view.getFloat32(off, true); off += 4;
    loanRemainingMonths = view.getUint8(off++);
    negativeFundsMonths = view.getUint8(off++);
  }
  off = metaSize;

  const terrains = new Uint8Array(raw.subarray(off, off + cellCount)); off += cellCount;
  const zones = new Uint8Array(raw.subarray(off, off + cellCount)); off += cellCount;
  const flags = new Uint8Array(raw.subarray(off, off + cellCount)); off += cellCount;
  const fire = new Uint8Array(raw.subarray(off, off + cellCount)); off += cellCount;
  const landValue = new Uint8Array(raw.subarray(off, off + cellCount)); off += cellCount;

  const buildingIds = new Uint16Array(cellCount);
  for (let i = 0; i < cellCount; i++) {
    buildingIds[i] = view.getUint16(off, true);
    off += 2;
  }

  const parkCount = view.getUint32(off, true); off += 4;
  const parks = new Uint16Array(parkCount);
  for (let i = 0; i < parkCount; i++) {
    parks[i] = view.getUint16(off, true);
    off += 2;
  }

  const buildingCount = view.getUint32(off, true); off += 4;
  const buildingStride = isV2 ? 44 : 36;
  const buildings: SerializedBuildingSnapshot[] = [];
  for (let i = 0; i < buildingCount; i++) {
    const start = off;
    const id = view.getUint16(off, true); off += 2;
    const typeId = view.getUint16(off, true); off += 2;
    const x = view.getUint8(off++);
    const y = view.getUint8(off++);
    const width = view.getUint8(off++);
    const depth = view.getUint8(off++);
    const height = view.getFloat32(off, true); off += 4;
    const level = view.getUint8(off++);
    const state = view.getUint8(off++) as BuildingState;
    const zone = BYTE_TO_ZONE[view.getUint8(off++)] ?? 'R';
    const variant = view.getUint8(off++);
    const residents = view.getUint16(off, true); off += 2;
    const jobs = view.getUint16(off, true); off += 2;
    const tintHex = view.getUint32(off, true); off += 4;
    const seed = view.getFloat32(off, true); off += 4;
    const facIdx = view.getInt8(off++);
    const onFire = view.getUint8(off++) === 1;
    const pendingLevel = view.getUint8(off++);
    off++; // reserved
    let stateTimer = 0;
    let badTimer = 0;
    let goodTimer = 0;
    if (isV2) {
      stateTimer = view.getFloat32(off, true); off += 4;
      badTimer = view.getFloat32(off, true); off += 4;
      goodTimer = view.getFloat32(off, true); off += 4;
    } else {
      const timerVal = view.getFloat32(off, true);
      stateTimer = state === BuildingState.Constructing ? timerVal : 0;
      badTimer = state === BuildingState.Constructing ? 0 : timerVal;
    }
    off = start + buildingStride;

    buildings.push({
      id,
      typeId,
      x,
      y,
      width,
      depth,
      height,
      level,
      state,
      zone,
      residents,
      jobs,
      variant,
      tintHex,
      seed,
      facilityType: facIdx >= 0 && facIdx < FACILITY_LIST.length ? FACILITY_LIST[facIdx] : undefined,
      onFire,
      stateTimer,
      badTimer,
      goodTimer,
      badConditionSec: badTimer,
      constructRemainingSec: stateTimer,
      pendingLevel,
    });
  }

  return {
    width: hdrInfo.width,
    height: hdrInfo.height,
    funds,
    simTimeSec,
    taxes: { R: taxR, C: taxC, I: taxI },
    serviceBudgetPct,
    techLevel,
    demand: { R: demandR, C: demandC, I: demandI },
    rngSeed,
    growthSeedCounter,
    nextBuildingId,
    monthAccumSec,
    roundRobinCursor,
    roundRobinTimer,
    growthTimer,
    fireTimer,
    loanRemainingMonths,
    negativeFundsMonths,
    terrains,
    zones,
    flags,
    fire,
    landValue,
    buildingIds,
    parks,
    buildings,
  };
}

/**
 * Hydrates SimulationCore & CityGrid from a verified snapshot and recalculates
 * all derivable utility networks (power, water, services, traffic) cleanly.
 */
export function hydrateSimulationFromSnapshot(sim: SimulationCore, snap: CitySaveSnapshot): void {
  const g = sim.grid;
  g.terrains.set(snap.terrains);
  g.zones.set(snap.zones);
  g.flags.set(snap.flags);
  g.fire.set(snap.fire);
  g.landValue.set(snap.landValue);
  g.buildingIds.set(snap.buildingIds);

  g.parks.clear();
  for (let i = 0; i < snap.parks.length; i++) {
    g.parks.add(snap.parks[i]);
  }

  g.buildingsById.clear();
  g.buildingList.length = 0;
  for (let c = 0; c < g.chunkBuildings.length; c++) {
    g.chunkBuildings[c].length = 0;
  }
  g.candidates.R.clear();
  g.candidates.C.clear();
  g.candidates.I.clear();
  sim.activeFires.clear();

  for (let i = 0; i < snap.buildings.length; i++) {
    const sb = snap.buildings[i];
    const rec: BuildingRecord = {
      id: sb.id,
      typeId: sb.typeId,
      x: sb.x,
      y: sb.y,
      width: sb.width,
      depth: sb.depth,
      height: sb.height,
      level: sb.level,
      state: sb.state,
      zone: sb.zone,
      residents: sb.residents,
      jobs: sb.jobs,
      variant: sb.variant,
      tintHex: sb.tintHex,
      seed: sb.seed,
      hasPower: true,
      hasWater: true,
      hasRoadAccess: g.hasFootprintRoadAccess(sb.x, sb.y, sb.width, sb.depth),
      facilityType: sb.facilityType,
      onFire: sb.onFire,
      stateTimer: sb.stateTimer,
      badTimer: sb.badTimer,
      goodTimer: sb.goodTimer,
      badConditionSec: sb.badTimer,
      lastEvaluatedAtSec: snap.simTimeSec,
      constructRemainingSec: sb.stateTimer,
      pendingLevel: sb.pendingLevel,
      overlayState: 0,
    };
    g.buildingsById.set(rec.id, rec);
    g.buildingList.push(rec);
    g.chunkBuildings[getChunkIndex(rec.x, rec.y)].push(rec);

    if (rec.onFire) {
      sim.activeFires.set(rec.id, {
        buildingId: rec.id,
        x: rec.x,
        y: rec.y,
        width: rec.width,
        depth: rec.depth,
        height: rec.height,
        remainingSec: 6,
        totalDurationSec: 8,
        hasFireDispatch: false,
        truckPath: [],
        truckProgress: 0,
      });
    }
  }

  g.nextBuildingId = snap.nextBuildingId;

  // Rebuild candidate cells across grid
  for (let y = 0; y < g.size; y++) {
    for (let x = 0; x < g.size; x++) {
      g.refreshCandidateCell(x, y);
    }
  }

  sim.funds = snap.funds;
  sim.setSimTimeSec(snap.simTimeSec);
  sim.taxes = { ...snap.taxes };
  sim.serviceBudgetPct = snap.serviceBudgetPct;
  sim.techLevel = snap.techLevel;
  sim.demand = { ...snap.demand };
  sim.rngSeed = snap.rngSeed;
  sim.setGrowthSeedCounter(snap.growthSeedCounter);
  sim.setBudgetTimer(snap.monthAccumSec);
  sim.setRoundRobinCursor(snap.roundRobinCursor);
  sim.setRoundRobinTimer(snap.roundRobinTimer);
  sim.setGrowthTimer(snap.growthTimer);
  sim.setFireTimer(snap.fireTimer);
  sim.loanRemainingMonths = snap.loanRemainingMonths ?? 0;
  sim.negativeFundsMonths = snap.negativeFundsMonths ?? 0;
  sim.clearUndoHistory();

  // Recalculate derivable networks (power, water, services, pollution, traffic) per Spec 05 §5 & Spec 06 §6
  sim.recalculateAllUtilities();
  sim.rebuildIncrementalStats();
  sim.trafficCooldownSec = 0;
  sim.markTrafficDirty();
  sim.markAllForReload();
  sim.flushEndOfFrame(true);
  // Keep exact saved R/C/I demand intact (flushEndOfFrame lerps demand)
  sim.demand = { ...snap.demand };
  sim.events.publishStatsUpdated(sim.stats);
}

export interface SaveStorageBackend {
  getItem(key: string): Promise<Uint8Array | null>;
  setItem(key: string, data: Uint8Array): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * Deterministic in-memory storage for Node unit tests & crash simulations.
 */
export class InMemorySaveStorage implements SaveStorageBackend {
  readonly files = new Map<string, Uint8Array>();

  async getItem(key: string): Promise<Uint8Array | null> {
    const val = this.files.get(key);
    return val ? new Uint8Array(val) : null;
  }

  async setItem(key: string, data: Uint8Array): Promise<void> {
    this.files.set(key, new Uint8Array(data));
  }

  async removeItem(key: string): Promise<void> {
    this.files.delete(key);
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Browser storage backend using IndexedDB (with localStorage fallback for restricted contexts).
 */
export class BrowserSaveStorage implements SaveStorageBackend {
  private readonly dbName = 'MetroCoreSavesDB';
  private readonly storeName = 'files';

  private openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async getItem(key: string): Promise<Uint8Array | null> {
    const db = await this.openDb();
    if (db) {
      try {
        const res = await new Promise<Uint8Array | null>((resolve) => {
          const tx = db.transaction(this.storeName, 'readonly');
          const req = tx.objectStore(this.storeName).get(key);
          req.onsuccess = () => resolve(req.result ? new Uint8Array(req.result) : null);
          req.onerror = () => resolve(null);
        });
        db.close();
        if (res) return res;
      } catch {
        db.close();
      }
    }
    try {
      const b64 = localStorage.getItem(key);
      return b64 ? base64ToBytes(b64) : null;
    } catch {
      return null;
    }
  }

  async setItem(key: string, data: Uint8Array): Promise<void> {
    const db = await this.openDb();
    if (db) {
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(this.storeName, 'readwrite');
          tx.objectStore(this.storeName).put(new Uint8Array(data), key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
        return;
      } catch {
        db.close();
      }
    }
    try {
      localStorage.setItem(key, bytesToBase64(data));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }

  async removeItem(key: string): Promise<void> {
    const db = await this.openDb();
    if (db) {
      try {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(this.storeName, 'readwrite');
          tx.objectStore(this.storeName).delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
        db.close();
      } catch {
        db.close();
      }
    }
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  }
}

export interface SaveResult {
  ok: boolean;
  byteLength: number;
  timestampMs: number;
}

export interface LoadResult {
  ok: boolean;
  source: 'sav' | 'bak' | 'none';
  byteLength: number;
  error?: string;
}

/**
 * Spec 05 §5 Atomic Save Manager:
 * 1. Captures immutable snapshot on main thread
 * 2. Compresses + computes CRC32 asynchronously
 * 3. Writes city.tmp -> rotates valid city.sav to city.bak -> promotes city.tmp to city.sav
 */
export class AtomicSaveManager {
  private readonly storage: SaveStorageBackend;
  private isSaving = false;

  constructor(storage?: SaveStorageBackend) {
    this.storage = storage ?? new BrowserSaveStorage();
  }

  async saveAtomic(
    sim: SimulationCore,
    hooks?: { simulateAbortAfterTmpWrite?: boolean },
  ): Promise<SaveResult> {
    if (this.isSaving) {
      return { ok: false, byteLength: 0, timestampMs: Date.now() };
    }
    this.isSaving = true;
    try {
      const snapshot = captureCitySnapshot(sim);
      const packet = await serializeSnapshotToBinary(snapshot);

      // Step 3a: write city.tmp
      await this.storage.setItem(SAVE_KEY_TMP, packet);

      if (hooks?.simulateAbortAfterTmpWrite) {
        throw new Error('Simulated crash during save before commit');
      }

      // Step 3b: verify written tmp packet before touching sav/bak
      const tmpReadback = await this.storage.getItem(SAVE_KEY_TMP);
      if (!tmpReadback || !verifySavePacketHeader(tmpReadback).valid) {
        throw new Error('Temporary save failed integrity check');
      }

      // Step 3c: backup existing valid city.sav -> city.bak
      const prevSav = await this.storage.getItem(SAVE_KEY_MAIN);
      if (prevSav && verifySavePacketHeader(prevSav).valid) {
        await this.storage.setItem(SAVE_KEY_BAK, prevSav);
      }

      // Step 3d: promote city.tmp -> city.sav & clean tmp
      await this.storage.setItem(SAVE_KEY_MAIN, packet);
      await this.storage.removeItem(SAVE_KEY_TMP);

      return { ok: true, byteLength: packet.length, timestampMs: Date.now() };
    } finally {
      this.isSaving = false;
    }
  }

  async hasSavedCity(): Promise<boolean> {
    const main = await this.storage.getItem(SAVE_KEY_MAIN);
    if (main && verifySavePacketHeader(main).valid) return true;
    const bak = await this.storage.getItem(SAVE_KEY_BAK);
    return Boolean(bak && verifySavePacketHeader(bak).valid);
  }

  async loadSafe(sim: SimulationCore): Promise<LoadResult> {
    const main = await this.storage.getItem(SAVE_KEY_MAIN);
    if (main) {
      try {
        const snap = await deserializeBinaryToSnapshot(main);
        hydrateSimulationFromSnapshot(sim, snap);
        return { ok: true, source: 'sav', byteLength: main.length };
      } catch {
        // Fall through to .bak recovery
      }
    }

    const bak = await this.storage.getItem(SAVE_KEY_BAK);
    if (bak) {
      try {
        const snap = await deserializeBinaryToSnapshot(bak);
        hydrateSimulationFromSnapshot(sim, snap);
        // Heal primary city.sav from healthy .bak
        await this.storage.setItem(SAVE_KEY_MAIN, bak);
        return { ok: true, source: 'bak', byteLength: bak.length };
      } catch (err) {
        return {
          ok: false,
          source: 'none',
          byteLength: 0,
          error: err instanceof Error ? err.message : 'Corrupt backup',
        };
      }
    }

    return { ok: false, source: 'none', byteLength: 0, error: 'No save file found' };
  }
}

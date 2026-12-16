import type { GraphicsQuality } from '../rendering/CityRenderer';
import type { BuildingState, ZoneType } from '../simulation/core';
import type { FacilityType } from '../simulation/utilitiesAndServices';

export type GameScreenMode = 'title' | 'playing' | 'paused';

export type AlertKind = 'blackout' | 'water' | 'fire' | 'negativeFunds' | 'abandoned';

export interface CityAlert {
  id: AlertKind;
  title: string;
  detail: string;
  count: number;
  severity: 'danger' | 'warning';
  focusX: number;
  focusY: number;
}

export interface TutorialStepStatus {
  stepIndex: number; // 0..4
  totalSteps: number; // 5
  title: string;
  hint: string;
  progressText: string;
  completed: boolean;
}

export interface SelectedBuildingDetail {
  id: number;
  title: string;
  isFacility: boolean;
  zone: ZoneType;
  facilityType?: FacilityType;
  level: number;
  width: number;
  depth: number;
  x: number;
  y: number;
  residents: number;
  jobs: number;
  state: BuildingState;
  stateLabel: string;
  hasPower: boolean;
  hasWater: boolean;
  hasRoadAccess: boolean;
  onFire: boolean;
  landValue: number;
  pollution: number;
  crime: number;
  traffic: number;
  upgradeBlockers: string[];
}

export interface UserSettingsState {
  graphicsQuality: GraphicsQuality;
  fpsCap: 30 | 60;
  soundEnabled: boolean;
  soundVolume: number;
  autoDayNight: boolean;
}

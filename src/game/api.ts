export type Phase = "title" | "playing" | "paused" | "victory" | "gameover";
export type BuildingKind = "city" | "factory" | "army" | "bunker";

export interface Buildings {
  city: number;
  factory: number;
  army: number;
  bunker: number;
}

export interface CountryView {
  id: string;
  name: string;
  owner: string;
  ownerName: string;
  troops: number;
  cap: number;
  isPlayer: boolean;
  isNeighbor: boolean;
  buildings: Buildings;
  underAttack: boolean;
}

export interface LeaderboardRow {
  id: string;
  name: string;
  percent: number;
  territories: number;
  isPlayer: boolean;
}

export interface GameEvent {
  id: number;
  text: string;
  tone: "good" | "bad" | "neutral";
}

export interface Snapshot {
  phase: Phase;
  playerId: string;
  playerName: string;
  selected: CountryView | null;
  gold: number;
  troops: number;
  landPercent: number;
  territories: number;
  goal: number;
  ceasefire: number;
  elapsed: number;
  attackForce: number;
  doctrine: number;
  muted: boolean;
  saveAvailable: boolean;
  leaderboard: LeaderboardRow[];
  events: GameEvent[];
  resultReason: string;
}

export interface GameController {
  start: (countryId: string, goal: number) => void;
  continueSaved: () => boolean;
  togglePause: () => void;
  skipCeasefire: () => void;
  restart: () => void;
  toTitle: () => void;
  selectCountry: (id: string) => void;
  attack: (targetId: string) => boolean;
  build: (kind: BuildingKind) => boolean;
  setAttackForce: (value: number) => void;
  setDoctrine: (value: number) => void;
  toggleMute: () => void;
  focusPlayer: () => void;
  dispose: () => void;
}

export const BUILDING_INFO: Record<BuildingKind, { name: string; short: string; baseCost: number; description: string }> = {
  city: { name: "城市", short: "城", baseCost: 90, description: "提高兵力上限" },
  factory: { name: "工厂", short: "厂", baseCost: 110, description: "增加每秒金币" },
  army: { name: "军营", short: "军", baseCost: 130, description: "加快征兵速度" },
  bunker: { name: "堡垒", short: "堡", baseCost: 150, description: "提升防御能力" },
};

export function buildingCost(kind: BuildingKind, level: number): number {
  return Math.round(BUILDING_INFO[kind].baseCost * (level + 1) * 1.15);
}

import type { BuildingKind, Buildings, GameEvent, Phase, Snapshot } from "./api";
import { BUILDING_INFO, buildingCost } from "./api";
import type { CountryMapData } from "./map";
import { storage } from "./storage";

interface CountryState extends CountryMapData {
  owner: string;
  troops: number;
  buildings: Buildings;
}

interface FactionState {
  id: string;
  name: string;
  gold: number;
  aiTimer: number;
}

interface AttackState {
  sourceId: string;
  targetId: string;
  factionId: string;
  amount: number;
  duration: number;
  remaining: number;
}

interface SaveData {
  version: 1;
  playerId: string;
  goal: number;
  elapsed: number;
  ceasefire: number;
  attackForce: number;
  doctrine: number;
  seed: number;
  countries: Array<Pick<CountryState, "id" | "owner" | "troops" | "buildings">>;
  factions: Array<Pick<FactionState, "id" | "gold">>;
}

const SAVE_KEY = "meridian.campaign.v1";
const PLAYER_GOLD = 320;
const CEASEFIRE_SECONDS = 25;

function mulberry32(seed: number): () => number {
  return () => {
    let t = seed += 0x6d2b79f5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function freshBuildings(): Buildings {
  return { city: 0, factory: 0, army: 0, bunker: 0 };
}

export class ConquestSimulation {
  phase: Phase = "title";
  playerId = "156";
  goal = 60;
  elapsed = 0;
  ceasefire = CEASEFIRE_SECONDS;
  attackForce = 0.65;
  doctrine = 0.55;
  resultReason = "";
  readonly countries = new Map<string, CountryState>();
  readonly factions = new Map<string, FactionState>();
  readonly attacks: AttackState[] = [];
  readonly events: GameEvent[] = [];
  private eventId = 0;
  private aiClock = 0;
  private saveClock = 0;
  private random = mulberry32(42);
  private seed = 42;

  constructor(private mapCountries: CountryMapData[], private adjacency: Map<string, string[]>) {
    this.resetCountries();
  }

  private resetCountries(): void {
    this.countries.clear();
    this.factions.clear();
    for (const country of this.mapCountries) {
      const cap = this.troopCap(country);
      this.countries.set(country.id, {
        ...country,
        owner: country.id,
        troops: cap * 0.62,
        buildings: freshBuildings(),
      });
      this.factions.set(country.id, { id: country.id, name: country.name, gold: 180, aiTimer: 2 + this.random() * 8 });
    }
  }

  start(countryId: string, goal: number): void {
    if (!this.countries.has(countryId)) countryId = this.mapCountries[0]?.id ?? "156";
    this.seed = (Date.now() ^ Number(countryId)) >>> 0;
    this.random = mulberry32(this.seed);
    this.resetCountries();
    this.playerId = countryId;
    this.goal = goal;
    this.elapsed = 0;
    this.ceasefire = CEASEFIRE_SECONDS;
    this.resultReason = "";
    this.attacks.length = 0;
    this.events.length = 0;
    this.factions.get(countryId)!.gold = PLAYER_GOLD;
    this.phase = "playing";
    this.addEvent(`你就任${this.countryName(countryId)}指挥官，25 秒停战期开始`, "good");
    this.addEvent("先建设，再点击邻国发起进攻", "neutral");
    this.save();
  }

  restart(): void {
    this.start(this.playerId, this.goal);
  }

  toTitle(): void {
    this.phase = "title";
    this.resultReason = "";
  }

  togglePause(): void {
    if (this.phase === "playing") {
      this.phase = "paused";
      this.save();
    } else if (this.phase === "paused") {
      this.phase = "playing";
    }
  }

  skipCeasefire(): void {
    if (this.phase === "playing" && this.ceasefire > 0) {
      this.ceasefire = 0;
      this.addEvent("停战提前结束，所有边境已开放", "bad");
    }
  }

  update(dt: number): void {
    if (this.phase !== "playing") return;
    this.elapsed += dt;
    this.ceasefire = Math.max(0, this.ceasefire - dt);
    const economyScale = 1.55 - this.doctrine;
    const armyScale = 0.45 + this.doctrine;

    this.factions.forEach((faction) => {
      faction.gold = Math.min(999999, faction.gold + this.income(faction.id) * economyScale * dt);
      faction.aiTimer -= dt;
    });
    this.countries.forEach((country) => {
      const cap = this.troopCap(country);
      if (country.troops < cap) {
        const rate = (4.2 + country.buildings.army * 2.8) * armyScale;
        country.troops = Math.min(cap, country.troops + rate * (1 - country.troops / (cap * 1.3)) * dt);
      }
    });

    for (let i = this.attacks.length - 1; i >= 0; i -= 1) {
      const attack = this.attacks[i];
      attack.remaining -= dt;
      if (attack.remaining <= 0) {
        this.resolveAttack(attack);
        this.attacks.splice(i, 1);
      }
    }

    if (this.ceasefire <= 0) {
      this.aiClock -= dt;
      if (this.aiClock <= 0) {
        this.aiClock = 0.75;
        this.runAi();
      }
    }

    this.saveClock += dt;
    if (this.saveClock >= 8) {
      this.saveClock = 0;
      this.save();
    }
  }

  private runAi(): void {
    if (this.attacks.length >= 28) return;
    const candidates: FactionState[] = [];
    this.factions.forEach((faction) => {
      if (faction.id !== this.playerId && faction.aiTimer <= 0 && this.territoryCount(faction.id) > 0) candidates.push(faction);
    });
    if (!candidates.length) return;
    const faction = candidates[Math.floor(this.random() * candidates.length)];
    faction.aiTimer = 3.5 + this.random() * 6;
    const sources: CountryState[] = [];
    this.countries.forEach((country) => {
      if (country.owner === faction.id && country.troops > this.troopCap(country) * 0.42) sources.push(country);
    });
    for (let i = sources.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.random() * (i + 1));
      [sources[i], sources[j]] = [sources[j], sources[i]];
    }
    for (const source of sources.slice(0, 5)) {
      const targets = (this.adjacency.get(source.id) ?? [])
        .map((id) => this.countries.get(id)!)
        .filter((target) => target.owner !== faction.id && !this.isUnderAttack(target.id));
      targets.sort((a, b) => a.troops * this.defenseMultiplier(a) - b.troops * this.defenseMultiplier(b));
      const target = targets[0];
      if (target && source.troops * 0.52 > target.troops * this.defenseMultiplier(target) * 0.9) {
        this.launchAttack(source.id, target.id, faction.id, 0.48 + this.random() * 0.16);
        break;
      }
    }
  }

  attack(targetId: string): boolean {
    if (this.phase !== "playing" || this.ceasefire > 0) return false;
    const target = this.countries.get(targetId);
    if (!target || target.owner === this.playerId || this.isUnderAttack(targetId)) return false;
    const sources = (this.adjacency.get(targetId) ?? [])
      .map((id) => this.countries.get(id)!)
      .filter((country) => country.owner === this.playerId && country.troops > 30)
      .sort((a, b) => b.troops - a.troops);
    if (!sources.length) return false;
    return this.launchAttack(sources[0].id, targetId, this.playerId, this.attackForce);
  }

  private launchAttack(sourceId: string, targetId: string, factionId: string, fraction: number): boolean {
    const source = this.countries.get(sourceId);
    const target = this.countries.get(targetId);
    if (!source || !target || source.owner !== factionId || target.owner === factionId) return false;
    if (!(this.adjacency.get(sourceId) ?? []).includes(targetId)) return false;
    const amount = Math.floor(source.troops * fraction);
    if (amount < 20) return false;
    source.troops -= amount;
    const distance = source.centroid.distanceTo(target.centroid);
    const duration = Math.max(2.2, Math.min(6.5, 1.6 + distance * 0.12));
    this.attacks.push({ sourceId, targetId, factionId, amount, duration, remaining: duration });
    if (factionId === this.playerId) this.addEvent(`${source.name} → ${target.name}：${amount} 兵力出征`, "neutral");
    if (target.owner === this.playerId) this.addEvent(`警报：${target.name} 正遭到${this.factionName(source.owner)}进攻`, "bad");
    return true;
  }

  private resolveAttack(attack: AttackState): void {
    const source = this.countries.get(attack.sourceId);
    const target = this.countries.get(attack.targetId);
    if (!source || !target) return;
    if (source.owner !== attack.factionId || target.owner === attack.factionId) {
      source.troops = Math.min(this.troopCap(source), source.troops + attack.amount * 0.7);
      return;
    }
    const previousOwner = target.owner;
    const attackPower = attack.amount * (1 + source.buildings.army * 0.06);
    const defensePower = target.troops * this.defenseMultiplier(target);
    if (attackPower > defensePower) {
      target.owner = attack.factionId;
      target.troops = Math.max(16, (attackPower - defensePower) * 0.72);
      const keys: BuildingKind[] = ["city", "factory", "army", "bunker"];
      const damaged = keys[Math.floor(this.random() * keys.length)];
      target.buildings[damaged] = Math.max(0, target.buildings[damaged] - 1);
      if (attack.factionId === this.playerId) this.addEvent(`已占领${target.name}，残余部队开始驻防`, "good");
      if (previousOwner === this.playerId) this.addEvent(`${target.name} 失守`, "bad");
      if (this.territoryCount(previousOwner) === 0 && previousOwner !== this.playerId) {
        this.addEvent(`${this.factionName(previousOwner)}已退出战局`, "neutral");
      }
    } else {
      target.troops = Math.max(10, target.troops - attackPower / this.defenseMultiplier(target) * 0.82);
      source.troops = Math.min(this.troopCap(source), source.troops + attack.amount * 0.12);
      if (attack.factionId === this.playerId) this.addEvent(`进攻${target.name}失败，少量部队撤回`, "bad");
      if (previousOwner === this.playerId) this.addEvent(`${target.name} 守住了边境`, "good");
    }
    this.checkOutcome();
  }

  private checkOutcome(): void {
    const percent = this.landPercent(this.playerId);
    if (this.territoryCount(this.playerId) === 0) {
      this.phase = "gameover";
      this.resultReason = "你的最后一块领土已经失守";
      storage.remove(SAVE_KEY);
      return;
    }
    if (percent >= this.goal) {
      this.phase = "victory";
      this.resultReason = `你已控制全球 ${percent.toFixed(1)}% 的陆地`;
      storage.remove(SAVE_KEY);
      return;
    }
    this.factions.forEach((faction) => {
      if (faction.id !== this.playerId && this.phase === "playing" && this.landPercent(faction.id) >= this.goal) {
        this.phase = "gameover";
        this.resultReason = `${faction.name}率先控制了 ${this.goal}% 的世界`;
        storage.remove(SAVE_KEY);
      }
    });
  }

  build(kind: BuildingKind, countryId: string): boolean {
    if (this.phase !== "playing") return false;
    const country = this.countries.get(countryId);
    const faction = this.factions.get(this.playerId);
    if (!country || !faction || country.owner !== this.playerId) return false;
    const level = country.buildings[kind];
    if (level >= 3) return false;
    const cost = buildingCost(kind, level);
    if (faction.gold < cost) return false;
    faction.gold -= cost;
    country.buildings[kind] += 1;
    if (kind === "city") country.troops += 18;
    this.addEvent(`${country.name}：${BUILDING_INFO[kind].name}升至 ${level + 1} 级`, "good");
    return true;
  }

  canAfford(kind: BuildingKind, countryId: string): boolean {
    const country = this.countries.get(countryId);
    const faction = this.factions.get(this.playerId);
    if (!country || !faction || country.buildings[kind] >= 3) return false;
    return faction.gold >= buildingCost(kind, country.buildings[kind]);
  }

  private defenseMultiplier(country: CountryState): number {
    return 1 + country.buildings.bunker * 0.28;
  }

  private troopCap(country: CountryMapData | CountryState): number {
    const city = "buildings" in country ? country.buildings.city : 0;
    return Math.round(150 + Math.sqrt(country.area) * 760 + city * 85);
  }

  private income(factionId: string): number {
    let value = 0;
    this.countries.forEach((country) => {
      if (country.owner === factionId) value += 1.4 + country.buildings.factory * 2.2;
    });
    return value;
  }

  territoryCount(factionId: string): number {
    let count = 0;
    this.countries.forEach((country) => { if (country.owner === factionId) count += 1; });
    return count;
  }

  landPercent(factionId: string): number {
    let owned = 0;
    let total = 0;
    this.countries.forEach((country) => {
      total += country.area;
      if (country.owner === factionId) owned += country.area;
    });
    return total ? owned / total * 100 : 0;
  }

  totalTroops(factionId: string): number {
    let troops = 0;
    this.countries.forEach((country) => { if (country.owner === factionId) troops += country.troops; });
    return troops;
  }

  isUnderAttack(countryId: string): boolean {
    return this.attacks.some((attack) => attack.targetId === countryId);
  }

  hasPlayerBorder(countryId: string): boolean {
    return (this.adjacency.get(countryId) ?? []).some((id) => this.countries.get(id)?.owner === this.playerId);
  }

  countryName(id: string): string {
    return this.countries.get(id)?.name ?? "未知国家";
  }

  factionName(id: string): string {
    return this.factions.get(id)?.name ?? this.countryName(id);
  }

  addEvent(text: string, tone: GameEvent["tone"]): void {
    this.events.unshift({ id: ++this.eventId, text, tone });
    if (this.events.length > 5) this.events.length = 5;
  }

  getSnapshot(selectedId: string | null, muted: boolean): Snapshot {
    const selectedCountry = selectedId ? this.countries.get(selectedId) : null;
    const player = this.factions.get(this.playerId);
    const totals = new Map<string, { area: number; territories: number }>();
    let worldArea = 0;
    this.countries.forEach((country) => {
      worldArea += country.area;
      const row = totals.get(country.owner) ?? { area: 0, territories: 0 };
      row.area += country.area;
      row.territories += 1;
      totals.set(country.owner, row);
    });
    const leaderboard = [...totals.entries()]
      .map(([id, row]) => ({
        id,
        name: this.factionName(id),
        percent: row.area / worldArea * 100,
        territories: row.territories,
        isPlayer: id === this.playerId,
      }))
      .sort((a, b) => b.percent - a.percent)
      .slice(0, 5);
    return {
      phase: this.phase,
      playerId: this.playerId,
      playerName: this.countryName(this.playerId),
      selected: selectedCountry ? {
        id: selectedCountry.id,
        name: selectedCountry.name,
        owner: selectedCountry.owner,
        ownerName: this.factionName(selectedCountry.owner),
        troops: Math.round(selectedCountry.troops),
        cap: this.troopCap(selectedCountry),
        isPlayer: selectedCountry.owner === this.playerId,
        isNeighbor: this.hasPlayerBorder(selectedCountry.id),
        buildings: { ...selectedCountry.buildings },
        underAttack: this.isUnderAttack(selectedCountry.id),
      } : null,
      gold: Math.floor(player?.gold ?? 0),
      troops: Math.round(this.totalTroops(this.playerId)),
      landPercent: this.landPercent(this.playerId),
      territories: this.territoryCount(this.playerId),
      goal: this.goal,
      ceasefire: this.ceasefire,
      elapsed: this.elapsed,
      attackForce: this.attackForce,
      doctrine: this.doctrine,
      muted,
      saveAvailable: this.hasSave(),
      leaderboard,
      events: [...this.events],
      resultReason: this.resultReason,
    };
  }

  save(): void {
    if (this.phase !== "playing" && this.phase !== "paused") return;
    const data: SaveData = {
      version: 1,
      playerId: this.playerId,
      goal: this.goal,
      elapsed: this.elapsed,
      ceasefire: this.ceasefire,
      attackForce: this.attackForce,
      doctrine: this.doctrine,
      seed: this.seed,
      countries: [...this.countries.values()].map((country) => ({
        id: country.id,
        owner: country.owner,
        troops: Math.round(country.troops * 10) / 10,
        buildings: { ...country.buildings },
      })),
      factions: [...this.factions.values()].map((faction) => ({ id: faction.id, gold: Math.round(faction.gold) })),
    };
    storage.set(SAVE_KEY, data);
  }

  hasSave(): boolean {
    const data = storage.get<SaveData | null>(SAVE_KEY, null);
    return Boolean(data && data.version === 1 && this.countries.has(data.playerId) && Array.isArray(data.countries));
  }

  continueSaved(): boolean {
    const data = storage.get<SaveData | null>(SAVE_KEY, null);
    if (!data || data.version !== 1 || !this.countries.has(data.playerId) || !Array.isArray(data.countries)) return false;
    this.resetCountries();
    this.playerId = data.playerId;
    this.goal = [50, 60, 75].includes(data.goal) ? data.goal : 60;
    this.elapsed = Math.max(0, Number(data.elapsed) || 0);
    this.ceasefire = Math.max(0, Math.min(CEASEFIRE_SECONDS, Number(data.ceasefire) || 0));
    this.attackForce = Math.max(0.1, Math.min(1, Number(data.attackForce) || 0.65));
    this.doctrine = Math.max(0, Math.min(1, Number(data.doctrine) || 0.55));
    this.seed = data.seed >>> 0;
    this.random = mulberry32(this.seed);
    data.countries.forEach((saved) => {
      const country = this.countries.get(saved.id);
      if (!country || !this.factions.has(saved.owner)) return;
      country.owner = saved.owner;
      country.troops = Math.max(0, Math.min(this.troopCap(country) * 1.2, Number(saved.troops) || 0));
      (["city", "factory", "army", "bunker"] as BuildingKind[]).forEach((kind) => {
        country.buildings[kind] = Math.max(0, Math.min(3, Math.floor(saved.buildings?.[kind] ?? 0)));
      });
    });
    data.factions?.forEach((saved) => {
      const faction = this.factions.get(saved.id);
      if (faction) faction.gold = Math.max(0, Number(saved.gold) || 0);
    });
    this.attacks.length = 0;
    this.events.length = 0;
    this.addEvent("战役存档已恢复", "good");
    this.phase = "playing";
    this.checkOutcome();
    return this.phase === "playing";
  }
}

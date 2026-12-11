import { useEffect, useRef, useState } from "react";
import {
  Building2, Castle, ChevronRight, CircleDollarSign, Clock3, Coins, Crosshair,
  Factory, Flag, Focus, Globe2, Home as HomeIcon, Landmark, Pause, Play,
  RotateCcw, Shield, Swords, Users, Volume2, VolumeX,
} from "lucide-react";
import { startGame, stopGame } from "@/game/boot";
import type { BuildingKind, GameController, Snapshot } from "@/game/api";
import { BUILDING_INFO, buildingCost } from "@/game/api";
import { COUNTRY_OPTIONS } from "@/game/map";

const BUILDING_ICONS = { city: Building2, factory: Factory, army: Castle, bunker: Shield };
const BUILDING_ORDER: BuildingKind[] = ["city", "factory", "army", "bunker"];

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<GameController | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [countryId, setCountryId] = useState("156");
  const [goal, setGoal] = useState(60);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    gameRef.current = startGame(canvas, setSnapshot);
    return () => {
      gameRef.current = null;
      stopGame();
    };
  }, []);

  const game = () => gameRef.current;
  const phase = snapshot?.phase ?? "title";
  const selected = snapshot?.selected;

  const start = () => {
    game()?.start(countryId, goal);
  };

  return (
    <div id="game-root">
      <canvas id="game-canvas" ref={canvasRef} aria-label="立体世界征服地图" />
      <div id="ui-overlay">
        {phase === "title" && (
          <main className="title-screen">
            <section className="title-copy">
              <div className="brand-mark"><Globe2 size={28} strokeWidth={1.6} /></div>
              <p className="overline">MERIDIAN · WORLD COMMAND</p>
              <h1>万国疆域</h1>
              <p className="title-subtitle">从一国之地，到世界版图。每一次扩张，都要为下一条边境负责。</p>
              <div className="feature-line">
                <span><Flag size={15} />真实国界</span>
                <span><Swords size={15} />实时对抗</span>
                <span><Landmark size={15} />国家建设</span>
              </div>
            </section>
            <form className="campaign-card" onSubmit={(event) => { event.preventDefault(); start(); }}>
              <div className="card-heading">
                <div><span>新战役</span><h2>选择你的国家</h2></div>
                <span className="mode-tag">单人对 AI</span>
              </div>
              <label htmlFor="country-select">起始国家 · 177 个可选</label>
              <div className="select-wrap">
                <Flag size={18} />
                <select id="country-select" data-testid="country-select" value={countryId} onChange={(event) => setCountryId(event.target.value)}>
                  {COUNTRY_OPTIONS.map((country) => <option key={country.id} value={country.id}>{country.name}</option>)}
                </select>
                <ChevronRight size={18} />
              </div>
              <fieldset className="goal-picker">
                <legend>胜利目标 · 控制全球陆地</legend>
                <div className="segment-control">
                  {[50, 60, 75].map((value) => (
                    <button type="button" key={value} className={goal === value ? "active" : ""} onClick={() => setGoal(value)}>{value}%</button>
                  ))}
                </div>
              </fieldset>
              <button className="primary-button" type="submit" data-testid="start-button">
                开始征服 <ChevronRight size={20} />
              </button>
              {snapshot?.saveAvailable && (
                <button className="secondary-button" type="button" onClick={() => game()?.continueSaved()}>
                  <Play size={17} />继续上次战役
                </button>
              )}
              <p className="save-note">战役自动保存在此浏览器 · 无需注册</p>
            </form>
            <p className="title-controls">拖动平移 · 滚轮／双指缩放 · WASD 移动地图 · 空格暂停</p>
          </main>
        )}

        {snapshot && phase !== "title" && (
          <>
            <header className="top-hud">
              <div className="mini-brand"><Globe2 size={22} /><span>MERIDIAN</span></div>
              <div className="hud-stat territory-stat"><span>全球控制</span><strong>{snapshot.landPercent.toFixed(1)}<small>% / {snapshot.goal}%</small></strong></div>
              <div className="hud-stat"><Coins size={17} /><span>国库</span><strong>{snapshot.gold.toLocaleString()}</strong></div>
              <div className="hud-stat"><Users size={17} /><span>总兵力</span><strong>{snapshot.troops.toLocaleString()}</strong></div>
              <div className="hud-stat optional-stat"><Flag size={17} /><span>领土</span><strong>{snapshot.territories}</strong></div>
              <div className="hud-actions">
                <button className="icon-button" onClick={() => game()?.focusPlayer()} title="定位首都" aria-label="定位首都"><Focus size={19} /></button>
                <button className="icon-button" onClick={() => game()?.toggleMute()} title={snapshot.muted ? "开启声音" : "静音"} aria-label={snapshot.muted ? "开启声音" : "静音"}>
                  {snapshot.muted ? <VolumeX size={19} /> : <Volume2 size={19} />}
                </button>
                <button className="icon-button" data-testid="pause-button" onClick={() => game()?.togglePause()} title="暂停" aria-label="暂停"><Pause size={19} /></button>
              </div>
            </header>

            <div className="world-progress"><span style={{ width: `${Math.min(100, snapshot.landPercent / snapshot.goal * 100)}%` }} /></div>

            {snapshot.ceasefire > 0 && phase === "playing" && (
              <div className="ceasefire-banner">
                <Clock3 size={18} /><span>停战期</span><strong>{Math.ceil(snapshot.ceasefire)}s</strong>
                <button onClick={() => game()?.skipCeasefire()}>提前开战</button>
              </div>
            )}

            <aside className="leaderboard-panel">
              <div className="panel-kicker">全球势力 · {formatTime(snapshot.elapsed)}</div>
              {snapshot.leaderboard.map((row, index) => (
                <div className={`leader-row ${row.isPlayer ? "is-player" : ""}`} key={row.id}>
                  <span className="rank">{String(index + 1).padStart(2, "0")}</span>
                  <span className="leader-name">{row.name}</span>
                  <strong>{row.percent.toFixed(1)}%</strong>
                </div>
              ))}
            </aside>

            {selected && phase !== "victory" && phase !== "gameover" && (
              <aside className={`selection-panel ${selected.underAttack ? "under-attack" : ""}`} data-testid="selection-panel">
                <div className="selection-heading">
                  <div><span>{selected.isPlayer ? "你的领土" : selected.ownerName}</span><h2>{selected.name}</h2></div>
                  {selected.underAttack && <span className="battle-tag"><Swords size={13} />交战中</span>}
                </div>
                <div className="troop-line">
                  <span><Users size={15} />驻防兵力</span><strong>{selected.troops}<small> / {selected.cap}</small></strong>
                </div>
                <div className="troop-meter"><span style={{ width: `${Math.min(100, selected.troops / selected.cap * 100)}%` }} /></div>
                {selected.isPlayer ? (
                  <div className="build-grid">
                    {BUILDING_ORDER.map((kind) => {
                      const info = BUILDING_INFO[kind];
                      const Icon = BUILDING_ICONS[kind];
                      const level = selected.buildings[kind];
                      const cost = buildingCost(kind, level);
                      return (
                        <button key={kind} className="build-button" disabled={level >= 3 || snapshot.gold < cost || phase !== "playing"} onClick={() => game()?.build(kind)} title={info.description}>
                          <Icon size={18} /><span>{info.name}</span><small>{level >= 3 ? "满级" : `${level}级 · ${cost}金`}</small>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="attack-section">
                    <p>{selected.isNeighbor ? "与你的领土接壤，可以发动陆路进攻" : "尚未接壤 · 先扩张至其邻国"}</p>
                    <button className="attack-button" disabled={!selected.isNeighbor || selected.underAttack || snapshot.ceasefire > 0 || phase !== "playing"} onClick={() => game()?.attack(selected.id)}>
                      <Swords size={18} />{selected.underAttack ? "战斗进行中" : snapshot.ceasefire > 0 ? "停战期不可进攻" : "发动进攻"}
                    </button>
                  </div>
                )}
              </aside>
            )}

            {!selected && phase === "playing" && <div className="map-prompt"><Crosshair size={17} />点击国家查看详情，点击你的领土进行建设</div>}

            <aside className="event-feed" aria-live="polite">
              {snapshot.events.slice(0, 3).map((event) => <p className={event.tone} key={event.id}>{event.text}</p>)}
            </aside>

            <section className="command-bar">
              <div className="slider-block">
                <div><span><Swords size={15} />出兵比例</span><strong>{Math.round(snapshot.attackForce * 100)}%</strong></div>
                <input aria-label="出兵比例" type="range" min="10" max="100" value={Math.round(snapshot.attackForce * 100)} onChange={(event) => game()?.setAttackForce(Number(event.target.value) / 100)} />
                <small>更多兵力提高胜率，也会掏空出发地</small>
              </div>
              <div className="command-divider" />
              <div className="slider-block">
                <div><span><CircleDollarSign size={15} />国家方针</span><strong>{snapshot.doctrine > 0.62 ? "军国" : snapshot.doctrine < 0.38 ? "经济" : "均衡"}</strong></div>
                <input aria-label="国家方针" type="range" min="0" max="100" value={Math.round(snapshot.doctrine * 100)} onChange={(event) => game()?.setDoctrine(Number(event.target.value) / 100)} />
                <div className="range-labels"><span>经济</span><span>征兵</span></div>
              </div>
            </section>
          </>
        )}

        {phase === "paused" && (
          <div className="modal-backdrop">
            <section className="pause-card" role="dialog" aria-modal="true" aria-label="游戏暂停">
              <span className="overline">COMMAND ON HOLD</span><h2>战役已暂停</h2><p>当前进度已自动保存。</p>
              <button className="primary-button" onClick={() => game()?.togglePause()}><Play size={18} />继续战役</button>
              <button className="secondary-button" onClick={() => game()?.restart()}><RotateCcw size={17} />重新开始</button>
              <button className="text-button" onClick={() => game()?.toTitle()}><HomeIcon size={16} />保存并返回主菜单</button>
            </section>
          </div>
        )}

        {(phase === "victory" || phase === "gameover") && snapshot && (
          <div className="modal-backdrop result-backdrop">
            <section className={`result-card ${phase}`} role="dialog" aria-modal="true" aria-label={phase === "victory" ? "胜利" : "战役失败"}>
              <div className="result-icon">{phase === "victory" ? <Flag size={34} /> : <Shield size={34} />}</div>
              <span className="overline">{phase === "victory" ? "WORLD SECURED" : "CAMPAIGN ENDED"}</span>
              <h2>{phase === "victory" ? "疆域已定" : "征服终结"}</h2>
              <p>{snapshot.resultReason}</p>
              <div className="result-stats"><div><strong>{snapshot.landPercent.toFixed(1)}%</strong><span>全球控制</span></div><div><strong>{snapshot.territories}</strong><span>剩余领土</span></div><div><strong>{formatTime(snapshot.elapsed)}</strong><span>战役用时</span></div></div>
              <button className="primary-button" onClick={() => game()?.restart()}><RotateCcw size={18} />再战一次</button>
              <button className="text-button" onClick={() => game()?.toTitle()}><HomeIcon size={16} />返回主菜单</button>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

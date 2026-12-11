import { ConquestGame } from "./conquest";
import type { GameController, Snapshot } from "./api";

declare global {
  interface Window {
    __gameProbe?: () => { x: number; y: number; z: number };
    __GAME_READY__?: boolean;
    __conquestDebug?: {
      snapshot: () => Snapshot;
      start: (id?: string, goal?: number) => void;
      select: (id: string) => void;
      result: (victory: boolean) => void;
      fund: () => void;
      stats: () => { calls: number; triangles: number; geometries: number; renderer: string };
    };
  }
}

let session: ConquestGame | null = null;

export function startGame(canvas: HTMLCanvasElement, onSnapshot: (snapshot: Snapshot) => void): GameController {
  stopGame();
  const game = new ConquestGame(canvas, onSnapshot);
  session = game;
  window.__gameProbe = () => {
    const target = (game as unknown as { target: { x: number; y: number; z: number } }).target;
    return { x: target.x, y: target.y, z: target.z };
  };
  if (new URLSearchParams(window.location.search).has("debug")) {
    window.__conquestDebug = {
      snapshot: () => game.getDebugSnapshot(),
      start: (id = "156", goal = 60) => game.start(id, goal),
      select: (id) => game.selectCountry(id),
      result: (victory) => game.debugSetResult(victory),
      fund: () => game.debugFund(),
      stats: () => game.getRenderStats(),
    };
  }
  return game;
}

export function stopGame(): void {
  session?.dispose();
  session = null;
  delete window.__gameProbe;
  delete window.__conquestDebug;
  window.__GAME_READY__ = false;
}

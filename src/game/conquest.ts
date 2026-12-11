import * as THREE from "three";
import type { BuildingKind, GameController, Snapshot } from "./api";
import { AudioSystem } from "./audio";
import { GameLoop } from "./engine";
import { buildWorldMap, disposeWorldMap, factionColor } from "./map";
import { ConquestSimulation } from "./simulation";

interface PointerTrack { x: number; y: number; startX: number; startY: number }
interface AttackMarker {
  group: THREE.Group;
  cone: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>;
  ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
}

const CAMERA_MIN = 24;
const CAMERA_MAX = 155;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

export class ConquestGame implements GameController {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 500);
  private map = buildWorldMap();
  private simulation = new ConquestSimulation(this.map.countries, this.map.adjacency);
  private audio = new AudioSystem();
  private loop: GameLoop;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private target = new THREE.Vector3(0, 0, 0);
  private zoom = 105;
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private pointers = new Map<number, PointerTrack>();
  private keys = new Set<string>();
  private lastPinch = 0;
  private dragged = false;
  private emitClock = 0;
  private visualClock = 0;
  private lastEventId = 0;
  private shake = 0;
  private disposed = false;
  private selectionRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private attackMarkers: AttackMarker[] = [];
  private oceanMaterial: THREE.ShaderMaterial;
  private attackDirection = new THREE.Vector3();
  private onSnapshot: (snapshot: Snapshot) => void;

  constructor(private canvas: HTMLCanvasElement, onSnapshot: (snapshot: Snapshot) => void) {
    this.onSnapshot = onSnapshot;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.background = new THREE.Color(0x071a25);
    this.scene.fog = new THREE.Fog(0x071a25, 115, 235);

    this.scene.add(new THREE.HemisphereLight(0xbfe6ef, 0x182431, 2.2));
    const sun = new THREE.DirectionalLight(0xffe7c2, 2.4);
    sun.position.set(-45, 85, 35);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0x4db6c9, 1.0);
    rim.position.set(65, 25, -60);
    this.scene.add(rim);

    this.oceanMaterial = this.createOcean();
    const ocean = new THREE.Mesh(new THREE.PlaneGeometry(270, 190, 1, 1), this.oceanMaterial);
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -0.16;
    this.scene.add(ocean);
    this.scene.add(this.map.group);

    const selectionMaterial = new THREE.MeshBasicMaterial({ color: 0xf5d98b, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false });
    this.selectionRing = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.72, 32), selectionMaterial);
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);
    this.createAttackMarkers();

    this.loop = new GameLoop({
      update: (dt) => this.update(dt),
      render: () => this.render(),
    });
    this.bindEvents();
    this.resize();
    this.emit();
    this.loop.start();
  }

  private createOcean(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uColorA: { value: new THREE.Color(0x082634) }, uColorB: { value: new THREE.Color(0x0c3441) } },
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform float uTime; uniform vec3 uColorA; uniform vec3 uColorB;
        void main(){
          float a=sin(vUv.x*120.0+uTime*0.22)*sin(vUv.y*85.0-uTime*0.16);
          float b=sin((vUv.x+vUv.y)*210.0-uTime*0.12);
          float wave=(a+b)*0.5;
          float grid=smoothstep(0.975,1.0,abs(sin(vUv.x*55.0))*abs(sin(vUv.y*38.0)))*0.025;
          vec3 color=mix(uColorA,uColorB,vUv.y+wave*0.025)+grid;
          gl_FragColor=vec4(color,1.0);
        }`,
    });
  }

  private createAttackMarkers(): void {
    const coneGeometry = new THREE.ConeGeometry(0.38, 1.15, 8);
    const ringGeometry = new THREE.RingGeometry(0.45, 0.58, 24);
    for (let i = 0; i < 28; i += 1) {
      const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
      const cone = new THREE.Mesh(coneGeometry, material);
      const ringMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
      const ring = new THREE.Mesh(ringGeometry, ringMaterial);
      ring.rotation.x = -Math.PI / 2;
      const group = new THREE.Group();
      group.add(cone, ring);
      group.visible = false;
      this.scene.add(group);
      this.attackMarkers.push({ group, cone, ring });
    }
  }

  private update(dt: number): void {
    this.simulation.update(dt);
    const panSpeed = this.zoom * 0.42 * dt;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) this.target.z -= panSpeed;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) this.target.z += panSpeed;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) this.target.x -= panSpeed;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) this.target.x += panSpeed;
    this.clampTarget();
    this.emitClock += dt;
    this.visualClock += dt;
    this.shake = Math.max(0, this.shake - dt * 1.8);
    if (this.emitClock >= 0.2) {
      this.emitClock = 0;
      this.emit();
    }
  }

  private render(): void {
    const time = this.visualClock;
    this.oceanMaterial.uniforms.uTime.value = time;
    const shakeX = this.shake > 0 ? Math.sin(time * 43) * this.shake * 0.16 : 0;
    const shakeZ = this.shake > 0 ? Math.cos(time * 37) * this.shake * 0.12 : 0;
    this.camera.position.set(this.target.x + shakeX, this.zoom * 0.86, this.target.z + this.zoom * 0.68 + shakeZ);
    this.camera.lookAt(this.target.x, 0, this.target.z);

    if (this.selectedId) {
      const selected = this.simulation.countries.get(this.selectedId);
      if (selected) {
        this.selectionRing.visible = true;
        this.selectionRing.position.copy(selected.centroid);
        this.selectionRing.position.y = 1.18;
        const scale = 1 + Math.sin(time * 3.4) * 0.12;
        this.selectionRing.scale.setScalar(scale);
      }
    } else this.selectionRing.visible = false;

    this.map.meshes.forEach((mesh, id) => {
      const underAttack = this.simulation.isUnderAttack(id);
      mesh.position.y = id === this.selectedId ? 0.22 : underAttack ? 0.08 + Math.sin(time * 9) * 0.07 : 0;
      if (underAttack) mesh.material.emissive.setHex(0x591f19);
      else if (id === this.selectedId) mesh.material.emissive.setHex(0x174c45);
      else if (id === this.hoveredId) mesh.material.emissive.setHex(0x18333d);
      else mesh.material.emissive.setHex(0x000000);
    });

    this.attackMarkers.forEach((marker, index) => {
      const attack = this.simulation.attacks[index];
      if (!attack) {
        marker.group.visible = false;
        return;
      }
      const source = this.simulation.countries.get(attack.sourceId);
      const target = this.simulation.countries.get(attack.targetId);
      if (!source || !target) return;
      const progress = 1 - attack.remaining / attack.duration;
      marker.group.visible = true;
      const color = factionColor(attack.factionId, this.simulation.playerId);
      marker.cone.material.color.copy(color);
      marker.ring.material.color.copy(color);
      marker.cone.position.lerpVectors(source.centroid, target.centroid, progress);
      marker.cone.position.y = 2.0 + Math.sin(progress * Math.PI) * 1.8;
      this.attackDirection.subVectors(target.centroid, source.centroid).normalize();
      marker.cone.quaternion.setFromUnitVectors(Y_AXIS, this.attackDirection);
      marker.ring.position.copy(target.centroid);
      marker.ring.position.y = 1.22;
      marker.ring.scale.setScalar(1 + progress * 4);
      marker.ring.material.opacity = 0.9 - progress * 0.65;
    });

    this.renderer.render(this.scene, this.camera);
    window.__GAME_READY__ = true;
  }

  private emit(): void {
    this.map.meshes.forEach((mesh, id) => {
      const owner = this.simulation.countries.get(id)?.owner ?? id;
      mesh.material.color.copy(factionColor(owner, this.simulation.playerId));
    });
    const snapshot = this.simulation.getSnapshot(this.selectedId, this.audio.muted);
    const newest = snapshot.events[0]?.id ?? 0;
    if (newest > this.lastEventId) {
      const tone = snapshot.events[0].tone;
      if (snapshot.phase === "victory") this.audio.sfx("win");
      else if (snapshot.phase === "gameover") this.audio.sfx("lose");
      else if (tone === "good") this.audio.sfx("pickup");
      else if (tone === "bad") this.audio.sfx("hit");
      else this.audio.sfx("move");
      this.lastEventId = newest;
      this.shake = tone === "neutral" ? 0.35 : 0.65;
    }
    this.onSnapshot(snapshot);
  }

  start(countryId: string, goal: number): void {
    this.simulation.start(countryId, goal);
    this.selectedId = countryId;
    this.lastEventId = 0;
    this.audio.startMusic();
    this.audio.sfx("ui");
    this.focusPlayer();
    this.emit();
  }

  continueSaved(): boolean {
    const loaded = this.simulation.continueSaved();
    if (loaded) {
      this.selectedId = this.simulation.playerId;
      this.audio.startMusic();
      this.focusPlayer();
      this.emit();
    }
    return loaded;
  }

  togglePause(): void {
    this.simulation.togglePause();
    this.audio.sfx("ui");
    this.emit();
  }

  skipCeasefire(): void {
    this.simulation.skipCeasefire();
    this.emit();
  }

  restart(): void {
    this.simulation.restart();
    this.selectedId = this.simulation.playerId;
    this.focusPlayer();
    this.emit();
  }

  toTitle(): void {
    this.simulation.toTitle();
    this.selectedId = null;
    this.target.set(0, 0, 0);
    this.zoom = 105;
    this.audio.stopMusic();
    this.emit();
  }

  selectCountry(id: string): void {
    if (!this.simulation.countries.has(id)) return;
    this.selectedId = id;
    this.audio.sfx("ui");
    this.emit();
  }

  attack(targetId: string): boolean {
    const result = this.simulation.attack(targetId);
    if (result) this.audio.sfx("move");
    else this.audio.sfx("hit");
    this.emit();
    return result;
  }

  build(kind: BuildingKind): boolean {
    if (!this.selectedId) return false;
    const result = this.simulation.build(kind, this.selectedId);
    this.audio.sfx(result ? "pickup" : "hit");
    this.emit();
    return result;
  }

  setAttackForce(value: number): void {
    this.simulation.attackForce = Math.max(0.1, Math.min(1, value));
    this.emit();
  }

  setDoctrine(value: number): void {
    this.simulation.doctrine = Math.max(0, Math.min(1, value));
    this.emit();
  }

  toggleMute(): void {
    this.audio.toggleMute();
    this.emit();
  }

  focusPlayer(): void {
    const country = this.simulation.countries.get(this.simulation.playerId);
    if (country) this.target.copy(country.centroid).setY(0);
    this.zoom = this.map.countries.length > 100 ? 48 : 70;
    this.clampTarget();
  }

  private clampTarget(): void {
    this.target.x = Math.max(-90, Math.min(90, this.target.x));
    this.target.z = Math.max(-52, Math.min(52, this.target.z));
  }

  private bindEvents(): void {
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("pointerleave", this.onPointerLeave);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("contextmenu", this.onContextMenu);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("resize", this.resize);
    window.addEventListener("blur", this.onBlur);
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  private onPointerDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.canvas.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
    this.dragged = false;
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.lastPinch = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    const track = this.pointers.get(event.pointerId);
    if (!track) {
      this.hoveredId = this.pickCountry(event.clientX, event.clientY);
      this.canvas.style.cursor = this.hoveredId ? "pointer" : "grab";
      return;
    }
    const dx = event.clientX - track.x;
    const dy = event.clientY - track.y;
    track.x = event.clientX;
    track.y = event.clientY;
    if (Math.hypot(event.clientX - track.startX, event.clientY - track.startY) > 6) this.dragged = true;
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.lastPinch > 0 && distance > 0) this.zoom = Math.max(CAMERA_MIN, Math.min(CAMERA_MAX, this.zoom * this.lastPinch / distance));
      this.lastPinch = distance;
    } else if (this.pointers.size === 1) {
      const scale = this.zoom * 0.0017;
      this.target.x -= dx * scale;
      this.target.z += dy * scale;
      this.clampTarget();
      this.canvas.style.cursor = "grabbing";
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    const track = this.pointers.get(event.pointerId);
    const wasSingle = this.pointers.size === 1;
    this.pointers.delete(event.pointerId);
    this.lastPinch = 0;
    if (track && wasSingle && !this.dragged) {
      const id = this.pickCountry(event.clientX, event.clientY);
      if (id) this.selectCountry(id);
    }
    this.canvas.style.cursor = "grab";
  };

  private onPointerLeave = (): void => {
    if (!this.pointers.size) this.hoveredId = null;
  };

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.zoom = Math.max(CAMERA_MIN, Math.min(CAMERA_MAX, this.zoom * Math.exp(event.deltaY * 0.001)));
  };

  private onContextMenu = (event: MouseEvent): void => event.preventDefault();

  private onKeyDown = (event: KeyboardEvent): void => {
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) event.preventDefault();
    if (event.code === "Space" && !event.repeat) {
      if (this.simulation.phase === "title") this.start(this.simulation.playerId, this.simulation.goal);
      else this.togglePause();
      return;
    }
    if (event.code === "Escape" && !event.repeat && this.simulation.phase !== "title") {
      this.togglePause();
    }
    if (event.code === "KeyF" && !event.repeat) this.focusPlayer();
    this.keys.add(event.code);
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private onBlur = (): void => {
    this.keys.clear();
    this.pointers.clear();
  };

  private onVisibility = (): void => {
    if (document.hidden && this.simulation.phase === "playing") {
      this.simulation.togglePause();
      this.emit();
    }
  };

  private resize = (): void => {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  };

  private pickCountry(clientX: number, clientY: number): string | null {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects([...this.map.meshes.values()], false);
    return hits.length ? String(hits[0].object.userData.countryId) : null;
  }

  getDebugSnapshot(): Snapshot {
    return this.simulation.getSnapshot(this.selectedId, this.audio.muted);
  }

  getRenderStats(): { calls: number; triangles: number; geometries: number; renderer: string } {
    const gl = this.renderer.getContext();
    const extension = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = extension ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    return {
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      renderer,
    };
  }

  debugFund(): void {
    const faction = this.simulation.factions.get(this.simulation.playerId);
    if (faction) faction.gold = 5000;
    this.emit();
  }

  debugSetResult(victory: boolean): void {
    this.simulation.phase = victory ? "victory" : "gameover";
    this.simulation.resultReason = victory ? "测试：全球控制权目标已经达成" : "测试：最后一块领土已经失守";
    this.emit();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.simulation.save();
    this.loop.stop();
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("resize", this.resize);
    window.removeEventListener("blur", this.onBlur);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.audio.dispose();
    disposeWorldMap(this.map);
    this.selectionRing.geometry.dispose();
    this.selectionRing.material.dispose();
    this.attackMarkers.forEach((marker) => {
      marker.cone.material.dispose();
      marker.ring.material.dispose();
    });
    if (this.attackMarkers[0]) {
      this.attackMarkers[0].cone.geometry.dispose();
      this.attackMarkers[0].ring.geometry.dispose();
    }
    this.oceanMaterial.dispose();
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.material === this.oceanMaterial) object.geometry.dispose();
    });
    this.renderer.dispose();
  }
}

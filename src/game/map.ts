import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { geoArea, geoCentroid, geoNaturalEarth1 } from "d3-geo";
import { feature, neighbors } from "topojson-client";
import worldData from "world-atlas/countries-110m.json";
import isoCountries from "i18n-iso-countries";
import zhLocale from "i18n-iso-countries/langs/zh.json";

isoCountries.registerLocale(zhLocale);

function countryName(id: string, fallback: string): string {
  const alpha2 = isoCountries.toAlpha2(id.padStart(3, "0"));
  return alpha2 ? isoCountries.getName(alpha2, "zh") ?? fallback : fallback;
}

const optionCollection = feature(worldData as never, (worldData as never as { objects: { countries: never } }).objects.countries) as unknown as {
  features: Array<{ id?: string | number; properties: { name: string } }>;
};
export const COUNTRY_OPTIONS = optionCollection.features
  .filter((item) => String(item.id) !== "010")
  .map((item) => ({ id: String(item.id), name: countryName(String(item.id), item.properties.name) }))
  .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));

export interface CountryMapData {
  id: string;
  name: string;
  area: number;
  centroid: THREE.Vector3;
  difficulty: number;
}

interface MapBuildResult {
  group: THREE.Group;
  meshes: Map<string, THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>;
  countries: CountryMapData[];
  adjacency: Map<string, string[]>;
  capitals: THREE.InstancedMesh;
}

type Ring = number[][];
type Polygon = Ring[];

const PALETTE = [0xd67070, 0xe1a45e, 0x7fa5d8, 0xb185cf, 0x78a97c, 0xd889a5, 0x6fa8a0, 0xb5a76a];
const NEUTRAL = new THREE.Color(0x647784);
const PLAYER = new THREE.Color(0x27c7a5);

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function factionColor(id: string, playerId: string): THREE.Color {
  if (id === playerId) return PLAYER.clone();
  return new THREE.Color(PALETTE[hashId(id) % PALETTE.length]).lerp(NEUTRAL, 0.12);
}

function polygonToShape(polygon: Polygon, project: (coord: number[]) => number[]): THREE.Shape | null {
  if (!polygon.length || polygon[0].length < 4) return null;
  const shape = new THREE.Shape();
  polygon.forEach((ring, ringIndex) => {
    ring.forEach((coord, index) => {
      const p = project(coord);
      const x = p[0] - 90;
      const y = p[1] - 50;
      if (index === 0) {
        if (ringIndex === 0) shape.moveTo(x, y);
        else {
          const hole = new THREE.Path();
          hole.moveTo(x, y);
          shape.holes.push(hole);
        }
      } else {
        if (ringIndex === 0) shape.lineTo(x, y);
        else shape.holes[shape.holes.length - 1].lineTo(x, y);
      }
    });
  });
  return shape;
}

export function buildWorldMap(): MapBuildResult {
  const topology = worldData as unknown as { objects: { countries: { geometries: unknown[] } } };
  const collection = feature(worldData as never, (worldData as never as { objects: { countries: never } }).objects.countries) as unknown as {
    features: Array<{ id?: string | number; properties: { name: string }; geometry: { type: string; coordinates: unknown } }>;
  };
  const projection = geoNaturalEarth1().fitSize([180, 100], collection as never);
  const project = (coord: number[]) => projection(coord as [number, number]) ?? [90, 50];
  const group = new THREE.Group();
  const meshes = new Map<string, THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>();
  const countries: CountryMapData[] = [];
  const capitalPositions: THREE.Vector3[] = [];

  for (const item of collection.features) {
    const id = String(item.id);
    if (id === "010") continue; // Antarctica is outside the conquest rules.
    const polygons: Polygon[] = item.geometry.type === "Polygon"
      ? [item.geometry.coordinates as Polygon]
      : item.geometry.coordinates as Polygon[];
    const geometries: THREE.BufferGeometry[] = [];
    for (const polygon of polygons) {
      const shape = polygonToShape(polygon, project);
      if (!shape) continue;
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: 0.56,
        bevelEnabled: true,
        bevelSegments: 1,
        steps: 1,
        bevelSize: 0.045,
        bevelThickness: 0.07,
        curveSegments: 2,
      });
      geometry.rotateX(-Math.PI / 2);
      geometries.push(geometry);
    }
    if (!geometries.length) continue;
    const merged = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, false);
    if (geometries.length > 1) geometries.forEach((geometry) => geometry.dispose());
    if (!merged) continue;
    merged.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({
      color: factionColor(id, ""),
      roughness: 0.7,
      metalness: 0.08,
      emissive: 0x000000,
    });
    const mesh = new THREE.Mesh(merged, material);
    mesh.userData.countryId = id;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    meshes.set(id, mesh);

    const center = project(geoCentroid(item as never));
    const area = geoArea(item as never);
    countries.push({
      id,
      name: countryName(id, item.properties.name),
      area,
      centroid: new THREE.Vector3(center[0] - 90, 0.92, -(center[1] - 50)),
      difficulty: Math.max(1, Math.min(5, Math.round(6 - Math.sqrt(area) * 115))),
    });
    capitalPositions.push(new THREE.Vector3(center[0] - 90, 1.05, -(center[1] - 50)));
  }

  const capitalGeometry = new THREE.SphereGeometry(0.22, 8, 6);
  const capitalMaterial = new THREE.MeshBasicMaterial({ color: 0xf3e8bf, toneMapped: false });
  const capitals = new THREE.InstancedMesh(capitalGeometry, capitalMaterial, capitalPositions.length);
  const matrix = new THREE.Matrix4();
  capitalPositions.forEach((position, index) => {
    matrix.makeTranslation(position.x, position.y, position.z);
    capitals.setMatrixAt(index, matrix);
  });
  capitals.instanceMatrix.needsUpdate = true;
  capitals.raycast = () => undefined;
  group.add(capitals);

  const countryIndex = new Map(countries.map((country) => [country.id, country]));
  const neighborRows = neighbors(topology.objects.countries.geometries as never[]);
  const adjacency = new Map<string, string[]>();
  neighborRows.forEach((row, index) => {
    const sourceId = String(collection.features[index]?.id);
    if (!countryIndex.has(sourceId)) return;
    adjacency.set(sourceId, row
      .map((neighborIndex) => String(collection.features[neighborIndex]?.id))
      .filter((neighborId) => countryIndex.has(neighborId)));
  });

  return { group, meshes, countries, adjacency, capitals };
}

export function disposeWorldMap(result: MapBuildResult): void {
  result.meshes.forEach((mesh) => {
    mesh.geometry.dispose();
    mesh.material.dispose();
  });
  result.capitals.geometry.dispose();
  (result.capitals.material as THREE.Material).dispose();
}

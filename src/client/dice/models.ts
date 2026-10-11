import {
  BoxGeometry, BufferGeometry, CylinderGeometry, DodecahedronGeometry,
  Float32BufferAttribute, IcosahedronGeometry, OctahedronGeometry,
  TetrahedronGeometry, Vector3,
} from 'three';

export const STANDARD_SIDES = [4, 6, 8, 10, 12, 20] as const;
export interface NumberedFace {
  value: number;
  label: string;
  normal: Vector3;
  up: Vector3;
  center: Vector3;
  triangles: number[];
  atlasIndex: number;
}
export interface DiceModel {
  sides: number;
  kind: 'standard' | 'token';
  geometry: BufferGeometry;
  faces: NumberedFace[];
  atlasCells: number;
  convention: string;
}

// Ten planar kites, not a ten-triangle bipyramid. The alternating belt height
// follows from coplanarity of each pole and its three neighboring belt points.
function trapezohedron(): BufferGeometry {
  const angle = Math.PI / 5;
  const height = (1 - Math.cos(angle)) / (1 + Math.cos(angle));
  const belt = Array.from({ length: 10 }, (_, i) => new Vector3(
    Math.cos(i * angle) * 0.95, i % 2 ? height : -height, Math.sin(i * angle) * 0.95,
  ));
  const positions: number[] = [];
  for (let i = 0; i < 10; i++) {
    const pole = new Vector3(0, i % 2 ? -1 : 1, 0);
    const polygon = [pole, belt[(i + 9) % 10], belt[i], belt[(i + 1) % 10]];
    for (let j = 1; j < 3; j++) {
      const points = [polygon[0], polygon[j], polygon[j + 1]];
      const normal = points[1].clone().sub(points[0]).cross(points[2].clone().sub(points[0]));
      if (normal.dot(points[0].clone().add(points[1]).add(points[2])) < 0) [points[1], points[2]] = [points[2], points[1]];
      for (const point of points) positions.push(point.x, point.y, point.z);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function rawGeometry(sides: number): BufferGeometry {
  switch (sides) {
    case 4: return new TetrahedronGeometry(1, 0);
    case 6: return new BoxGeometry(1.45, 1.45, 1.45).toNonIndexed();
    case 8: return new OctahedronGeometry(1, 0);
    case 10: return trapezohedron();
    case 12: return new DodecahedronGeometry(1, 0);
    case 20: return new IcosahedronGeometry(1, 0);
    default: return new CylinderGeometry(0.88, 0.88, 0.42, 12).toNonIndexed();
  }
}

export function createDiceModel(sides: number, options: { value?: number; labels?: readonly string[] } = {}): DiceModel {
  if (!Number.isInteger(sides) || sides < 2 || sides > 1000) throw new RangeError('Die sides must be 2..1000');
  const value = options.value ?? 1;
  if (!Number.isInteger(value) || value < 1 || value > sides) throw new RangeError('Face outside die range');
  const standard = (STANDARD_SIDES as readonly number[]).includes(sides);
  const geometry = rawGeometry(sides);
  const positions = geometry.getAttribute('position');
  const groups = new Map<string, { normal: Vector3; triangles: number[]; vertices: Map<string, Vector3> }>();
  for (let triangle = 0; triangle < positions.count / 3; triangle++) {
    const points = [0, 1, 2].map(i => new Vector3().fromBufferAttribute(positions, triangle * 3 + i));
    const normal = points[1].clone().sub(points[0]).cross(points[2].clone().sub(points[0])).normalize();
    const key = normal.toArray().map(n => n.toFixed(5)).join(',');
    // Floating-point signed zero is not a distinct face.
    const canonical = key.replaceAll('-0.00000', '0.00000');
    const group = groups.get(canonical) ?? { normal, triangles: [], vertices: new Map<string, Vector3>() };
    group.triangles.push(triangle);
    for (const point of points) group.vertices.set(point.toArray().map(n => n.toFixed(5)).join(','), point);
    groups.set(canonical, group);
  }
  const all = [...groups.values()];
  const numbered = standard ? all : all.filter(group => group.normal.y > 0.999);
  const faces: NumberedFace[] = numbered.map((group, i) => {
    const center = [...group.vertices.values()].reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(group.vertices.size);
    const up = Math.abs(group.normal.y) > 0.95 ? new Vector3(0, 0, -1) : new Vector3(0, 1, 0);
    up.addScaledVector(group.normal, -up.dot(group.normal)).normalize();
    return { value: standard ? i + 1 : value, label: '', normal: group.normal, up, center, triangles: group.triangles, atlasIndex: i };
  });
  // On centrally symmetric standard models, opposing face values sum to N+1.
  if (standard && sides !== 4) {
    const assigned = new Set<NumberedFace>();
    let low = 1;
    for (const face of faces) {
      if (assigned.has(face)) continue;
      face.value = low;
      assigned.add(face);
      const opposite = faces.find(candidate => candidate.normal.dot(face.normal) < -0.99999 && !assigned.has(candidate));
      if (opposite) { opposite.value = sides + 1 - low; assigned.add(opposite); }
      low++;
    }
  }
  for (const face of faces) face.label = standard ? (options.labels?.[face.value - 1] ?? String(face.value)) : `${value}\nd${sides}`;
  const atlasCells = standard ? faces.length : 2;
  const uv = new Float32Array(positions.count * 2);
  // Blank token side/bottom share the last atlas cell; only its top is numbered.
  if (!standard) for (let i = 0; i < positions.count; i++) { uv[i * 2] = 0.75; uv[i * 2 + 1] = 0.5; }
  for (const face of faces) {
    const right = face.up.clone().cross(face.normal).normalize();
    const vertices = face.triangles.flatMap(triangle => [0, 1, 2].map(corner => triangle * 3 + corner));
    const extent = Math.max(...vertices.flatMap(index => {
      const relative = new Vector3().fromBufferAttribute(positions, index).sub(face.center);
      return [Math.abs(relative.dot(right)), Math.abs(relative.dot(face.up))];
    })) * 2.16;
    for (const index of vertices) {
      const relative = new Vector3().fromBufferAttribute(positions, index).sub(face.center);
      uv[index * 2] = (face.atlasIndex + 0.5 + relative.dot(right) / extent) / atlasCells;
      uv[index * 2 + 1] = 0.5 + relative.dot(face.up) / extent;
    }
  }
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.clearGroups(); // A single atlas/material means one dice draw per mesh.
  return {
    sides, kind: standard ? 'standard' : 'token', geometry, faces, atlasCells,
    convention: sides === 4 ? 'd4: read the camera-facing numbered face, not the vertex tips.'
      : standard ? 'Read the camera-facing numbered face.' : `Generic d${sides} token: exact accepted value, not a ${sides}-face polyhedron.`,
  };
}

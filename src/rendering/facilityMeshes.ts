import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FacilityType } from '../simulation/utilitiesAndServices';

interface ColoredPartSpec {
  geo: THREE.BufferGeometry;
  color: number;
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
}

function bakeParts(parts: ColoredPartSpec[]): THREE.BufferGeometry {
  const converted: THREE.BufferGeometry[] = [];
  const tmpColor = new THREE.Color();

  for (const p of parts) {
    let g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    p.geo.dispose();
    if (p.rx) g.rotateX(p.rx);
    if (p.ry) g.rotateY(p.ry);
    if (p.rz) g.rotateZ(p.rz);
    if (p.x || p.y || p.z) {
      g.translate(p.x ?? 0, p.y ?? 0, p.z ?? 0);
    }

    const posAttr = g.getAttribute('position');
    const colors = new Float32Array(posAttr.count * 3);
    tmpColor.setHex(p.color);
    for (let i = 0; i < posAttr.count; i++) {
      const py = posAttr.getY(i);
      const ao = Math.min(1.0, 0.72 + Math.max(0, py) * 0.14);
      colors[i * 3] = tmpColor.r * ao;
      colors[i * 3 + 1] = tmpColor.g * ao;
      colors[i * 3 + 2] = tmpColor.b * ao;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    converted.push(g);
  }

  const merged = mergeGeometries(converted, false);
  converted.forEach((g) => g.dispose());
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export interface FacilityGeometryBank {
  facilities: Record<FacilityType, THREE.BufferGeometry>;
  windRotor: THREE.BufferGeometry;
  fireTruck: THREE.BufferGeometry;
  smokePuff: THREE.BufferGeometry;
  constructionRig: THREE.BufferGeometry;
  dispose: () => void;
}

export function createFacilityGeometryBank(): FacilityGeometryBank {
  // 1. Coal Power Plant (3x3 footprint centered at 0,0, bottom y=0)
  const coalPlant = bakeParts([
    { geo: new THREE.BoxGeometry(2.82, 0.12, 2.82), color: 0x334155, y: 0.06 },
    { geo: new THREE.BoxGeometry(1.36, 1.15, 1.98), color: 0x64748b, x: -0.58, y: 0.69 },
    { geo: new THREE.BoxGeometry(1.26, 0.14, 1.88), color: 0x1e293b, x: -0.58, y: 1.33 },
    // Two large tapered cooling towers
    { geo: new THREE.CylinderGeometry(0.36, 0.50, 1.85, 14), color: 0x94a3b8, x: 0.68, y: 1.04, z: -0.58 },
    { geo: new THREE.CylinderGeometry(0.36, 0.50, 1.85, 14), color: 0x94a3b8, x: 0.68, y: 1.04, z: 0.58 },
    // Tall red-banded smokestacks
    { geo: new THREE.CylinderGeometry(0.12, 0.18, 2.75, 10), color: 0x475569, x: -0.75, y: 1.49, z: -0.72 },
    { geo: new THREE.CylinderGeometry(0.13, 0.135, 0.28, 10), color: 0xef4444, x: -0.75, y: 2.68, z: -0.72 },
    { geo: new THREE.CylinderGeometry(0.11, 0.16, 2.35, 10), color: 0x475569, x: -0.75, y: 1.29, z: 0.72 },
    { geo: new THREE.CylinderGeometry(0.12, 0.125, 0.24, 10), color: 0xef4444, x: -0.75, y: 2.28, z: 0.72 },
  ]);

  // 2. Wind Turbine tower (1x1 footprint, blades are separate spinning mesh)
  const windTurbine = bakeParts([
    { geo: new THREE.BoxGeometry(0.56, 0.10, 0.56), color: 0x64748b, y: 0.05 },
    { geo: new THREE.CylinderGeometry(0.055, 0.11, 2.4, 10), color: 0xf1f5f9, y: 1.3 },
    { geo: new THREE.BoxGeometry(0.18, 0.16, 0.34), color: 0xe2e8f0, y: 2.52, z: -0.02 },
  ]);

  // Wind Turbine 3-blade rotor centered at origin (mounted at y=2.52, z=0.17)
  const windRotor = bakeParts([
    { geo: new THREE.CylinderGeometry(0.06, 0.06, 0.12, 8), color: 0xcbd5e1, rx: Math.PI / 2 },
    { geo: new THREE.BoxGeometry(0.07, 0.92, 0.025), color: 0xffffff, y: 0.46 },
    { geo: new THREE.BoxGeometry(0.07, 0.92, 0.025), color: 0xffffff, x: 0.40, y: -0.23, rz: (2 * Math.PI) / 3 },
    { geo: new THREE.BoxGeometry(0.07, 0.92, 0.025), color: 0xffffff, x: -0.40, y: -0.23, rz: -(2 * Math.PI) / 3 },
  ]);

  // 3. Water Pump Station (2x2 footprint)
  const waterPump = bakeParts([
    { geo: new THREE.BoxGeometry(1.84, 0.10, 1.84), color: 0x475569, y: 0.05 },
    { geo: new THREE.BoxGeometry(0.76, 0.72, 1.36), color: 0x0284c7, x: -0.38, y: 0.46 },
    { geo: new THREE.CylinderGeometry(0.36, 0.36, 1.25, 14), color: 0x38bdf8, x: 0.42, y: 0.72, z: -0.36 },
    { geo: new THREE.CylinderGeometry(0.38, 0.38, 0.12, 14), color: 0xe0f2fe, x: 0.42, y: 1.35, z: -0.36 },
    { geo: new THREE.CylinderGeometry(0.36, 0.36, 1.05, 14), color: 0x38bdf8, x: 0.42, y: 0.62, z: 0.40 },
    { geo: new THREE.CylinderGeometry(0.38, 0.38, 0.12, 14), color: 0xe0f2fe, x: 0.42, y: 1.15, z: 0.40 },
    { geo: new THREE.CylinderGeometry(0.07, 0.07, 0.62, 8), color: 0x94a3b8, x: 0.04, y: 0.56, rz: Math.PI / 2 },
  ]);

  // 4. Sewage Treatment Plant (3x3 footprint)
  const sewagePlant = bakeParts([
    { geo: new THREE.BoxGeometry(2.84, 0.10, 2.84), color: 0x334155, y: 0.05 },
    { geo: new THREE.BoxGeometry(0.86, 0.85, 2.30), color: 0x0f766e, x: -0.82, y: 0.52 },
    // Three circular clarifier tanks with dark-teal water centers
    { geo: new THREE.CylinderGeometry(0.54, 0.58, 0.44, 16), color: 0x94a3b8, x: 0.56, y: 0.32, z: -0.72 },
    { geo: new THREE.CylinderGeometry(0.45, 0.45, 0.46, 16), color: 0x14b8a6, x: 0.56, y: 0.33, z: -0.72 },
    { geo: new THREE.CylinderGeometry(0.54, 0.58, 0.44, 16), color: 0x94a3b8, x: 0.56, y: 0.32, z: 0.66 },
    { geo: new THREE.CylinderGeometry(0.45, 0.45, 0.46, 16), color: 0x14b8a6, x: 0.56, y: 0.33, z: 0.66 },
    { geo: new THREE.CylinderGeometry(0.42, 0.46, 0.44, 14), color: 0x94a3b8, x: -0.10, y: 0.32, z: 0.0 },
    { geo: new THREE.CylinderGeometry(0.34, 0.34, 0.46, 14), color: 0x0d9488, x: -0.10, y: 0.33, z: 0.0 },
  ]);

  // 5. Fire Station (2x2 footprint)
  const fireStation = bakeParts([
    { geo: new THREE.BoxGeometry(1.84, 0.10, 1.84), color: 0x475569, y: 0.05 },
    { geo: new THREE.BoxGeometry(1.56, 0.85, 1.32), color: 0xdc2626, x: 0, y: 0.52, z: -0.1 },
    { geo: new THREE.BoxGeometry(1.64, 0.12, 1.40), color: 0xf8fafc, x: 0, y: 1.0, z: -0.1 },
    { geo: new THREE.BoxGeometry(0.48, 0.56, 0.06), color: 0xe2e8f0, x: -0.40, y: 0.38, z: 0.58 },
    { geo: new THREE.BoxGeometry(0.48, 0.56, 0.06), color: 0xe2e8f0, x: 0.35, y: 0.38, z: 0.58 },
    { geo: new THREE.BoxGeometry(0.38, 1.65, 0.38), color: 0xb91c1c, x: 0.52, y: 0.92, z: -0.45 },
    { geo: new THREE.BoxGeometry(0.16, 0.14, 0.16), color: 0xfef08a, x: 0.52, y: 1.82, z: -0.45 },
  ]);

  // 6. Police Station (2x2 footprint)
  const policeStation = bakeParts([
    { geo: new THREE.BoxGeometry(1.84, 0.10, 1.84), color: 0x334155, y: 0.05 },
    { geo: new THREE.BoxGeometry(1.48, 1.05, 1.34), color: 0x1d4ed8, y: 0.62, z: -0.08 },
    { geo: new THREE.BoxGeometry(1.56, 0.14, 1.42), color: 0xf8fafc, y: 1.22, z: -0.08 },
    { geo: new THREE.BoxGeometry(0.46, 0.52, 0.46), color: 0x38bdf8, y: 1.54, z: -0.08 },
    { geo: new THREE.BoxGeometry(0.60, 0.42, 0.24), color: 0xe2e8f0, y: 0.32, z: 0.68 },
    { geo: new THREE.CylinderGeometry(0.04, 0.055, 0.65, 6), color: 0x94a3b8, x: 0.46, y: 1.60, z: -0.36 },
  ]);

  // 7. Hospital (3x3 footprint)
  const hospital = bakeParts([
    { geo: new THREE.BoxGeometry(2.84, 0.10, 2.84), color: 0x64748b, y: 0.05 },
    { geo: new THREE.BoxGeometry(2.44, 0.85, 2.18), color: 0xf1f5f9, y: 0.52 },
    { geo: new THREE.BoxGeometry(1.62, 1.75, 1.48), color: 0xe2e8f0, x: -0.18, y: 1.82 },
    // Red cross emblem on rooftop
    { geo: new THREE.BoxGeometry(0.84, 0.08, 0.24), color: 0xef4444, x: -0.18, y: 2.74 },
    { geo: new THREE.BoxGeometry(0.24, 0.08, 0.84), color: 0xef4444, x: -0.18, y: 2.74 },
    // Ambulance bay canopy
    { geo: new THREE.BoxGeometry(0.96, 0.14, 0.62), color: 0x38bdf8, x: 0.72, y: 0.64, z: 0.96 },
  ]);

  // 8. School (3x3 footprint)
  const school = bakeParts([
    { geo: new THREE.BoxGeometry(2.82, 0.10, 2.82), color: 0x64748b, y: 0.05 },
    { geo: new THREE.BoxGeometry(2.38, 0.72, 0.96), color: 0xd97706, y: 0.46, z: -0.58 },
    { geo: new THREE.BoxGeometry(0.74, 0.68, 1.24), color: 0xd97706, x: -0.82, y: 0.44, z: 0.46 },
    { geo: new THREE.BoxGeometry(0.74, 0.68, 1.24), color: 0xd97706, x: 0.82, y: 0.44, z: 0.46 },
    { geo: new THREE.BoxGeometry(2.46, 0.12, 1.04), color: 0x9a3412, y: 0.88, z: -0.58 },
    // Central bell / clock tower
    { geo: new THREE.BoxGeometry(0.48, 0.78, 0.48), color: 0xfef3c7, y: 1.32, z: -0.58 },
    { geo: new THREE.ConeGeometry(0.38, 0.44, 4), color: 0x7c2d12, y: 1.93, z: -0.58, ry: Math.PI / 4 },
  ]);

  // 9. City Park (1x1 footprint)
  const park = bakeParts([
    { geo: new THREE.BoxGeometry(0.94, 0.06, 0.94), color: 0x4f8c4a, y: 0.03 },
    // Central stone plaza & fountain basin
    { geo: new THREE.CylinderGeometry(0.22, 0.24, 0.08, 10), color: 0xcbd5e1, y: 0.08 },
    { geo: new THREE.CylinderGeometry(0.15, 0.15, 0.09, 10), color: 0x38bdf8, y: 0.085 },
    // Two stylized low-poly trees
    { geo: new THREE.CylinderGeometry(0.035, 0.045, 0.28, 6), color: 0x78350f, x: -0.27, y: 0.20, z: -0.24 },
    { geo: new THREE.ConeGeometry(0.18, 0.42, 7), color: 0x22c55e, x: -0.27, y: 0.48, z: -0.24 },
    { geo: new THREE.CylinderGeometry(0.035, 0.045, 0.24, 6), color: 0x78350f, x: 0.27, y: 0.18, z: 0.24 },
    { geo: new THREE.ConeGeometry(0.16, 0.36, 7), color: 0x16a34a, x: 0.27, y: 0.42, z: 0.24 },
    // Park bench
    { geo: new THREE.BoxGeometry(0.22, 0.06, 0.08), color: 0xb45309, x: -0.24, y: 0.09, z: 0.25 },
  ]);

  // 10. Emergency Fire Truck (oriented along +X)
  const fireTruck = bakeParts([
    { geo: new THREE.BoxGeometry(0.46, 0.14, 0.22), color: 0xdc2626, y: 0.11 },
    { geo: new THREE.BoxGeometry(0.15, 0.16, 0.20), color: 0xef4444, x: 0.16, y: 0.19 },
    { geo: new THREE.BoxGeometry(0.32, 0.05, 0.09), color: 0xe2e8f0, x: -0.06, y: 0.21 },
    { geo: new THREE.BoxGeometry(0.06, 0.05, 0.14), color: 0xfef08a, x: 0.16, y: 0.29 },
    { geo: new THREE.BoxGeometry(0.10, 0.07, 0.24), color: 0x0f172a, x: 0.14, y: 0.035 },
    { geo: new THREE.BoxGeometry(0.10, 0.07, 0.24), color: 0x0f172a, x: -0.14, y: 0.035 },
  ]);

  // 11. Low-poly Smoke / Fire puff
  const rawSmokePuff = new THREE.DodecahedronGeometry(0.26, 0);
  const smokePuff = rawSmokePuff.index ? rawSmokePuff.toNonIndexed() : rawSmokePuff;
  smokePuff.computeVertexNormals();

  // 12. Construction Scaffolding + Yellow Tower Crane (normalized 1x1x1 box footprint)
  const constructionRig = bakeParts([
    { geo: new THREE.BoxGeometry(0.05, 1.02, 0.05), color: 0xf97316, x: -0.43, y: 0.51, z: -0.43 },
    { geo: new THREE.BoxGeometry(0.05, 1.02, 0.05), color: 0xf97316, x: 0.43, y: 0.51, z: -0.43 },
    { geo: new THREE.BoxGeometry(0.05, 1.02, 0.05), color: 0xf97316, x: -0.43, y: 0.51, z: 0.43 },
    { geo: new THREE.BoxGeometry(0.05, 1.02, 0.05), color: 0xf97316, x: 0.43, y: 0.51, z: 0.43 },
    { geo: new THREE.BoxGeometry(0.90, 0.04, 0.04), color: 0xfb923c, x: 0, y: 0.52, z: 0.43 },
    { geo: new THREE.BoxGeometry(0.90, 0.04, 0.04), color: 0xfb923c, x: 0, y: 0.52, z: -0.43 },
    { geo: new THREE.BoxGeometry(0.04, 0.04, 0.90), color: 0xfb923c, x: 0.43, y: 0.52, z: 0 },
    { geo: new THREE.BoxGeometry(0.04, 0.04, 0.90), color: 0xfb923c, x: -0.43, y: 0.52, z: 0 },
    { geo: new THREE.BoxGeometry(0.09, 0.45, 0.09), color: 0xfacc15, x: 0.16, y: 1.22, z: 0.12 },
    { geo: new THREE.BoxGeometry(0.82, 0.07, 0.07), color: 0xfacc15, x: -0.04, y: 1.44, z: 0.12 },
    { geo: new THREE.BoxGeometry(0.16, 0.11, 0.11), color: 0x475569, x: 0.30, y: 1.42, z: 0.12 },
    { geo: new THREE.BoxGeometry(0.02, 0.24, 0.02), color: 0xe2e8f0, x: -0.34, y: 1.30, z: 0.12 },
  ]);

  const facilities: Record<FacilityType, THREE.BufferGeometry> = {
    coalPlant,
    windTurbine,
    waterPump,
    sewagePlant,
    fireStation,
    policeStation,
    hospital,
    school,
    park,
  };

  return {
    facilities,
    windRotor,
    fireTruck,
    smokePuff,
    constructionRig,
    dispose: () => {
      Object.values(facilities).forEach((g) => g.dispose());
      windRotor.dispose();
      fireTruck.dispose();
      smokePuff.dispose();
      constructionRig.dispose();
    },
  };
}

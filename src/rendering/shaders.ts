import * as THREE from 'three';
import { ProceduralTexturePack } from './proceduralTextures';

export interface BuildingShaderUniforms {
  uNightAmount: { value: number };
  uWindowColor: { value: THREE.Color };
  uMaskMap: { value: THREE.Texture };
  uSkyCubemap: { value: THREE.CubeTexture };
  uCityDataTex: { value: THREE.DataTexture | null };
  uOverlayMode: { value: number };
  uMapSize: { value: number };
}

export interface WaterShaderUniforms {
  uTime: { value: number };
  uNightAmount: { value: number };
  uNormalA: { value: THREE.Texture };
  uNormalB: { value: THREE.Texture };
}

/**
 * Single unified PBR material for R/C/I buildings across all 64 chunks and all 3 LODs.
 * Implements Spec 01 §1, §3 (Vertex Color AO), and §5:
 * - Mask map (R=Metallic, G=AO, B=WindowEmission, A=Smoothness)
 * - Fake glass reflection from single 128^2 cubemap + Fresnel (no realtime probe)
 * - Night window emission via 2nd UV channel (uv1) + per-instance seed + hasPower
 */
export function createUnifiedBuildingMaterial(
  textures: ProceduralTexturePack,
  cityDataTex: THREE.DataTexture | null = null,
): {
  material: THREE.MeshStandardMaterial;
  uniforms: BuildingShaderUniforms;
} {
  const uniforms: BuildingShaderUniforms = {
    uNightAmount: { value: 0.15 },
    uWindowColor: { value: new THREE.Color('#ffcf75') },
    uMaskMap: { value: textures.buildingMask },
    uSkyCubemap: { value: textures.skyCubemap },
    uCityDataTex: { value: cityDataTex },
    uOverlayMode: { value: 0 },
    uMapSize: { value: 128.0 },
  };

  const material = new THREE.MeshStandardMaterial({
    map: textures.buildingAlbedo,
    color: 0xffffff,
    vertexColors: true, // Baked AO in Vertex Color (Spec 01 §3)
    roughness: 0.68,
    metalness: 0.25,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNightAmount = uniforms.uNightAmount;
    shader.uniforms.uWindowColor = uniforms.uWindowColor;
    shader.uniforms.uMaskMap = uniforms.uMaskMap;
    shader.uniforms.uSkyCubemap = uniforms.uSkyCubemap;
    shader.uniforms.uCityDataTex = uniforms.uCityDataTex;
    shader.uniforms.uOverlayMode = uniforms.uOverlayMode;
    shader.uniforms.uMapSize = uniforms.uMapSize;

    shader.vertexShader =
      `
      attribute vec2 uv1;
      attribute float aInstanceSeed;
      attribute vec2 aInstanceState;
      varying vec2 vWindowUv;
      varying float vInstanceSeed;
      varying float vHasPower;
      varying float vOverlayState;
      varying vec3 vWorldPosCustom;
      varying vec3 vWorldNormalCustom;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vWindowUv = uv1;
      vInstanceSeed = aInstanceSeed;
      vHasPower = aInstanceState.x;
      vOverlayState = aInstanceState.y;

      mat4 instMat = mat4(1.0);
      #ifdef USE_INSTANCING
        instMat = instanceMatrix;
      #endif
      vec4 wpCustom = modelMatrix * instMat * vec4(transformed, 1.0);
      vWorldPosCustom = wpCustom.xyz;
      vWorldNormalCustom = normalize(mat3(modelMatrix) * mat3(instMat) * objectNormal);
      `,
    );

    shader.fragmentShader =
      `
      uniform float uNightAmount;
      uniform vec3 uWindowColor;
      uniform sampler2D uMaskMap;
      uniform samplerCube uSkyCubemap;
      uniform sampler2D uCityDataTex;
      uniform int uOverlayMode;
      uniform float uMapSize;
      varying vec2 vWindowUv;
      varying float vInstanceSeed;
      varying float vHasPower;
      varying float vOverlayState;
      varying vec3 vWorldPosCustom;
      varying vec3 vWorldNormalCustom;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      vec4 bMask = texture2D(uMaskMap, vMapUv);
      // Apply Mask AO (G) on top of baked Vertex Color AO
      diffuseColor.rgb *= mix(0.65, 1.0, bMask.g);

      // Spec 05 §4: 128x128 GPU Data Texture Overlay
      if (uOverlayMode > 0 && uOverlayMode != 6) {
        vec2 dataUv = clamp(vWorldPosCustom.xz / uMapSize, 0.0, 1.0);
        vec4 d = texture2D(uCityDataTex, dataUv);
        float gray = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
        if (uOverlayMode == 1) {
          // Power: blue-cyan if powered, red if blackout
          diffuseColor.rgb = (d.r > 0.5 || vHasPower > 0.5)
            ? vec3(0.2, 0.7, 1.0)
            : vec3(1.0, 0.25, 0.2);
        } else if (uOverlayMode == 2) {
          // Water: sky blue if watered, orange if dry
          diffuseColor.rgb = (d.r > 0.5)
            ? vec3(0.15, 0.68, 1.0)
            : vec3(0.98, 0.48, 0.12);
        } else if (uOverlayMode == 3) {
          // Pollution heatmap on polluted buildings, opaque light gray on clean ones
          diffuseColor.rgb = d.g > 0.14
            ? mix(vec3(mix(gray, 1.0, 0.6)), vec3(0.76, 0.36, 0.08), clamp(d.g * 1.15, 0.0, 0.85))
            : vec3(mix(gray, 1.0, 0.6));
        } else if (uOverlayMode == 5) {
          // Crime heatmap on buildings or light gray if safe
          diffuseColor.rgb = d.a > 0.18
            ? mix(vec3(mix(gray, 1.0, 0.6)), vec3(0.92, 0.18, 0.35), clamp(d.a * 1.15, 0.0, 0.85))
            : vec3(mix(gray, 1.0, 0.6));
        } else {
          // Opaque light gray for unrelated buildings (avoids alpha overdraw)
          diffuseColor.rgb = vec3(mix(gray, 1.0, 0.6));
        }
      }

      // Overlay highlight tint when selected/inspected
      if (vOverlayState > 0.5) {
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.98, 0.75, 0.25), 0.35);
      }
      `,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `
      #include <roughnessmap_fragment>
      vec4 bMaskRough = texture2D(uMaskMap, vMapUv);
      roughnessFactor = clamp(1.0 - bMaskRough.a * 0.55, 0.15, 0.92);
      `,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <metalnessmap_fragment>',
      `
      #include <metalnessmap_fragment>
      vec4 bMaskMetal = texture2D(uMaskMap, vMapUv);
      metalnessFactor = clamp(bMaskMetal.r * 0.85, 0.0, 0.85);
      `,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `
      #include <emissivemap_fragment>
      vec4 bMaskEmit = texture2D(uMaskMap, vMapUv);
      float windowMask = bMaskEmit.b;

      // Spec 01 §5: Night window hash using 2nd UV channel (vWindowUv) + instance seed
      float cell = floor(vWindowUv.x * 8.0) + floor(vWindowUv.y * 16.0) * 8.0;
      float randVal = fract(sin(cell * 12.9898 + vInstanceSeed * 78.233) * 43758.5453);
      float lit = step(randVal, uNightAmount * 0.62);
      float nightGate = smoothstep(0.18, 0.72, uNightAmount);
      vec3 cellTint = mix(uWindowColor, vec3(0.75, 0.90, 1.0), step(0.82, fract(randVal * 7.31)));
      vec3 winEmission = windowMask * lit * cellTint * vHasPower * nightGate * 0.92;

      // Spec 01 §5: Fake glass reflection via 128^2 cubemap + Fresnel
      vec3 Vw = normalize(cameraPosition - vWorldPosCustom);
      vec3 Nw = normalize(vWorldNormalCustom);
      float fresnel = pow(1.0 - max(dot(Nw, Vw), 0.0), 3.0);
      vec3 reflDir = reflect(-Vw, Nw);
      vec3 cubeCol = textureCube(uSkyCubemap, reflDir).rgb;
      float glassStrength = bMaskEmit.r * (1.0 - uNightAmount * 0.75);
      totalEmissiveRadiance += winEmission + cubeCol * fresnel * glassStrength * 0.42;
      `,
    );
  };

  material.customProgramCacheKey = () => 'metrocore-building-unified-v2';
  return { material, uniforms };
}

/**
 * Ground terrain material supporting Spec 05 §4 128x128 DataTexture overlay
 * (desaturates terrain cleanly into opaque light-gray when Data Overlays are active).
 */
export function createGroundOverlayMaterial(
  terrainMap: THREE.Texture,
  buildingUniforms: BuildingShaderUniforms,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    map: terrainMap,
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.02,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCityDataTex = buildingUniforms.uCityDataTex;
    shader.uniforms.uOverlayMode = buildingUniforms.uOverlayMode;
    shader.uniforms.uMapSize = buildingUniforms.uMapSize;

    shader.vertexShader =
      `
      varying vec3 vGroundWorldPos;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vGroundWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      `,
    );

    shader.fragmentShader =
      `
      uniform sampler2D uCityDataTex;
      uniform int uOverlayMode;
      uniform float uMapSize;
      varying vec3 vGroundWorldPos;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      if (uOverlayMode > 0 && uOverlayMode != 6) {
        float gray = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
        vec3 baseGray = vec3(mix(gray, 1.0, 0.58));
        vec4 d = texture2D(uCityDataTex, clamp(vGroundWorldPos.xz / uMapSize, 0.0, 1.0));
        if (uOverlayMode == 3 && d.g > 0.06) {
          // Pollution directly from G channel
          diffuseColor.rgb = mix(baseGray, vec3(0.72, 0.36, 0.08), clamp(d.g * 1.1, 0.0, 0.85));
        } else if (uOverlayMode == 5 && d.a > 0.08) {
          // Crime directly from A channel
          diffuseColor.rgb = mix(baseGray, vec3(0.86, 0.16, 0.36), clamp(d.a * 1.1, 0.0, 0.82));
        } else {
          diffuseColor.rgb = baseGray;
        }
      }
      `,
    );
  };

  material.customProgramCacheKey = () => 'metrocore-ground-overlay-v1';
  return material;
}

/**
 * Water shader per Spec 01 §5:
 * Two-layer opposite-scrolling normal maps + Fresnel sky sheen, no planar reflection.
 */
export function createDualLayerWaterMaterial(textures: ProceduralTexturePack): {
  material: THREE.MeshStandardMaterial;
  uniforms: WaterShaderUniforms;
} {
  const uniforms: WaterShaderUniforms = {
    uTime: { value: 0 },
    uNightAmount: { value: 0.15 },
    uNormalA: { value: textures.waterNormalA },
    uNormalB: { value: textures.waterNormalB },
  };

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#1c6b8c'),
    roughness: 0.14,
    metalness: 0.32,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uNightAmount = uniforms.uNightAmount;
    shader.uniforms.uNormalA = uniforms.uNormalA;
    shader.uniforms.uNormalB = uniforms.uNormalB;

    shader.vertexShader =
      `
      varying vec3 vWaterWorldPos;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      `,
    );

    shader.fragmentShader =
      `
      uniform float uTime;
      uniform float uNightAmount;
      uniform sampler2D uNormalA;
      uniform sampler2D uNormalB;
      varying vec3 vWaterWorldPos;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `
      #include <normal_fragment_maps>
      vec2 wUv = vWaterWorldPos.xz * 0.14;
      vec3 nA = texture2D(uNormalA, wUv + vec2(uTime * 0.035, uTime * 0.02)).xyz * 2.0 - 1.0;
      vec3 nB = texture2D(uNormalB, wUv * 1.35 + vec2(-uTime * 0.028, uTime * 0.024)).xyz * 2.0 - 1.0;
      vec3 ripple = normalize(vec3((nA.x + nB.x) * 0.38, (nA.y + nB.y) * 0.38, 1.0));
      normal = normalize(normal + vec3(ripple.x, 0.0, ripple.y) * 0.32);
      `,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      vec3 dayWater = vec3(0.09, 0.39, 0.54);
      vec3 nightWater = vec3(0.03, 0.11, 0.21);
      diffuseColor.rgb = mix(dayWater, nightWater, uNightAmount);
      `,
    );
  };

  material.customProgramCacheKey = () => 'metrocore-water-dual-normal-v1';
  return { material, uniforms };
}

export interface RoadTrafficUniforms {
  uTrafficScrollTime: { value: number };
  uFarTrafficMix: { value: number };
}

/**
 * Instanced plane material supporting per-instance UV sub-rectangles (`aUvRect: vec4(uOff, vOff, uScale, vScale)`).
 * Used for 1-draw-call Autotiled Roads (with optional far-zoom traffic flow shader) and Colorblind Zone Overlays.
 */
export function createAtlasTileMaterial(params: {
  map: THREE.Texture;
  transparent?: boolean;
  opacity?: number;
  roughness?: number;
  polygonOffset?: boolean;
  trafficUniforms?: RoadTrafficUniforms;
}): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    map: params.map,
    color: 0xffffff,
    transparent: params.transparent ?? false,
    opacity: params.opacity ?? 1,
    roughness: params.roughness ?? 0.88,
    metalness: 0.04,
    depthWrite: !(params.transparent ?? false),
    polygonOffset: params.polygonOffset ?? false,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  material.onBeforeCompile = (shader) => {
    if (params.trafficUniforms) {
      shader.uniforms.uTrafficScrollTime = params.trafficUniforms.uTrafficScrollTime;
      shader.uniforms.uFarTrafficMix = params.trafficUniforms.uFarTrafficMix;
    }

    shader.vertexShader =
      `
      attribute vec4 aUvRect;
      varying vec4 vUvRectCustom;
      varying vec2 vLocalTileUv;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      `
      #include <uv_vertex>
      vUvRectCustom = aUvRect;
      vLocalTileUv = uv;
      #ifdef USE_MAP
        vMapUv = uv * aUvRect.zw + aUvRect.xy;
      #endif
      `,
    );

    if (params.trafficUniforms) {
      shader.fragmentShader =
        `
        uniform float uTrafficScrollTime;
        uniform float uFarTrafficMix;
        varying vec2 vLocalTileUv;
        ` + shader.fragmentShader;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `
        #include <emissivemap_fragment>
        if (uFarTrafficMix > 0.01) {
          float laneA = smoothstep(0.085, 0.02, abs(vLocalTileUv.x - 0.34));
          float laneB = smoothstep(0.085, 0.02, abs(vLocalTileUv.x - 0.66));
          float dashA = step(0.66, fract(vLocalTileUv.y * 2.0 + uTrafficScrollTime));
          float dashB = step(0.66, fract(vLocalTileUv.y * 2.0 - uTrafficScrollTime));
          vec3 flowCol = laneA * dashA * vec3(1.0, 0.90, 0.50) + laneB * dashB * vec3(0.98, 0.44, 0.28);
          totalEmissiveRadiance += flowCol * uFarTrafficMix * 0.82;
        }
        `,
      );
    }
  };

  material.customProgramCacheKey = () =>
    `metrocore-atlas-tile-${params.transparent ? 'alpha' : 'opaque'}-${params.trafficUniforms ? 'traffic' : 'plain'}`;
  return material;
}


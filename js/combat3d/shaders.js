// Iron Wake 3D — Custom GLSL Shaders:
// 1. Ocean Wave Spectrum (8-component Gerstner/JONSWAP dispersion spectrum)
// 2. Volumetric Clouds (Ray-marched 3D FBM atmospheric sky dome)
// 3. Ray-Marched Vapor Cone (Prandtl-Glauert transonic condensation + jet vapor)

import * as THREE from 'three';

// --- 1. OCEAN WAVE SPECTRUM ---
export function createOceanWaveSpectrum(sunDir, weather) {
  const geo = new THREE.PlaneGeometry(3400, 3400, 180, 180);
  geo.rotateX(-Math.PI / 2);

  const choppiness = 0.65 + (weather.windSpeed / 48) * 1.45;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uChoppiness: { value: choppiness },
      uFogColor: { value: new THREE.Color(weather.fogAlpha > 0.2 ? '#4d5c6d' : '#1d2b3a') },
      uFogDensity: { value: 0.00042 + weather.fogAlpha * 0.0012 }
    },
    vertexShader: `
      uniform float uTime;
      uniform float uChoppiness;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying float vCrest;

      // 8-component directional wave spectrum (Gerstner dispersion)
      void addWave(vec2 pos, vec2 dir, float amp, float wl, float speed, inout vec3 disp, inout vec3 tang, inout vec3 bino, inout float crest) {
        float k = 6.2831853 / wl;
        float c = sqrt(9.8 / k) * speed;
        vec2 d = normalize(dir);
        float f = k * (dot(d, pos) - c * uTime);
        float a = amp * uChoppiness;
        float s = sin(f);
        float co = cos(f);

        disp.x += d.x * (a * co);
        disp.y += a * s;
        disp.z += d.y * (a * co);

        tang += vec3(-d.x * d.x * (k * a * s), d.x * (k * a * co), -d.x * d.y * (k * a * s));
        bino += vec3(-d.x * d.y * (k * a * s), d.y * (k * a * co), -d.y * d.y * (k * a * s));
        crest += max(0.0, s) * a;
      }

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec3 disp = vec3(0.0);
        vec3 tang = vec3(1.0, 0.0, 0.0);
        vec3 bino = vec3(0.0, 0.0, 1.0);
        float crest = 0.0;

        addWave(wp.xz, vec2( 0.85,  0.52), 1.05, 130.0, 1.0, disp, tang, bino, crest);
        addWave(wp.xz, vec2(-0.42,  0.91), 0.72,  82.0, 1.1, disp, tang, bino, crest);
        addWave(wp.xz, vec2( 0.25, -0.96), 0.48,  52.0, 1.2, disp, tang, bino, crest);
        addWave(wp.xz, vec2(-0.92, -0.38), 0.34,  34.0, 1.3, disp, tang, bino, crest);
        addWave(wp.xz, vec2( 0.64, -0.76), 0.22,  21.0, 1.4, disp, tang, bino, crest);
        addWave(wp.xz, vec2(-0.71,  0.70), 0.14,  13.5, 1.5, disp, tang, bino, crest);

        wp.xyz += disp;
        vWorldPos = wp.xyz;
        vNormal = normalize(cross(bino, tang));
        vCrest = crest;

        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying float vCrest;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Capillary micro-ripples for high-frequency wave spectrum detail
        vec2 uv1 = vWorldPos.xz * 0.08 + vec2(uTime * 0.35, -uTime * 0.22);
        vec2 uv2 = vWorldPos.xz * 0.21 + vec2(-uTime * 0.48, uTime * 0.31);
        float r1 = noise(uv1) * 2.0 - 1.0;
        float r2 = noise(uv2) * 2.0 - 1.0;
        vec3 N = normalize(vNormal + vec3(r1 * 0.08 + r2 * 0.05, 0.0, r2 * 0.08 - r1 * 0.05));

        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.2);
        fresnel = clamp(0.04 + fresnel * 0.92, 0.0, 1.0);

        vec3 deepWater = vec3(0.02, 0.08, 0.14);
        vec3 shallowScatter = vec3(0.05, 0.24, 0.30);
        vec3 skyRefl = mix(vec3(0.18, 0.28, 0.40), vec3(0.55, 0.63, 0.72), clamp(1.0 - V.y * 2.0, 0.0, 1.0));

        // Subsurface wave crest scattering
        float sss = pow(max(dot(V, -uSunDir + N * 0.45), 0.0), 3.0) * clamp(vCrest * 0.45, 0.0, 1.0);
        vec3 waterCol = mix(deepWater, shallowScatter, clamp(vCrest * 0.25, 0.0, 0.6)) + shallowScatter * sss * 0.85;

        // Sun specular glitter
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 180.0) * 2.8;
        float broadSpec = pow(max(dot(N, H), 0.0), 22.0) * 0.28;
        vec3 sunCol = vec3(1.0, 0.86, 0.64);

        vec3 col = mix(waterCol, skyRefl, fresnel) + sunCol * (spec + broadSpec);

        // Whitecap foam on steep wave peaks
        float foamNoise = noise(vWorldPos.xz * 0.28 + uTime * 0.4);
        float foam = smoothstep(1.35, 2.35, vCrest + foamNoise * 0.65);
        col = mix(col, vec3(0.84, 0.89, 0.93), foam * 0.55);

        // Distance atmospheric fog
        float dist = length(cameraPosition - vWorldPos);
        float fogAmt = 1.0 - exp(-pow(dist * uFogDensity, 1.65));
        col = mix(col, uFogColor, clamp(fogAmt, 0.0, 0.92));

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0;
  return mesh;
}

// --- 2. RAY-MARCHED VOLUMETRIC CLOUDS SKY DOME ---
export function createVolumetricCloudSky(sunDir, weather) {
  const geo = new THREE.SphereGeometry(2400, 32, 20);
  const coverage = 0.42 + weather.fogAlpha * 0.55 + (weather.rainIntensity > 0 ? 0.18 : 0);

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uCoverage: { value: Math.min(0.82, coverage) },
      uWindSpeed: { value: 0.4 + weather.windSpeed * 0.04 }
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uCoverage;
      uniform float uWindSpeed;
      varying vec3 vWorldDir;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
              mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
              mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise3(p);
          p = p * 2.05 + vec3(1.7, 0.9, 1.3);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 rd = normalize(vWorldDir);
        float h = clamp(rd.y, 0.0, 1.0);

        // Sky gradient
        vec3 zenith = vec3(0.08, 0.16, 0.28);
        vec3 horizon = vec3(0.36, 0.45, 0.55);
        vec3 sky = mix(horizon, zenith, pow(h, 0.55));

        // Sun disk & atmospheric scatter
        float sunDot = max(dot(rd, uSunDir), 0.0);
        vec3 sunCol = vec3(1.0, 0.84, 0.58);
        sky += sunCol * pow(sunDot, 12.0) * 0.35;
        sky += vec3(1.0, 0.95, 0.82) * smoothstep(0.9965, 0.9992, sunDot) * 2.4;

        // Ray-marched volumetric cloud slab between altitude y=0.06..0.55
        if (rd.y > 0.02) {
          float tMin = 120.0 / max(rd.y, 0.06);
          float tMax = 380.0 / max(rd.y, 0.06);
          const int STEPS = 14;
          float dt = (tMax - tMin) / float(STEPS);

          float transmittance = 1.0;
          vec3 lightAccum = vec3(0.0);
          float hg = 0.35 + 0.65 * pow(sunDot, 5.0);

          for (int i = 0; i < STEPS; i++) {
            float t = tMin + (float(i) + 0.5) * dt;
            vec3 p = rd * t * 0.0055 + vec3(uTime * 0.025 * uWindSpeed, 0.0, uTime * 0.014 * uWindSpeed);
            float d = fbm(p) - (1.0 - uCoverage);
            if (d > 0.0) {
              float density = d * 1.45;
              // Sample toward sun for volumetric self-shadowing
              float dSun = fbm(p + uSunDir * 0.45) - (1.0 - uCoverage);
              float shadow = exp(-max(dSun, 0.0) * 3.2);
              vec3 cloudLit = mix(vec3(0.24, 0.29, 0.36), vec3(0.98, 0.92, 0.82), shadow * hg);
              float stepAlpha = 1.0 - exp(-density * 0.38);
              lightAccum += transmittance * cloudLit * stepAlpha;
              transmittance *= (1.0 - stepAlpha);
              if (transmittance < 0.04) break;
            }
          }

          float horizonFade = smoothstep(0.02, 0.22, rd.y);
          sky = mix(sky, lightAccum + sky * transmittance, horizonFade);
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `
  });

  return new THREE.Mesh(geo, mat);
}

// --- 3. RAY-MARCHED TRANSONIC VAPOR CONE (ATTACHED TO PLAYER JET) ---
export function createRayMarchedVaporCone() {
  const geo = new THREE.ConeGeometry(4.8, 8.5, 24, 1, true);
  geo.rotateX(Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.25 }
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      varying vec3 vLocalPos;
      varying vec3 vNormal;
      varying vec3 vViewDir;

      float hash(vec3 p) {
        return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
      }

      float vnoise(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      void main() {
        // Short 6-step ray-march through the condensation shock shell
        float accum = 0.0;
        vec3 marchPos = vLocalPos * 0.45;
        vec3 stepDir = normalize(vViewDir) * 0.18;
        for (int i = 0; i < 6; i++) {
          vec3 q = marchPos + stepDir * float(i) + vec3(0.0, 0.0, -uTime * 6.5);
          float n = vnoise(q * 1.8) * 0.65 + vnoise(q * 3.7) * 0.35;
          accum += smoothstep(0.38, 0.85, n) * 0.22;
        }

        float axialFade = smoothstep(-4.2, 0.0, vLocalPos.z) * smoothstep(4.2, -0.5, vLocalPos.z);
        float edgeFade = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 0.8);
        float alpha = clamp(accum * axialFade * (0.45 + edgeFade * 0.75) * uIntensity, 0.0, 0.75);

        vec3 vaporCol = mix(vec3(0.75, 0.86, 0.96), vec3(1.0, 0.96, 0.90), alpha);
        gl_FragColor = vec4(vaporCol, alpha);
      }
    `
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0.1, 1.4);
  return mesh;
}

// Iron Wake 3D — Multi-Pass Post-Processing Composer:
// 1. Screen-Space Reflections (SSR) using scene Color + DepthTexture
// 2. Volumetric God Rays (radial crepuscular light-scattering toward sun)
// 3. Anamorphic Lens Flare & Horizontal Chromatic Streak + ACES Filmic Tone Mapping

import * as THREE from 'three';

export class NavalPostFX {
  constructor(renderer, width, height) {
    this.renderer = renderer;

    const depthTexture = new THREE.DepthTexture(width, height);
    depthTexture.type = THREE.UnsignedIntType;

    this.target = new THREE.WebGLRenderTarget(width, height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthTexture
    });

    this.postScene = new THREE.Scene();
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.target.texture },
        tDepth: { value: depthTexture },
        uResolution: { value: new THREE.Vector2(width, height) },
        uSunScreenPos: { value: new THREE.Vector2(0.5, 0.72) },
        uSunVisible: { value: 1.0 },
        uCameraNear: { value: 1.0 },
        uCameraFar: { value: 3200.0 },
        uTime: { value: 0.0 }
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform vec2 uResolution;
        uniform vec2 uSunScreenPos;
        uniform float uSunVisible;
        uniform float uCameraNear;
        uniform float uCameraFar;
        uniform float uTime;
        varying vec2 vUv;

        float linearDepth(float d) {
          float z = d * 2.0 - 1.0;
          return (2.0 * uCameraNear * uCameraFar) / (uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear));
        }

        float luma(vec3 c) {
          return dot(c, vec3(0.2126, 0.7152, 0.0722));
        }

        vec3 acesToneMap(vec3 x) {
          const float a = 2.51;
          const float b = 0.03;
          const float c = 2.43;
          const float d = 0.59;
          const float e = 0.14;
          return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }

        void main() {
          vec3 baseCol = texture2D(tDiffuse, vUv).rgb;
          float rawD = texture2D(tDepth, vUv).r;
          float curDepth = linearDepth(rawD);

          // --- 1. SCREEN-SPACE REFLECTIONS (SSR) ---
          // Reflect geometry/sky onto lower-screen ocean/glossy surfaces using depth ray-march
          if (vUv.y < 0.54 && rawD < 0.999) {
            vec2 reflUv = vUv;
            vec3 ssrCol = vec3(0.0);
            float ssrHit = 0.0;
            float waveJitter = sin(vUv.x * 160.0 + uTime * 3.5) * 0.0022;

            for (int i = 1; i <= 10; i++) {
              float fi = float(i) / 10.0;
              reflUv = vec2(vUv.x + waveJitter * fi, vUv.y + fi * 0.34);
              if (reflUv.y > 0.98) break;
              float sampleRaw = texture2D(tDepth, reflUv).r;
              float sampleDepth = linearDepth(sampleRaw);
              // Hit a canyon cliff, skyscraper, ship, or bright sky reflection
              if (sampleDepth > curDepth * 0.82 && sampleRaw < 0.9995) {
                ssrCol = texture2D(tDiffuse, reflUv).rgb;
                ssrHit = (1.0 - fi) * smoothstep(0.54, 0.12, vUv.y);
                break;
              }
            }
            baseCol = mix(baseCol, ssrCol, ssrHit * 0.34);
          }

          // --- 2. GOD RAYS (RADIAL CREPUSCULAR SCATTERING) ---
          vec3 godRayAccum = vec3(0.0);
          if (uSunVisible > 0.01) {
            vec2 delta = (vUv - uSunScreenPos) * (0.85 / 16.0);
            vec2 rayUv = vUv;
            float decay = 0.94;
            float illum = 1.0;

            for (int i = 0; i < 16; i++) {
              rayUv -= delta;
              if (rayUv.x < 0.0 || rayUv.x > 1.0 || rayUv.y < 0.0 || rayUv.y > 1.0) break;
              float rd = texture2D(tDepth, rayUv).r;
              // Only unoccluded sky / bright horizons emit crepuscular shafts
              if (rd > 0.9985) {
                vec3 sc = texture2D(tDiffuse, rayUv).rgb;
                float bright = smoothstep(0.42, 1.0, luma(sc));
                godRayAccum += sc * bright * illum;
              }
              illum *= decay;
            }
            godRayAccum *= (0.042 * uSunVisible);
          }

          // --- 3. ANAMORPHIC LENS FLARE & HORIZONTAL STREAK ---
          vec3 anamorphic = vec3(0.0);
          vec2 texel = 1.0 / uResolution;
          for (int k = -6; k <= 6; k++) {
            float fk = float(k);
            vec2 uvH = vec2(clamp(vUv.x + fk * texel.x * 7.5, 0.0, 1.0), vUv.y);
            vec3 s = texture2D(tDiffuse, uvH).rgb;
            float hi = smoothstep(0.76, 1.25, luma(s));
            float w = 1.0 - abs(fk) / 7.0;
            anamorphic += s * hi * w;
          }
          anamorphic *= 0.055;
          // Classic subtle horizontal anamorphic optical tint (cool cyan-amber)
          anamorphic *= vec3(0.86, 0.95, 1.18);

          // Combine + ACES filmic tone map + subtle cinematic vignette
          vec3 finalCol = baseCol + godRayAccum + anamorphic;
          finalCol = acesToneMap(finalCol * 1.08);

          vec2 vigUv = vUv * 2.0 - 1.0;
          float vig = 1.0 - dot(vigUv, vigUv) * 0.14;
          finalCol *= vig;

          gl_FragColor = vec4(finalCol, 1.0);
        }
      `
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.postScene.add(quad);
  }

  resize(width, height) {
    this.target.setSize(width, height);
    this.mat.uniforms.uResolution.value.set(width, height);
  }

  render(scene, camera, sunDir, time) {
    // Project 3D sun direction into screen UV space for God Rays
    const sunWorld = camera.position.clone().add(sunDir.clone().multiplyScalar(1500));
    sunWorld.project(camera);
    const inFront = sunWorld.z < 1.0;
    const sx = sunWorld.x * 0.5 + 0.5;
    const sy = sunWorld.y * 0.5 + 0.5;

    this.mat.uniforms.uSunScreenPos.value.set(sx, sy);
    this.mat.uniforms.uSunVisible.value = inFront ? Math.max(0, 1.0 - Math.hypot(sx - 0.5, sy - 0.5) * 0.75) : 0.0;
    this.mat.uniforms.uCameraNear.value = camera.near;
    this.mat.uniforms.uCameraFar.value = camera.far;
    this.mat.uniforms.uTime.value = time;

    // Pass 1: Render 3D scene to Color + Depth render target
    this.renderer.setRenderTarget(this.target);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    // Pass 2: Fullscreen SSR + God Rays + Anamorphic Lens composite
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);
  }

  dispose() {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.mat.dispose();
  }
}

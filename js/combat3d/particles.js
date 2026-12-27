// Iron Wake 3D — GPU-Pooled Particle Simulation (Smoke, Fire, Flares, Contrails, Splashes)

import * as THREE from 'three';

export class ParticleSystem3D {
  constructor(scene, maxCount = 1600) {
    this.maxCount = maxCount;
    this.cursor = 0;

    this.positions = new Float32Array(maxCount * 3);
    this.velocities = new Float32Array(maxCount * 3);
    this.colors = new Float32Array(maxCount * 3);
    this.sizes = new Float32Array(maxCount);
    this.ages = new Float32Array(maxCount);
    this.lifetimes = new Float32Array(maxCount);
    this.drags = new Float32Array(maxCount);

    for (let i = 0; i < maxCount; i++) {
      this.ages[i] = 999;
      this.lifetimes[i] = 1;
      this.sizes[i] = 0;
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(maxCount), 1));

    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * (340.0 / max(-mvPos.z, 1.0)), 1.0, 96.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.005) discard;
          vec2 c = gl_PointCoord - vec2(0.5);
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float soft = pow(1.0 - d, 1.7);
          gl_FragColor = vec4(vColor, soft * vAlpha);
        }
      `
    });

    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, r, g, b, size, life, drag = 0.96) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxCount;

    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;

    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;

    this.colors[i3] = r;
    this.colors[i3 + 1] = g;
    this.colors[i3 + 2] = b;

    this.sizes[i] = size;
    this.ages[i] = 0;
    this.lifetimes[i] = life;
    this.drags[i] = drag;
  }

  spawnExplosion(x, y, z, scale = 1.0) {
    const count = Math.min(48, Math.round(22 * scale));
    for (let k = 0; k < count; k++) {
      const th = Math.random() * Math.PI * 2;
      const ph = (Math.random() - 0.35) * Math.PI;
      const spd = (14 + Math.random() * 44) * scale;
      const isCore = k < count * 0.45;
      this.emit(
        x + (Math.random() - 0.5) * 4 * scale,
        y + (Math.random() - 0.5) * 4 * scale,
        z + (Math.random() - 0.5) * 4 * scale,
        Math.cos(th) * Math.cos(ph) * spd,
        Math.sin(ph) * spd + 8 * scale,
        Math.sin(th) * Math.cos(ph) * spd,
        isCore ? 1.0 : 0.95,
        isCore ? 0.72 : 0.34,
        isCore ? 0.25 : 0.12,
        (isCore ? 8 : 13) * scale,
        0.45 + Math.random() * 0.65,
        0.92
      );
    }
  }

  spawnFlares(x, y, z, baseVx, baseVy, baseVz) {
    for (let k = 0; k < 14; k++) {
      const side = k % 2 === 0 ? 1 : -1;
      this.emit(
        x, y, z,
        baseVx * 0.35 + side * (16 + Math.random() * 18),
        baseVy * 0.2 - 10 - Math.random() * 12,
        baseVz * 0.35 + (Math.random() - 0.5) * 16,
        1.0, 0.92, 0.65,
        6.5,
        1.4 + Math.random() * 0.6,
        0.97
      );
    }
  }

  update(dt) {
    const alphaAttr = this.geo.attributes.aAlpha.array;
    for (let i = 0; i < this.maxCount; i++) {
      if (this.ages[i] >= this.lifetimes[i]) {
        alphaAttr[i] = 0;
        continue;
      }
      this.ages[i] += dt;
      const t = this.ages[i] / this.lifetimes[i];
      if (t >= 1) {
        alphaAttr[i] = 0;
        continue;
      }

      const i3 = i * 3;
      const d = Math.pow(this.drags[i], dt * 60);
      this.velocities[i3] *= d;
      this.velocities[i3 + 1] *= d;
      this.velocities[i3 + 2] *= d;

      this.positions[i3] += this.velocities[i3] * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += this.velocities[i3 + 2] * dt;

      alphaAttr[i] = (1.0 - t) * (1.0 - t * 0.5);
    }

    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

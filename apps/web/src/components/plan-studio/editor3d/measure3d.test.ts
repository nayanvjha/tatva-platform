import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { measuredMm, measureWords } from './measure3d';

describe('AHS-P05.5 3D measure', () => {
  it('two points 1,000 mm apart on the faces of a fixture box measure 1,000', () => {
    // A 1 m box (scene metres), turned and moved off the origin so the answer is not axis luck.
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 0.75, 0.6), new THREE.MeshBasicMaterial());
    box.position.set(2.3, 0.375, -1.1);
    box.rotation.y = Math.PI / 6;
    box.updateMatrixWorld(true);
    const along = new THREE.Vector3(Math.cos(Math.PI / 6), 0, -Math.sin(Math.PI / 6));
    const ray = new THREE.Raycaster();
    const hit = (dir: THREE.Vector3) => {
      ray.set(box.position.clone().addScaledVector(dir, -5), dir);
      return ray.intersectObject(box, false)[0]!.point;
    };
    const a = hit(along.clone());
    const b = hit(along.clone().negate());
    expect(measuredMm(a, b)).toBe(1000);
  });

  it('rounds to whole millimetres and says it was measured in 3D, in the person units', () => {
    expect(measuredMm({ x: 0, y: 0, z: 0 }, { x: 0.3, y: 0.4, z: 0 })).toBe(500);
    expect(measuredMm({ x: 0, y: 0, z: 0 }, { x: 1.2344, y: 0, z: 0 })).toBe(1234);
    expect(measureWords(1000, 'metric')).toBe('1,000 mm, measured in 3D');
    expect(measureWords(1000, 'imperial')).toBe('3 ft 3 in, measured in 3D');
  });
});

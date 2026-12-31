import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { fallback, modelUrl, reach, reloadReach } from './figure';

describe('figure', () => {
  it('plays something close when an animation is missing', () => {
    expect(fallback('aimWalkE')).toBe('walkE');
    expect(fallback('crouchFall')).toBe('crouch');
    expect(fallback('jump')).toBe('stand');
  });

  it('takes the left hand to the magazine, the belt and back in a reload', () => {
    expect(reloadReach(0)).toEqual({ magazine: 0, belt: 0 });
    expect(reloadReach(0.17)).toEqual({ magazine: 1, belt: 0 });
    expect(reloadReach(0.4)).toEqual({ magazine: 1, belt: 1 });
    expect(reloadReach(0.65)).toEqual({ magazine: 1, belt: 0 });
    expect(reloadReach(1)).toEqual({ magazine: 0, belt: 0 });
  });

  it('names model files as the icons are named', () => {
    expect(modelUrl('agent', 'KAY/O')).toBe('/api/geometry/agent-kayo.glb');
    expect(modelUrl('gun', 'Tour de Force')).toBe('/api/geometry/gun-tour-de-force.glb');
    expect(modelUrl('gun', 'Vandal', true)).toBe('/geometry/gun-vandal.glb');
  });

  it('bends an arm to a point, keeping its lengths and the turn of the hand', () => {
    const [body, shoulder, elbow, hand] = Array.from({ length: 4 }, () => new THREE.Object3D());
    body.add(shoulder.add(elbow.add(hand)));
    body.rotation.set(0.3, 1, -0.4);
    shoulder.rotation.set(0.2, 0, 0.5);
    elbow.position.set(30, 0, 0);
    elbow.rotation.set(0, 0.9, 0);
    hand.position.set(25, 0, 0);
    body.updateMatrixWorld(true);
    const place = (bone: THREE.Object3D) => bone.getWorldPosition(new THREE.Vector3());
    const turned = hand.getWorldQuaternion(new THREE.Quaternion());
    const to = place(hand).add(new THREE.Vector3(-8, 5, 6));
    reach(shoulder, elbow, hand, to);
    expect(place(hand).distanceTo(to)).toBeLessThan(0.01);
    expect(place(elbow).distanceTo(place(shoulder))).toBeCloseTo(30);
    expect(hand.getWorldQuaternion(new THREE.Quaternion()).angleTo(turned)).toBeLessThan(0.001);
    // Too far away: the arm goes nearly straight and stops.
    reach(shoulder, elbow, hand, new THREE.Vector3(0, 500, 0));
    expect(place(hand).distanceTo(place(shoulder))).toBeCloseTo(54.9);
  });
});

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { viewDirection } from '@roost/match/coords';
import { createTarget, faceYaw, FLOOR_DROP, HEAD, middleJoint } from './target';

const figure = () => createTarget(new THREE.MeshBasicMaterial());

describe('standard target', () => {
  const size = () => new THREE.Box3().setFromObject(figure(), true);

  it('stands on the floor and reaches the top of the head', () => {
    const box = size();
    expect(box.min.y).toBeCloseTo(-FLOOR_DROP, 0);
    expect(box.max.y).toBeCloseTo(HEAD.centre[1] + HEAD.radius, 0);
  });

  it('keeps its feet on the floor and lowers its head when crouched', () => {
    // A crouched player's recorded position is 80 above the floor, 20 lower than standing.
    const box = new THREE.Box3().setFromObject(createTarget(new THREE.MeshBasicMaterial(), true), true);
    expect(box.min.y).toBeCloseTo(-80, 0);
    expect(box.max.y).toBeCloseTo(HEAD.centre[1] - 18 + HEAD.radius, 0);
  });

  it('is about as wide as a player holding a gun', () => {
    const box = size();
    expect(box.max.z - box.min.z).toBeGreaterThan(45);
    expect(box.max.z - box.min.z).toBeLessThan(75);
    expect(box.max.x).toBeGreaterThan(50); // hands out in front
  });

  it('bends a limb without stretching it', () => {
    const from = new THREE.Vector3(0, 0, 0);
    const to = new THREE.Vector3(30, 0, 0);
    const elbow = middleJoint(from, to, 35, 27, new THREE.Vector3(0, -1, 0));
    expect(elbow.distanceTo(from)).toBeCloseTo(35);
    expect(elbow.distanceTo(to)).toBeCloseTo(27);
    expect(elbow.y).toBeLessThan(0);
  });

  it.each([0, 90, -135])('points its front along the view direction at yaw %i', yaw => {
    const turned = figure();
    faceYaw(turned, yaw);
    const front = new THREE.Vector3(1, 0, 0).applyEuler(turned.rotation);
    const expected = viewDirection(yaw, 0); // already in scene axes
    expect(front.x).toBeCloseTo(expected.x);
    expect(front.y).toBeCloseTo(expected.y);
    expect(front.z).toBeCloseTo(expected.z);
  });
});

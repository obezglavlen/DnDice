import { Matrix4, Quaternion, Vector3 } from 'three';
import type { DiceModel } from './models';

// Orthographic camera: every die has the same screen-facing target normal.
export const CAMERA_DIRECTION = new Vector3(0, 10, 8).normalize();
export const CAMERA_UP = new Vector3(0, 1, 0).addScaledVector(CAMERA_DIRECTION, -CAMERA_DIRECTION.y).normalize();

export function finalOrientation(model: DiceModel, value: number): Quaternion {
  const face = model.faces.find(candidate => candidate.value === value);
  if (!face) throw new RangeError(`No numbered face ${value} on d${model.sides}`);
  const local = new Matrix4().makeBasis(face.up.clone().cross(face.normal).normalize(), face.up, face.normal);
  const screen = new Matrix4().makeBasis(CAMERA_UP.clone().cross(CAMERA_DIRECTION).normalize(), CAMERA_UP, CAMERA_DIRECTION);
  return new Quaternion().setFromRotationMatrix(screen.multiply(local.invert())).normalize();
}

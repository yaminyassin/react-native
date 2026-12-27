/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 * @format
 */

/**
 * Conversions between the two ways to describe the orientation of a pen. They
 * give the results of the algorithms in the specification.
 * See https://www.w3.org/TR/pointerevents3/#converting-between-tiltx-tilty-and-altitudeangle-azimuthangle.
 */

const {PI} = Math;

export const PERPENDICULAR: number = PI / 2;

export function getTiltFromAngles(
  altitudeAngle: number,
  azimuthAngle: number,
): {tiltX: number, tiltY: number} {
  const tangent = Math.tan(altitudeAngle);
  const getTilt = (direction: number) =>
    // The tangent is 0, and the result 90 degrees, when the pen lies on the
    // surface.
    Math.abs(direction) < 1e-6
      ? 0
      : Math.round((Math.atan(direction / tangent) * 180) / PI) + 0;
  return {
    tiltX: getTilt(Math.cos(azimuthAngle)),
    tiltY: getTilt(Math.sin(azimuthAngle)),
  };
}

export function getAnglesFromTilt(
  tiltX: number,
  tiltY: number,
): {altitudeAngle: number, azimuthAngle: number} {
  const isFlat = Math.abs(tiltX) === 90 || Math.abs(tiltY) === 90;
  const x = Math.tan((tiltX * PI) / 180);
  const y = Math.tan((tiltY * PI) / 180);
  // A pen that lies on the surface has a direction only when one tilt is 0.
  const azimuthAngle =
    isFlat && tiltX !== 0 && tiltY !== 0 ? 0 : Math.atan2(y, x);
  return {
    altitudeAngle: PERPENDICULAR - Math.atan(Math.hypot(x, y)),
    azimuthAngle: azimuthAngle < 0 ? azimuthAngle + 2 * PI : azimuthAngle,
  };
}

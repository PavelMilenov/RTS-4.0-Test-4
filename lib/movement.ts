export const SPEED_PIXEL_SCALE = 0.01;

export const speedScaleOptions = [0.05, 0.1, 0.2, 0.25];

export function kphToPixelsPerSecond(kph: number, multiplier = 1) {
  return Math.max(0.01, Number(kph || 0) * SPEED_PIXEL_SCALE * multiplier);
}

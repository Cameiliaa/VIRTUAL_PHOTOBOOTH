import { describe, expect, it } from 'vitest';
import { getCaptureDeadline, getCountdownSeconds, getCoverCrop, ROOM_CAPTURE_INTERVAL_MS } from './captureTiming';

describe('camera capture alignment', () => {
  it('crops to the frame-slot aspect ratio', () => {
    const crop = getCoverCrop(1280, 720, 504 / 312);

    expect(crop.y).toBe(0);
    expect(crop.x).toBeCloseTo((1280 - 720 * (504 / 312)) / 2, 3);
    expect(crop.width / crop.height).toBeCloseTo(504 / 312, 3);
  });

  it('centers the crop for a wider frame slot', () => {
    const crop = getCoverCrop(1280, 720, 2);

    expect(crop.x).toBe(0);
    expect(crop.width).toBe(1280);
    expect(crop.height).toBe(640);
    expect(crop.y).toBe(40);
  });
});

describe('synchronized room capture schedule', () => {
  it('uses one fixed interval for each photo in the room', () => {
    const startAt = 50_000;

    expect(getCaptureDeadline(startAt, 0)).toBe(startAt);
    expect(getCaptureDeadline(startAt, 1)).toBe(startAt + ROOM_CAPTURE_INTERVAL_MS);
    expect(getCaptureDeadline(startAt, 3)).toBe(startAt + 3 * ROOM_CAPTURE_INTERVAL_MS);
  });

  it('derives each countdown from the shared capture deadline', () => {
    const captureAt = 10_000;

    expect(getCountdownSeconds(captureAt, 7_000)).toBe(3);
    expect(getCountdownSeconds(captureAt, 9_001)).toBe(1);
    expect(getCountdownSeconds(captureAt, captureAt)).toBe(0);
    expect(getCountdownSeconds(captureAt, captureAt + 100)).toBe(0);
  });
});

export const CAPTURE_COUNTDOWN_DURATION_MS = 3000;
export const ROOM_CAPTURE_INTERVAL_MS = 5000;

export interface CropRectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function getCoverCrop(sourceWidth: number, sourceHeight: number, targetAspectRatio: number): CropRectangle {
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    throw new Error('Camera dimensions must be positive.');
  }

  const sourceAspectRatio = sourceWidth / sourceHeight;
  const aspectRatio = Number.isFinite(targetAspectRatio) && targetAspectRatio > 0
    ? targetAspectRatio
    : sourceAspectRatio;
  const width = sourceAspectRatio > aspectRatio ? sourceHeight * aspectRatio : sourceWidth;
  const height = sourceAspectRatio > aspectRatio ? sourceHeight : sourceWidth / aspectRatio;

  return {
    x: (sourceWidth - width) / 2,
    y: (sourceHeight - height) / 2,
    width,
    height,
  };
}

export function getCaptureDeadline(startAt: number, slotIndex: number, firstSlotIndex = 0): number {
  return startAt + (slotIndex - firstSlotIndex) * ROOM_CAPTURE_INTERVAL_MS;
}

export function getCountdownSeconds(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

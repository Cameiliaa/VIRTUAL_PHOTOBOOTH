import type { Template } from '@/types';
import { loadEditorImage } from '@/data/editorAssets';

/**
 * Foto sudah diproses saat jepret di CameraView (Hapus BG = PNG transparan,
 * Cream/Dark = latar berwarna). Jadi di sini TIDAK ada segmentasi lagi.
 */

export function buildRoomEditorPhotoGroups(
  template: Template,
  participants: string[],
  capturedPhotos: Record<string, string[]>,
): string[][] {
  return Array.from({ length: template.slots.length }, (_, slotIndex) =>
    participants
      .filter((id) => typeof id === 'string' && id.trim().length > 0)
      .map((id) => capturedPhotos[id]?.[slotIndex])
      .filter((photo): photo is string => typeof photo === 'string' && photo.trim().length > 0),
  );
}

/** Gambar gabungan berframe (untuk pratinjau/unduh langsung, bukan untuk PhotoEditor). */
export async function buildFinalRoomLayout(
  template: Template,
  participants: string[],
  capturedPhotos: Record<string, string[]>,
) {
  const photoGroups = buildRoomEditorPhotoGroups(template, participants, capturedPhotos);
  if (!photoGroups.some((group) => group.length > 0)) {
    throw new Error('Tidak ada foto peserta yang siap dijadikan layout akhir.');
  }

  const [frame, ...images] = await Promise.all([
    loadEditorImage(template.frameImageUrl),
    ...photoGroups.map((group) => Promise.all(group.map(loadEditorImage))),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = template.width;
  canvas.height = template.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia untuk membuat layout akhir.');

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);

  images.forEach((group, slotIndex) => {
    const slot = template.slots[slotIndex];
    if (!slot || group.length === 0) return;

    const participantWidth = slot.width / group.length;
    group.forEach((image, participantIndex) => {
      // Fit each whole image into the participant's section without cropping.
      const scale = Math.min(participantWidth / image.naturalWidth, slot.height / image.naturalHeight);
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      const sectionX = slot.x + participantWidth * participantIndex;
      ctx.drawImage(image, sectionX + (participantWidth - width) / 2, slot.y + (slot.height - height) / 2, width, height);
    });
  });

  return canvas.toDataURL('image/png');
}
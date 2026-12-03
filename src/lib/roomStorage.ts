import { getSupabaseClient } from '@/lib/supabase';

const BUCKET = 'room-photos';
const LIST_PAGE_SIZE = 100;

async function listAllFiles(path: string): Promise<Array<{ name: string; path: string }>> {
  const files: Array<{ name: string; path: string }> = [];
  let offset = 0;

  while (true) {
    const { data, error } = await getSupabaseClient().storage.from(BUCKET).list(path, {
      limit: LIST_PAGE_SIZE,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) {
      throw new Error(`Failed to list room photo files at "${path}": ${error.message}`);
    }

    const entries = data || [];
    for (const entry of entries) {
      const entryPath = path ? `${path}/${entry.name}` : entry.name;
      if (entry.id) {
        files.push({ name: entry.name, path: entryPath });
      } else {
        files.push(...await listAllFiles(entryPath));
      }
    }

    if (entries.length < LIST_PAGE_SIZE) break;
    offset += entries.length;
  }

  return files;
}

async function removeOldSlotFiles(folder: string, slot: number, newPath: string) {
  try {
    const files = await listAllFiles(folder);
    const oldPaths = files
      .filter((file) => file.name.startsWith(`${slot}-`) && file.path !== newPath)
      .map((file) => file.path);
    if (oldPaths.length === 0) return;

    const { error } = await getSupabaseClient().storage.from(BUCKET).remove(oldPaths);
    if (error) {
      console.warn(`Failed to remove replaced room photo for slot ${slot}:`, error);
    }
  } catch (error) {
    console.warn(`Failed to list replaced room photo for slot ${slot}:`, error);
  }
}

export async function uploadParticipantPhotos(
  roomId: string,
  userId: string,
  photos: string[],
): Promise<string[]> {
  return Promise.all(photos.map(async (dataUrl, slot) => {
    try {
      const response = await fetch(dataUrl);
      if (!response.ok) throw new Error(`Could not read photo data (HTTP ${response.status}).`);

      const blob = await response.blob();
      const mimeType = blob.type.toLowerCase();
      const extension = mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : null;
      if (!extension) {
        throw new Error(`Unsupported photo type "${mimeType || 'unknown'}"; expected PNG or JPEG.`);
      }

      const folder = `${roomId}/${userId}`;
      const path = `${folder}/${slot}-${Date.now()}.${extension}`;
      const { error } = await getSupabaseClient().storage.from(BUCKET).upload(path, blob, {
        contentType: mimeType,
        cacheControl: '3600',
        upsert: false,
      });
      if (error) throw new Error(error.message);

      const { data } = getSupabaseClient().storage.from(BUCKET).getPublicUrl(path);
      await removeOldSlotFiles(folder, slot, path);
      return data.publicUrl;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to upload photo for slot ${slot + 1}: ${detail}`);
    }
  }));
}

export async function uploadRoomFinalLayout(roomId: string, dataUrl: string): Promise<string> {
  try {
    const response = await fetch(dataUrl);
    if (!response.ok) throw new Error(`Could not read final layout data (HTTP ${response.status}).`);

    const blob = await response.blob();
    const mimeType = blob.type.toLowerCase();
    const extension = mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : null;
    if (!extension) {
      throw new Error(`Unsupported final layout type "${mimeType || 'unknown'}"; expected PNG or JPEG.`);
    }

    const path = `${roomId}/final/final-${Date.now()}.${extension}`;
    const { error } = await getSupabaseClient().storage.from(BUCKET).upload(path, blob, {
      contentType: mimeType,
      cacheControl: '3600',
      upsert: false,
    });
    if (error) throw new Error(error.message);

    const { data } = getSupabaseClient().storage.from(BUCKET).getPublicUrl(path);
    return data.publicUrl;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to upload final room layout: ${detail}`);
  }
}

export async function clearRoomStorage(roomId: string): Promise<void> {
  const files = await listAllFiles(roomId);
  const paths = files.map((file) => file.path);

  for (let index = 0; index < paths.length; index += 100) {
    const { error } = await getSupabaseClient().storage.from(BUCKET).remove(paths.slice(index, index + 100));
    if (error) {
      throw new Error(`Failed to clear room photo storage for "${roomId}": ${error.message}`);
    }
  }
}

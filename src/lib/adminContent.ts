import { EDITOR_STICKERS, PHOTO_EFFECTS } from '@/data/editorAssets';
import { TEMPLATES as DEFAULT_TEMPLATES } from '@/data/templates';
import { getSupabaseClient } from '@/lib/supabase';
import type { PhotoFilter, Slot, Sticker, Template } from '@/types';

const STICKER_TABLE = 'stickers';
const FILTER_TABLE = 'photo_filters';
const TEMPLATE_TABLE = 'templates';
const STICKER_BUCKET = 'stickers';
const FRAME_BUCKET = 'frames';
const NUMBER = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const PERCENTAGE_FUNCTIONS = 'brightness|contrast|saturate|sepia|grayscale|invert|opacity';
const FILTER_FUNCTION_PATTERN = `(?:(?:${PERCENTAGE_FUNCTIONS})\\(\\s*${NUMBER}%?\\s*\\)|hue-rotate\\(\\s*${NUMBER}(?:deg|rad|turn|grad)?\\s*\\)|blur\\(\\s*${NUMBER}(?:px)?\\s*\\))`;
const FILTER_EXPRESSION = new RegExp(
  `^(?:none|${FILTER_FUNCTION_PATTERN}(?:\\s+${FILTER_FUNCTION_PATTERN})*)$`,
  'i',
);

type StickerRow = {
  id: string;
  name: string;
  url: string | null;
  storage_path: string | null;
};

export type AdminSticker = Sticker & {
  storage_path: string;
  sort_order: number;
};

export type AdminTemplate = Template & {
  framePath: string;
  sortOrder: number;
  active: boolean;
};

type PhotoFilterRow = {
  id: string;
  name: string;
  filter: string;
};

type TemplateRow = {
  id: unknown;
  name: unknown;
  width: unknown;
  height: unknown;
  frame_url: unknown;
  frame_path: unknown;
  slots: unknown;
};

function mapTemplateRow(row: TemplateRow): { template: Template | null; reason?: string } {
  if (typeof row.id !== 'string' || !row.id.trim()) return { template: null, reason: 'id tidak valid' };
  if (typeof row.name !== 'string' || !row.name.trim()) return { template: null, reason: 'name tidak valid' };
  if (typeof row.width !== 'number' || !Number.isFinite(row.width) || row.width <= 0) {
    return { template: null, reason: 'width harus bilangan terhingga > 0' };
  }
  if (typeof row.height !== 'number' || !Number.isFinite(row.height) || row.height <= 0) {
    return { template: null, reason: 'height harus bilangan terhingga > 0' };
  }
  if (!Array.isArray(row.slots) || row.slots.length === 0) {
    return { template: null, reason: 'slots harus berupa array yang tidak kosong' };
  }

  const slots: Slot[] = [];
  for (const [index, slotValue] of row.slots.entries()) {
    if (!slotValue || typeof slotValue !== 'object') {
      return { template: null, reason: `slot ${index} bukan objek` };
    }
    const slot = slotValue as Record<string, unknown>;
    const { x, y, width, height } = slot;
    if ([x, y, width, height].some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
      return { template: null, reason: `slot ${index} memiliki koordinat yang tidak valid` };
    }
    if ((width as number) <= 0 || (height as number) <= 0) {
      return { template: null, reason: `slot ${index} memiliki lebar/tinggi <= 0` };
    }
    if ((x as number) < 0 || (y as number) < 0
      || (x as number) + (width as number) > row.width
      || (y as number) + (height as number) > row.height) {
      return { template: null, reason: `slot ${index} berada di luar ukuran frame` };
    }
    slots.push({ x: x as number, y: y as number, width: width as number, height: height as number });
  }

  const client = getSupabaseClient();
  const framePath = typeof row.frame_path === 'string' && row.frame_path.trim() ? row.frame_path.trim() : '';
  const frameUrl = typeof row.frame_url === 'string' && row.frame_url.trim()
    ? row.frame_url.trim()
    : framePath ? client.storage.from(FRAME_BUCKET).getPublicUrl(framePath).data.publicUrl : '';
  if (!frameUrl) return { template: null, reason: 'frame_url dan frame_path kosong' };

  return {
    template: {
      id: row.id,
      name: row.name,
      width: row.width,
      height: row.height,
      frameImageUrl: frameUrl,
      slots,
      category: 'Custom',
      thumbnailUrl: frameUrl,
    },
  };
}

export async function fetchTemplates(): Promise<Template[]> {
  const { data, error } = await getSupabaseClient()
    .from(TEMPLATE_TABLE)
    .select('id,name,width,height,frame_url,frame_path,slots,sort_order,active')
    .eq('active', true)
    .order('sort_order', { ascending: true });

  if (error) throw new Error(`Gagal memuat frame dari Supabase: ${error.message}`);

  const templates: Template[] = [];
  const rows = (data || []) as TemplateRow[];
  console.log('[Templates] Baris aktif diterima dari Supabase:', rows.length);
  for (const row of rows) {
    const result = mapTemplateRow(row);
    if (result.template) templates.push(result.template);
    else console.log('[Templates] Baris dibuang oleh validasi:', {
      id: String(row.id),
      reason: result.reason,
    });
  }
  return templates;
}

export async function fetchTemplatesForAdmin(): Promise<AdminTemplate[]> {
  const { data, error } = await getSupabaseClient()
    .from(TEMPLATE_TABLE)
    .select('id,name,width,height,frame_url,frame_path,slots,sort_order,active')
    .order('sort_order', { ascending: true });

  if (error) throw new Error(`Gagal memuat daftar frame admin dari Supabase: ${error.message}`);
  const rows: AdminTemplate[] = [];
  for (const row of (data || []) as Array<TemplateRow & { sort_order: number; active: boolean }>) {
    const result = mapTemplateRow(row);
    if (!result.template) {
      console.warn(`[Templates] Baris "${String(row.id)}" tidak dapat diedit: ${result.reason}.`, row);
      continue;
    }
    rows.push({
      ...result.template,
      framePath: typeof row.frame_path === 'string' ? row.frame_path : '',
      sortOrder: row.sort_order,
      active: row.active !== false,
    });
  }
  return rows;
}

export async function saveTemplate(
  template: Template,
  sortOrder: number,
  active: boolean,
  framePath: string,
  frameFile?: File,
): Promise<{ template: AdminTemplate; cleanupWarning?: string }> {
  const client = getSupabaseClient();
  let nextFramePath = framePath;
  let frameUrl = template.frameImageUrl;
  let uploadedPath = '';

  if (frameFile) {
    const allowedTypes: Record<string, string> = {
      'image/png': 'png',
      'image/webp': 'webp',
      'image/jpeg': 'jpg',
    };
    if (!allowedTypes[frameFile.type]) throw new Error('Format frame harus PNG, WebP, atau JPG.');
    if (frameFile.size > 5 * 1024 * 1024) throw new Error('Ukuran frame maksimal 5 MB.');
    nextFramePath = `uploads/${crypto.randomUUID()}.${allowedTypes[frameFile.type]}`;
    const { error: uploadError } = await client.storage.from(FRAME_BUCKET).upload(nextFramePath, frameFile, {
      contentType: frameFile.type,
      upsert: false,
    });
    if (uploadError) throw new Error(`Gagal mengunggah frame: ${uploadError.message}`);
    uploadedPath = nextFramePath;
    frameUrl = client.storage.from(FRAME_BUCKET).getPublicUrl(nextFramePath).data.publicUrl;
  }

  const row = {
    id: template.id,
    name: template.name,
    width: template.width,
    height: template.height,
    frame_url: frameUrl,
    frame_path: nextFramePath || null,
    slots: template.slots,
    sort_order: sortOrder,
    active,
  };
  const { error } = await client.from(TEMPLATE_TABLE).upsert(row, { onConflict: 'id' });
  if (error) {
    if (uploadedPath) {
      const { error: cleanupError } = await client.storage.from(FRAME_BUCKET).remove([uploadedPath]);
      if (cleanupError) {
        throw new Error(`Gagal menyimpan frame (${error.message}) dan membersihkan file baru (${cleanupError.message}).`);
      }
    }
    throw new Error(`Gagal menyimpan frame "${template.name}": ${error.message}`);
  }

  let cleanupWarning: string | undefined;
  if (uploadedPath && framePath && framePath !== uploadedPath) {
    const { error: removeError } = await client.storage.from(FRAME_BUCKET).remove([framePath]);
    if (removeError) {
      cleanupWarning = `Frame tersimpan, tetapi file lama belum terhapus: ${removeError.message}`;
      console.warn('[Templates] File frame lama belum berhasil dibersihkan:', removeError);
    }
  }

  return {
    template: {
      ...template,
      frameImageUrl: frameUrl,
      thumbnailUrl: frameUrl,
      framePath: nextFramePath,
      sortOrder,
      active,
    },
    cleanupWarning,
  };
}

export function isValidCssFilter(value: string): boolean {
  return typeof value === 'string' && value.trim().length > 0 && FILTER_EXPRESSION.test(value.trim());
}

export async function fetchStickers(): Promise<Sticker[]> {
  const { data, error } = await getSupabaseClient()
    .from(STICKER_TABLE)
    .select('id,name,url,storage_path,sort_order,active')
    .eq('active', true)
    .order('sort_order', { ascending: true });

  if (error) throw new Error(`Gagal memuat stiker dari Supabase: ${error.message}`);

  const client = getSupabaseClient();
  return ((data || []) as StickerRow[])
    .filter((row) => typeof row.id === 'string'
      && typeof row.name === 'string'
      && (typeof row.storage_path === 'string' || typeof row.url === 'string'))
    .map((row) => {
      const publicUrl = row.url || (row.storage_path
        ? client.storage.from(STICKER_BUCKET).getPublicUrl(row.storage_path).data.publicUrl
        : '');
      return { id: row.id, name: row.name, url: publicUrl || row.url || '' };
    })
    .filter((sticker) => sticker.url.length > 0);
}

export async function fetchStickersForAdmin(): Promise<AdminSticker[]> {
  const { data, error } = await getSupabaseClient()
    .from(STICKER_TABLE)
    .select('id,name,url,storage_path,sort_order,active')
    .order('sort_order', { ascending: true });

  if (error) throw new Error(`Gagal memuat daftar stiker admin dari Supabase: ${error.message}`);

  const client = getSupabaseClient();
  return ((data || []) as Array<StickerRow & { sort_order: number; active: boolean }>)
    .filter((row) => typeof row.id === 'string'
      && typeof row.name === 'string'
      && typeof row.storage_path === 'string')
    .map((row) => ({
      id: row.id,
      name: row.name,
      url: row.url || client.storage.from(STICKER_BUCKET).getPublicUrl(row.storage_path).data.publicUrl,
      storage_path: row.storage_path,
      sort_order: row.sort_order,
      active: row.active !== false,
    }));
}

export async function uploadSticker(file: File, name: string, sortOrder: number): Promise<AdminSticker> {
  const allowedTypes: Record<string, string> = {
    'image/png': 'png',
    'image/webp': 'webp',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
  };
  if (!allowedTypes[file.type]) throw new Error('Format stiker harus PNG, WebP, JPG, atau GIF.');
  if (file.size > 2 * 1024 * 1024) throw new Error('Ukuran stiker maksimal 2 MB.');

  const client = getSupabaseClient();
  const storagePath = `uploads/${crypto.randomUUID()}.${allowedTypes[file.type]}`;
  const { error: uploadError } = await client.storage.from(STICKER_BUCKET).upload(storagePath, file, {
    contentType: file.type,
    upsert: false,
  });
  if (uploadError) throw new Error(`Gagal mengunggah stiker: ${uploadError.message}`);

  const url = client.storage.from(STICKER_BUCKET).getPublicUrl(storagePath).data.publicUrl;
  const { data, error } = await client.from(STICKER_TABLE).insert({
    name: name.trim(),
    url,
    storage_path: storagePath,
    sort_order: sortOrder,
    active: true,
  }).select('id,name,url,storage_path,sort_order,active').single();

  if (error) {
    const { error: cleanupError } = await client.storage.from(STICKER_BUCKET).remove([storagePath]);
    if (cleanupError) {
      throw new Error(`Gagal menyimpan data stiker (${error.message}) dan membersihkan file (${cleanupError.message}).`);
    }
    throw new Error(`Gagal menyimpan data stiker: ${error.message}`);
  }

  return {
    id: data.id,
    name: data.name,
    url: data.url || url,
    storage_path: data.storage_path || storagePath,
    sort_order: data.sort_order,
    active: data.active !== false,
  };
}

export async function updateSticker(
  id: string,
  changes: Partial<Pick<AdminSticker, 'name' | 'active' | 'sort_order'>>,
): Promise<void> {
  const { error } = await getSupabaseClient().from(STICKER_TABLE).update(changes).eq('id', id);
  if (error) throw new Error(`Gagal memperbarui stiker: ${error.message}`);
}

export async function deleteSticker(sticker: AdminSticker): Promise<void> {
  const client = getSupabaseClient();
  const { error: rowError } = await client.from(STICKER_TABLE).delete().eq('id', sticker.id);
  if (rowError) throw new Error(`Gagal menghapus data stiker: ${rowError.message}`);

  const { error: storageError } = await client.storage.from(STICKER_BUCKET).remove([sticker.storage_path]);
  if (storageError) {
    throw new Error(`Data stiker terhapus, tetapi file Storage belum terhapus: ${storageError.message}`);
  }
}

export async function fetchFilters(): Promise<PhotoFilter[]> {
  const { data, error } = await getSupabaseClient()
    .from(FILTER_TABLE)
    .select('id,name,filter,sort_order,active')
    .eq('active', true)
    .order('sort_order', { ascending: true });

  if (error) throw new Error(`Gagal memuat efek foto dari Supabase: ${error.message}`);

  return ((data || []) as PhotoFilterRow[])
    .filter((row) => {
      if (typeof row.id === 'string' && typeof row.name === 'string' && isValidCssFilter(row.filter)) return true;
      console.warn(`[Editor content] Efek "${row.id}" diabaikan karena nilai CSS filter tidak valid.`);
      return false;
    })
    .map(({ id, name, filter }) => ({ id, name, filter }));
}

export async function fetchFiltersForAdmin(): Promise<Array<PhotoFilter & { active: boolean }>> {
  const { data, error } = await getSupabaseClient()
    .from(FILTER_TABLE)
    .select('id,name,filter,sort_order,active')
    .order('sort_order', { ascending: true });

  if (error) throw new Error(`Gagal memuat daftar efek admin dari Supabase: ${error.message}`);
  return ((data || []) as Array<PhotoFilter & { active: boolean }>).map((filter) => ({
    ...filter,
    active: filter.active !== false,
  }));
}

export async function saveFilter(filter: PhotoFilter, sortOrder: number, active = true): Promise<void> {
  const { error } = await getSupabaseClient().from(FILTER_TABLE).upsert({
    id: filter.id,
    name: filter.name,
    filter: filter.filter,
    sort_order: sortOrder,
    active,
  }, { onConflict: 'id' });
  if (error) throw new Error(`Gagal menyimpan efek "${filter.name}" ke Supabase: ${error.message}`);
}

export async function deleteFilter(id: string): Promise<void> {
  const { error } = await getSupabaseClient().from(FILTER_TABLE).delete().eq('id', id);
  if (error) throw new Error(`Gagal menghapus efek "${id}" dari Supabase: ${error.message}`);
}

function hashSeed(value: string, seed: number): string {
  let hash = seed;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x45d9f3b);
    hash ^= hash >>> 16;
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function stableUuid(value: string): string {
  const hex = [
    hashSeed(value, 0x12345678),
    hashSeed(value, 0x9abcdef0),
    hashSeed(value, 0x0fedcba9),
    hashSeed(value, 0x87654321),
  ].join('').split('');
  hex[12] = '5';
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const value128 = hex.join('');
  return `${value128.slice(0, 8)}-${value128.slice(8, 12)}-${value128.slice(12, 16)}-${value128.slice(16, 20)}-${value128.slice(20)}`;
}

async function stickerBlob(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Gagal menyiapkan stiker bawaan untuk seed (${response.status}).`);
  return response.blob();
}

export async function seedDefaultEditorContent(): Promise<void> {
  const client = getSupabaseClient();
  const stickers = await Promise.all(EDITOR_STICKERS.map(async (sticker, sort_order) => {
    const id = stableUuid(sticker.id);
    const storage_path = `seed/${id}.svg`;
    const blob = await stickerBlob(sticker.url);
    const { error: uploadError } = await client.storage.from(STICKER_BUCKET).upload(storage_path, blob, {
      contentType: blob.type || 'image/svg+xml',
      upsert: true,
    });
    if (uploadError) throw new Error(`Gagal mengunggah stiker "${sticker.name}": ${uploadError.message}`);

    const url = client.storage.from(STICKER_BUCKET).getPublicUrl(storage_path).data.publicUrl;
    return {
      id,
      name: sticker.name,
      url,
      storage_path,
      sort_order,
      active: true,
    };
  }));
  const filters = PHOTO_EFFECTS.map((filter, sort_order) => {
    if (!isValidCssFilter(filter.filter)) {
      throw new Error(`Efek bawaan "${filter.id}" memiliki CSS filter tidak valid.`);
    }
    return { ...filter, sort_order, active: true };
  });

  const [{ error: stickerError }, { error: filterError }] = await Promise.all([
    client.from(STICKER_TABLE).upsert(stickers, { onConflict: 'id', ignoreDuplicates: true }),
    client.from(FILTER_TABLE).upsert(filters, { onConflict: 'id', ignoreDuplicates: true }),
  ]);
  if (stickerError) throw new Error(`Gagal menyimpan stiker bawaan: ${stickerError.message}`);
  if (filterError) throw new Error(`Gagal menyimpan efek bawaan: ${filterError.message}`);
}

export async function seedDefaultTemplates(): Promise<void> {
  const client = getSupabaseClient();
  const rows = await Promise.all(DEFAULT_TEMPLATES.map(async (template, sort_order) => {
    const response = await fetch(template.frameImageUrl);
    if (!response.ok) {
      throw new Error(`Gagal membaca frame bawaan "${template.name}" untuk seed (${response.status}).`);
    }
    const blob = await response.blob();
    const contentType = blob.type || 'image/svg+xml';
    const extension = contentType.includes('png') ? 'png'
      : contentType.includes('webp') ? 'webp'
        : contentType.includes('jpeg') ? 'jpg'
          : 'svg';
    const frame_path = `seed/${encodeURIComponent(template.id)}.${extension}`;
    const { error: uploadError } = await client.storage.from(FRAME_BUCKET).upload(frame_path, blob, {
      contentType,
      upsert: true,
    });
    if (uploadError) throw new Error(`Gagal mengunggah frame "${template.name}": ${uploadError.message}`);

    const frame_url = client.storage.from(FRAME_BUCKET).getPublicUrl(frame_path).data.publicUrl;
    return {
      id: template.id,
      name: template.name,
      width: template.width,
      height: template.height,
      frame_url,
      frame_path,
      slots: template.slots,
      sort_order,
      active: true,
    };
  }));
  const { error } = await client.from(TEMPLATE_TABLE).upsert(rows, {
    onConflict: 'id',
    ignoreDuplicates: true,
  });
  if (error) throw new Error(`Gagal menyimpan frame bawaan ke Supabase: ${error.message}`);
}

export const DEFAULT_EDITOR_CONTENT = {
  stickers: EDITOR_STICKERS,
  photoEffects: PHOTO_EFFECTS.filter((effect) => isValidCssFilter(effect.filter)),
};

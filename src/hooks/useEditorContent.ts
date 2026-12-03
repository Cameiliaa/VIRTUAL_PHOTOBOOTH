import { useEffect, useState } from 'react';
import { DEFAULT_EDITOR_CONTENT, fetchFilters, fetchStickers, isValidCssFilter } from '@/lib/adminContent';
import type { PhotoFilter, Sticker } from '@/types';

const STORAGE_KEY = 'photoboox.editor-content.v1';

type EditorContent = {
  stickers: Sticker[];
  photoEffects: PhotoFilter[];
};

type StoredEditorContent = EditorContent & {
  version: 1;
};

type RemoteEditorContent = {
  stickers: Sticker[] | null;
  photoEffects: PhotoFilter[] | null;
  errors: string[];
};

let memoryCache: EditorContent | null = null;
let refreshPromise: Promise<RemoteEditorContent> | null = null;
let cacheRevision = 0;
const contentListeners = new Set<(content: EditorContent) => void>();

function isSticker(value: unknown): value is Sticker {
  if (!value || typeof value !== 'object') return false;
  const sticker = value as Partial<Sticker>;
  return typeof sticker.id === 'string'
    && typeof sticker.name === 'string'
    && typeof sticker.url === 'string'
    && sticker.url.length > 0;
}

export function updateEditorContentCache(content: EditorContent) {
  cacheRevision += 1;
  memoryCache = content;
  writeLocalCache(content);
  contentListeners.forEach((listener) => listener(content));
}

function isPhotoFilter(value: unknown): value is PhotoFilter {
  if (!value || typeof value !== 'object') return false;
  const filter = value as Partial<PhotoFilter>;
  return typeof filter.id === 'string'
    && typeof filter.name === 'string'
    && typeof filter.filter === 'string'
    && isValidCssFilter(filter.filter);
}

function parseCachedContent(value: unknown): EditorContent | null {
  if (!value || typeof value !== 'object') return null;
  const content = value as Partial<StoredEditorContent>;
  if (content.version !== 1 || !Array.isArray(content.stickers) || !Array.isArray(content.photoEffects)) return null;
  const stickers = content.stickers.filter(isSticker);
  const photoEffects = content.photoEffects.filter(isPhotoFilter);
  if (stickers.length === 0 && photoEffects.length === 0) return null;
  return { stickers, photoEffects };
}

function readLocalCache(): EditorContent | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return null;
    return parseCachedContent(JSON.parse(stored));
  } catch (error) {
    console.warn('[Editor content] Cache lokal tidak dapat dibaca:', error);
    return null;
  }
}

function writeLocalCache(content: EditorContent) {
  try {
    const stored: StoredEditorContent = { version: 1, ...content };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch (error) {
    console.warn('[Editor content] Cache lokal tidak dapat disimpan:', error);
  }
}

function equalItems<T>(left: T[], right: T[]): boolean {
  return left.length === right.length && left.every((item, index) => {
    const other = right[index];
    if (typeof item !== 'object' || item === null || typeof other !== 'object' || other === null) {
      return item === other;
    }
    return Object.keys(item).length === Object.keys(other).length
      && Object.entries(item).every(([key, value]) => value === (other as Record<string, unknown>)[key]);
  });
}

function sameContent(left: EditorContent, right: EditorContent): boolean {
  return equalItems(left.stickers, right.stickers) && equalItems(left.photoEffects, right.photoEffects);
}

async function loadRemoteContent(): Promise<RemoteEditorContent> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const [remoteStickers, remoteEffects] = await Promise.allSettled([fetchStickers(), fetchFilters()]);
    const stickers = remoteStickers.status === 'fulfilled' ? remoteStickers.value : null;
    const photoEffects = remoteEffects.status === 'fulfilled' ? remoteEffects.value : null;
    const errors: string[] = [];

    if (remoteStickers.status === 'rejected') {
      console.error('[Editor content] Gagal memuat stiker; memakai cache atau konten bawaan.', remoteStickers.reason);
      errors.push(remoteStickers.reason instanceof Error ? remoteStickers.reason.message : 'Stiker gagal dimuat dari Supabase.');
    } else if (remoteStickers.value.length === 0) {
      console.info('[Editor content] Tabel stiker kosong; memakai konten bawaan.');
    }
    if (remoteEffects.status === 'rejected') {
      console.error('[Editor content] Gagal memuat efek; memakai cache atau konten bawaan.', remoteEffects.reason);
      errors.push(remoteEffects.reason instanceof Error ? remoteEffects.reason.message : 'Efek gagal dimuat dari Supabase.');
    } else if (remoteEffects.value.length === 0) {
      console.info('[Editor content] Tabel efek kosong; memakai konten bawaan.');
    }

    return { stickers, photoEffects, errors };
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

export function useEditorContent() {
  const [content, setContent] = useState<EditorContent>(() => {
    const cached = memoryCache || readLocalCache();
    if (cached) {
      memoryCache = cached;
      return cached;
    }
    return DEFAULT_EDITOR_CONTENT;
  });
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    const requestRevision = cacheRevision;
    const unsubscribe = (content: EditorContent) => {
      if (active) setContent((current) => sameContent(current, content) ? current : content);
    };
    contentListeners.add(unsubscribe);
    void loadRemoteContent().then((remote) => {
      if (!active) return;
      if (requestRevision !== cacheRevision) {
        setErrors(remote.errors);
        return;
      }
      const cached = memoryCache || readLocalCache();
      const next = {
        stickers: remote.stickers === null
          ? cached?.stickers.length ? cached.stickers : DEFAULT_EDITOR_CONTENT.stickers
          : remote.stickers.length > 0 ? remote.stickers : DEFAULT_EDITOR_CONTENT.stickers,
        photoEffects: remote.photoEffects === null
          ? cached?.photoEffects.length ? cached.photoEffects : DEFAULT_EDITOR_CONTENT.photoEffects
          : remote.photoEffects.length > 0 ? remote.photoEffects : DEFAULT_EDITOR_CONTENT.photoEffects,
      };
      updateEditorContentCache(next);
      setErrors(remote.errors);
    }).catch((error: unknown) => {
      console.error('[Editor content] Gagal memuat konten editor:', error);
      if (!active) return;
      setErrors([error instanceof Error ? error.message : 'Konten editor gagal dimuat dari Supabase.']);
    });

    return () => {
      active = false;
      contentListeners.delete(unsubscribe);
    };
  }, []);

  return { ...content, errors };
}

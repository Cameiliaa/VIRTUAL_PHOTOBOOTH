import { useCallback, useEffect, useState } from 'react';
import { TEMPLATES as DEFAULT_TEMPLATES } from '@/data/templates';
import { fetchTemplates } from '@/lib/adminContent';
import type { Template } from '@/types';

const STORAGE_KEY = 'photoboox.templates.v1';

let memoryTemplates: Template[] | null = null;
let refreshPromise: Promise<Template[]> | null = null;
let cacheRevision = 0;
const templateListeners = new Set<(templates: Template[]) => void>();

function isCachedTemplate(value: unknown): value is Template {
  if (!value || typeof value !== 'object') return false;
  const template = value as Partial<Template>;
  if (!(typeof template.id === 'string'
    && typeof template.name === 'string'
    && typeof template.width === 'number'
    && Number.isFinite(template.width)
    && template.width > 0
    && typeof template.height === 'number'
    && Number.isFinite(template.height)
    && template.height > 0
    && typeof template.frameImageUrl === 'string'
    && template.frameImageUrl.length > 0
    && typeof template.thumbnailUrl === 'string'
    && typeof template.category === 'string'
    && Array.isArray(template.slots)
    && template.slots.length > 0)) return false;

  const { width, height, slots } = template;
  return slots.every((slot) => Number.isFinite(slot.x)
    && Number.isFinite(slot.y)
    && Number.isFinite(slot.width)
    && Number.isFinite(slot.height)
    && slot.width > 0
    && slot.height > 0
    && slot.x >= 0
    && slot.y >= 0
    && slot.x + slot.width <= width
    && slot.y + slot.height <= height);
}

function readLocalCache(): Template[] | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return null;
    const templates: unknown = JSON.parse(stored);
    return Array.isArray(templates) && templates.every(isCachedTemplate) ? templates : null;
  } catch (error) {
    console.warn('[Templates] Cache lokal tidak dapat dibaca:', error);
    return null;
  }
}

function writeLocalCache(templates: Template[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
  } catch (error) {
    console.warn('[Templates] Cache lokal tidak dapat disimpan:', error);
  }
}

export function updateTemplatesCache(templates: Template[]) {
  cacheRevision += 1;
  const next = templates.length > 0 ? templates : DEFAULT_TEMPLATES;
  memoryTemplates = next;
  writeLocalCache(next);
  templateListeners.forEach((listener) => listener(next));
}

function sameTemplates(left: Template[], right: Template[]) {
  return left.length === right.length && left.every((template, index) =>
    JSON.stringify(template) === JSON.stringify(right[index]));
}

function loadRemoteTemplates(): Promise<Template[]> {
  if (!refreshPromise) {
    refreshPromise = fetchTemplates().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export function getTemplateById(id: string): Template | null {
  if (typeof id !== 'string' || !id.trim()) return null;
  const templates = memoryTemplates || readLocalCache() || DEFAULT_TEMPLATES;
  return templates.find((template) => template.id === id) ?? null;
}

export function useTemplates() {
  const [templates, setTemplates] = useState<Template[]>(() => {
    const cached = memoryTemplates || readLocalCache();
    memoryTemplates = cached || DEFAULT_TEMPLATES;
    return memoryTemplates;
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const requestRevision = cacheRevision;
    const listener = (updated: Template[]) => {
      if (active) setTemplates((current) => sameTemplates(current, updated) ? current : updated);
    };
    templateListeners.add(listener);
    void loadRemoteTemplates().then((remote) => {
      if (!active) return;
      if (requestRevision !== cacheRevision) {
        setLoading(false);
        return;
      }
      if (remote.length === 0) {
        console.info('[Templates] Tabel templates kosong; memakai frame bawaan.');
      }
      const current = memoryTemplates || readLocalCache() || DEFAULT_TEMPLATES;
      const next = remote.length > 0 ? (sameTemplates(current, remote) ? current : remote) : DEFAULT_TEMPLATES;
      memoryTemplates = next;
      writeLocalCache(next);
      setTemplates((previous) => sameTemplates(previous, next) ? previous : next);
      setError('');
      setLoading(false);
    }).catch((loadError: unknown) => {
      console.error('[Templates] Gagal memuat frame; memakai cache atau frame bawaan.', loadError);
      if (!active) return;
      if (requestRevision !== cacheRevision) {
        setLoading(false);
        return;
      }
      const cached = memoryTemplates || readLocalCache() || DEFAULT_TEMPLATES;
      memoryTemplates = cached;
      setTemplates((previous) => sameTemplates(previous, cached) ? previous : cached);
      setError(loadError instanceof Error ? loadError.message : 'Frame gagal dimuat dari Supabase.');
      setLoading(false);
    });

    return () => {
      active = false;
      templateListeners.delete(listener);
    };
  }, []);

  const findTemplate = useCallback((id: string) => {
    if (typeof id !== 'string' || !id.trim()) return null;
    return templates.find((template) => template.id === id) ?? null;
  }, [templates]);

  const refreshTemplates = useCallback(async () => {
    const requestRevision = ++cacheRevision;
    memoryTemplates = null;
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (cacheError) {
      console.warn('[Templates] Cache lokal tidak dapat dikosongkan:', cacheError);
    }

    setError('');
    setLoading(true);
    try {
      const remote = await fetchTemplates();
      if (requestRevision !== cacheRevision) return;
      const next = remote.length > 0 ? remote : DEFAULT_TEMPLATES;
      memoryTemplates = next;
      writeLocalCache(next);
      setTemplates((previous) => sameTemplates(previous, next) ? previous : next);
      templateListeners.forEach((listener) => listener(next));
    } catch (loadError: unknown) {
      if (requestRevision !== cacheRevision) return;
      console.error('[Templates] Gagal memuat ulang frame; memakai frame bawaan.', loadError);
      memoryTemplates = DEFAULT_TEMPLATES;
      writeLocalCache(DEFAULT_TEMPLATES);
      setTemplates((previous) => sameTemplates(previous, DEFAULT_TEMPLATES) ? previous : DEFAULT_TEMPLATES);
      setError(loadError instanceof Error ? loadError.message : 'Frame gagal dimuat dari Supabase.');
      templateListeners.forEach((listener) => listener(DEFAULT_TEMPLATES));
    } finally {
      if (requestRevision === cacheRevision) setLoading(false);
    }
  }, []);

  return { templates, getTemplateById: findTemplate, error, loading, refreshTemplates };
}

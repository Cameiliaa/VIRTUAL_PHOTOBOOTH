import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Check, LoaderCircle, Pencil, Plus, Save, Trash2, Upload, X } from 'lucide-react';
import { BackButton } from '@/components/BackButton';
import { FrameAdminPanel } from '@/components/FrameAdminPanel';
import { Button } from '@/components/ui/button';
import { DEFAULT_EDITOR_CONTENT, deleteFilter, deleteSticker, fetchFiltersForAdmin, fetchStickersForAdmin, isValidCssFilter, saveFilter, updateSticker, uploadSticker, type AdminSticker } from '@/lib/adminContent';
import { updateEditorContentCache } from '@/hooks/useEditorContent';
import type { PhotoFilter, Sticker } from '@/types';

type Props = {
  onBack: () => void;
};

type FilterTuning = {
  brightness: number;
  contrast: number;
  saturate: number;
  sepia: number;
  grayscale: number;
  hue: number;
  blur: number;
};

type Toast = { kind: 'success' | 'error'; message: string };
type FilterKey = keyof FilterTuning;

const fieldClass = 'min-h-11 w-full rounded-xl border border-[#e8ded7] bg-white px-3 py-2.5 text-base outline-none focus:border-[#a6425d] focus:ring-2 focus:ring-[#a6425d]/20';
const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#a6425d] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#87354c] disabled:cursor-not-allowed disabled:opacity-50';
const defaultTuning: FilterTuning = { brightness: 100, contrast: 100, saturate: 100, sepia: 0, grayscale: 0, hue: 0, blur: 0 };
const sliderOptions: Array<{ key: FilterKey; label: string; min: number; max: number; unit: string }> = [
  { key: 'brightness', label: 'Brightness', min: 0, max: 200, unit: '%' },
  { key: 'contrast', label: 'Contrast', min: 0, max: 200, unit: '%' },
  { key: 'saturate', label: 'Saturate', min: 0, max: 200, unit: '%' },
  { key: 'sepia', label: 'Sepia', min: 0, max: 100, unit: '%' },
  { key: 'grayscale', label: 'Grayscale', min: 0, max: 100, unit: '%' },
  { key: 'hue', label: 'Hue rotate', min: -180, max: 180, unit: 'deg' },
  { key: 'blur', label: 'Blur', min: 0, max: 10, unit: 'px' },
];
const previewPhoto = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="420" viewBox="0 0 600 420"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#f6c8bd"/><stop offset="1" stop-color="#f7e6bd"/></linearGradient></defs><rect width="600" height="420" fill="url(#sky)"/><circle cx="450" cy="90" r="48" fill="#fff1ba"/><path d="M0 275 130 145l105 108 105-136 260 195v108H0Z" fill="#859b83"/><path d="m0 330 155-115 131 111 132-123 182 127v90H0Z" fill="#637a6d"/><circle cx="300" cy="197" r="52" fill="#614b43"/><path d="M207 420c5-123 38-172 93-172s88 49 93 172Z" fill="#b5526b"/><path d="M257 192c4-48 27-72 61-72 39 0 63 32 63 77-20-15-39-29-62-29-24 0-40 12-62 24Z" fill="#493b39"/></svg>',
)}`;

function makeFilterString(tuning: FilterTuning) {
  return `brightness(${tuning.brightness}%) contrast(${tuning.contrast}%) saturate(${tuning.saturate}%) sepia(${tuning.sepia}%) grayscale(${tuning.grayscale}%) hue-rotate(${tuning.hue}deg) blur(${tuning.blur}px)`;
}

function parseFilterString(filter: string): FilterTuning {
  const parsed = { ...defaultTuning };
  const functions: Record<string, FilterKey> = {
    brightness: 'brightness',
    contrast: 'contrast',
    saturate: 'saturate',
    sepia: 'sepia',
    grayscale: 'grayscale',
    'hue-rotate': 'hue',
    blur: 'blur',
  };
  for (const [cssName, key] of Object.entries(functions)) {
    const match = filter.match(new RegExp(`${cssName}\\(\\s*(-?\\d+(?:\\.\\d+)?)\\s*(%|deg|px)?\\s*\\)`, 'i'));
    if (!match) continue;
    const value = Number(match[1]);
    parsed[key] = match[2] === '%' ? value : key === 'hue' || key === 'blur' ? value : value * 100;
  }
  return parsed;
}

function makeFilterId(name: string, filters: PhotoFilter[]) {
  const base = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'filter';
  let id = base;
  let suffix = 2;
  while (filters.some((filter) => filter.id === id)) id = `${base.slice(0, 42)}-${suffix++}`;
  return id;
}

function publishEditorCache(stickers: AdminSticker[], filters: Array<PhotoFilter & { active: boolean }>) {
  const activeStickers: Sticker[] = stickers.filter((sticker) => sticker.active !== false).map(({ id, name, url }) => ({ id, name, url }));
  const activeFilters = filters.filter((filter) => filter.active !== false && isValidCssFilter(filter.filter))
    .map(({ id, name, filter }) => ({ id, name, filter }));
  updateEditorContentCache({
    stickers: activeStickers.length ? activeStickers : DEFAULT_EDITOR_CONTENT.stickers,
    photoEffects: activeFilters.length ? activeFilters : DEFAULT_EDITOR_CONTENT.photoEffects,
  });
}

export function AdminPanel({ onBack }: Props) {
  const [activeTab, setActiveTab] = useState<'frames' | 'assets'>('frames');
  const [stickers, setStickers] = useState<AdminSticker[]>([]);
  const [filters, setFilters] = useState<Array<PhotoFilter & { active: boolean }>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<number | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [stickerName, setStickerName] = useState('');
  const [editingSticker, setEditingSticker] = useState('');
  const [editingStickerName, setEditingStickerName] = useState('');
  const [editingFilter, setEditingFilter] = useState('');
  const [filterName, setFilterName] = useState('');
  const [tuning, setTuning] = useState<FilterTuning>(defaultTuning);

  const notify = (kind: Toast['kind'], message: string) => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    setToast({ kind, message });
    toastTimer.current = window.setTimeout(() => setToast(null), 4500);
  };

  const reportFailure = (error: unknown) => {
    console.error('[Admin content] Operasi Supabase gagal:', error);
    notify('error', error instanceof Error ? error.message : 'Operasi gagal. Silakan coba lagi.');
  };

  const loadContent = async () => {
    setLoading(true);
    const [stickerResult, filterResult] = await Promise.allSettled([fetchStickersForAdmin(), fetchFiltersForAdmin()]);
    if (stickerResult.status === 'fulfilled') setStickers(stickerResult.value);
    else reportFailure(stickerResult.reason);
    if (filterResult.status === 'fulfilled') setFilters(filterResult.value);
    else reportFailure(filterResult.reason);
    if (stickerResult.status === 'fulfilled' && filterResult.status === 'fulfilled') {
      publishEditorCache(stickerResult.value, filterResult.value);
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadContent();
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = '';
    if (!file) return;
    const allowed = ['image/png', 'image/webp', 'image/jpeg', 'image/gif'];
    if (!allowed.includes(file.type)) {
      notify('error', 'Format stiker harus PNG, WebP, JPG, atau GIF.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      notify('error', 'Ukuran stiker maksimal 2 MB.');
      return;
    }
    setSelectedFile(file);
    setStickerName((current) => current || file.name.replace(/\.[^.]+$/, '').slice(0, 60));
  };

  const addSticker = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedFile || !stickerName.trim()) {
      notify('error', 'Pilih gambar dan isi nama stiker.');
      return;
    }
    setBusy(true);
    try {
      const sticker = await uploadSticker(selectedFile, stickerName, stickers.length);
      const next = [...stickers, sticker];
      setStickers(next);
      publishEditorCache(next, filters);
      setSelectedFile(null);
      setStickerName('');
      notify('success', 'Stiker berhasil diunggah.');
    } catch (error) {
      reportFailure(error);
    } finally {
      setBusy(false);
    }
  };

  const renameSticker = async (sticker: AdminSticker) => {
    const name = editingStickerName.trim();
    if (!name) {
      notify('error', 'Nama stiker tidak boleh kosong.');
      return;
    }
    setBusy(true);
    try {
      await updateSticker(sticker.id, { name });
      const next = stickers.map((item) => item.id === sticker.id ? { ...item, name } : item);
      setStickers(next);
      publishEditorCache(next, filters);
      setEditingSticker('');
      notify('success', 'Nama stiker berhasil diperbarui.');
    } catch (error) {
      reportFailure(error);
    } finally {
      setBusy(false);
    }
  };

  const toggleSticker = async (sticker: AdminSticker) => {
    const active = sticker.active === false;
    setBusy(true);
    try {
      await updateSticker(sticker.id, { active });
      const next = stickers.map((item) => item.id === sticker.id ? { ...item, active } : item);
      setStickers(next);
      publishEditorCache(next, filters);
      notify('success', `Stiker ${active ? 'ditampilkan' : 'disembunyikan'}.`);
    } catch (error) {
      reportFailure(error);
    } finally {
      setBusy(false);
    }
  };

  const moveSticker = async (index: number, offset: -1 | 1) => {
    const target = index + offset;
    if (target < 0 || target >= stickers.length) return;
    const next = [...stickers];
    [next[index], next[target]] = [next[target], next[index]];
    const ordered = next.map((sticker, sort_order) => ({ ...sticker, sort_order }));
    setBusy(true);
    try {
      await Promise.all([
        updateSticker(ordered[index].id, { sort_order: index }),
        updateSticker(ordered[target].id, { sort_order: target }),
      ]);
      setStickers(ordered);
      publishEditorCache(ordered, filters);
      notify('success', 'Urutan stiker diperbarui.');
    } catch (error) {
      reportFailure(error);
      void loadContent();
    } finally {
      setBusy(false);
    }
  };

  const removeSticker = async (sticker: AdminSticker) => {
    if (!window.confirm(`Hapus stiker "${sticker.name}" dan file-nya dari Storage?`)) return;
    setBusy(true);
    try {
      await deleteSticker(sticker);
      const next = stickers.filter((item) => item.id !== sticker.id).map((item, sort_order) => ({ ...item, sort_order }));
      setStickers(next);
      publishEditorCache(next, filters);
      notify('success', 'Stiker dan file Storage berhasil dihapus.');
    } catch (error) {
      reportFailure(error);
      void loadContent();
    } finally {
      setBusy(false);
    }
  };

  const saveFilterForm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = filterName.trim();
    if (!name) {
      notify('error', 'Nama filter tidak boleh kosong.');
      return;
    }
    const filter = makeFilterString(tuning);
    if (!isValidCssFilter(filter)) {
      notify('error', 'Pengaturan filter menghasilkan CSS yang tidak valid.');
      return;
    }
    const id = editingFilter || makeFilterId(name, filters);
    const active = editingFilter ? filters.find((item) => item.id === id)?.active !== false : true;
    setBusy(true);
    try {
      const sort_order = editingFilter ? Math.max(0, filters.findIndex((item) => item.id === id)) : filters.length;
      const saved = { id, name, filter, active };
      await saveFilter(saved, sort_order, active);
      const next = editingFilter
        ? filters.map((item) => item.id === id ? saved : item)
        : [...filters, saved];
      setFilters(next);
      publishEditorCache(stickers, next);
      setEditingFilter('');
      setFilterName('');
      setTuning(defaultTuning);
      notify('success', 'Filter berhasil disimpan.');
    } catch (error) {
      reportFailure(error);
    } finally {
      setBusy(false);
    }
  };

  const editFilter = (filter: PhotoFilter) => {
    setEditingFilter(filter.id);
    setFilterName(filter.name);
    setTuning(parseFilterString(filter.filter));
  };

  const toggleFilter = async (filter: PhotoFilter & { active: boolean }) => {
    const active = filter.active === false;
    const sort_order = Math.max(0, filters.findIndex((item) => item.id === filter.id));
    setBusy(true);
    try {
      await saveFilter(filter, sort_order, active);
      const next = filters.map((item) => item.id === filter.id ? { ...item, active } : item);
      setFilters(next);
      publishEditorCache(stickers, next);
      notify('success', `Filter ${active ? 'ditampilkan' : 'disembunyikan'}.`);
    } catch (error) {
      reportFailure(error);
    } finally {
      setBusy(false);
    }
  };

  const moveFilter = async (index: number, offset: -1 | 1) => {
    const target = index + offset;
    if (target < 0 || target >= filters.length) return;
    const next = [...filters];
    [next[index], next[target]] = [next[target], next[index]];
    setBusy(true);
    try {
      await Promise.all(next.slice(Math.min(index, target), Math.max(index, target) + 1)
        .map((filter, order) => saveFilter(filter, Math.min(index, target) + order, filter.active)));
      const ordered = next.map((filter, sort_order) => ({ ...filter, sort_order }));
      setFilters(ordered);
      publishEditorCache(stickers, ordered);
      notify('success', 'Urutan filter diperbarui.');
    } catch (error) {
      reportFailure(error);
      void loadContent();
    } finally {
      setBusy(false);
    }
  };

  const removeFilter = async (filter: PhotoFilter) => {
    if (!window.confirm(`Hapus filter "${filter.name}"?`)) return;
    setBusy(true);
    try {
      await deleteFilter(filter.id);
      const next = filters.filter((item) => item.id !== filter.id).map((item, sort_order) => ({ ...item, sort_order }));
      setFilters(next);
      publishEditorCache(stickers, next);
      if (editingFilter === filter.id) {
        setEditingFilter('');
        setFilterName('');
        setTuning(defaultTuning);
      }
      notify('success', 'Filter berhasil dihapus.');
    } catch (error) {
      reportFailure(error);
      void loadContent();
    } finally {
      setBusy(false);
    }
  };

  const filterPreview = makeFilterString(tuning);

  return (
    <section className="mx-auto max-w-6xl space-y-6 pb-12">
      <header className="flex flex-wrap items-center gap-4">
        <BackButton onClick={onBack} />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold tracking-[.2em] text-[#a6425d]">KONTEN APLIKASI</p>
          <h1 className="text-2xl font-semibold sm:text-3xl">Panel Admin</h1>
          <p className="mt-1 text-sm text-[#82756e]">Kelola frame, stiker, dan filter yang tersedia di aplikasi.</p>
        </div>
        {activeTab === 'assets' && <Button type="button" variant="outline" className="min-h-11" onClick={() => void loadContent()} disabled={loading || busy}>
          {loading ? <LoaderCircle className="animate-spin" size={16} /> : 'Muat ulang'}
        </Button>}
      </header>

      <nav className="flex flex-wrap gap-2 border-b border-[#e8ded7] pb-3" role="tablist" aria-label="Kategori konten admin">
        <button type="button" role="tab" aria-selected={activeTab === 'frames'} onClick={() => setActiveTab('frames')} className={`min-h-11 rounded-xl px-4 text-sm font-semibold ${activeTab === 'frames' ? 'bg-[#a6425d] text-white' : 'border border-[#e8ded7] bg-white text-[#655752]'}`}>Frame</button>
        <button type="button" role="tab" aria-selected={activeTab === 'assets'} onClick={() => setActiveTab('assets')} className={`min-h-11 rounded-xl px-4 text-sm font-semibold ${activeTab === 'assets' ? 'bg-[#a6425d] text-white' : 'border border-[#e8ded7] bg-white text-[#655752]'}`}>Stiker &amp; Filter</button>
      </nav>

      {activeTab === 'frames' ? (
        <FrameAdminPanel onToast={notify} />
      ) : loading ? (
        <div className="flex min-h-48 items-center justify-center gap-3 text-sm text-[#82756e]" role="status">
          <LoaderCircle className="animate-spin" size={20} /> Memuat konten dari Supabase…
        </div>
      ) : (
        <div className="space-y-6">
          {activeTab === 'assets' && <section className="space-y-4 rounded-2xl border border-[#e8ded7] bg-white p-4 sm:p-6">
            <div>
              <h2 className="text-xl font-semibold">Stiker</h2>
              <p className="mt-1 text-sm text-[#82756e]">PNG, WebP, JPG, atau GIF · maksimal 2 MB per file.</p>
            </div>
            <form onSubmit={(event) => void addSticker(event)} className="grid gap-3 rounded-xl bg-[#fff8f3] p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:p-4">
              <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#c9aeb0] bg-white px-3 text-sm font-medium text-[#765b5c] hover:border-[#a6425d]">
                <Upload size={17} /> {selectedFile ? selectedFile.name : 'Pilih gambar stiker'}
                <input type="file" className="sr-only" accept="image/png,image/webp,image/jpeg,image/gif" onChange={handleFile} />
              </label>
              <button type="submit" className={buttonClass} disabled={busy || !selectedFile}><Plus size={16} /> Unggah</button>
              <input className={`${fieldClass} sm:col-span-2`} aria-label="Nama stiker baru" placeholder="Nama stiker" maxLength={60} value={stickerName} onChange={(event) => setStickerName(event.target.value)} />
            </form>

            {stickers.length === 0 ? <p className="rounded-xl border border-dashed border-[#e8ded7] p-6 text-center text-sm text-[#82756e]">Belum ada stiker di Supabase.</p> : (
              <div className="space-y-3">
                {stickers.map((sticker, index) => (
                  <article key={sticker.id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-[#eee5df] p-3">
                    <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#e8ded7]" style={{ backgroundColor: '#fff', backgroundImage: 'linear-gradient(45deg,#e9e3df 25%,transparent 25%),linear-gradient(-45deg,#e9e3df 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e9e3df 75%),linear-gradient(-45deg,transparent 75%,#e9e3df 75%)', backgroundSize: '16px 16px', backgroundPosition: '0 0,0 8px,8px -8px,-8px 0' }}>
                      <img src={sticker.url} alt={sticker.name} className="max-h-full max-w-full object-contain" />
                    </div>
                    <div className="min-w-[7rem] flex-1">
                      {editingSticker === sticker.id ? (
                        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void renameSticker(sticker); }}>
                          <input className={`${fieldClass} min-w-0`} aria-label="Nama stiker" value={editingStickerName} onChange={(event) => setEditingStickerName(event.target.value)} maxLength={60} autoFocus />
                          <button aria-label="Simpan nama" className="min-h-11 min-w-11 rounded-lg bg-[#a6425d] text-white" disabled={busy}><Check size={17} /></button>
                          <button type="button" aria-label="Batal ubah nama" className="min-h-11 min-w-11 rounded-lg border" onClick={() => setEditingSticker('')}><X size={17} /></button>
                        </form>
                      ) : (
                        <>
                          <p className="truncate font-semibold">{sticker.name}</p>
                          <p className={`mt-1 text-xs ${sticker.active === false ? 'text-amber-700' : 'text-emerald-700'}`}>{sticker.active === false ? 'Disembunyikan' : 'Aktif'}</p>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <button type="button" aria-label={`Naikkan urutan ${sticker.name}`} className="min-h-11 min-w-11 rounded-lg border border-[#e8ded7]" disabled={busy || index === 0} onClick={() => void moveSticker(index, -1)}><ArrowUp size={16} className="mx-auto" /></button>
                      <button type="button" aria-label={`Turunkan urutan ${sticker.name}`} className="min-h-11 min-w-11 rounded-lg border border-[#e8ded7]" disabled={busy || index === stickers.length - 1} onClick={() => void moveSticker(index, 1)}><ArrowDown size={16} className="mx-auto" /></button>
                      <button type="button" aria-label={`Ubah nama ${sticker.name}`} className="min-h-11 min-w-11 rounded-lg border border-[#e8ded7] text-[#a6425d]" disabled={busy} onClick={() => { setEditingSticker(sticker.id); setEditingStickerName(sticker.name); }}><Pencil size={16} className="mx-auto" /></button>
                      <button type="button" className="min-h-11 rounded-lg border border-[#e8ded7] px-3 text-xs font-medium text-[#765b5c]" disabled={busy} onClick={() => void toggleSticker(sticker)}>{sticker.active === false ? 'Tampilkan' : 'Sembunyikan'}</button>
                      <button type="button" aria-label={`Hapus ${sticker.name}`} className="min-h-11 min-w-11 rounded-lg border border-red-100 text-red-700" disabled={busy} onClick={() => void removeSticker(sticker)}><Trash2 size={16} className="mx-auto" /></button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>}

          {activeTab === 'assets' && <section className="space-y-4 rounded-2xl border border-[#e8ded7] bg-white p-4 sm:p-6">
            <div>
              <h2 className="text-xl font-semibold">Filter foto</h2>
              <p className="mt-1 text-sm text-[#82756e]">Atur parameter, lihat pratinjau langsung, lalu simpan ke Supabase.</p>
            </div>
            <form onSubmit={(event) => void saveFilterForm(event)} className="space-y-4 rounded-xl bg-[#fff8f3] p-3 sm:p-4">
              <input className={fieldClass} aria-label="Nama filter" placeholder="Nama filter" maxLength={40} value={filterName} onChange={(event) => setFilterName(event.target.value)} />
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,.7fr)] sm:items-center">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-1">
                  {sliderOptions.map(({ key, label, min, max, unit }) => (
                    <label key={key} className="block rounded-lg bg-white px-2.5 py-2">
                      <span className="mb-1 flex justify-between gap-2 text-xs font-medium text-[#655752]">
                        {label}<span className="tabular-nums text-[#a6425d]">{tuning[key]}{unit}</span>
                      </span>
                      <input type="range" min={min} max={max} step={key === 'blur' ? 0.5 : 1} value={tuning[key]} onChange={(event) => setTuning((current) => ({ ...current, [key]: Number(event.target.value) }))} className="h-6 w-full accent-[#a6425d]" />
                    </label>
                  ))}
                </div>
                <div className="overflow-hidden rounded-xl border border-[#e8ded7] bg-[#eee7df]">
                  <img src={previewPhoto} alt="Pratinjau filter foto" className="aspect-[3/2] w-full object-cover" style={{ filter: filterPreview }} />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button className={buttonClass} disabled={busy}><Save size={16} /> {editingFilter ? 'Simpan perubahan' : 'Tambah filter'}</button>
                {editingFilter && <button type="button" className="min-h-11 rounded-xl border border-[#e8ded7] px-4 text-sm" onClick={() => { setEditingFilter(''); setFilterName(''); setTuning(defaultTuning); }}>Batal</button>}
              </div>
            </form>

            {filters.length === 0 ? <p className="rounded-xl border border-dashed border-[#e8ded7] p-6 text-center text-sm text-[#82756e]">Belum ada filter di Supabase.</p> : (
              <div className="space-y-3">
                {filters.map((filter, index) => (
                  <article key={filter.id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-[#eee5df] p-3">
                    <img src={previewPhoto} alt="" aria-hidden="true" className="h-14 w-16 shrink-0 rounded-lg object-cover" style={{ filter: isValidCssFilter(filter.filter) ? filter.filter : 'none' }} />
                    <div className="min-w-[7rem] flex-1">
                      <p className="font-semibold">{filter.name}</p>
                      <p className={`mt-1 text-xs ${filter.active === false ? 'text-amber-700' : 'text-emerald-700'}`}>{filter.active === false ? 'Disembunyikan' : 'Aktif'}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <button type="button" aria-label={`Naikkan urutan ${filter.name}`} className="min-h-11 min-w-11 rounded-lg border border-[#e8ded7]" disabled={busy || index === 0} onClick={() => void moveFilter(index, -1)}><ArrowUp size={16} className="mx-auto" /></button>
                      <button type="button" aria-label={`Turunkan urutan ${filter.name}`} className="min-h-11 min-w-11 rounded-lg border border-[#e8ded7]" disabled={busy || index === filters.length - 1} onClick={() => void moveFilter(index, 1)}><ArrowDown size={16} className="mx-auto" /></button>
                      <button type="button" aria-label={`Edit ${filter.name}`} className="min-h-11 min-w-11 rounded-lg border border-[#e8ded7] text-[#a6425d]" disabled={busy} onClick={() => editFilter(filter)}><Pencil size={16} className="mx-auto" /></button>
                      <button type="button" className="min-h-11 rounded-lg border border-[#e8ded7] px-3 text-xs font-medium text-[#765b5c]" disabled={busy} onClick={() => void toggleFilter(filter)}>{filter.active === false ? 'Tampilkan' : 'Sembunyikan'}</button>
                      <button type="button" aria-label={`Hapus ${filter.name}`} className="min-h-11 min-w-11 rounded-lg border border-red-100 text-red-700" disabled={busy} onClick={() => void removeFilter(filter)}><Trash2 size={16} className="mx-auto" /></button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>}
        </div>
      )}

      {busy && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/20" role="status" aria-label="Menyimpan perubahan"><div className="flex items-center gap-3 rounded-2xl bg-white px-5 py-4 shadow-xl"><LoaderCircle className="animate-spin text-[#a6425d]" /> Memproses…</div></div>}
      {toast && <div className={`fixed bottom-4 right-4 z-[90] max-w-[calc(100vw-2rem)] rounded-xl px-4 py-3 text-sm text-white shadow-xl ${toast.kind === 'success' ? 'bg-emerald-700' : 'bg-red-700'}`} role={toast.kind === 'error' ? 'alert' : 'status'}>{toast.message}</div>}
    </section>
  );
}

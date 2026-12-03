import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type PointerEvent } from 'react';
import { ArrowDown, ArrowUp, Copy, LoaderCircle, Pencil, Plus, Save, Trash2, Upload } from 'lucide-react';
import { fetchTemplatesForAdmin, saveTemplate, type AdminTemplate } from '@/lib/adminContent';
import { updateTemplatesCache } from '@/hooks/useTemplates';
import type { Slot, Template } from '@/types';

type Props = {
  onToast: (kind: 'success' | 'error', message: string) => void;
};

type Dimensions = { width: number; height: number };
type ResizeChoice = { old: Dimensions; next: Dimensions };
type DragState = {
  pointerId: number;
  mode: 'draw' | 'move' | 'resize';
  index: number;
  start: { x: number; y: number };
  initial: Slot;
  handle?: string;
};

const checkerStyle = {
  backgroundColor: '#fff',
  backgroundImage: 'linear-gradient(45deg,#ded8d2 25%,transparent 25%),linear-gradient(-45deg,#ded8d2 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#ded8d2 75%),linear-gradient(-45deg,transparent 75%,#ded8d2 75%)',
  backgroundSize: '18px 18px',
  backgroundPosition: '0 0,0 9px,9px -9px,-9px 0',
};
const samplePhoto = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="560" viewBox="0 0 420 560"><defs><linearGradient id="a" x2="0" y2="1"><stop stop-color="#f6c8bd"/><stop offset="1" stop-color="#f7e6bd"/></linearGradient></defs><rect width="420" height="560" fill="url(#a)"/><circle cx="330" cy="100" r="44" fill="#fff1ba"/><path d="M0 370 95 220l95 130 72-110 158 130v190H0Z" fill="#718a73"/><circle cx="210" cy="235" r="65" fill="#614b43"/><path d="M90 560c5-170 48-238 120-238s115 68 120 238Z" fill="#b5526b"/></svg>',
)}`;
const handlePositions = [
  ['nw', 'left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize'],
  ['n', 'left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize'],
  ['ne', 'right-0 top-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize'],
  ['e', 'right-0 top-1/2 translate-x-1/2 -translate-y-1/2 cursor-ew-resize'],
  ['se', 'right-0 bottom-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize'],
  ['s', 'left-1/2 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-ns-resize'],
  ['sw', 'left-0 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize'],
  ['w', 'left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize'],
] as const;

function makeUniqueId(name: string, templates: AdminTemplate[]) {
  const base = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'frame';
  let id = base;
  let suffix = 2;
  while (templates.some((template) => template.id === id)) id = `${base.slice(0, 54)}-${suffix++}`;
  return id;
}

function fitCoordinate(value: number, max: number) {
  return Math.max(0, Math.min(max, value));
}

function validateSlots(slots: Slot[], dimensions: Dimensions | null): string[] {
  if (!dimensions) return ['Unggah gambar frame terlebih dahulu.'];
  const errors: string[] = [];
  if (slots.length < 1) errors.push('Tambahkan minimal satu slot foto.');
  if (slots.length > 12) errors.push('Jumlah slot maksimal 12.');
  slots.forEach((slot, index) => {
    if (![slot.x, slot.y, slot.width, slot.height].every(Number.isFinite)) {
      errors.push(`Slot ${index + 1}: koordinat harus berupa angka.`);
      return;
    }
    if (slot.width <= 0 || slot.height <= 0) {
      errors.push(`Slot ${index + 1}: lebar dan tinggi harus lebih dari 0.`);
    }
    if (slot.x < 0 || slot.y < 0 || slot.x + slot.width > dimensions.width || slot.y + slot.height > dimensions.height) {
      errors.push(`Slot ${index + 1}: kotak harus berada di dalam gambar.`);
    }
    if (slot.width < dimensions.width * 0.05 || slot.height < dimensions.height * 0.05) {
      errors.push(`Slot ${index + 1}: lebar dan tinggi minimal 5% dari sisi gambar.`);
    }
  });
  return errors;
}

function publishTemplateCache(templates: AdminTemplate[]) {
  updateTemplatesCache(templates.filter((template) => template.active).map((template) => ({
    id: template.id,
    name: template.name,
    width: template.width,
    height: template.height,
    frameImageUrl: template.frameImageUrl,
    thumbnailUrl: template.thumbnailUrl,
    category: template.category,
    slots: template.slots,
  })));
}

export function FrameAdminPanel({ onToast }: Props) {
  const [templates, setTemplates] = useState<AdminTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [name, setName] = useState('');
  const [frameUrl, setFrameUrl] = useState('');
  const [frameFile, setFrameFile] = useState<File | undefined>();
  const [framePath, setFramePath] = useState('');
  const [dimensions, setDimensions] = useState<Dimensions | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [autoCount, setAutoCount] = useState(4);
  const [resizeChoice, setResizeChoice] = useState<ResizeChoice | null>(null);
  const [warning, setWarning] = useState('');
  const [formError, setFormError] = useState('');
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const loadTemplates = async () => {
    setLoading(true);
    try {
      const loaded = await fetchTemplatesForAdmin();
      setTemplates(loaded);
      publishTemplateCache(loaded);
    } catch (error) {
      console.error('[Admin templates] Gagal memuat frame:', error);
      onToast('error', error instanceof Error ? error.message : 'Gagal memuat daftar frame.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTemplates();
  }, []);

  useEffect(() => {
    if (!frameUrl.startsWith('blob:')) return;
    return () => URL.revokeObjectURL(frameUrl);
  }, [frameUrl]);

  const derivedId = editingId || makeUniqueId(name, templates);
  const validationErrors = useMemo(() => validateSlots(slots, dimensions), [dimensions, slots]);
  const checkerThumbnail = (url: string, alt: string) => (
    <div className="flex aspect-[4/3] min-h-28 items-center justify-center overflow-hidden rounded-xl border border-[#e8ded7]" style={checkerStyle}>
      <img src={url} alt={alt} className="max-h-full max-w-full object-contain" />
    </div>
  );

  const resetForm = () => {
    setFormOpen(false);
    setEditingId('');
    setName('');
    setFrameUrl('');
    setFrameFile(undefined);
    setFramePath('');
    setDimensions(null);
    setSlots([]);
    setSelectedSlot(null);
    setAutoCount(4);
    setResizeChoice(null);
    setWarning('');
    setFormError('');
  };

  const startNew = () => {
    resetForm();
    setFormOpen(true);
    setFormError('');
  };

  const edit = (template: AdminTemplate) => {
    setFormOpen(true);
    setEditingId(template.id);
    setName(template.name);
    setFrameUrl(template.frameImageUrl);
    setFrameFile(undefined);
    setFramePath(template.framePath);
    setDimensions({ width: template.width, height: template.height });
    setSlots(template.slots.map((slot) => ({ ...slot })));
    setSelectedSlot(null);
    setAutoCount(template.slots.length);
    setResizeChoice(null);
    setWarning('');
    setFormError('');
  };

  const chooseFrame = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type)) {
      onToast('error', 'Format frame harus PNG, WebP, atau JPG.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      onToast('error', 'Ukuran frame maksimal 5 MB.');
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const nextDimensions = { width: image.naturalWidth, height: image.naturalHeight };
      if (nextDimensions.width <= 0 || nextDimensions.height <= 0) {
        URL.revokeObjectURL(previewUrl);
        onToast('error', 'Ukuran gambar frame tidak valid.');
        return;
      }
      if (dimensions && (dimensions.width !== nextDimensions.width || dimensions.height !== nextDimensions.height)) {
        setResizeChoice({ old: dimensions, next: nextDimensions });
      } else {
        setResizeChoice(null);
      }
      setFrameFile(file);
      setFrameUrl(previewUrl);
      setDimensions(nextDimensions);
      setWarning(file.size > 1024 * 1024 || nextDimensions.width > 2400
        ? `Perhatian: ${file.size > 1024 * 1024 ? 'ukuran file lebih dari 1 MB' : ''}${file.size > 1024 * 1024 && nextDimensions.width > 2400 ? ' dan ' : ''}${nextDimensions.width > 2400 ? 'lebar gambar lebih dari 2400 px' : ''}; frame dapat dimuat lebih lambat.`
        : '');
      setFormError('');
    };
    image.onerror = () => {
      URL.revokeObjectURL(previewUrl);
      onToast('error', 'Gambar frame tidak dapat dibaca.');
    };
    image.src = previewUrl;
  };

  const resolveResizeChoice = (choice: 'scale' | 'redraw') => {
    if (!resizeChoice) return;
    if (choice === 'scale') {
      const scaleX = resizeChoice.next.width / resizeChoice.old.width;
      const scaleY = resizeChoice.next.height / resizeChoice.old.height;
      setSlots((current) => current.map((slot) => ({
        x: slot.x * scaleX,
        y: slot.y * scaleY,
        width: slot.width * scaleX,
        height: slot.height * scaleY,
      })));
    } else {
      setSlots([]);
      setSelectedSlot(null);
    }
    setResizeChoice(null);
  };

  const pointFromEvent = (event: PointerEvent<HTMLElement>) => {
    const viewport = viewportRef.current;
    const bounds = viewport?.getBoundingClientRect();
    if (!viewport || !bounds || !dimensions) return null;
    return {
      x: fitCoordinate((event.clientX - bounds.left - viewport.clientLeft) * dimensions.width / viewport.clientWidth, dimensions.width),
      y: fitCoordinate((event.clientY - bounds.top - viewport.clientTop) * dimensions.height / viewport.clientHeight, dimensions.height),
    };
  };

  const startDraw = (event: PointerEvent<HTMLDivElement>) => {
    if (saving || resizeChoice || !dimensions || slots.length >= 12 || event.button !== 0 && event.pointerType === 'mouse') {
      if (slots.length >= 12) onToast('error', 'Jumlah slot maksimal 12.');
      return;
    }
    const point = pointFromEvent(event);
    if (!point) return;
    const index = slots.length;
    const initial = { x: point.x, y: point.y, width: 1, height: 1 };
    dragRef.current = { pointerId: event.pointerId, mode: 'draw', index, start: point, initial };
    setSelectedSlot(index);
    setSlots((current) => [...current, initial]);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const startSlotGesture = (event: PointerEvent<HTMLElement>, mode: 'move' | 'resize', index: number, handle?: string) => {
    if (saving || !dimensions) return;
    event.preventDefault();
    event.stopPropagation();
    const point = pointFromEvent(event);
    const initial = slots[index];
    if (!point || !initial) return;
    dragRef.current = { pointerId: event.pointerId, mode, index, start: point, initial, handle };
    setSelectedSlot(index);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveSlotGesture = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !dimensions) return;
    const point = pointFromEvent(event);
    if (!point) return;
    const dx = point.x - drag.start.x;
    const dy = point.y - drag.start.y;
    setSlots((current) => current.map((slot, index) => {
      if (index !== drag.index) return slot;
      if (drag.mode === 'draw') {
        return {
          x: Math.min(drag.start.x, point.x),
          y: Math.min(drag.start.y, point.y),
          width: Math.abs(dx),
          height: Math.abs(dy),
        };
      }
      if (drag.mode === 'move') {
        return {
          ...drag.initial,
          x: fitCoordinate(drag.initial.x + dx, dimensions.width - drag.initial.width),
          y: fitCoordinate(drag.initial.y + dy, dimensions.height - drag.initial.height),
        };
      }
      let left = drag.initial.x;
      let top = drag.initial.y;
      let right = drag.initial.x + drag.initial.width;
      let bottom = drag.initial.y + drag.initial.height;
      if (drag.handle?.includes('w')) left = fitCoordinate(drag.initial.x + dx, right - 1);
      if (drag.handle?.includes('e')) right = Math.max(left + 1, fitCoordinate(drag.initial.x + drag.initial.width + dx, dimensions.width));
      if (drag.handle?.includes('n')) top = fitCoordinate(drag.initial.y + dy, bottom - 1);
      if (drag.handle?.includes('s')) bottom = Math.max(top + 1, fitCoordinate(drag.initial.y + drag.initial.height + dy, dimensions.height));
      return { x: left, y: top, width: right - left, height: bottom - top };
    }));
  };

  const finishSlotGesture = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (drag.mode === 'draw') {
      const drawn = slots[drag.index];
      const keep = Boolean(drawn && drawn.width >= 1 && drawn.height >= 1);
      if (!keep) setSlots((current) => current.filter((_, index) => index !== drag.index));
      setSelectedSlot(keep ? drag.index : null);
    }
  };

  const updateSelectedSlot = (key: keyof Slot, value: number) => {
    if (selectedSlot === null) return;
    setSlots((current) => current.map((slot, index) => index === selectedSlot ? { ...slot, [key]: value } : slot));
  };

  const deleteSelectedSlot = () => {
    if (selectedSlot === null) return;
    setSlots((current) => current.filter((_, index) => index !== selectedSlot));
    setSelectedSlot(null);
  };

  const duplicateSelectedSlot = () => {
    if (selectedSlot === null || !dimensions || slots.length >= 12) return;
    const source = slots[selectedSlot];
    if (!source) return;
    const clone = {
      ...source,
      x: fitCoordinate(source.x + Math.max(1, Math.round(dimensions.width * 0.02)), dimensions.width - source.width),
      y: fitCoordinate(source.y + Math.max(1, Math.round(dimensions.height * 0.02)), dimensions.height - source.height),
    };
    setSlots((current) => [...current, clone]);
    setSelectedSlot(slots.length);
  };

  const autoArrange = () => {
    if (!dimensions) return;
    const count = Math.max(1, Math.min(12, Math.floor(autoCount)));
    const slotHeight = dimensions.height / count;
    setSlots(Array.from({ length: count }, (_, index) => ({
      x: 0,
      y: index * slotHeight,
      width: dimensions.width,
      height: slotHeight,
    })));
    setSelectedSlot(0);
  };

  const persistTemplate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError('');
    const trimmedName = name.trim();
    const errors = validateSlots(slots, dimensions);
    if (!trimmedName) errors.unshift('Nama frame wajib diisi.');
    if (!frameFile && !framePath) errors.unshift('Pilih gambar frame terlebih dahulu.');
    if (resizeChoice) errors.unshift('Pilih skalakan slot atau gambar ulang sebelum menyimpan.');
    if (errors.length) {
      setFormError(errors[0]);
      return;
    }
    if (!dimensions) return;
    const id = editingId || makeUniqueId(trimmedName, templates);
    const template: Template = {
      id,
      name: trimmedName,
      width: dimensions.width,
      height: dimensions.height,
      frameImageUrl: frameUrl,
      thumbnailUrl: frameUrl,
      category: 'Custom',
      slots: slots.map((slot) => ({ ...slot })),
    };
    const existingIndex = templates.findIndex((item) => item.id === id);
    const sortOrder = existingIndex >= 0 ? existingIndex : templates.length;
    const active = existingIndex >= 0 ? templates[existingIndex].active : true;

    setSaving(true);
    try {
      const result = await saveTemplate(template, sortOrder, active, framePath, frameFile);
      const updated = templates.filter((item) => item.id !== result.template.id);
      updated.splice(Math.min(sortOrder, updated.length), 0, result.template);
      const ordered = updated.map((item, index) => ({ ...item, sortOrder: index }));
      setTemplates(ordered);
      publishTemplateCache(ordered);
      resetForm();
      onToast('success', result.cleanupWarning
        ? `Frame tersimpan. ${result.cleanupWarning}`
        : `Frame "${trimmedName}" berhasil disimpan.`);
    } catch (error) {
      console.error('[Admin templates] Gagal menyimpan frame:', error);
      setFormError(error instanceof Error ? error.message : 'Gagal menyimpan frame.');
      onToast('error', error instanceof Error ? error.message : 'Gagal menyimpan frame.');
    } finally {
      setSaving(false);
    }
  };

  const toggleTemplate = async (template: AdminTemplate) => {
    const active = !template.active;
    setSaving(true);
    try {
      const result = await saveTemplate(template, template.sortOrder, active, template.framePath);
      const updated = templates.map((item) => item.id === template.id ? result.template : item);
      setTemplates(updated);
      publishTemplateCache(updated);
      onToast('success', `Frame ${active ? 'ditampilkan' : 'disembunyikan'}.`);
    } catch (error) {
      console.error('[Admin templates] Gagal mengubah status frame:', error);
      onToast('error', error instanceof Error ? error.message : 'Gagal mengubah status frame.');
    } finally {
      setSaving(false);
    }
  };

  const moveTemplate = async (index: number, offset: -1 | 1) => {
    const target = index + offset;
    if (target < 0 || target >= templates.length) return;
    const ordered = [...templates];
    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    const next = ordered.map((item, sortOrder) => ({ ...item, sortOrder }));
    setSaving(true);
    try {
      await Promise.all([next[index], next[target]].map((template) =>
        saveTemplate(template, template.sortOrder, template.active, template.framePath)));
      setTemplates(next);
      publishTemplateCache(next);
      onToast('success', 'Urutan frame diperbarui.');
    } catch (error) {
      console.error('[Admin templates] Gagal mengurutkan frame:', error);
      onToast('error', error instanceof Error ? error.message : 'Gagal mengubah urutan frame.');
      void loadTemplates();
    } finally {
      setSaving(false);
    }
  };

  const previewSlots = dimensions && slots.length > 0
    ? slots.map((slot, index) => (
      <div key={`preview-${index}`} className="absolute overflow-hidden" style={{
        left: `${slot.x / dimensions.width * 100}%`,
        top: `${slot.y / dimensions.height * 100}%`,
        width: `${slot.width / dimensions.width * 100}%`,
        height: `${slot.height / dimensions.height * 100}%`,
      }}>
        <img src={samplePhoto} alt="" className="h-full w-full object-cover" />
      </div>
    ))
    : null;

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Frame</h2>
          <p className="mt-1 text-sm text-[#82756e]">Tambah dan atur frame serta area foto dalam satuan piksel gambar asli.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#e8ded7] bg-white px-4 text-sm font-semibold text-[#655752]" onClick={() => void loadTemplates()} disabled={loading || saving}>
            {loading ? <LoaderCircle size={16} className="animate-spin" /> : 'Muat ulang'}
          </button>
          <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#a6425d] px-4 text-sm font-semibold text-white hover:bg-[#87354c]" onClick={startNew} disabled={loading || saving}>
            <Plus size={17} /> Tambah frame
          </button>
        </div>
      </header>

      {loading ? (
        <div className="flex min-h-40 items-center justify-center gap-3 text-sm text-[#82756e]" role="status">
          <LoaderCircle size={20} className="animate-spin" /> Memuat frame…
        </div>
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(17rem,.75fr)_minmax(0,1.25fr)]">
          <div className="space-y-3">
            {templates.length === 0 && <p className="rounded-xl border border-dashed border-[#e8ded7] p-6 text-center text-sm text-[#82756e]">Belum ada template di Supabase.</p>}
            {templates.map((template, index) => (
              <article key={template.id} className={`rounded-2xl border bg-white p-3 sm:p-4 ${template.active ? 'border-[#e8ded7]' : 'border-amber-300 bg-amber-50/50'}`}>
                {checkerThumbnail(template.frameImageUrl, `Pratinjau ${template.name}`)}
                <div className="mt-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold">{template.name}</h3>
                    <p className="mt-1 text-xs text-[#82756e]">{template.slots.length} slot · {template.width} × {template.height} px · ID: {template.id}</p>
                    <p className={`mt-1 text-xs font-medium ${template.active ? 'text-emerald-700' : 'text-amber-800'}`}>{template.active ? 'Aktif' : 'Disembunyikan'}</p>
                  </div>
                  {!template.active && <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-semibold text-amber-900">Tidak tampil di aplikasi</span>}
                </div>
                <div className="mt-3 flex flex-wrap gap-1">
                  <button type="button" aria-label={`Naikkan ${template.name}`} className="min-h-11 min-w-11 rounded-lg border border-[#e8ded7]" onClick={() => void moveTemplate(index, -1)} disabled={saving || index === 0}><ArrowUp size={16} className="mx-auto" /></button>
                  <button type="button" aria-label={`Turunkan ${template.name}`} className="min-h-11 min-w-11 rounded-lg border border-[#e8ded7]" onClick={() => void moveTemplate(index, 1)} disabled={saving || index === templates.length - 1}><ArrowDown size={16} className="mx-auto" /></button>
                  <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#e8ded7] px-3 text-xs font-semibold text-[#a6425d]" onClick={() => edit(template)} disabled={saving}><Pencil size={14} /> Ubah</button>
                  <button type="button" className="min-h-11 rounded-lg border border-[#e8ded7] px-3 text-xs font-semibold text-[#765b5c]" onClick={() => void toggleTemplate(template)} disabled={saving}>{template.active ? 'Sembunyikan' : 'Tampilkan'}</button>
                </div>
              </article>
            ))}
          </div>

          {formOpen ? (
            <form onSubmit={(event) => void persistTemplate(event)} className="min-w-0 space-y-5 rounded-2xl border border-[#e8ded7] bg-white p-4 sm:p-6">
              <div>
                <h3 className="text-lg font-semibold">{editingId ? 'Ubah frame' : 'Tambah frame'}</h3>
                <p className="mt-1 text-sm text-[#82756e]">ID dibuat otomatis dari nama dan tidak dapat diubah setelah frame dibuat.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-medium">
                  Nama frame
                  <input required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} className="min-h-11 w-full rounded-xl border border-[#e8ded7] px-3 text-base outline-none focus:border-[#a6425d]" />
                </label>
                <label className="space-y-1.5 text-sm font-medium">
                  ID
                  <input readOnly value={derivedId} className="min-h-11 w-full rounded-xl border border-[#e8ded7] bg-[#f7f2ef] px-3 text-sm text-[#82756e]" />
                </label>
              </div>

              <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#c9aeb0] bg-[#fff8f3] px-3 text-sm font-medium text-[#765b5c] hover:border-[#a6425d]">
                <Upload size={17} /> {frameFile ? frameFile.name : editingId ? 'Ganti gambar frame (opsional)' : 'Pilih gambar frame'}
                <input type="file" className="sr-only" accept="image/png,image/webp,image/jpeg" onChange={chooseFrame} />
              </label>
              <p className="text-xs text-[#82756e]">PNG, WebP, JPG · maks. 5 MB. Ukuran piksel dibaca otomatis dari gambar.</p>
              {warning && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{warning}</p>}

              {resizeChoice && (
                <fieldset className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
                  <legend className="px-1 text-sm font-semibold text-amber-950">Ukuran gambar berubah</legend>
                  <p className="text-sm text-amber-900">Frame baru berukuran {resizeChoice.next.width} × {resizeChoice.next.height} px. Pilih tindakan untuk slot yang sudah ada:</p>
                  <div className="flex flex-wrap gap-3">
                    <button type="button" className="min-h-11 rounded-lg bg-amber-900 px-3 text-sm font-semibold text-white" onClick={() => resolveResizeChoice('scale')}>Skalakan slot proporsional</button>
                    <button type="button" className="min-h-11 rounded-lg border border-amber-800 px-3 text-sm font-semibold text-amber-950" onClick={() => resolveResizeChoice('redraw')}>Gambar ulang slot</button>
                  </div>
                </fieldset>
              )}

              {dimensions && frameUrl && !resizeChoice && (
                <div className="space-y-4">
                  <div>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="font-semibold">Editor slot visual</h4>
                        <p className="text-xs text-[#82756e]">Tarik area kosong untuk membuat slot. Geser kotak atau gunakan handle untuk mengubah ukuran.</p>
                      </div>
                      <span className="rounded-full bg-[#f4ece8] px-3 py-1 text-xs font-medium">{dimensions.width} × {dimensions.height} px</span>
                    </div>

                    <div
                      ref={viewportRef}
                      className="relative mx-auto w-full max-w-[680px] select-none overflow-hidden rounded-xl border border-[#d9cfc8]"
                      style={{ ...checkerStyle, width: `min(100%, calc(65dvh * ${dimensions.width / dimensions.height}))`, aspectRatio: `${dimensions.width} / ${dimensions.height}`, touchAction: 'none' }}
                      onPointerDown={startDraw}
                      onPointerMove={moveSlotGesture}
                      onPointerUp={finishSlotGesture}
                      onPointerCancel={finishSlotGesture}
                    >
                      {previewSlots}
                      <img src={frameUrl} alt="Lapisan frame" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full object-fill" />
                      {slots.map((slot, index) => (
                        <button
                          key={`slot-${index}`}
                          type="button"
                          aria-label={`Slot ${index + 1}; klik atau tarik untuk memilih dan menggeser`}
                          aria-pressed={selectedSlot === index}
                          onPointerDown={(event) => startSlotGesture(event, 'move', index)}
                          onClick={() => setSelectedSlot(index)}
                          className={`absolute touch-none border-2 text-left text-xs font-bold text-white ${selectedSlot === index ? 'z-20 border-[#ffd766] bg-[#a6425d]/35' : 'z-10 border-white/90 bg-[#a6425d]/20'}`}
                          style={{
                            left: `${slot.x / dimensions.width * 100}%`,
                            top: `${slot.y / dimensions.height * 100}%`,
                            width: `${slot.width / dimensions.width * 100}%`,
                            height: `${slot.height / dimensions.height * 100}%`,
                          }}
                        >
                          <span className="absolute left-1 top-1 rounded bg-[#302a29]/80 px-1.5 py-1 text-[10px] leading-none">Slot {index + 1}</span>
                          {selectedSlot === index && handlePositions.map(([handle, position]) => (
                            <span
                              key={handle}
                              aria-hidden="true"
                              className={`absolute block h-3 w-3 rounded-full border border-[#a6425d] bg-white ${position}`}
                              onPointerDown={(event) => startSlotGesture(event, 'resize', index, handle)}
                            />
                          ))}
                        </button>
                      ))}
                      {slots.length === 0 && <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"><span className="rounded-full bg-black/65 px-4 py-2 text-center text-sm font-semibold text-white">Tarik pada gambar untuk membuat slot</span></div>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-end gap-2">
                    <label className="space-y-1 text-xs font-medium">Jumlah
                      <input type="number" min={1} max={12} value={autoCount} onChange={(event) => setAutoCount(Number(event.target.value))} className="block h-11 w-20 rounded-lg border border-[#e8ded7] px-2 text-base" />
                    </label>
                    <button type="button" className="min-h-11 rounded-lg border border-[#e8ded7] px-3 text-sm font-semibold" onClick={autoArrange} disabled={saving}>Rata otomatis</button>
                    <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#e8ded7] px-3 text-sm font-semibold" onClick={duplicateSelectedSlot} disabled={saving || selectedSlot === null || slots.length >= 12}><Copy size={15} /> Duplikat slot</button>
                    <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-red-200 px-3 text-sm font-semibold text-red-700" onClick={deleteSelectedSlot} disabled={saving || selectedSlot === null}><Trash2 size={15} /> Hapus slot</button>
                  </div>

                  {selectedSlot !== null && slots[selectedSlot] && (
                    <div className="rounded-xl border border-[#e8ded7] p-3">
                      <h5 className="mb-3 text-sm font-semibold">Slot {selectedSlot + 1} · koordinat gambar asli (px)</h5>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {([
                          ['x', 'X'], ['y', 'Y'], ['width', 'Lebar'], ['height', 'Tinggi'],
                        ] as Array<[keyof Slot, string]>).map(([key, label]) => (
                          <label key={key} className="space-y-1 text-xs font-medium">{label}
                            <input type="number" step="1" value={slots[selectedSlot][key]} onChange={(event) => updateSelectedSlot(key, Number(event.target.value))} className="block h-11 w-full rounded-lg border border-[#e8ded7] px-2 text-base" />
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-2 rounded-xl border border-[#e8ded7] p-3">
                    <h5 className="text-sm font-semibold">Pratinjau hasil dengan foto contoh</h5>
                    <div className="relative mx-auto w-full max-w-[240px] overflow-hidden rounded-lg border border-[#e8ded7]" style={{ ...checkerStyle, aspectRatio: `${dimensions.width} / ${dimensions.height}` }}>
                      {previewSlots}
                      <img src={frameUrl} alt={`Hasil pratinjau frame ${name || 'baru'}`} className="absolute inset-0 h-full w-full object-fill" />
                    </div>
                  </div>

                  {validationErrors.length > 0 && <ul className="space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900" role="status">{validationErrors.map((error) => <li key={error}>• {error}</li>)}</ul>}
                </div>
              )}

              {formError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{formError}</p>}
              <div className="flex flex-wrap gap-2 border-t border-[#eee5df] pt-4">
                <button type="submit" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#a6425d] px-4 text-sm font-semibold text-white hover:bg-[#87354c] disabled:opacity-50" disabled={saving || !dimensions || !!resizeChoice || validationErrors.length > 0}>
                  {saving ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />} Simpan frame
                </button>
                <button type="button" className="min-h-11 rounded-xl border border-[#e8ded7] px-4 text-sm" onClick={resetForm} disabled={saving}>Batal</button>
              </div>
            </form>
          ) : (
            <div className="flex min-h-60 flex-col items-center justify-center rounded-2xl border border-dashed border-[#e8ded7] p-6 text-center text-sm text-[#82756e]">
              <p>Pilih frame untuk mengubah slot atau tambahkan frame baru.</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

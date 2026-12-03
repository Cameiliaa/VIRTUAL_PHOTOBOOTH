import { useCallback, useEffect, useRef, useState } from 'react';
import { Canvas, FabricImage, FabricObject, IText, Line, PencilBrush, Point, Rect, Shadow, filters, util } from 'fabric';
import { ArrowRight, Bold, Camera, Check, Copy, Download, FlipHorizontal2, FlipVertical2, Italic, Layers, Minus, MousePointer2, Palette, Pencil, Plus, Redo2, RotateCcw, RotateCw, Smile, Sparkles, Trash2, Undo2 } from 'lucide-react';
import type { PhotoFilter, Sticker, Template } from '@/types';
import { composePhotoBase, loadEditorImage } from '@/data/editorAssets';
import { isValidCssFilter } from '@/lib/adminContent';
import { BackButton } from '@/components/BackButton';
import './PhotoEditor.css';

interface PhotoEditorProps {
  photos: string[];
  photoGroups?: string[][];
  template: Template;
  effects: PhotoFilter[];
  stickers: Sticker[];
  onSave: (finalDataUrl: string) => void | Promise<void>;
  onCancel: () => void;
  onAdminLogoClick?: () => void;
  onAdminLogoPointerDown?: (pointerType: string) => void;
  onAdminLogoPointerUp?: () => void;
  registerBackHandler?: (handler: () => void) => () => void;
  leaveConfirmation?: { title: string; message: string; actionLabel: string };
}
type Panel = 'effects' | 'stickers' | 'draw' | 'photo' | 'text';
type Brush = 'pencil' | 'pen' | 'marker';
type Snapshot = { effect: string; objects: Record<string, unknown>[] };
const COLORS = ['#a6425d', '#302a29', '#fffaf2', '#d7a94b', '#7b916e', '#7799b6', '#aa91bd', '#ed9bac'];
const objectStyle = { cornerColor: '#a6425d', cornerStrokeColor: '#fff8f3', borderColor: '#a6425d', cornerSize: 11, touchCornerSize: 26, transparentCorners: false, padding: 5, minScaleLimit: 0.02, lockScalingFlip: true };
const transientObjectTypes = new Set(['crop-overlay', 'snap-guide']);
const SAFE_FONTS = ['Arial', 'Georgia', 'Verdana', 'Trebuchet MS', 'Courier New'];
type PhotoData = {
  type?: string;
  originalSrc?: string;
  slotIndex?: number;
  participantIndex?: number;
  participantCount?: number;
  id?: string;
  displayMode?: 'contain' | 'cover';
  adjustments?: { brightness: number; contrast: number; saturation: number };
};
type PhotoImage = FabricImage & { data: PhotoData };
type PhotoSources = { images: HTMLImageElement[][]; frame: HTMLImageElement };
type FabricPhotoFilter =
  | InstanceType<typeof filters.Brightness>
  | InstanceType<typeof filters.Contrast>
  | InstanceType<typeof filters.Grayscale>
  | InstanceType<typeof filters.HueRotation>
  | InstanceType<typeof filters.Saturation>
  | InstanceType<typeof filters.Sepia>;

FabricObject.customProperties = [...new Set([...FabricObject.customProperties, 'data'])];

function clampFilterValue(value: number) {
  return Math.max(-1, Math.min(1, value));
}

function cssAngleToTurns(value: string) {
  const angle = Number.parseFloat(value);
  if (value.endsWith('turn')) return angle;
  if (value.endsWith('rad')) return angle / (2 * Math.PI);
  return angle / 360;
}

function getFabricFallbackFilters(value: string): FabricPhotoFilter[] {
  const parsed = Array.from(value.matchAll(/([a-z-]+)\(([^)]+)\)/gi));
  const result: FabricPhotoFilter[] = [];
  for (const [, name, rawValue] of parsed) {
    const filterName = name.toLowerCase();
    const amount = Number.parseFloat(rawValue);
    if (!Number.isFinite(amount)) continue;
    const normalized = rawValue.trim().endsWith('%') ? amount / 100 : amount;
    if (filterName === 'brightness') result.push(new filters.Brightness({ brightness: clampFilterValue(normalized - 1) }));
    else if (filterName === 'contrast') result.push(new filters.Contrast({ contrast: clampFilterValue(normalized - 1) }));
    else if (filterName === 'saturate') result.push(new filters.Saturation({ saturation: clampFilterValue(normalized - 1) }));
    else if (filterName === 'grayscale' && normalized > 0) result.push(new filters.Grayscale());
    else if (filterName === 'sepia' && normalized > 0) result.push(new filters.Sepia());
    else if (filterName === 'hue-rotate') result.push(new filters.HueRotation({ rotation: cssAngleToTurns(rawValue) }));
  }
  return result;
}

export function PhotoEditor({ photos, photoGroups, template, effects, stickers, onSave, onCancel, onAdminLogoClick, onAdminLogoPointerDown, onAdminLogoPointerUp, registerBackHandler, leaveConfirmation }: PhotoEditorProps) {
  const photosKey = photoGroups
    ? photoGroups.map((group) => group.join('|')).join('||')
    : photos.join('|');
  const mountRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<Canvas | null>(null);
  const photosRef = useRef(photos);
  const photoGroupsRef = useRef(photoGroups);
  const templateRef = useRef(template);
  const effectsRef = useRef(effects);
  const stickersRef = useRef(stickers);
  const sources = useRef<PhotoSources | null>(null);
  const originalImages = useRef(new Map<string, HTMLImageElement>());
  const cropOverlay = useRef<Rect | null>(null);
  const cropPhoto = useRef<PhotoImage | null>(null);
  const cropRatioRef = useRef<number | null>(null);
  const cropModeRef = useRef(false);
  const snapGuides = useRef<Line[]>([]);
  photosRef.current = photos;
  photoGroupsRef.current = photoGroups;
  templateRef.current = template;
  effectsRef.current = effects;
  stickersRef.current = stickers;
  const currentEffects = effectsRef.current;
  const currentStickers = stickersRef.current;
  const history = useRef<Snapshot[]>([]);
  const historyIndex = useRef(-1);
  const effectRef = useRef('original');
  const locked = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<Panel>('effects');
  const [drawing, setDrawing] = useState(false);
  const [brush, setBrush] = useState<Brush>('pencil');
  const [color, setColor] = useState(COLORS[0]);
  const [size, setSize] = useState(6);
  const [effect, setEffect] = useState('original');
  const [selected, setSelected] = useState(false);
  const [objectScale, setObjectScale] = useState(100);
  const [objectAngle, setObjectAngle] = useState(0);
  const [undoState, setUndoState] = useState({ undo: false, redo: false });
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [zoom, setZoom] = useState('fit');
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [cropMode, setCropMode] = useState(false);
  const [cropRatio, setCropRatio] = useState('free');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [photoAdjustments, setPhotoAdjustments] = useState({ brightness: 0, contrast: 0, saturation: 0 });
  const [selectedIsPhoto, setSelectedIsPhoto] = useState(false);
  const [selectedIsText, setSelectedIsText] = useState(false);
  const [textFont, setTextFont] = useState(SAFE_FONTS[0]);
  const [textSize, setTextSize] = useState(48);
  const [textColor, setTextColor] = useState('#ffffff');
  const [textBold, setTextBold] = useState(false);
  const [textItalic, setTextItalic] = useState(false);
  const [textShadow, setTextShadow] = useState(true);
  const snapEnabledRef = useRef(snapEnabled);
  snapEnabledRef.current = snapEnabled;

  useEffect(() => {
    if (!registerBackHandler) return;
    return registerBackHandler(() => setConfirmLeave(true));
  }, [registerBackHandler]);

  const updateHistoryButtons = useCallback(() => setUndoState({ undo: historyIndex.current > 0, redo: historyIndex.current < history.current.length - 1 }), []);
  const record = useCallback(() => {
    const board = boardRef.current;
    if (!board || locked.current) return;
    const snapshot: Snapshot = {
      effect: effectRef.current,
      objects: board.getObjects().filter(object => !transientObjectTypes.has((object as FabricObject & { data?: PhotoData }).data?.type || '')).map(object => {
        const serialized = object.toObject() as Record<string, unknown>;
        const data = (object as FabricObject & { data?: PhotoData }).data;
        if (data?.type === 'photo-slot' && data.originalSrc) {
          serialized.src = data.originalSrc;
          serialized.filters = [];
        }
        return serialized;
      }),
    };
    if (JSON.stringify(snapshot) === JSON.stringify(history.current[historyIndex.current])) return;
    history.current = history.current.slice(0, historyIndex.current + 1);
    history.current.push(snapshot);
    if (history.current.length > 40) history.current.shift();
    historyIndex.current = history.current.length - 1;
    updateHistoryButtons();
  }, [updateHistoryButtons]);
  const updateSelection = useCallback(() => {
    const object = boardRef.current?.getActiveObject();
    setSelected(!!object);
    const data = (object as FabricObject & { data?: PhotoData } | undefined)?.data;
    setSelectedIsPhoto(data?.type === 'photo-slot');
    setSelectedIsText(object instanceof IText);
    if (object) {
      setObjectScale(Math.round(object.scaleX * 100));
      setObjectAngle(Math.round(object.angle));
    }
    if (data?.type === 'photo-slot') {
      setPhotoAdjustments(data.adjustments || { brightness: 0, contrast: 0, saturation: 0 });
    }
    if (object instanceof IText) {
      setTextFont(object.fontFamily || SAFE_FONTS[0]);
      setTextSize(object.fontSize || 48);
      setTextColor(typeof object.fill === 'string' ? object.fill : '#ffffff');
      setTextBold(object.fontWeight === 'bold' || object.fontWeight === 700);
      setTextItalic(object.fontStyle === 'italic');
      setTextShadow(!!object.shadow);
    }
  }, []);
  const applyEffectToPhotos = useCallback((id: string): boolean => {
    const board = boardRef.current;
    if (!board || !sources.current) return false;
    const item = effectsRef.current.find(effectItem => effectItem.id === id);
    const cssFilter = id === 'original' ? 'none' : item?.filter;
    if (!cssFilter || !isValidCssFilter(cssFilter)) return false;
    const supportsCanvasFilter = typeof CanvasRenderingContext2D !== 'undefined'
      && 'filter' in CanvasRenderingContext2D.prototype;
    board.getObjects().forEach(object => {
      const photo = object as FabricImage & { data?: PhotoData };
      if (photo.data?.type !== 'photo-slot' || !photo.data.originalSrc) return;
      const originalImage = originalImages.current.get(photo.data.originalSrc);
      if (!originalImage) throw new Error(`Foto asli tidak tersedia untuk ${photo.data.originalSrc}`);

      const transform = {
        left: photo.left,
        top: photo.top,
        width: photo.width,
        height: photo.height,
        scaleX: photo.scaleX,
        scaleY: photo.scaleY,
        cropX: photo.cropX,
        cropY: photo.cropY,
        angle: photo.angle,
        flipX: photo.flipX,
        flipY: photo.flipY,
        skewX: photo.skewX,
        skewY: photo.skewY,
      };

      photo.filters = [];
      if (cssFilter === 'none') {
        photo.setElement(originalImage, { width: originalImage.naturalWidth, height: originalImage.naturalHeight });
      } else if (supportsCanvasFilter) {
        const canvas = document.createElement('canvas');
        canvas.width = originalImage.naturalWidth;
        canvas.height = originalImage.naturalHeight;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas tidak tersedia untuk menerapkan efek.');
        context.filter = cssFilter;
        context.drawImage(originalImage, 0, 0);
        photo.setElement(canvas, { width: originalImage.naturalWidth, height: originalImage.naturalHeight });
      } else {
        photo.setElement(originalImage, { width: originalImage.naturalWidth, height: originalImage.naturalHeight });
        photo.filters = getFabricFallbackFilters(cssFilter);
      }

      photo.set(transform);
      const adjustments = photo.data.adjustments || { brightness: 0, contrast: 0, saturation: 0 };
      if (adjustments.brightness) photo.filters.push(new filters.Brightness({ brightness: adjustments.brightness }));
      if (adjustments.contrast) photo.filters.push(new filters.Contrast({ contrast: adjustments.contrast }));
      if (adjustments.saturation) photo.filters.push(new filters.Saturation({ saturation: adjustments.saturation }));
      if (photo.filters.length) photo.applyFilters();
      photo.setCoords();
    });
    board.requestRenderAll();
    return true;
  }, []);

  const setBase = useCallback((id: string) => {
    const board = boardRef.current;
    if (!board || !sources.current) return;
    const currentTemplate = templateRef.current;
    if (!applyEffectToPhotos(id)) {
      setError('Efek foto tidak valid dan tidak diterapkan.');
      return;
    }
    const base = composePhotoBase(currentTemplate, [], sources.current.frame, id, effectsRef.current);
    const previous = board.backgroundImage;
    board.backgroundImage = new FabricImage(base, { originX: 'left', originY: 'top', left: 0, top: 0, selectable: false, evented: false });
    previous?.dispose();
    effectRef.current = id;
    setEffect(id);
    setError('');
    board.requestRenderAll();
  }, [applyEffectToPhotos]);

  useEffect(() => {
    if (!mountRef.current) return;
    let cancelled = false;
    const currentTemplate = templateRef.current;

    const element = document.createElement('canvas');
    element.setAttribute('aria-label', 'Area edit foto: geser, ubah ukuran, putar stiker, atau menggambar');
    mountRef.current.appendChild(element);

    const board = new Canvas(element, { width: currentTemplate.width, height: currentTemplate.height, selection: false, preserveObjectStacking: true, enablePointerEvents: true });
    boardRef.current = board;
    setReady(false);
    setError('');
    setSelected(false);
    history.current = [];
    historyIndex.current = -1;
    effectRef.current = 'original';
    locked.current = false;
    board.on('selection:created', updateSelection);
    board.on('selection:updated', updateSelection);
    board.on('selection:cleared', updateSelection);
    board.on('object:modified', () => { updateSelection(); record(); });
    board.on('text:editing:exited', () => { updateSelection(); record(); });
    const clearSnapGuides = () => {
      snapGuides.current.forEach(guide => {
        board.remove(guide);
        guide.dispose();
      });
      snapGuides.current = [];
    };
    board.on('object:moving', ({ target }) => {
      clearSnapGuides();
      if ((target as FabricObject & { data?: PhotoData }).data?.type === 'crop-overlay') return;
      const center = target.getCenterPoint();
      let nextX = center.x;
      let nextY = center.y;
      const zoomScale = Math.max(.1, board.getZoom());
      const threshold = 8 / zoomScale;
      const bounds = target.getBoundingRect();
      const verticalGuides = [0, currentTemplate.width, ...currentTemplate.slots.map(slot => slot.x + slot.width / 2)];
      const horizontalGuides = [0, currentTemplate.height, ...currentTemplate.slots.map(slot => slot.y + slot.height / 2)];
      let snappedX: number | null = null;
      let snappedY: number | null = null;

      if (snapEnabledRef.current) {
        for (const x of verticalGuides) {
          const candidates = [center.x, bounds.left, bounds.left + bounds.width];
          const match = candidates.find(value => Math.abs(value - x) <= threshold);
          if (match !== undefined) {
            const delta = x - match;
            nextX += delta;
            snappedX = x;
            break;
          }
        }
        for (const y of horizontalGuides) {
          const candidates = [center.y, bounds.top, bounds.top + bounds.height];
          const match = candidates.find(value => Math.abs(value - y) <= threshold);
          if (match !== undefined) {
            const delta = y - match;
            nextY += delta;
            snappedY = y;
            break;
          }
        }
      }

      target.setPositionByOrigin(new Point(
        Math.max(5, Math.min(currentTemplate.width - 5, nextX)),
        Math.max(5, Math.min(currentTemplate.height - 5, nextY)),
      ), 'center', 'center');
      if (snappedX !== null) {
        const guide = new Line([snappedX, 0, snappedX, currentTemplate.height], { stroke: '#a6425d', strokeWidth: 2, selectable: false, evented: false, excludeFromExport: true, data: { type: 'snap-guide' } });
        snapGuides.current.push(guide);
        board.add(guide);
      }
      if (snappedY !== null) {
        const guide = new Line([0, snappedY, currentTemplate.width, snappedY], { stroke: '#a6425d', strokeWidth: 2, selectable: false, evented: false, excludeFromExport: true, data: { type: 'snap-guide' } });
        snapGuides.current.push(guide);
        board.add(guide);
      }
      board.requestRenderAll();
    });
    board.on('object:scaling', ({ target }) => {
      if ((target as FabricObject & { data?: PhotoData }).data?.type !== 'crop-overlay') return;
      const ratio = cropRatioRef.current;
      if (!ratio) return;
      const photo = cropPhoto.current;
      const overlay = target as Rect;
      const maxScale = photo
        ? Math.min(
          photo.width / Math.max(1, overlay.width) * Math.abs(photo.scaleX),
          photo.height / Math.max(1, overlay.height) * Math.abs(photo.scaleY),
        )
        : target.scaleX;
      const scale = Math.max(.02, Math.min(Math.max(target.scaleX, target.scaleY), maxScale));
      target.set({ scaleX: scale, scaleY: scale, height: target.width / ratio });
      target.setCoords();
    });
    board.on('mouse:up', clearSnapGuides);
    board.on('object:modified', clearSnapGuides);
    board.on('path:created', ({ path }) => { path.set(objectStyle); record(); });

    void (async () => {
      try {
        const currentPhotoGroups = photoGroupsRef.current
          ? photoGroupsRef.current
          : photosRef.current.slice(0, currentTemplate.slots.length).map((photo) => [photo]);
        const safePhotoGroups = currentPhotoGroups.map((group) =>
          group.filter((photo): photo is string => typeof photo === 'string' && photo.trim().length > 0),
        );
        if (!safePhotoGroups.some((group) => group.length > 0)) {
          throw new Error('Belum ada foto yang siap diedit. Silakan ambil foto terlebih dahulu.');
        }

        if (!currentTemplate.frameImageUrl) {
          throw new Error('Frame foto tidak tersedia. Silakan buka ulang sesi.');
        }

        const [frame, ...images] = await Promise.all([
          loadEditorImage(currentTemplate.frameImageUrl),
          ...safePhotoGroups.map((group) => Promise.all(group.map(loadEditorImage))),
        ]);

        if (cancelled || !boardRef.current || !frame) return;

        sources.current = { images, frame };
        originalImages.current.clear();
        safePhotoGroups.forEach((group, slotIndex) => {
          group.forEach((url, participantIndex) => {
            const image = images[slotIndex]?.[participantIndex];
            if (image) originalImages.current.set(url, image);
          });
        });
        safePhotoGroups.forEach((group, slotIndex) => {
          const slot = currentTemplate.slots[slotIndex];
          if (!slot || group.length === 0) return;
          const participantWidth = slot.width / group.length;
          group.forEach((url, participantIndex) => {
            const image = images[slotIndex]?.[participantIndex];
            if (!image) return;
            const fitScale = Math.min(participantWidth / image.naturalWidth, slot.height / image.naturalHeight);
            const scaledWidth = image.naturalWidth * fitScale;
            const scaledHeight = image.naturalHeight * fitScale;
            const sectionX = slot.x + participantWidth * participantIndex;
            board.add(new FabricImage(image, {
              ...objectStyle,
              originX: 'left',
              originY: 'top',
              left: sectionX + (participantWidth - scaledWidth) / 2,
              top: slot.y + (slot.height - scaledHeight) / 2,
              scaleX: fitScale,
              scaleY: fitScale,
              selectable: true,
              evented: true,
              hasControls: true,
              hasBorders: true,
              lockRotation: false,
              data: {
                type: 'photo-slot',
                slotIndex,
                participantIndex,
                participantCount: group.length,
                id: `photo-${slotIndex}-${participantIndex}`,
                originalSrc: url,
                displayMode: 'contain',
                adjustments: { brightness: 0, contrast: 0, saturation: 0 },
              },
            }));
          });
        });
        setBase('original');
        record();
        setReady(true);
      } catch (e) {
        if (!cancelled) {
          setReady(false);
          setError(e instanceof Error ? e.message : 'Editor gagal dimuat.');
        }
      }
    })();

    return () => {
      cancelled = true;
      boardRef.current = null;
      sources.current = null;
      originalImages.current.clear();
      const wrapper = board.wrapperEl;
      try {
        void board.dispose();
        if (wrapper) wrapper.remove();
      } catch {
        // Ignore cleanup issues when the canvas was already torn down.
      }
      element.remove();
    };
  // These callbacks are stable; the input identity is intentionally controlled only by photo content and template ID.
  }, [photosKey, template.id]);

  useEffect(() => {
    const area = areaRef.current;
    const board = boardRef.current;
    if (!area || !board) return;
    const { width, height } = templateRef.current;
    const resize = () => {
      const isMobile = window.matchMedia('(max-width: 640px)').matches
        || window.matchMedia('(orientation: landscape) and (max-height: 500px) and (max-width: 900px)').matches;
      const padding = isMobile ? 12 : 48;
      const fitWidth = Math.max(1, area.clientWidth - padding) / width;
      const fitHeight = Math.max(1, area.clientHeight - padding) / height;
      const fitScale = isMobile ? fitWidth : Math.min(fitWidth, fitHeight, .75);
      const scale = zoom === 'fit' ? Math.max(.1, fitScale) : Number(zoom);
      board.setDimensions({ width: Math.round(width * scale), height: Math.round(height * scale) });
      board.setZoom(scale);
      board.calcOffset();
      board.requestRenderAll();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(area);
    resize();
    return () => observer.disconnect();
  }, [template.width, template.height, zoom, ready]);

  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    board.isDrawingMode = drawing && ready && !busy;
    if (drawing) board.discardActiveObject();
    const pencil = new PencilBrush(board);
    pencil.width = size;
    const rgb = color.replace('#', '').match(/.{2}/g)!.map(hex => parseInt(hex, 16));
    pencil.color = brush === 'marker' ? `rgba(${rgb.join(',')},0.35)` : brush === 'pencil' ? `rgba(${rgb.join(',')},0.8)` : color;
    pencil.limitedToCanvasSize = true;
    board.freeDrawingBrush = pencil;
    board.requestRenderAll();
  }, [drawing, brush, color, size, ready, busy]);

  const restore = useCallback(async (direction: number) => {
    const board = boardRef.current;
    const index = historyIndex.current + direction;
    if (!board || locked.current || cropModeRef.current || index < 0 || index >= history.current.length) return;
    locked.current = true; setBusy(true); setDrawing(false);
    try {
      const snapshot = history.current[index];
      const objects = await util.enlivenObjects<FabricObject>(snapshot.objects);
      if (boardRef.current !== board) { objects.forEach(object => object.dispose()); return; }
      board.discardActiveObject();
      board.remove(...board.getObjects()).forEach(object => object.dispose());
      objects.forEach(object => { object.set(objectStyle); board.add(object); });
      setBase(snapshot.effect);
      historyIndex.current = index;
      updateHistoryButtons();
      board.requestRenderAll();
    } catch { setError('Perubahan belum bisa dipulihkan. Silakan coba lagi.'); }
    finally { locked.current = false; setBusy(false); }
  }, [setBase, updateHistoryButtons]);

  const getSelectedPhoto = () => {
    const object = boardRef.current?.getActiveObject();
    return object && (object as FabricObject & { data?: PhotoData }).data?.type === 'photo-slot'
      ? object as PhotoImage
      : null;
  };

  const removeCropOverlay = (restorePhotoSelection: boolean) => {
    const board = boardRef.current;
    const overlay = cropOverlay.current;
    const photo = cropPhoto.current;
    if (board && overlay) {
      board.discardActiveObject();
      board.remove(overlay);
      overlay.dispose();
      if (restorePhotoSelection && photo && board.getObjects().includes(photo)) {
        board.setActiveObject(photo);
      }
      board.requestRenderAll();
    }
    cropOverlay.current = null;
    cropPhoto.current = null;
    cropRatioRef.current = null;
    cropModeRef.current = false;
    setCropMode(false);
  };

  const updateCropRatio = (value: string) => {
    setCropRatio(value);
    const photo = cropPhoto.current;
    const overlay = cropOverlay.current;
    let visualRatio: number | null = null;
    if (value === 'slot' && photo?.data.slotIndex !== undefined) {
      const slot = template.slots[photo.data.slotIndex];
      if (slot) visualRatio = (slot.width / Math.max(1, photo.data.participantCount || 1)) / Math.max(1, slot.height);
    } else if (value !== 'free') {
      const [width, height] = value.split(':').map(Number);
      if (width > 0 && height > 0) visualRatio = width / height;
    }
    if (!photo || !overlay || !visualRatio) {
      cropRatioRef.current = null;
      return;
    }

    const sourceRatio = visualRatio * Math.abs(photo.scaleY / photo.scaleX);
    cropRatioRef.current = sourceRatio;
    const sourceWidth = photo.width;
    const sourceHeight = photo.height;
    let width = sourceWidth;
    let height = width / sourceRatio;
    if (height > sourceHeight) {
      height = sourceHeight;
      width = height * sourceRatio;
    }
    const center = overlay.getCenterPoint();
    overlay.set({ width, height, scaleX: photo.scaleX, scaleY: photo.scaleY });
    overlay.setPositionByOrigin(center, 'center', 'center');
    overlay.setCoords();
    boardRef.current?.requestRenderAll();
  };

  const beginCrop = () => {
    const board = boardRef.current;
    const photo = getSelectedPhoto();
    if (!board || !photo || cropMode) return;
    const center = photo.getCenterPoint();
    const overlay = new Rect({
      ...objectStyle,
      originX: 'center',
      originY: 'center',
      left: center.x,
      top: center.y,
      width: photo.width,
      height: photo.height,
      scaleX: photo.scaleX,
      scaleY: photo.scaleY,
      angle: photo.angle,
      flipX: photo.flipX,
      flipY: photo.flipY,
      fill: 'rgba(166, 66, 93, 0.12)',
      stroke: '#a6425d',
      strokeWidth: 3,
      strokeDashArray: [10, 6],
      data: { type: 'crop-overlay' },
      lockRotation: true,
      lockScalingFlip: true,
      objectCaching: false,
    });
    cropPhoto.current = photo;
    cropOverlay.current = overlay;
    setCropRatio('free');
    cropRatioRef.current = null;
    cropModeRef.current = true;
    setCropMode(true);
    board.discardActiveObject();
    board.add(overlay);
    board.setActiveObject(overlay);
    board.requestRenderAll();
    setPanel('photo');
    setMobilePanelOpen(true);
  };

  const applyCrop = () => {
    const board = boardRef.current;
    const photo = cropPhoto.current;
    const overlay = cropOverlay.current;
    if (!board || !photo || !overlay || !photo.data.originalSrc) return;
    const source = originalImages.current.get(photo.data.originalSrc);
    if (!source) {
      setError('Gambar asli tidak tersedia untuk menerapkan crop.');
      return;
    }

    const inverse = util.invertTransform(photo.calcTransformMatrix());
    const localCenter = util.transformPoint(overlay.getCenterPoint(), inverse);
    let cropWidth = overlay.width * Math.abs(overlay.scaleX / photo.scaleX);
    let cropHeight = overlay.height * Math.abs(overlay.scaleY / photo.scaleY);
    cropWidth = Math.max(1, Math.min(photo.width, cropWidth));
    cropHeight = Math.max(1, Math.min(photo.height, cropHeight));
    let cropX = photo.cropX + photo.width / 2 + localCenter.x - cropWidth / 2;
    let cropY = photo.cropY + photo.height / 2 + localCenter.y - cropHeight / 2;
    cropX = Math.max(0, Math.min(source.naturalWidth - cropWidth, cropX));
    cropY = Math.max(0, Math.min(source.naturalHeight - cropHeight, cropY));
    const cropCenter = overlay.getCenterPoint();

    board.discardActiveObject();
    board.remove(overlay);
    overlay.dispose();
    photo.set({ cropX, cropY, width: cropWidth, height: cropHeight });
    photo.setPositionByOrigin(cropCenter, 'center', 'center');
    photo.setCoords();
    cropOverlay.current = null;
    cropPhoto.current = null;
    cropRatioRef.current = null;
    cropModeRef.current = false;
    setCropMode(false);
    board.setActiveObject(photo);
    board.requestRenderAll();
    updateSelection();
    record();
  };

  const resetCrop = () => {
    const board = boardRef.current;
    const photo = getSelectedPhoto();
    if (!board || !photo || !photo.data.originalSrc) return;
    const source = originalImages.current.get(photo.data.originalSrc);
    if (!source) return;
    const center = photo.getCenterPoint();
    photo.set({ cropX: 0, cropY: 0, width: source.naturalWidth, height: source.naturalHeight });
    photo.setPositionByOrigin(center, 'center', 'center');
    photo.setCoords();
    board.requestRenderAll();
    record();
  };

  const setPhotoMode = (mode: 'contain' | 'cover') => {
    const board = boardRef.current;
    const photo = getSelectedPhoto();
    if (!board || !photo || !photo.data.originalSrc || photo.data.slotIndex === undefined) return;
    const source = originalImages.current.get(photo.data.originalSrc);
    const slot = template.slots[photo.data.slotIndex];
    if (!source || !slot) return;
    const participantCount = Math.max(1, photo.data.participantCount || 1);
    const participantIndex = Math.max(0, photo.data.participantIndex || 0);
    const target = {
      x: slot.x + (slot.width / participantCount) * participantIndex,
      y: slot.y,
      width: slot.width / participantCount,
      height: slot.height,
    };
    let cropX = 0;
    let cropY = 0;
    let cropWidth = source.naturalWidth;
    let cropHeight = source.naturalHeight;
    if (mode === 'cover') {
      const targetRatio = target.width / target.height;
      const sourceRatio = source.naturalWidth / source.naturalHeight;
      if (sourceRatio > targetRatio) {
        cropWidth = source.naturalHeight * targetRatio;
        cropX = (source.naturalWidth - cropWidth) / 2;
      } else {
        cropHeight = source.naturalWidth / targetRatio;
        cropY = (source.naturalHeight - cropHeight) / 2;
      }
    }
    const scale = mode === 'cover'
      ? target.width / cropWidth
      : Math.min(target.width / cropWidth, target.height / cropHeight);
    photo.set({ cropX, cropY, width: cropWidth, height: cropHeight, scaleX: scale, scaleY: scale });
    photo.data.displayMode = mode;
    photo.setPositionByOrigin(new Point(target.x + target.width / 2, target.y + target.height / 2), 'center', 'center');
    photo.setCoords();
    board.requestRenderAll();
    updateSelection();
    record();
  };

  const transformPhoto = (kind: 'flipX' | 'flipY' | 'left' | 'right') => {
    const board = boardRef.current;
    const photo = getSelectedPhoto();
    if (!board || !photo) return;
    if (kind === 'flipX' || kind === 'flipY') photo.set(kind, !photo[kind]);
    else photo.rotate((photo.angle + (kind === 'left' ? -90 : 90) + 360) % 360);
    photo.setCoords();
    board.requestRenderAll();
    record();
  };

  const adjustSelectedPhoto = (key: 'brightness' | 'contrast' | 'saturation', value: number) => {
    const board = boardRef.current;
    const photo = getSelectedPhoto();
    if (!board || !photo) return;
    const adjustments = { ...(photo.data.adjustments || { brightness: 0, contrast: 0, saturation: 0 }), [key]: value };
    photo.data.adjustments = adjustments;
    if (!applyEffectToPhotos(effectRef.current)) {
      setError('Penyesuaian foto gagal diterapkan.');
      return;
    }
    setPhotoAdjustments(adjustments);
    board.requestRenderAll();
  };

  const resetPhotoAdjustments = () => {
    const photo = getSelectedPhoto();
    if (!photo) return;
    photo.data.adjustments = { brightness: 0, contrast: 0, saturation: 0 };
    setPhotoAdjustments(photo.data.adjustments);
    applyEffectToPhotos(effectRef.current);
    boardRef.current?.requestRenderAll();
    record();
  };

  const addText = () => {
    const board = boardRef.current;
    if (!board || !ready || locked.current) return;
    const text = new IText('Tulis sesuatu…', {
      ...objectStyle,
      left: template.width / 2,
      top: template.height / 2,
      originX: 'center',
      originY: 'center',
      fontFamily: textFont,
      fontSize: textSize,
      fill: textColor,
      fontWeight: textBold ? 'bold' : 'normal',
      fontStyle: textItalic ? 'italic' : 'normal',
      shadow: textShadow ? new Shadow({ color: 'rgba(35, 25, 30, 0.35)', blur: 4, offsetX: 1, offsetY: 2 }) : null,
      editable: true,
      data: { type: 'editor-text', id: `text-${Date.now()}` },
    });
    board.add(text);
    board.setActiveObject(text);
    board.requestRenderAll();
    setPanel('text');
    setMobilePanelOpen(true);
    updateSelection();
    record();
    text.enterEditing();
    text.selectAll();
  };

  const updateSelectedText = (values: Partial<Pick<IText, 'fontFamily' | 'fontSize' | 'fill' | 'fontWeight' | 'fontStyle' | 'shadow'>>) => {
    const board = boardRef.current;
    const text = board?.getActiveObject();
    if (!(text instanceof IText)) return;
    text.set(values);
    text.initDimensions();
    text.setCoords();
    board?.requestRenderAll();
    updateSelection();
  };

  const deleteSelected = useCallback(() => {
    const board = boardRef.current;
    const object = board?.getActiveObject();
    if (!board || !object || locked.current) return;
    if ((object as FabricObject & { data?: PhotoData }).data?.type === 'crop-overlay') {
      removeCropOverlay(true);
      return;
    }
    board.discardActiveObject();
    board.remove(object);
    object.dispose();
    board.requestRenderAll();
    record();
  }, [record, removeCropOverlay]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (event.target instanceof HTMLElement && (event.target.matches('input, textarea, select') || event.target.isContentEditable)) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); if (!cropModeRef.current) void restore(event.shiftKey ? 1 : -1); }
      else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelected(); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [restore, deleteSelected]);

  const addSticker = async (url: string) => {
    const board = boardRef.current;
    if (!board || !ready || locked.current) return;
    locked.current = true; setBusy(true); setDrawing(false); setError('');
    try {
      const sticker = await FabricImage.fromURL(url, { crossOrigin: 'anonymous' });
      if (boardRef.current !== board) { sticker.dispose(); return; }
      const offset = (board.getObjects().length % 5) * 18;
      sticker.set({ ...objectStyle, originX: 'center', originY: 'center', left: template.width / 2 + offset, top: template.height / 2 + offset });
      board.add(sticker);
      board.setActiveObject(sticker);
      board.requestRenderAll();
      locked.current = false;
      record();
    } catch { setError('Stiker gagal ditambahkan. Coba lagi.'); }
    finally { locked.current = false; setBusy(false); }
  };

  const duplicateSelected = async () => {
    const board = boardRef.current;
    const active = board?.getActiveObject();
    if (!board || !active || locked.current) return;
    locked.current = true; setBusy(true);
    try {
      const copy = await active.clone();
      if (boardRef.current !== board) { copy.dispose(); return; }
      copy.set({ ...objectStyle, left: active.left + 20, top: active.top + 20 });
      board.add(copy); board.setActiveObject(copy); board.requestRenderAll();
      locked.current = false; record();
    } catch { setError('Objek gagal disalin.'); }
    finally { locked.current = false; setBusy(false); }
  };

  const transformSelected = (property: 'scale' | 'angle', value: number) => {
    const board = boardRef.current;
    const object = board?.getActiveObject();
    if (!board || !object || locked.current) return;
    if (property === 'scale') object.scale(value / 100);
    else object.rotate(value);
    object.setCoords(); board.requestRenderAll(); updateSelection();
  };

  const exportCanvas = async () => {
    const board = boardRef.current;
    if (!board || !ready || locked.current) return;
    try {
      const textObjects = board.getObjects().filter((object): object is IText => object instanceof IText);
      await Promise.all(textObjects.map(text => document.fonts.load(
        `${text.fontStyle === 'italic' ? 'italic ' : ''}${text.fontWeight === 'bold' || text.fontWeight === 700 ? 'bold ' : ''}${text.fontSize}px "${text.fontFamily}"`,
      )));
      await document.fonts.ready;
      const viewport = board.viewportTransform;
      let output: HTMLCanvasElement;
      try {
        board.viewportTransform = [1, 0, 0, 1, 0, 0];
        output = board.toCanvasElement(1, { width: template.width, height: template.height });
      } finally {
        board.viewportTransform = viewport;
        board.calcViewportBoundaries();
        board.requestRenderAll();
      }

      const dataUrl = output.toDataURL('image/png');
      await onSave(dataUrl);

      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `photoboox-${template.id}-${Date.now()}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (exportError) {
      console.error('Failed to export the photo editor canvas:', exportError);
      setError('Foto gagal diunduh. Periksa izin CORS gambar, lalu coba lagi.');
    }
  };

  const openPanel = (next: Panel) => { setPanel(next); setDrawing(next === 'draw'); setMobilePanelOpen(true); };
  const changeZoom = (direction: number) => {
    const currentZoom = zoom === 'fit' ? boardRef.current?.getZoom() ?? .75 : Number(zoom);
    const nextZoom = Math.max(.25, Math.min(3, currentZoom + direction * .1));
    setZoom(String(Number(nextZoom.toFixed(2))));
  };

  return (
    <div className="photo-editor">
      <header className="editor-header">
        <BackButton className="editor-back" disabled={busy} onClick={() => setConfirmLeave(true)} />
        <button
          type="button"
          aria-label="Photoboox"
          className="editor-brand"
          style={{ background: 'transparent', border: 0, color: 'inherit', padding: 8 }}
          onClick={onAdminLogoClick}
          onPointerDown={(event) => onAdminLogoPointerDown?.(event.pointerType)}
          onPointerUp={onAdminLogoPointerUp}
          onPointerCancel={onAdminLogoPointerUp}
        >
          <Camera size={19} /><span>photoboox<span>.</span></span><small>THE FINISHING TOUCH</small>
        </button>
        <button className="editor-primary" disabled={!ready || busy} onClick={() => void exportCanvas()}><Download size={16} /> Unduh PNG</button>
      </header>
      <div className="editor-layout">
        <main className="editor-workspace">
          <div className="editor-workspace-heading"><div><span className="editor-eyebrow">MAKE IT A LITTLE MORE YOU</span><h1>Sentuhan terakhir, versi kamu.</h1><p>Tambahkan warna, sedikit coretan, dan banyak cerita.</p></div><span className="editor-frame-label">{template.name}</span></div>
          <div className="editor-toolbar" aria-label="Alat edit">
            <button aria-label="Urungkan" title="Urungkan (Ctrl+Z)" disabled={!undoState.undo || busy || cropMode} onClick={() => void restore(-1)}><Undo2 size={17} /></button>
            <button aria-label="Ulangi perubahan" title="Ulangi perubahan (Ctrl+Shift+Z)" disabled={!undoState.redo || busy || cropMode} onClick={() => void restore(1)}><Redo2 size={17} /></button>
            <span className="editor-divider" />
            <button className={!drawing ? 'is-active' : ''} aria-pressed={!drawing} disabled={!ready || busy} onClick={() => setDrawing(false)}><MousePointer2 size={16} /><span>Pilih & geser</span></button>
            <button className={drawing ? 'is-active' : ''} aria-pressed={drawing} disabled={!ready || busy} onClick={() => openPanel('draw')}><Pencil size={16} /><span>Gambar</span></button>
            <button disabled={!ready || busy} onClick={addText}><Plus size={16} /><span>Teks</span></button>
            {selectedIsPhoto && <button className={cropMode ? 'is-active' : ''} disabled={!ready || busy} onClick={cropMode ? () => removeCropOverlay(true) : beginCrop}><Camera size={16} /><span>{cropMode ? 'Batal crop' : 'Crop'}</span></button>}
            <button aria-pressed={snapEnabled} aria-label={`Garis bantu ${snapEnabled ? 'aktif' : 'nonaktif'}`} title={`Garis bantu ${snapEnabled ? 'aktif' : 'nonaktif'}`} onClick={() => setSnapEnabled(value => !value)}><Layers size={16} /><span>Snap</span></button>
            <label className="editor-zoom">
              <span>Zoom</span>
              <button type="button" aria-label="Perkecil kanvas" title="Perkecil" onClick={() => changeZoom(-1)}><Minus size={16} /></button>
              <select aria-label="Zoom canvas" value={zoom} onChange={e => setZoom(e.target.value)}>
                <option value="fit">Pas lebar</option>
                {!['fit', '0.5', '0.75', '1'].includes(zoom) && <option value={zoom}>{Math.round(Number(zoom) * 100)}%</option>}
                <option value="0.5">50%</option><option value="0.75">75%</option><option value="1">100%</option>
              </select>
              <button type="button" aria-label="Perbesar kanvas" title="Perbesar" onClick={() => changeZoom(1)}><Plus size={16} /></button>
            </label>
          </div>
          <div ref={areaRef} className={`editor-paper-area ${busy ? 'editor-busy' : ''}`}>
            <div className="editor-paper" ref={mountRef} />
            {!ready && !error && <p className="editor-loading" role="status">Menyiapkan kenanganmu…</p>}
          </div>
          <div className="editor-status"><span>{drawing ? 'Goreskan pensil langsung pada foto. Pilih “Pilih & geser” untuk mengatur coretan.' : 'Geser foto dan stiker sesukamu. Tarik sudut untuk ukuran, pegangan atas untuk putaran.'}</span><span>{template.width} × {template.height} · PNG</span></div>
          {error && <p className="editor-error" role="alert">{error}</p>}
        </main>
        <aside className={`editor-sidebar ${mobilePanelOpen ? 'is-open' : ''}`} aria-label="Kustomisasi foto">
          <div className="editor-sidebar-title"><Sparkles size={18} /><div><h2>Bikin jadi milikmu</h2><p>Little details, big personality.</p></div><button className="editor-panel-toggle" aria-expanded={mobilePanelOpen} onClick={() => setMobilePanelOpen(value => !value)}>{mobilePanelOpen ? 'Tutup' : 'Buka'}</button></div>
          <div className="editor-tabs" aria-label="Kategori alat">
            {([{ id: 'effects', name: 'Efek', Icon: Palette }, { id: 'stickers', name: 'Stiker', Icon: Smile }, { id: 'draw', name: 'Coretan', Icon: Pencil }, { id: 'photo', name: 'Foto', Icon: Camera }, { id: 'text', name: 'Teks', Icon: Plus }] as const).map(({ id, name, Icon }) => <button key={id} aria-pressed={panel === id} className={panel === id ? 'is-active' : ''} onClick={() => panel === id && mobilePanelOpen ? setMobilePanelOpen(false) : openPanel(id)} disabled={!ready || busy || (id === 'photo' && !selectedIsPhoto && !cropMode)}><Icon size={18} />{name}</button>)}
          </div>
          <div className="editor-panel">
            {panel === 'effects' && <><span className="editor-eyebrow">SET THE MOOD</span><h3>Nuansa favoritmu</h3><p className="editor-help">Efek diterapkan pada semua foto. Warna frame dan hiasan tetap seperti semula.</p><div className="editor-effects">{currentEffects.map(item => <button key={item.id} aria-pressed={effect === item.id} className={effect === item.id ? 'is-active' : ''} disabled={!ready || busy} onClick={() => { setBase(item.id); record(); }}><div><img src={photos[0]} alt="" style={{ filter: item.filter }} />{effect === item.id && <span><Check size={12} /></span>}</div><span>{item.name}</span></button>)}</div></>}
            {panel === 'stickers' && <><span className="editor-eyebrow">A LITTLE EXTRA JOY</span><h3>Pilih, tempel, sesukamu.</h3><p className="editor-help">Klik stiker untuk menambahkan. Geser, perbesar, atau putar langsung di foto.</p><div className="editor-stickers">{currentStickers.map(sticker => <button key={sticker.id} aria-label={`Tambah stiker ${sticker.name}`} disabled={!ready || busy} onClick={() => void addSticker(sticker.url)}><img src={sticker.url} alt="" /><span>{sticker.name}</span></button>)}</div></>}
            {panel === 'draw' && <><span className="editor-eyebrow">DRAW YOUR OWN STORY</span><h3>Sedikit coretan, banyak arti.</h3><p className="editor-help">Gunakan mouse atau sentuhan. Setiap coretan bisa dipilih, digeser, atau dihapus.</p><div className="editor-brushes">{([{ id: 'pencil', label: 'Pensil', width: 6 }, { id: 'pen', label: 'Pena', width: 12 }, { id: 'marker', label: 'Stabilo', width: 32 }] as const).map(item => <button key={item.id} aria-pressed={brush === item.id} className={brush === item.id ? 'is-active' : ''} disabled={busy} onClick={() => { setBrush(item.id); setSize(item.width); setDrawing(true); }}><span style={{ height: item.id === 'pencil' ? 2 : item.id === 'pen' ? 4 : 10, opacity: item.id === 'marker' ? .4 : 1, background: color }} />{item.label}</button>)}</div><label className="editor-range">Ketebalan <span>{size} px</span><input aria-label="Ketebalan pensil" type="range" min="2" max="60" value={size} disabled={busy} onChange={e => setSize(Number(e.target.value))} /></label><label className="editor-color-label" htmlFor="custom-pencil-color">Warna pensil <span>{color}</span></label><div className="editor-colors">{COLORS.map(value => <button key={value} aria-label={`Warna ${value}`} aria-pressed={color === value} className={color === value ? 'is-active' : ''} style={{ background: value }} disabled={busy} onClick={() => setColor(value)} />)}<input id="custom-pencil-color" aria-label="Warna kustom" type="color" value={color} disabled={busy} onChange={e => setColor(e.target.value)} /></div><button className="editor-draw-toggle" disabled={busy} onClick={() => setDrawing(!drawing)}>{drawing ? <MousePointer2 size={16} /> : <Pencil size={16} />}{drawing ? 'Selesai menggambar · pilih objek' : 'Mulai menggambar'}</button></>}
            {panel === 'photo' && <><span className="editor-eyebrow">ATUR FOTO TERPILIH</span><h3>Sesuaikan keinginanmu.</h3><p className="editor-help">Crop tetap non-destruktif, foto asli bisa dikembalikan kapan saja.</p>{(selectedIsPhoto || cropMode) && <><div className="editor-control-row"><button disabled={busy || cropMode} onClick={beginCrop}><Camera size={16} />Crop</button><button disabled={busy || cropMode || !selectedIsPhoto} onClick={resetCrop}><RotateCcw size={16} />Reset crop</button></div><div className="editor-control-row"><button disabled={busy || cropMode || !selectedIsPhoto} aria-pressed={getSelectedPhoto()?.data.displayMode !== 'cover'} onClick={() => setPhotoMode('contain')}>Muat utuh</button><button disabled={busy || cropMode || !selectedIsPhoto} aria-pressed={getSelectedPhoto()?.data.displayMode === 'cover'} onClick={() => setPhotoMode('cover')}>Pas slot</button></div>{cropMode && <div className="editor-crop-tools"><label>Rasio crop<select aria-label="Rasio crop" value={cropRatio} onChange={event => updateCropRatio(event.target.value)}><option value="free">Bebas</option><option value="1:1">1:1</option><option value="4:5">4:5</option><option value="3:4">3:4</option><option value="9:16">9:16</option><option value="slot">Sesuai slot</option></select></label><div className="editor-control-row"><button className="editor-primary" onClick={applyCrop}>Terapkan</button><button className="editor-secondary" onClick={() => removeCropOverlay(true)}>Batal</button></div></div>}{selectedIsPhoto && <><div className="editor-transform-grid"><button disabled={busy || cropMode} onClick={() => transformPhoto('flipX')}><FlipHorizontal2 size={17} />Balik ↔</button><button disabled={busy || cropMode} onClick={() => transformPhoto('flipY')}><FlipVertical2 size={17} />Balik ↕</button><button disabled={busy || cropMode} onClick={() => transformPhoto('left')}><RotateCcw size={17} />Putar kiri</button><button disabled={busy || cropMode} onClick={() => transformPhoto('right')}><RotateCw size={17} />Putar kanan</button></div><label className="editor-range">Kecerahan <span>{photoAdjustments.brightness.toFixed(2)}</span><input type="range" min="-1" max="1" step="0.05" value={photoAdjustments.brightness} disabled={busy || cropMode} onChange={event => adjustSelectedPhoto('brightness', Number(event.target.value))} onPointerUp={record} onKeyUp={record} /></label><label className="editor-range">Kontras <span>{photoAdjustments.contrast.toFixed(2)}</span><input type="range" min="-1" max="1" step="0.05" value={photoAdjustments.contrast} disabled={busy || cropMode} onChange={event => adjustSelectedPhoto('contrast', Number(event.target.value))} onPointerUp={record} onKeyUp={record} /></label><label className="editor-range">Saturasi <span>{photoAdjustments.saturation.toFixed(2)}</span><input type="range" min="-1" max="1" step="0.05" value={photoAdjustments.saturation} disabled={busy || cropMode} onChange={event => adjustSelectedPhoto('saturation', Number(event.target.value))} onPointerUp={record} onKeyUp={record} /></label><button className="editor-draw-toggle" disabled={busy || cropMode} onClick={resetPhotoAdjustments}>Reset penyesuaian</button></>}</>}</>}
            {panel === 'text' && <><span className="editor-eyebrow">TAMBAHKAN PESAN</span><h3>Tulis cerita kecilmu.</h3><p className="editor-help">Pilih teks di kanvas untuk mengubah gaya. Ketuk dua kali teks untuk mengedit tulisannya.</p><button className="editor-draw-toggle" disabled={!ready || busy} onClick={addText}><Plus size={16} />Tambah teks</button>{selectedIsText && <><label className="editor-control-label">Font<select value={textFont} onChange={event => { setTextFont(event.target.value); updateSelectedText({ fontFamily: event.target.value }); record(); }}>{SAFE_FONTS.map(font => <option key={font}>{font}</option>)}</select></label><label className="editor-range">Ukuran teks <span>{textSize} px</span><input type="range" min="12" max="160" value={textSize} onChange={event => { const value = Number(event.target.value); setTextSize(value); updateSelectedText({ fontSize: value }); }} onPointerUp={record} onKeyUp={record} /></label><label className="editor-control-label">Warna teks<input type="color" value={textColor} onChange={event => { setTextColor(event.target.value); updateSelectedText({ fill: event.target.value }); record(); }} /></label><div className="editor-control-row"><button aria-pressed={textBold} onClick={() => { const value = !textBold; setTextBold(value); updateSelectedText({ fontWeight: value ? 'bold' : 'normal' }); record(); }}><Bold size={16} />Tebal</button><button aria-pressed={textItalic} onClick={() => { const value = !textItalic; setTextItalic(value); updateSelectedText({ fontStyle: value ? 'italic' : 'normal' }); record(); }}><Italic size={16} />Miring</button><button aria-pressed={textShadow} onClick={() => { const value = !textShadow; setTextShadow(value); updateSelectedText({ shadow: value ? new Shadow({ color: 'rgba(35, 25, 30, 0.35)', blur: 4, offsetX: 1, offsetY: 2 }) : null }); record(); }}>Bayangan</button></div></>}</>}
            {selected && !drawing && !cropMode && <section className="editor-selection" aria-label="Atur objek terpilih"><div className="editor-selection-title"><h3>Atur hiasan</h3><span>TERPILIH</span></div><label className="editor-range">Ukuran <span>{objectScale}%</span><input aria-label="Ukuran objek" type="range" min="5" max="300" value={objectScale} disabled={busy} onChange={e => transformSelected('scale', Number(e.target.value))} onPointerUp={record} onKeyUp={record} /></label><label className="editor-range">Putaran <span>{objectAngle}°</span><input aria-label="Putaran objek" type="range" min="-180" max="180" value={objectAngle} disabled={busy} onChange={e => transformSelected('angle', Number(e.target.value))} onPointerUp={record} onKeyUp={record} /></label><div className="editor-object-actions"><button disabled={busy} onClick={() => void duplicateSelected()}><Copy size={15} />Salin</button><button disabled={busy} onClick={() => { const board = boardRef.current; const active = board?.getActiveObject(); if (board && active) { board.bringObjectToFront(active); board.requestRenderAll(); record(); } }}><Layers size={15} />Ke depan</button><button disabled={busy} onClick={deleteSelected}><Trash2 size={15} />Hapus</button></div></section>}
          </div>
          <div className="editor-sidebar-footer"><Check size={14} /><span>Efek, stiker, dan coretan ikut tersimpan dalam PNG.</span></div>
        </aside>
      </div>
      {confirmLeave && <LeaveDialog
        title={leaveConfirmation?.title}
        message={leaveConfirmation?.message}
        actionLabel={leaveConfirmation?.actionLabel}
        onStay={() => setConfirmLeave(false)}
        onLeave={onCancel}
      />}
    </div>
  );
}

function LeaveDialog({ onStay, onLeave, title = 'Mulai foto ulang?', message = 'Hiasan pada sesi ini belum disimpan. Unduh hasilnya dulu jika ingin menyimpannya.', actionLabel = 'Foto ulang' }: {
  onStay: () => void;
  onLeave: () => void;
  title?: string;
  message?: string;
  actionLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const el = dialog.current!; el.showModal(); return () => el.close(); }, []);
  return <dialog ref={dialog} className="editor-leave-dialog" aria-labelledby="leave-title" onCancel={e => { e.preventDefault(); onStay(); }}><h2 id="leave-title">{title}</h2><p>{message}</p><div><button className="editor-secondary" autoFocus onClick={onStay}>Lanjut edit</button><button className="editor-primary" onClick={onLeave}>{actionLabel}<ArrowRight size={15} /></button></div></dialog>;
}

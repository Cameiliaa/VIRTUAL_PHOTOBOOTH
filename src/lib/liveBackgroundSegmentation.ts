import { DrawingUtils, FilesetResolver, ImageSegmenter, type MPMask } from '@mediapipe/tasks-vision';

const WASM_URL = '/mediapipe/wasm';
const MODEL_URL = '/mediapipe/selfie_segmenter.tflite';
const MAX_PREVIEW_SIDE = 640;
const PREVIEW_INTERVAL_MS = 66;

export type LiveBackground = 'remove' | 'cream' | 'dark';
export type BackgroundDelegate = 'GPU' | 'CPU';
export type LiveBackgroundDiagnostics = {
  loading: boolean;
  delegate: BackgroundDelegate | null;
  consecutiveFailures: number;
  fallback: boolean;
  gpuError: string | null;
  cpuError: string | null;
  segmentError: string | null;
  lastError: string | null;
};

const COLORS = {
  cream: '#f4ede6',
  dark: '#121116',
} as const;

type Bundle = { segmenter: ImageSegmenter; personIndex: number };

let bundlePromise: Promise<Bundle> | null = null;
let lastTimestamp = 0;
let maskCanvas: HTMLCanvasElement | null = null;
let maskContext: CanvasRenderingContext2D | null = null;
let maskDrawingUtils: DrawingUtils | null = null;
let maskGpuCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
const previewTimes = new WeakMap<HTMLCanvasElement, number>();
const sourceCanvases = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
const diagnostics: LiveBackgroundDiagnostics = {
  loading: false,
  delegate: null,
  consecutiveFailures: 0,
  fallback: false,
  gpuError: null,
  cpuError: null,
  segmentError: null,
  lastError: null,
};

function errorSummary(error: unknown) {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error) || String(error);
  } catch {
    return String(error);
  }
}

export function getLiveBackgroundDiagnostics(): LiveBackgroundDiagnostics {
  return { ...diagnostics };
}

function recordFailure(stage: string, error: unknown) {
  const summary = errorSummary(error);
  diagnostics.consecutiveFailures++;
  diagnostics.segmentError = summary;
  diagnostics.lastError = `${stage}: ${summary}`;
  if (diagnostics.consecutiveFailures >= 3) diagnostics.fallback = true;
  console.error(`[BackgroundSegmentation] ${stage} failed:`, error);
}

async function createSegmenter(
  vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
  delegate: BackgroundDelegate,
) {
  return ImageSegmenter.createFromOptions(vision, {
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'VIDEO',
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });
}

function getBundle(): Promise<Bundle> {
  if (!bundlePromise) {
    diagnostics.loading = true;
    bundlePromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(WASM_URL);
      let segmenter: ImageSegmenter;
      try {
        segmenter = await createSegmenter(vision, 'GPU');
        diagnostics.delegate = 'GPU';
      } catch (gpuError) {
        diagnostics.gpuError = errorSummary(gpuError);
        diagnostics.lastError = `GPU: ${diagnostics.gpuError}`;
        console.error('[BackgroundSegmentation] ImageSegmenter.createFromOptions gagal (delegate GPU):', gpuError);
        try {
          segmenter = await createSegmenter(vision, 'CPU');
          diagnostics.delegate = 'CPU';
        } catch (cpuError) {
          diagnostics.cpuError = errorSummary(cpuError);
          diagnostics.lastError = `CPU: ${diagnostics.cpuError}`;
          console.error('[BackgroundSegmentation] ImageSegmenter.createFromOptions gagal (delegate CPU):', cpuError);
          throw cpuError;
        }
      }

      const labels = segmenter.getLabels();
      const found = labels.findIndex((label) => /person|selfie|foreground/i.test(label));
      const personIndex = found >= 0 ? found : labels.length > 1 ? 1 : 0;
      diagnostics.loading = false;
      return { segmenter, personIndex };
    })().catch((error) => {
      bundlePromise = null;
      diagnostics.loading = false;
      throw error;
    });
  }
  return bundlePromise;
}

function ensureCanvasSize(canvas: HTMLCanvasElement, width: number, height: number) {
  const resized = canvas.width !== width || canvas.height !== height;
  if (resized) {
    canvas.width = width;
    canvas.height = height;
  }
  return resized;
}

function getMaskDrawingUtils(mask: MPMask, context: CanvasRenderingContext2D) {
  const gpuCanvas = mask.hasWebGLTexture() ? mask.canvas || null : null;
  if (!maskDrawingUtils || maskContext !== context || maskGpuCanvas !== gpuCanvas) {
    maskDrawingUtils?.close();
    let gpuContext: WebGL2RenderingContext | undefined;
    if (gpuCanvas) {
      const candidate = gpuCanvas.getContext('webgl2');
      if (candidate) gpuContext = candidate as WebGL2RenderingContext;
    }
    maskDrawingUtils = gpuContext
      ? new DrawingUtils(context, gpuContext)
      : new DrawingUtils(context);
    maskGpuCanvas = gpuCanvas;
  }
  return maskDrawingUtils;
}

/**
 * Renders a reduced preview (max side 640px, 15fps) or one full-resolution still.
 * Returns false on inference failure after drawing an unprocessed frame to the canvas.
 */
export async function renderLiveBackground(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  background: LiveBackground,
  options: { preview?: boolean } = {},
): Promise<boolean> {
  if (!video || !canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return false;

  const preview = options.preview === true;
  const scale = preview
    ? Math.min(1, MAX_PREVIEW_SIDE / Math.max(video.videoWidth, video.videoHeight))
    : 1;
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));
  const resized = ensureCanvasSize(canvas, width, height);
  const now = performance.now();
  const previousFrameTime = previewTimes.get(canvas) || 0;
  if (preview && !resized && previousFrameTime && now - previousFrameTime < PREVIEW_INTERVAL_MS) {
    return true;
  }
  if (preview) previewTimes.set(canvas, now);

  let sourceCanvas = sourceCanvases.get(canvas);
  if (!sourceCanvas) {
    sourceCanvas = document.createElement('canvas');
    sourceCanvases.set(canvas, sourceCanvas);
  }
  ensureCanvasSize(sourceCanvas, width, height);
  const sourceContext = sourceCanvas.getContext('2d');
  const context = canvas.getContext('2d');
  if (!sourceContext || !context) {
    recordFailure('Canvas 2D context', new Error('Canvas 2D context tidak tersedia.'));
    return false;
  }

  try {
    sourceContext.drawImage(video, 0, 0, width, height);
    context.globalCompositeOperation = 'source-over';
    context.clearRect(0, 0, width, height);
    context.drawImage(sourceCanvas, 0, 0, width, height);
  } catch (error) {
    recordFailure('Video frame copy', error);
    return false;
  }

  if (diagnostics.fallback) return false;

  let segmentError: unknown = null;
  let rendered = false;
  try {
    const { segmenter, personIndex } = await getBundle();
    const timestamp = Math.max(performance.now(), lastTimestamp + 1);
    lastTimestamp = timestamp;

    segmenter.segmentForVideo(sourceCanvas, timestamp, (result) => {
      try {
        const masks = result.confidenceMasks;
        const mask = masks?.[Math.min(personIndex, (masks?.length || 1) - 1)];
        if (!mask) throw new Error('Confidence mask untuk peserta tidak tersedia.');

        maskCanvas ||= document.createElement('canvas');
        ensureCanvasSize(maskCanvas, mask.width, mask.height);
        maskContext = maskCanvas.getContext('2d');
        if (!maskContext) throw new Error('Canvas mask 2D tidak tersedia.');
        maskContext.clearRect(0, 0, mask.width, mask.height);
        getMaskDrawingUtils(mask, maskContext).drawConfidenceMask(mask, [0, 0, 0, 0], [255, 255, 255, 255]);

        context.globalCompositeOperation = 'source-over';
        context.clearRect(0, 0, width, height);
        context.drawImage(sourceCanvas, 0, 0, width, height);
        context.imageSmoothingEnabled = true;
        context.globalCompositeOperation = 'destination-in';
        context.drawImage(maskCanvas, 0, 0, width, height);
        context.globalCompositeOperation = 'source-over';

        if (background !== 'remove') {
          context.globalCompositeOperation = 'destination-over';
          context.fillStyle = COLORS[background];
          context.fillRect(0, 0, width, height);
          context.globalCompositeOperation = 'source-over';
        }

        rendered = true;
      } catch (error) {
        segmentError = error;
      } finally {
        result.close();
      }
    });
  } catch (error) {
    segmentError = error;
  }

  if (!rendered) {
    const error = segmentError || new Error('segmentForVideo tidak menghasilkan mask.');
    recordFailure('segmentForVideo', error);
    context.globalCompositeOperation = 'source-over';
    context.clearRect(0, 0, width, height);
    context.drawImage(sourceCanvas, 0, 0, width, height);
    return false;
  }

  diagnostics.consecutiveFailures = 0;
  diagnostics.fallback = false;
  diagnostics.segmentError = null;
  diagnostics.lastError = diagnostics.gpuError ? `GPU fallback: ${diagnostics.gpuError}` : null;
  return true;
}

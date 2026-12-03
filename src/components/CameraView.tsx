import { useState, useEffect, useRef, useCallback } from 'react';
import { useCamera } from '@/hooks/useCamera';
import { Camera, Check, ArrowRight, RotateCcw, AlertCircle } from 'lucide-react';
import { Template } from '@/types';
import type { Timestamp } from 'firebase/firestore';
import { CAPTURE_COUNTDOWN_DURATION_MS, getCaptureDeadline, getCountdownSeconds } from '@/lib/captureTiming';
import { getLiveBackgroundDiagnostics, renderLiveBackground } from '@/lib/liveBackgroundSegmentation';
import './CameraView.css';

interface CameraViewProps {
  template: Template;
  onCaptureComplete: (photos: string[]) => void | Promise<void>;
  autoStart?: boolean;
  shouldCapture?: boolean;
  captureStartTime?: Timestamp;
  stream?: MediaStream | null;
  streamError?: string | null;
  compact?: boolean;
}
type Phase = 'ready' | 'countdown' | 'review' | 'complete';
type BackgroundMode = 'off' | 'remove' | 'cream' | 'dark';

export function CameraView({ template, onCaptureComplete, autoStart = false, shouldCapture = false, captureStartTime, stream: passedStream, streamError, compact = false }: CameraViewProps) {
  const { videoRef, startCamera, capturePhoto, error, stream: internalStream } = useCamera(compact ? 'room-preview' : 'solo-camera');
  const stream = compact ? passedStream || null : passedStream || internalStream;
  const cameraError = streamError || error;
  const [photos, setPhotos] = useState<(string | null)[]>(() => template.slots.map(() => null));
  const [active, setActive] = useState(0);
  const [phase, setPhase] = useState<Phase>('ready');
  const [countdown, setCountdown] = useState(0);
  const [videoReady, setVideoReady] = useState(false);
  const [videoAspect, setVideoAspect] = useState(16 / 9);
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>('remove');
  const [backgroundCanvasReady, setBackgroundCanvasReady] = useState(false);
  const [backgroundLoading, setBackgroundLoading] = useState(false);
  const [backgroundDiagnostics, setBackgroundDiagnostics] = useState(getLiveBackgroundDiagnostics);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [captureError, setCaptureError] = useState('');
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resolveDelay = useRef<((value: boolean) => void) | null>(null);
  const startedAt = useRef<number | null>(null);
  const fallbackNoticeShown = useRef(false);
  const [debugMode] = useState(() => new URLSearchParams(window.location.search).get('debug') === '1');
  const count = template.slots.length;
  const roomMode = compact;

  useEffect(() => {
    if (!compact && !stream && !passedStream) {
      void startCamera();
    }
  }, [compact, stream, passedStream, startCamera]);

  useEffect(() => {
    setVideoReady(false);
    setBackgroundCanvasReady(false);
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      if (stream) {
        void videoRef.current.play().catch(() => undefined);
      }
    }
  }, [stream, videoRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const updateAspect = () => {
      if (!video.videoWidth || !video.videoHeight) return;
      const nextAspect = video.videoWidth / video.videoHeight;
      setVideoAspect((previous) => Math.abs(previous - nextAspect) < 0.001 ? previous : nextAspect);
    };
    video.addEventListener('resize', updateAspect);
    return () => video.removeEventListener('resize', updateAspect);
  }, [stream, videoRef]);

  // Reset hanya saat template benar-benar berganti, bukan setiap objek template baru dari parent.
  useEffect(() => {
    generation.current++;
    running.current = false;
    startedAt.current = null;
    setPhotos(template.slots.map(() => null));
    setActive(0);
    setPhase('ready');
    return () => {
      generation.current++;
      if (timer.current) clearTimeout(timer.current);
      resolveDelay.current?.(false);
      resolveDelay.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template.id, template.slots.length]);

  const delay = (ms: number) => new Promise<boolean>(resolve => {
    resolveDelay.current = resolve;
    timer.current = setTimeout(() => { resolveDelay.current = null; resolve(true); }, ms);
  });

  // Preview live dengan latar dihapus / diganti.
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !stream || !videoReady || backgroundMode === 'off') return;

    let rafId = 0;
    let cancelled = false;
    let firstFrame = true;

    const drawPreview = async () => {
      if (cancelled) return;
      if (firstFrame) {
        setBackgroundLoading(getLiveBackgroundDiagnostics().delegate === null);
      }
      let success = false;
      try {
        success = await renderLiveBackground(video, canvas, backgroundMode, { preview: true });
      } catch (error) {
        console.error('[CameraView] Background preview failed:', error);
      }
      if (cancelled) return;
      firstFrame = false;
      const nextDiagnostics = getLiveBackgroundDiagnostics();
      setBackgroundDiagnostics((previous) => JSON.stringify(previous) === JSON.stringify(nextDiagnostics) ? previous : nextDiagnostics);
      setBackgroundLoading(nextDiagnostics.loading);
      if (video.videoWidth && video.videoHeight) {
        const nextAspect = video.videoWidth / video.videoHeight;
        setVideoAspect((previous) => Math.abs(previous - nextAspect) < 0.001 ? previous : nextAspect);
      }
      if (!success) {
        setBackgroundCanvasReady(false);
        if (!fallbackNoticeShown.current) {
          fallbackNoticeShown.current = true;
          setCaptureError('Penghapus background belum didukung di perangkat ini');
        }
        setBackgroundMode('off');
        setBackgroundLoading(false);
        return;
      }
      setBackgroundCanvasReady(true);
      rafId = requestAnimationFrame(() => { void drawPreview(); });
    };
    void drawPreview();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [backgroundMode, stream, videoRef, videoReady]);

  const takePhoto = useCallback(async (index: number, sequence = false, scheduledStart?: number) => {
    if (running.current || !stream || !videoReady) return;
    running.current = true;
    const run = generation.current;
    setCaptureError('');
    setPhase('countdown');
    try {
      for (let slot = index; slot < (sequence ? count : index + 1); slot++) {
        if (run !== generation.current) return;
        setActive(slot);
        const captureAt = scheduledStart === undefined
          ? Date.now() + CAPTURE_COUNTDOWN_DURATION_MS
          : getCaptureDeadline(scheduledStart, slot, index);
        while (true) {
          if (run !== generation.current) return;
          const now = Date.now();
          const remaining = captureAt - now;
          if (remaining <= 0) break;
          if (remaining > CAPTURE_COUNTDOWN_DURATION_MS) {
            setCountdown(0);
            if (!(await delay(remaining - CAPTURE_COUNTDOWN_DURATION_MS))) return;
            continue;
          }
          const seconds = getCountdownSeconds(captureAt, now);
          setCountdown(seconds);
          const untilNextSecond = remaining - (seconds - 1) * 1000;
          if (!(await delay(Math.min(remaining, untilNextSecond)))) return;
        }
        setCountdown(0);

        const video = videoRef.current;
        let photo: string | null = null;
        let softWarning = '';

        if (backgroundMode === 'off' || fallbackNoticeShown.current) {
          photo = capturePhoto();
        } else if (video && video.readyState >= 2) {
          const renderCanvas = document.createElement('canvas');
          const ok = await renderLiveBackground(video, renderCanvas, backgroundMode, { preview: false });
          setBackgroundDiagnostics(getLiveBackgroundDiagnostics());
          if (ok) {
            // Frame penuh, tanpa crop. Dicerminkan seperti selfie.
            const captured = document.createElement('canvas');
            captured.width = renderCanvas.width;
            captured.height = renderCanvas.height;
            const capturedCtx = captured.getContext('2d');
            if (capturedCtx) {
              capturedCtx.translate(captured.width, 0);
              capturedCtx.scale(-1, 1);
              capturedCtx.drawImage(renderCanvas, 0, 0);
              photo = captured.toDataURL(
                backgroundMode === 'remove' ? 'image/png' : 'image/jpeg',
                backgroundMode === 'remove' ? undefined : 0.92,
              );
            }
          } else {
            // Jangan menggagalkan seluruh sesi: ambil foto biasa agar alur tetap lanjut.
            photo = capturePhoto();
            setBackgroundMode('off');
            setBackgroundCanvasReady(false);
            setBackgroundLoading(false);
            fallbackNoticeShown.current = true;
            softWarning = 'Penghapus background belum didukung di perangkat ini';
          }
        }

        if (run !== generation.current) return;
        if (!photo) {
          setCaptureError('Foto belum berhasil diambil. Pastikan kamera aktif, lalu coba lagi.');
          setPhase('ready');
          return;
        }
        if (softWarning) setCaptureError(softWarning);
        setPhotos(previous => previous.map((old, i) => (i === slot ? photo : old)));
      }
      setPhase(sequence ? 'complete' : 'review');
    } catch (e) {
      console.error('takePhoto gagal:', e);
      setCaptureError('Foto belum berhasil diambil. Silakan coba lagi.');
      setPhase('ready');
    } finally {
      if (run === generation.current) running.current = false;
    }
  }, [stream, videoReady, count, capturePhoto, backgroundMode, videoRef]);

  const captureTimestamp = captureStartTime?.toMillis() ?? 0;
  useEffect(() => {
    if (!roomMode || !(shouldCapture || autoStart) || !captureTimestamp || !videoReady || !stream || startedAt.current === captureTimestamp) return;
    startedAt.current = captureTimestamp;
    void takePhoto(0, true, captureTimestamp);
  }, [roomMode, shouldCapture, autoStart, videoReady, stream, captureTimestamp, takePhoto]);

  const acceptPhoto = () => {
    const next = photos.findIndex(photo => !photo);
    if (next === -1) setPhase('complete');
    else { setActive(next); setPhase('ready'); }
  };
  const choosePhoto = (index: number) => {
    if (phase === 'countdown' || saving || !photos[index]) return;
    setActive(index);
    setPhase('review');
  };
  const finish = async () => {
    const validPhotos = photos.filter((photo): photo is string => typeof photo === 'string' && photo.trim().length > 0);
    if (saving || validPhotos.length === 0) return;
    setSaving(true);
    setCaptureError('');
    try { await onCaptureComplete(validPhotos); }
    catch (e) {
      console.error('onCaptureComplete gagal:', e);
      setCaptureError('Hasil belum berhasil disimpan. Silakan coba lagi.');
    }
    finally { setSaving(false); }
  };
  const busy = phase === 'countdown' || saving;
  const filled = photos.filter(Boolean).length;

  return (
    <div className={`capture-studio ${compact ? 'capture-studio-compact' : ''}`}>
      <section className="capture-main" aria-label="Kamera dan kontrol foto">
        <div className="capture-viewfinder" style={{ aspectRatio: videoAspect }}>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth && v.videoHeight) setVideoAspect(v.videoWidth / v.videoHeight);
            }}
            onLoadedData={() => setVideoReady(true)}
            onPlaying={() => setVideoReady(true)}
            onEmptied={() => setVideoReady(false)}
            className="capture-video"
            // Jangan pakai display:none: sebagian browser mobile berhenti memperbarui frame.
            style={backgroundMode === 'off' || !backgroundCanvasReady
              ? { display: 'block' }
              : { position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, pointerEvents: 'none' }}
          />
          {backgroundMode !== 'off' && <canvas ref={canvasRef} className="capture-video" style={{ display: 'block' }} />}
          {(phase === 'review' || phase === 'complete') && photos[active] && <img className="capture-still" src={photos[active]!} alt={`Hasil foto ${active + 1}`} />}
          <span className="capture-live"><span />{phase === 'review' || phase === 'complete' ? 'REVIEW FOTO' : 'LIVE CAMERA'}</span>
          <span className="capture-position">{active + 1} / {count}</span>
          {phase === 'countdown' && countdown > 0 && <div className="capture-countdown" role="status" aria-label={`Foto dalam ${countdown} detik`}><strong>{countdown}</strong><span>Siapkan pose terbaikmu</span></div>}
          {phase === 'countdown' && countdown === 0 && roomMode && <div className="capture-countdown" role="status"><strong style={{ fontSize: '1.5rem', lineHeight: 1.4 }}>Menyelaraskan kamera…</strong><span>Hitung mundur bersama akan segera dimulai</span></div>}
          {backgroundLoading && backgroundMode !== 'off' && <div className="absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-full bg-black/75 px-4 py-2 text-center text-xs font-semibold text-white shadow-lg" role="status">Memuat penghapus background...</div>}
          {(!stream || !videoReady || cameraError) && <div className="capture-camera-message"><Camera size={30} /><p>{cameraError || 'Menyiapkan kamera…'}</p>{!roomMode && <button className="capture-secondary" onClick={() => void startCamera()}>Aktifkan kamera</button>}</div>}
        </div>
        <div className="capture-controls">
          {debugMode && <section className="w-full rounded-xl border border-slate-300 bg-slate-950 p-3 text-left text-[11px] leading-5 text-slate-100" aria-label="Diagnostik penghapus background">
            <h4 className="mb-1 font-bold">Debug penghapus background</h4>
            <p>Model: {backgroundDiagnostics.loading || backgroundLoading ? 'memuat' : backgroundDiagnostics.delegate ? `siap (${backgroundDiagnostics.delegate})` : 'belum siap'} · canvas: {backgroundCanvasReady ? 'siap' : 'menunggu'} · kegagalan beruntun: {backgroundDiagnostics.consecutiveFailures}</p>
            {backgroundDiagnostics.gpuError && <p className="break-words text-amber-200">GPU: {backgroundDiagnostics.gpuError}</p>}
            {backgroundDiagnostics.cpuError && <p className="break-words text-rose-200">CPU: {backgroundDiagnostics.cpuError}</p>}
            {backgroundDiagnostics.segmentError && <p className="break-words text-rose-200">segmentForVideo: {backgroundDiagnostics.segmentError}</p>}
            {backgroundDiagnostics.lastError && <p className="break-words text-slate-300">Ringkasan: {backgroundDiagnostics.lastError}</p>}
          </section>}
          <div className="capture-background-toggle" aria-label="Mode background kamera">
            {(['off', 'remove', 'cream', 'dark'] as BackgroundMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={backgroundMode === mode ? 'capture-bg-active' : ''}
                onClick={() => {
                  setBackgroundCanvasReady(false);
                  if (mode !== 'off') fallbackNoticeShown.current = false;
                  else setBackgroundLoading(false);
                  setCaptureError('');
                  setBackgroundMode(mode);
                }}
                disabled={busy}
              >
                {mode === 'off' ? 'Normal' : mode === 'remove' ? 'Hapus BG' : mode === 'cream' ? 'Cream BG' : 'Dark BG'}
              </button>
            ))}
          </div>
          <div aria-live="polite"><span className="capture-eyebrow">{phase === 'complete' ? 'LOOKING GOOD' : `POSE ${String(active + 1).padStart(2, '0')}`}</span><h3>{phase === 'review' ? 'Suka dengan hasilnya?' : phase === 'complete' ? 'Semua momen sudah terkumpul.' : phase === 'countdown' && countdown === 0 && roomMode ? 'Menyelaraskan kamera bersama…' : phase === 'countdown' ? 'Senyum, sebentar lagi…' : 'Siap untuk pose berikutnya?'}</h3><p>{phase === 'review' ? 'Cek dulu, tidak perlu buru-buru. Ulangi sampai kamu suka.' : phase === 'complete' ? 'Klik foto di preview untuk mengulang salah satu pose.' : roomMode ? 'Hitung mundur dan waktu jepret diikuti bersama oleh semua peserta.' : 'Hitung mundur 3 detik. Setelah jepret, kamu bisa cek dan foto ulang.'}</p></div>
          <div className="capture-actions">
            {phase === 'review' ? <><button className="capture-secondary" disabled={!videoReady || busy} onClick={() => void takePhoto(active)}><RotateCcw size={16} /> Foto ulang</button><button className="capture-primary" disabled={busy} onClick={acceptPhoto}><Check size={17} /> Pakai foto</button></> : phase === 'complete' ? <button className="capture-primary" disabled={saving} onClick={() => void finish()}>{saving ? 'Menyiapkan…' : 'Lanjut ke hasil'}<ArrowRight size={17} /></button> : <button className="capture-primary" disabled={!videoReady || !stream || busy || (roomMode && !shouldCapture)} onClick={() => void takePhoto(active)}><Camera size={18} />{phase === 'countdown' ? 'Mengambil foto…' : roomMode && !shouldCapture ? 'Menunggu host' : `Ambil foto ${active + 1}`}</button>}
          </div>
          {captureError && <p className="capture-error" role="alert"><AlertCircle size={16} />{captureError}</p>}
        </div>
        <div className="capture-tip"><RotateCcw size={15} /><span>Belum pas? Setiap pose bisa diulang tanpa menghapus foto lainnya.</span></div>
      </section>
      <aside className="capture-preview" aria-label="Preview foto dalam frame">
        <div className="capture-preview-heading"><div><span className="capture-eyebrow">YOUR LITTLE MEMORIES</span><h3>Preview frame</h3></div><span className="capture-filled">{filled}/{count}</span></div>
        <div className="capture-strip" style={{ aspectRatio: `${template.width} / ${template.height}` }}>
          {template.slots.map((photoSlot, i) => <button key={i} aria-label={photos[i] ? `Lihat atau ulangi foto ${i + 1}` : `Area foto ${i + 1}, belum terisi`} disabled={!photos[i] || busy} onClick={() => choosePhoto(i)} className={`capture-slot ${i === active ? 'capture-slot-active' : ''}`} style={{ left: `${photoSlot.x / template.width * 100}%`, top: `${photoSlot.y / template.height * 100}%`, width: `${photoSlot.width / template.width * 100}%`, height: `${photoSlot.height / template.height * 100}%` }}>{photos[i] ? <img src={photos[i]!} alt={`Foto ${i + 1} dalam frame`} /> : <span><Camera size={20} /><small>POSE {i + 1}</small></span>}</button>)}
          <img className="capture-frame-overlay" src={template.frameImageUrl} alt="" />
        </div>
        <p className="capture-frame-name">{template.name}</p><p className="capture-preview-hint">{filled ? 'Klik foto yang ingin kamu cek atau ulangi.' : 'Hasil fotomu akan muncul di sini.'}</p>
      </aside>
    </div>
  );
}

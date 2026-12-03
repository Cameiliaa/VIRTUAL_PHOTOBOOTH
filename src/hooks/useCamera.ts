import { useEffect, useRef, useState, useCallback } from 'react';

export function useCamera(owner = 'camera') {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const ownedStream = useRef<MediaStream | null>(null);
  const request = useRef(0);
  const mediaRequestCount = useRef(0);
  const pending = useRef(false);

  const stopCamera = useCallback(() => {
    request.current++;
    pending.current = false;
    ownedStream.current?.getTracks().forEach(track => track.stop());
    ownedStream.current = null;
    setStream(null);
  }, []);

  const startCamera = useCallback(async () => {
    if (pending.current) return;
    if (ownedStream.current?.getVideoTracks().some(track => track.readyState === 'live')) {
      if (videoRef.current) videoRef.current.srcObject = ownedStream.current;
      return;
    }

    const isSecureContext = window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!isSecureContext) {
      setError('Kamera diblokir browser karena koneksi saat ini bukan HTTPS/localhost. Gunakan link HTTPS atau akses dari localhost/USB untuk mengaktifkan kamera di HP.');
      return;
    }

    const id = ++request.current;
    pending.current = true;
    setError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable');

      let nextStream: MediaStream;
      try {
        mediaRequestCount.current++;
        console.info('[Camera] Requesting local media stream', {
          owner,
          requestCount: mediaRequestCount.current,
          constraints: { width: 1280, height: 720, facingMode: 'user', audio: false },
        });
        nextStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
          audio: false,
        });
      } catch (error) {
        // Fallback: kamera apa saja yang tersedia (mis. laptop tanpa facingMode).
        mediaRequestCount.current++;
        console.warn('[Camera] Preferred constraints failed; requesting a fallback camera stream.', {
          owner,
          requestCount: mediaRequestCount.current,
          error,
        });
        nextStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      if (id !== request.current) {
        nextStream.getTracks().forEach(track => track.stop());
        return;
      }
      ownedStream.current?.getTracks().forEach(track => track.stop());
      ownedStream.current = nextStream;
      console.info('[Camera] Local media stream ready', {
        owner,
        streamId: nextStream.id,
        videoTracks: nextStream.getVideoTracks().map(track => ({
          id: track.id,
          state: track.readyState,
          settings: track.getSettings(),
        })),
        audioTrackCount: nextStream.getAudioTracks().length,
      });
      setStream(nextStream);
      if (videoRef.current) {
        videoRef.current.srcObject = nextStream;
        void videoRef.current.play().catch(() => undefined);
      }
    } catch {
      if (id === request.current) {
        setError('Kamera belum bisa diakses. Periksa izin kamera pada browser dan pastikan halaman sudah dibuka melalui HTTPS/localhost.');
      }
    } finally {
      if (id === request.current) pending.current = false;
    }
  }, []);

  /** Mengambil frame penuh (tanpa crop), dicerminkan seperti selfie. Pengaturan crop/ukuran dilakukan user di editor. */
  const capturePhoto = useCallback((): string | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.9);
    } catch {
      return null;
    }
  }, []);

  useEffect(() => () => {
    request.current++;
    pending.current = false;
    ownedStream.current?.getTracks().forEach(track => track.stop());
    ownedStream.current = null;
  }, []);

  return { videoRef, startCamera, stopCamera, capturePhoto, stream, error };
}
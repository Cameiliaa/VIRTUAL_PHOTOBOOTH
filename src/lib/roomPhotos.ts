import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { ensureSignedIn } from '@/lib/firebase';

/** Batas aman per dokumen (batas Firestore 1 MiB, sisakan ruang untuk field lain). */
const MAX_DOC_CHARS = 900_000;

/** Perkecil foto agar muat di Firestore. PNG transparan tetap transparan (WebP). */
export async function shrinkPhoto(dataUrl: string, maxSide = 900): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();

  let side = maxSide;
  for (let attempt = 0; attempt < 4; attempt++) {
    const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let out: string;
    if (dataUrl.startsWith('data:image/png')) {
      const webp = canvas.toDataURL('image/webp', 0.8);
      out = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
    } else {
      out = canvas.toDataURL('image/jpeg', 0.8);
    }
    if (out.length <= MAX_DOC_CHARS) return out;
    side = Math.round(side * 0.75); // masih terlalu besar: kecilkan lagi
  }
  throw new Error('Foto terlalu besar untuk disimpan.');
}

/**
 * Simpan foto satu peserta: SATU dokumen per foto di rooms/{roomId}/photos/{userId}_{slot}.
 * ID deterministik, jadi foto ulang otomatis menimpa yang lama.
 */
export async function saveParticipantPhotos(
  db: Firestore,
  roomId: string,
  userId: string,
  photos: string[],
): Promise<void> {
  await ensureSignedIn();
  const shrunk = await Promise.all(photos.map((photo) => shrinkPhoto(photo)));
  const batch = writeBatch(db);
  shrunk.forEach((dataUrl, slot) => {
    batch.set(doc(db, 'rooms', roomId, 'photos', `${userId}_${slot}`), {
      userId,
      slot,
      dataUrl,
      updatedAt: serverTimestamp(),
    });
  });
  await batch.commit();
}

/**
 * Berlangganan semua foto room. Hasilnya berbentuk sama dengan `capturedPhotos`
 * ({ [userId]: string[] }), jadi bisa langsung dipakai buildRoomEditorPhotos.
 */
export function subscribeRoomPhotos(
  db: Firestore,
  roomId: string,
  onChange: (photos: Record<string, string[]>) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  let active = true;
  let unsubscribe: Unsubscribe = () => {};
  void ensureSignedIn().then(() => {
    if (!active) return;
    unsubscribe = onSnapshot(
      collection(db, 'rooms', roomId, 'photos'),
      (snapshot) => {
        const grouped: Record<string, Array<{ slot: number; dataUrl: string }>> = {};
        snapshot.forEach((d) => {
          const data = d.data() as { userId?: string; slot?: number; dataUrl?: string };
          if (!data.userId || typeof data.dataUrl !== 'string') return;
          (grouped[data.userId] ??= []).push({ slot: data.slot ?? 0, dataUrl: data.dataUrl });
        });
        const result: Record<string, string[]> = {};
        Object.entries(grouped).forEach(([userId, list]) => {
          result[userId] = list.sort((a, b) => a.slot - b.slot).map((item) => item.dataUrl);
        });
        onChange(result);
      },
      (error) => {
        console.error('Gagal membaca foto room:', error);
        onError?.(error);
      },
    );
  }).catch((error: unknown) => {
    console.error('Sesi Firebase diperlukan untuk membaca foto room:', error);
    onError?.(error instanceof Error ? error : new Error(String(error)));
  });
  return () => {
    active = false;
    unsubscribe();
  };
}

/** Hapus semua foto room (panggil saat sesi selesai agar kuota gratis hemat). */
export async function clearRoomPhotos(db: Firestore, roomId: string): Promise<void> {
  await ensureSignedIn();
  const snapshot = await getDocs(collection(db, 'rooms', roomId, 'photos'));
  if (snapshot.empty) return;
  const batch = writeBatch(db);
  snapshot.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}


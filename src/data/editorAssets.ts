import type { PhotoFilter, Sticker, Template } from '@/types';

export const PHOTO_EFFECTS: PhotoFilter[] = [
  { id: 'original', name: 'Original', filter: 'none' },
  { id: 'mono', name: 'Monokrom', filter: 'grayscale(1)' },
  { id: 'vintage', name: 'Vintage', filter: 'sepia(.5) saturate(.75) contrast(.95)' },
  { id: 'warm', name: 'Golden', filter: 'sepia(.25) saturate(1.2) brightness(1.08)' },
  { id: 'cool', name: 'Cool', filter: 'sepia(.15) hue-rotate(165deg) saturate(.8)' },
  { id: 'bright', name: 'Soft glow', filter: 'brightness(1.2) contrast(.9) saturate(.9)' },
];
const svg = (content: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">${content}</svg>`)}`;
export const EDITOR_STICKERS: Sticker[] = [
  { id: 'love', name: 'Love', category: 'Stiker', url: svg('<path d="M80 135 23 79C-15 32 50 4 80 43c30-39 95-11 57 36Z" fill="#c75e7f" stroke="#fff8ef" stroke-width="7"/><path d="M32 53q6-13 20-9" fill="none" stroke="#f5b9cb" stroke-width="7" stroke-linecap="round"/>') },
  { id: 'bintang', name: 'Bintang', category: 'Stiker', url: svg('<path d="m80 13 20 42 47 7-34 34 8 48-41-23-41 23 8-48-34-34 47-7Z" fill="#e9bb58" stroke="#fff8ef" stroke-width="7" stroke-linejoin="round"/>') },
  { id: 'daisy', name: 'Daisy', category: 'Stiker', url: svg('<g fill="#fff9ed" stroke="#d7bfa4" stroke-width="2"><ellipse cx="80" cy="42" rx="20" ry="33"/><ellipse cx="80" cy="118" rx="20" ry="33"/><ellipse cx="42" cy="80" rx="33" ry="20"/><ellipse cx="118" cy="80" rx="33" ry="20"/><ellipse cx="53" cy="53" rx="20" ry="29" transform="rotate(-45 53 53)"/><ellipse cx="107" cy="107" rx="20" ry="29" transform="rotate(-45 107 107)"/><ellipse cx="107" cy="53" rx="20" ry="29" transform="rotate(45 107 53)"/><ellipse cx="53" cy="107" rx="20" ry="29" transform="rotate(45 53 107)"/></g><circle cx="80" cy="80" r="25" fill="#e9bb58"/>') },
  { id: 'senyum', name: 'Senyum', category: 'Stiker', url: svg('<circle cx="80" cy="80" r="65" fill="#f0ce73" stroke="#fff8ef" stroke-width="7"/><g fill="#675042"><ellipse cx="57" cy="64" rx="6" ry="10"/><ellipse cx="103" cy="64" rx="6" ry="10"/></g><path d="M46 91q34 39 68 0" fill="none" stroke="#675042" stroke-width="7" stroke-linecap="round"/>') },
  { id: 'pita', name: 'Pita', category: 'Stiker', url: svg('<g fill="#daa0b4" stroke="#fff8ef" stroke-width="5" stroke-linejoin="round"><path d="M75 73 32 20Q0 62 30 90l44-9-33 53 31 5 15-48 13 48 28-8-35-49 42 7q31-31-1-69L86 73Z"/><ellipse cx="81" cy="76" rx="17" ry="20"/></g>') },
  { id: 'sparkle', name: 'Sparkle', category: 'Stiker', url: svg('<path d="M78 10q3 63 65 68-62 4-65 69-4-65-65-69 61-5 65-68Z" fill="#b499c6" stroke="#fff8ef" stroke-width="5"/><path d="M131 10q0 20 20 23-20 0-20 23-2-23-23-23 21-3 23-23Z" fill="#e9bb58"/>') },
  { id: 'awan', name: 'Awan', category: 'Stiker', url: svg('<path d="M35 117C0 115 0 67 35 67c-2-47 64-54 74-12 43-13 64 61 17 62Z" fill="#e9eff1" stroke="#fff" stroke-width="7"/><path d="M56 92q7 10 14 0m19 0q7 10 14 0" fill="none" stroke="#8b9aab" stroke-width="4" stroke-linecap="round"/>') },
  { id: 'cherry', name: 'Cherry', category: 'Stiker', url: svg('<path d="M54 105q39-40 39-88 0 56 28 91" fill="none" stroke="#798969" stroke-width="7"/><path d="M92 25q-38-15-43 11 32 17 43-11" fill="#96a180"/><circle cx="48" cy="116" r="30" fill="#be5570" stroke="#fff8ef" stroke-width="5"/><circle cx="117" cy="116" r="30" fill="#a6425d" stroke="#fff8ef" stroke-width="5"/><path d="M35 106q2-9 12-9m56 9q2-9 12-9" fill="none" stroke="#f2b7c6" stroke-width="5" stroke-linecap="round"/>') },
  { id: 'love-note', name: 'Love note', category: 'Stiker', url: svg('<rect x="10" y="37" width="140" height="93" rx="8" fill="#f4dfcf" stroke="#fff8ef" stroke-width="6"/><path d="m14 41 66 53 66-53" fill="none" stroke="#cca594" stroke-width="4"/><path d="m81 113-22-21c-13-15 11-24 22-10 11-14 35-5 22 10Z" fill="#c75e7f"/>') },
];

export function loadEditorImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Gambar gagal dimuat. Silakan buka ulang editor.'));
    if (/^https?:\/\//i.test(src)) {
      image.crossOrigin = 'anonymous';
    }
    image.src = src;
  });
}

// Filters affect photographs only; the frame and editable decorations retain their colors.
export function composePhotoBase(template: Template, _images: HTMLImageElement[], frame: HTMLImageElement, effect: string, effects: PhotoFilter[] = PHOTO_EFFECTS) {
  const canvas = document.createElement('canvas');
  canvas.width = template.width;
  canvas.height = template.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia.');

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(frame, 0, 0, template.width, template.height);
  return canvas;
}

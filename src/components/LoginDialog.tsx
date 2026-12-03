import { useEffect, useRef } from 'react';
import { Camera, ArrowRight, X, LoaderCircle } from 'lucide-react';

interface LoginDialogProps {
  solo: boolean;
  busy: boolean;
  error: string;
  onLogin: () => void;
  onLater: () => void;
  onDismiss: () => void;
}

export function LoginDialog({ solo, busy, error, onLogin, onLater, onDismiss }: LoginDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);

  return (
    <dialog ref={ref} aria-labelledby="login-title" aria-describedby="login-description" aria-busy={busy}
      onCancel={e => { e.preventDefault(); if (!busy) onDismiss(); }}
      onClick={e => {
        const bounds = e.currentTarget.getBoundingClientRect();
        if (!busy && e.target === e.currentTarget && (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom)) onDismiss();
      }}
      className="m-auto w-[calc(100%_-_2rem)] max-w-[440px] max-h-[90dvh] overflow-y-auto rounded-[24px] border border-[#e8ded7] bg-[#fff8f3] p-0 text-[#302a29] shadow-2xl backdrop:bg-[#302a29]/40 backdrop:backdrop-blur-sm">
      <div className="relative p-7 sm:p-10 text-center">
        <button aria-label="Tutup popup login" disabled={busy} onClick={onDismiss} className="absolute right-4 top-4 rounded-full p-2 text-[#82756e] hover:bg-[#f0e4e8] focus-visible:outline-2 focus-visible:outline-[#a6425d] disabled:opacity-40"><X size={18} /></button>
        <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f2dce2] text-[#a6425d]"><Camera size={27} strokeWidth={1.5} /></div>
        <p className="mb-3 text-[10px] font-semibold tracking-[.22em] text-[#a6425d]">A LITTLE MOMENT FOR YOU</p>
        <h2 id="login-title" className="text-3xl font-semibold tracking-tight">{solo ? 'Sebelum bilang cheese…' : 'Selamat datang kembali'}</h2>
        <p id="login-description" className="mt-4 text-sm leading-7 text-[#82756e]">{solo ? 'Masuk dengan akun Google, atau langsung mulai foto tanpa akun. Pilihan ada di kamu.' : 'Masuk dengan akun Google untuk menggunakan akunmu dan mengikuti sesi foto bersama.'}</p>
        <button autoFocus disabled={busy} onClick={onLogin} className="mt-7 flex w-full items-center justify-center gap-3 rounded-xl border border-[#a6425d] bg-[#a6425d] px-4 py-3.5 text-sm font-semibold text-white hover:bg-[#87354c] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#a6425d] disabled:opacity-60">
          {busy ? <LoaderCircle size={18} className="animate-spin" /> : <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-xs font-bold text-[#a6425d]">G</span>}
          {busy ? 'Menghubungkan…' : 'Masuk dengan Google'}
        </button>
        {error && <p role="alert" className="mt-3 text-sm text-[#a12d40]">{error}</p>}
        <button disabled={busy} onClick={onLater} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm text-[#76665e] hover:bg-[#f0e4e8] focus-visible:outline-2 focus-visible:outline-[#a6425d] disabled:opacity-40">Nanti saja {solo && <ArrowRight size={15} />}</button>
        <p className="mt-5 border-t border-[#e8ded7] pt-5 text-[11px] leading-5 text-[#998a80]">{solo ? 'Tanpa akun pun, kamu bisa foto dan unduh hasilnya.' : 'Kamu tetap bisa foto sendiri tanpa masuk akun.'}</p>
      </div>
    </dialog>
  );
}

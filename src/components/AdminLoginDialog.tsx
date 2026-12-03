import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LoaderCircle, LockKeyhole, X } from 'lucide-react';
import { signInAdmin } from '@/lib/auth';

type Props = {
  onClose: () => void;
  onSuccess: () => void;
};

export function AdminLoginDialog({ onClose, onSuccess }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      previous?.focus();
    };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await signInAdmin(email, password);
      onSuccess();
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'Login admin gagal. Periksa email dan password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="admin-login-title"
      aria-describedby="admin-login-description"
      aria-busy={busy}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        if (!busy && event.target === event.currentTarget
          && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) onClose();
      }}
      className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-3xl border border-[#e8ded7] bg-[#fffaf8] p-0 text-[#302a29] shadow-2xl backdrop:bg-black/50"
    >
      <form onSubmit={(event) => void submit(event)} className="relative space-y-5 p-6 sm:p-8">
        <button type="button" aria-label="Tutup login admin" disabled={busy} onClick={onClose} className="absolute right-4 top-4 flex min-h-11 min-w-11 items-center justify-center rounded-full text-[#82756e] hover:bg-[#f3e7e8] focus-visible:outline-2 focus-visible:outline-[#a6425d] disabled:opacity-50">
          <X size={18} />
        </button>
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f2dce2] text-[#a6425d]"><LockKeyhole size={23} /></div>
        <div>
          <p className="text-[10px] font-semibold tracking-[.2em] text-[#a6425d]">AKSES TERBATAS</p>
          <h2 id="admin-login-title" className="mt-2 text-2xl font-semibold">Login Admin</h2>
          <p id="admin-login-description" className="mt-2 text-sm text-[#82756e]">Gunakan akun admin yang terdaftar untuk mengelola konten.</p>
        </div>
        <label className="block space-y-1.5 text-sm font-medium">
          Email
          <input autoFocus required type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} className="min-h-12 w-full rounded-xl border border-[#e8ded7] bg-white px-3 text-base outline-none focus:border-[#a6425d] focus:ring-2 focus:ring-[#a6425d]/20" />
        </label>
        <label className="block space-y-1.5 text-sm font-medium">
          Password
          <input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="min-h-12 w-full rounded-xl border border-[#e8ded7] bg-white px-3 text-base outline-none focus:border-[#a6425d] focus:ring-2 focus:ring-[#a6425d]/20" />
        </label>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <button type="submit" disabled={busy} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#a6425d] px-4 font-semibold text-white hover:bg-[#87354c] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a6425d] disabled:opacity-60">
          {busy ? <><LoaderCircle size={18} className="animate-spin" /> Memverifikasi…</> : 'Masuk'}
        </button>
      </form>
    </dialog>
  );
}

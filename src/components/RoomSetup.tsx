import { ArrowRight, Check, Users, Camera, Link2, LoaderCircle, RefreshCw } from 'lucide-react';
import type { Template } from '@/types';
import './RoomSetup.css';

export interface RoomSetupValue { maxParticipants: number; photoCount: number; templateId: string }
interface RoomSetupProps {
  value: RoomSetupValue;
  onChange: (value: RoomSetupValue) => void;
  onCreate: () => void;
  busy: boolean;
  error: string;
  templates: Template[];
  templatesLoading: boolean;
  onReloadTemplates: () => void;
}
const descriptions: Record<string, string> = {
  classic: 'Sederhana, hangat, dan selalu jadi favorit.',
  'cute-bear': 'Sentuhan manis untuk momen yang menggemaskan.',
  graduation: 'Rayakan pencapaian dan awal cerita baru.',
  birthday: 'Sedikit warna untuk hari yang istimewa.',
  'duo-frame': 'Satu frame, dua orang, satu momen yang utuh.',
};

export function RoomSetup({ value, onChange, onCreate, busy, error, templates, templatesLoading, onReloadTemplates }: RoomSetupProps) {
  const selected = templates.find(frame => frame.id === value.templateId) || templates.find(frame => frame.id === 'duo-frame') || templates[0];
  return (
    <div className="room-setup">
      <header className="room-setup-heading"><span className="room-setup-eyebrow">BETTER WHEN WE’RE TOGETHER</span><h1>Beda tempat, satu kenangan.</h1><p>Siapkan ruang fotomu, pilih frame favorit, lalu ajak teman bergabung.</p></header>
      <div className="room-setup-layout">
        <div className="room-setup-options">
          <section className="room-setup-participants" aria-labelledby="participants-heading">
            <div className="room-setup-section-heading"><span className="room-setup-number">01</span><div><h2 id="participants-heading">Mau foto bareng berapa orang?</h2><p>Kapasitas room sudah termasuk kamu sebagai host.</p></div></div>
            <div className="room-setup-capacities" role="group" aria-label="Kapasitas room">{[2, 4, 6].map(count => <button key={count} className={value.maxParticipants === count ? 'is-selected' : ''} aria-pressed={value.maxParticipants === count} disabled={busy} onClick={() => onChange({
              ...value,
              maxParticipants: count,
            })}><Users size={20} /><span>{count} orang<small>{count === 2 ? 'Just the two of us' : count === 4 ? 'The little squad' : 'Everyone’s invited'}</small></span>{value.maxParticipants === count && <Check size={15} />}</button>)}</div>
          </section>
          <section aria-labelledby="room-frames-heading">
            <div className="room-setup-section-heading flex-wrap"><span className="room-setup-number">02</span><div className="min-w-0"><h2 id="room-frames-heading">Pilih gaya untuk momen kalian</h2><p>Frame ini akan digunakan oleh semua peserta.</p></div><span className="room-setup-count">{templates.length} pilihan</span><button type="button" aria-label="Muat ulang daftar frame" className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-[#e6dbd1] bg-white px-3 text-xs text-[#6f5c53]" onClick={onReloadTemplates} disabled={busy || templatesLoading}><RefreshCw size={15} className={templatesLoading ? 'room-setup-spinner' : ''} /><span>Muat ulang</span></button></div>
            <div className="room-setup-frames" role="group" aria-label="Pilihan frame">{templates.map(frame => <button key={frame.id} className={`room-setup-frame ${selected?.id === frame.id ? 'is-selected' : ''}`} aria-pressed={selected?.id === frame.id} aria-label={`Pilih frame ${frame.name}`} disabled={busy} onClick={() => onChange({ ...value, templateId: frame.id, photoCount: frame.slots.length })}><div className={`room-setup-frame-art room-setup-art-${frame.id}`} style={{ aspectRatio: `${frame.width} / ${frame.height}` }}><img src={frame.thumbnailUrl} alt="" /><span className="room-setup-frame-check">{selected?.id === frame.id && <Check size={13} />}</span></div><div className="room-setup-frame-caption"><strong>{frame.name}</strong><span>{frame.slots.length} foto · {frame.category}</span></div></button>)}</div>
          </section>
          <div className="room-setup-next"><Link2 size={18} /><p><strong>Setelah room siap, tinggal bagikan link.</strong><span>Temanmu bisa bergabung menggunakan link atau kode room.</span></p></div>
        </div>
        <aside className="room-setup-summary" aria-label="Preview dan ringkasan room">
          <div className="room-setup-preview-heading"><span className="room-setup-eyebrow">YOUR SHARED MEMORIES</span><span className="room-setup-preview-badge">PREVIEW</span></div>
          {selected && <><div className="room-setup-preview"><img src={selected.thumbnailUrl} alt={`Preview frame ${selected.name}`} style={{ aspectRatio: `${selected.width} / ${selected.height}` }} /></div>
          <div className="room-setup-preview-copy" aria-live="polite"><h2>{selected.name}</h2><p>{descriptions[selected.id] || 'Frame untuk momen fotomu bersama teman.'}</p></div>
          <div className="room-setup-summary-facts"><span><Users size={15} /> Maks. {value.maxParticipants} orang</span><span><Camera size={15} /> {selected.slots.length} foto / peserta</span></div></>}
          <button className="room-setup-create" onClick={onCreate} disabled={busy || !selected}>{busy ? <><LoaderCircle className="room-setup-spinner" size={17} /> Menyiapkan room…</> : <>Buat room bersama <ArrowRight size={17} /></>}</button>
          {error && <p className="room-setup-error" role="alert">{error}</p>}
          <p className="room-setup-login-note">Tidak perlu login. Tinggal buat room dan bagikan kode atau link ke teman.</p>
        </aside>
      </div>
    </div>
  );
}

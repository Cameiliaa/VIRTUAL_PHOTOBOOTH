import { ArrowDown, ArrowRight, Camera, Check, Heart, Link2, Sparkles, Users } from 'lucide-react';
import './Home.css';

type HomeProps = { onSolo: () => void; onCreateRoom: () => void; onJoinRoom: () => void };

const photos = [
  'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?auto=format&fit=crop&w=440&q=85',
  'https://images.unsplash.com/photo-1524250502761-1ac6f2e30d43?auto=format&fit=crop&w=440&q=85',
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=440&q=85',
];

export function Home({ onSolo, onCreateRoom, onJoinRoom }: HomeProps) {
  return (
    <div className="studio-home">
      <section className="studio-hero" aria-labelledby="hero-title">
        <div className="studio-copy">
          <span className="studio-eyebrow"><span /> YOUR LITTLE PHOTO STUDIO</span>
          <h1 id="hero-title">Momen kecil.<br />Kenangan <em>besar.</em></h1>
          <p>Jadi diri sendiri, ajak orang tersayang, dan abadikan sisi paling seru dari harimu. Photobooth favoritmu, sekarang di mana saja.</p>
          <button className="studio-primary" onClick={onSolo}><Camera size={19} /> Mulai foto sekarang <ArrowRight size={18} /></button>
          <div className="studio-perks"><span><Check size={14} /> Langsung di browser</span><span><Check size={14} /> Sendiri atau bareng teman</span></div>
          <a className="studio-explore" href="#pilih-sesi">Temukan caramu membuat kenangan <ArrowDown size={15} /></a>
        </div>

        <div className="studio-art" aria-label="Contoh photostrip dengan bingkai rose dan hitam putih">
          <div className="studio-orbit" />
          <span className="studio-art-label">A LITTLE CAMERA. A LOT OF MEMORIES.</span>
          <div className="studio-strip studio-strip-back">
            {photos.map((photo, index) => <div className="studio-photo" key={photo}><img src={photo} alt="" loading="eager" style={{ objectPosition: `50% ${35 + index * 10}%` }} /></div>)}
            <div className="studio-strip-caption">photoboox<span>GOOD TIMES, ON REPEAT</span></div>
          </div>
          <div className="studio-strip studio-strip-front">
            {photos.map((photo, index) => <div className="studio-photo" key={photo}><img src={photo} alt="" loading="eager" style={{ objectPosition: `${45 + index * 5}% 40%` }} /></div>)}
            <div className="studio-strip-caption">just be you. <Heart size={12} /><span>MADE WITH PHOTOBOOX</span></div>
          </div>
          <span className="studio-sparkle"><Sparkles size={38} strokeWidth={1.2} /></span>
          <div className="studio-note"><Heart size={16} /> a moment worth keeping</div>
          <span className="studio-art-footnote">Contoh suasana · pilih frame-mu sendiri</span>
        </div>
      </section>

      <section className="studio-sessions" id="pilih-sesi" aria-labelledby="sessions-title">
        <div className="studio-section-heading"><div><span className="studio-kicker">LET’S MAKE MEMORIES</span><h2 id="sessions-title">Hari ini, mau foto sama siapa?</h2></div><p>Satu klik lebih dekat ke kenangan baru.</p></div>
        <div className="studio-card-grid">
          <button className="studio-session studio-session-featured" onClick={onSolo}>
            <div className="studio-card-top"><span className="studio-icon"><Camera size={22} /></span><span className="studio-tag">ME TIME</span></div>
            <h3>Foto sendiri</h3><p>Giliran kamu jadi bintang. Pilih frame favorit dan tunjukkan pose terbaikmu.</p><span className="studio-card-link">Mulai sesi solo <ArrowRight size={18} /></span>
          </button>
          <button className="studio-session" onClick={onCreateRoom}>
            <div className="studio-card-top"><span className="studio-icon"><Users size={22} /></span><span className="studio-tag">BETTER TOGETHER</span></div>
            <h3>Buat room</h3><p>Beda tempat, tetap satu frame. Undang teman ke ruang foto virtualmu.</p><span className="studio-card-link">Buat ruang bersama <ArrowRight size={18} /></span>
          </button>
          <button className="studio-session" onClick={onJoinRoom}>
            <div className="studio-card-top"><span className="studio-icon"><Link2 size={22} /></span><span className="studio-tag">YOU’RE INVITED</span></div>
            <h3>Join room</h3><p>Sudah punya kode dari teman? Masuk ke room dan siap-siap bilang cheese!</p><span className="studio-card-link">Masukkan kode room <ArrowRight size={18} /></span>
          </button>
        </div>
      </section>

      <section className="studio-how" aria-label="Cara menggunakan Photoboox">
        <span className="studio-kicker">KENANGAN DALAM 3 LANGKAH</span>
        <div><span>01</span><p>Pilih frame<small>Temukan gaya yang paling kamu.</small></p></div>
        <div><span>02</span><p>Pose & jepret<small>Senyum, berekspresi, ulangi!</small></p></div>
        <div><span>03</span><p>Simpan kenangan<small>Hias hasil foto, lalu unduh.</small></p></div>
      </section>
      <footer className="studio-footer"><span>photoboox<span className="studio-footer-dot">✳</span></span><p>Made for moments, kept for memories.</p><span className="studio-footer-sign">A little joy, in every frame.</span></footer>
    </div>
  );
}

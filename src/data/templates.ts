import { Template, Slot } from '@/types';

const width = 600;
const height = 1600;
const slots: Slot[] = Array.from({ length: 4 }, (_, i) => ({ x: 48, y: 132 + i * 340, width: 504, height: 312 }));
const svgUrl = (body: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`)}`;

function makeTemplate(id: string, name: string, category: string, background: string, ink: string, title: string, subtitle: string, decorations: string): Template {
  // Cut transparent windows using the same slot coordinates as the canvas export.
  const holes = slots.map(s => `M${s.x} ${s.y}h${s.width}v${s.height}h-${s.width}Z`).join(' ');
  const overlay = `<path fill="${background}" fill-rule="evenodd" d="M0 0H600V1600H0Z ${holes}"/>
    ${slots.map(s => `<rect x="${s.x - 3}" y="${s.y - 3}" width="${s.width + 6}" height="${s.height + 6}" fill="none" stroke="${ink}" stroke-opacity=".25" stroke-width="2"/>`).join('')}
    <g fill="${ink}" text-anchor="middle"><text x="300" y="66" font-family="Georgia,serif" font-size="32" font-style="italic">${title}</text><text x="300" y="96" font-family="Arial,sans-serif" font-size="11" letter-spacing="4">PHOTOBOOX STUDIO</text><text x="300" y="1514" font-family="Georgia,serif" font-size="25">${subtitle}</text><text x="300" y="1556" font-family="Arial,sans-serif" font-size="11" letter-spacing="3">FOUR LITTLE MOMENTS. FOREVER.</text></g>${decorations}`;
  const placeholders = slots.map((s, i) => `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" fill="${ink}" fill-opacity=".09"/><g fill="${ink}" opacity=".22"><circle cx="300" cy="${s.y + 110}" r="44"/><path d="M190 ${s.y + 269}a110 95 0 0 1 220 0Z"/></g><text x="${s.x + 22}" y="${s.y + 32}" font-family="Arial,sans-serif" font-size="14" fill="${ink}" opacity=".5">0${i + 1}</text>`).join('');
  return { id, name, category, width, height, slots: slots.map(s => ({ ...s })), frameImageUrl: svgUrl(overlay), thumbnailUrl: svgUrl(`<rect width="600" height="1600" fill="${background}"/>${placeholders}${overlay}`) };
}
const bear = (x: number, y: number) => `<g transform="translate(${x} ${y})" fill="#ad7954" stroke="#754c35" stroke-width="2"><circle cx="-18" cy="-16" r="12"/><circle cx="18" cy="-16" r="12"/><ellipse rx="29" ry="25"/><ellipse cy="9" rx="14" ry="10" fill="#f8e5c8"/><g fill="#493327" stroke="none"><circle cx="-10" cy="-2" r="3"/><circle cx="10" cy="-2" r="3"/><ellipse cy="6" rx="4" ry="3"/></g></g>`;
const duoSlots: Slot[] = [
  { x: 40, y: 290, width: 230, height: 460 },
  { x: 330, y: 290, width: 230, height: 460 },
];

const duoFrame = (body: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`)}`;

const duoTemplate: Template = {
  id: 'duo-frame',
  name: 'Duo Frame',
  category: 'Couple',
  width,
  height,
  slots: duoSlots.map(s => ({ ...s })),
  frameImageUrl: duoFrame(`
    <rect width="600" height="1600" fill="#fffdfb"/>
    <rect x="18" y="215" width="564" height="520" rx="32" fill="none" stroke="#caa991" stroke-width="3"/>
    <rect x="30" y="210" width="540" height="530" rx="28" fill="#fffaf5" opacity="0.9"/>
    <rect x="42" y="230" width="218" height="436" rx="18" fill="none" stroke="#d9bba4" stroke-width="2"/>
    <rect x="340" y="230" width="218" height="436" rx="18" fill="none" stroke="#d9bba4" stroke-width="2"/>
    <text x="300" y="118" font-family="Georgia,serif" font-size="30" text-anchor="middle" fill="#39332e" font-style="italic">Together</text>
    <text x="300" y="148" font-family="Arial,sans-serif" font-size="11" text-anchor="middle" letter-spacing="4" fill="#8d6f62">PHOTOBOOX</text>
    <path d="M42 990H558" stroke="#d4b1a3" stroke-width="2" stroke-linecap="round"/>
    <text x="300" y="1060" font-family="Georgia,serif" font-size="24" text-anchor="middle" fill="#39332e">one frame, one memory</text>
    <text x="300" y="1095" font-family="Arial,sans-serif" font-size="10" text-anchor="middle" letter-spacing="3" fill="#8d6f62">DONT LET THE BACKGROUND STEAL THE MOMENT</text>
  `),
  thumbnailUrl: duoFrame(`
    <rect width="600" height="1600" fill="#fffdfb"/>
    <rect x="20" y="240" width="250" height="430" rx="18" fill="#f7efe9"/>
    <rect x="330" y="240" width="250" height="430" rx="18" fill="#f7efe9"/>
    <circle cx="130" cy="400" r="56" fill="#d9c2b0" opacity="0.5"/>
    <circle cx="470" cy="400" r="56" fill="#d9c2b0" opacity="0.5"/>
    <path d="M80 510C110 460 190 460 220 510V615H80Z" fill="#d9c2b0" opacity="0.5"/>
    <path d="M420 510C450 460 530 460 560 510V615H420Z" fill="#d9c2b0" opacity="0.5"/>
    <text x="300" y="120" font-family="Georgia,serif" font-size="30" text-anchor="middle" fill="#39332e" font-style="italic">Together</text>
  `),
};

export const TEMPLATES: Template[] = [
  makeTemplate('classic', 'Classic 4 Cut', 'Classic', '#faf7ef', '#39332e', 'The good old days', 'a moment worth keeping', '<path d="M70 1499H142M458 1499H530" stroke="#b7a895"/>'),
  makeTemplate('cute-bear', 'Cute Bear', 'Fun', '#f1dfc5', '#754c35', 'Bear hugs &amp; good days', 'you make life sweeter', bear(46, 65) + bear(554, 65) + bear(300, 1430)),
  makeTemplate('graduation', 'Graduation', 'Special', '#222f35', '#e2c88b', 'A new chapter', 'the best is yet to come', '<path d="m260 1428 40-18 40 18-40 18Z" fill="#e2c88b"/><path d="M276 1438v17q24 15 48 0v-17M340 1428v32" fill="none" stroke="#e2c88b" stroke-width="4"/>'),
  makeTemplate('birthday', 'Birthday', 'Special', '#f5dce3', '#9a425d', 'Make a little wish', 'here’s to another lovely year', '<g stroke="#b8627c" stroke-width="4"><path d="m24 180 10 14m536 290 9-16M20 800l15 6m530 480 14 8M80 1440l10 15m420-10 13-10"/></g><g fill="#c99d49"><circle cx="25" cy="580" r="6"/><circle cx="575" cy="960" r="6"/><circle cx="150" cy="1440" r="6"/><circle cx="450" cy="1440" r="6"/></g><path d="M285 1452h30v-25h-30Z" fill="#b8627c"/><path d="M300 1427v-14" stroke="#9a425d" stroke-width="4"/><path d="M300 1398q-12 15 0 15q12 0 0-15" fill="#c99d49"/>'),
  duoTemplate,
];

// Run `node client/scripts/render-brand-card.mjs` from the repo root after
// installing server dependencies (the existing Sharp build renders the PNG).
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../server/package.json', import.meta.url));
const sharp = require('sharp');
const asset = (name) => new URL(`../public/${name}`, import.meta.url);
const symbol = await readFile(asset('favicon.svg'), 'utf8');
const placedSymbol = symbol.replace('<svg ', '<svg x="788" y="125" width="304" height="304" ');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">
  <rect width="1200" height="630" fill="#fbf3e2"/>
  <path d="M710 510C671 410 688 270 734 194c50-83 185-150 299-123 91 22 138 96 147 180 11 109-23 212-101 261Z" fill="#f5e7cb"/>
  <circle cx="1035" cy="172" r="51" fill="#f6c362"/>
  <path d="M709 441c65 23 118 22 159 5 72 27 167 26 251-9" fill="none" stroke="#82aa98" stroke-width="3" stroke-linecap="round"/>
  <path d="M720 222c19-43 60-66 106-72m247 167c24-8 49-28 63-51" stroke="#b87878" stroke-width="2" stroke-dasharray="3 10" fill="none" stroke-linecap="round"/>
  <path d="m736 307 8 12-8 12-8-12 8-12Zm393 52 8 12-8 12-8-12 8-12Z" fill="#eeb86b" stroke="#20394c" stroke-width="2"/>
  ${placedSymbol}
  <path d="M81 450h523" stroke="#e3cfaa" stroke-width="2"/>
  <path d="M81 129h49" stroke="#c55764" stroke-width="8" stroke-linecap="round"/>
  <text x="80" y="246" font-family="Arial,sans-serif" font-weight="700" font-size="83" fill="#172e40">PersianPages</text>
  <text x="341" y="350" direction="rtl" text-anchor="middle" font-family="Geeza Pro,Arial,sans-serif" font-weight="700" font-size="42" fill="#172e40">راهنمای کسب‌وکارهای ایرانی</text>
  <text x="82" y="522" font-family="Arial,sans-serif" font-weight="700" font-size="28" fill="#963641">persianpages.com</text>
</svg>`;

await sharp(Buffer.from(svg)).png().toFile(fileURLToPath(asset('og-default.png')));

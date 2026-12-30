import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

type Rgb = [number, number, number];

/** The same four color pairs that the Studio uses for its paths. */
const TONES: [Rgb, Rgb][] = [
  [
    [56, 182, 255],
    [11, 107, 211],
  ],
  [
    [167, 139, 250],
    [91, 63, 209],
  ],
  [
    [255, 164, 92],
    [216, 70, 27],
  ],
  [
    [91, 212, 138],
    [12, 122, 69],
  ],
];

/** A four-pointed star: true inside it. */
const star = (x: number, y: number, cx: number, cy: number, r: number) =>
  Math.sqrt(Math.abs(x - cx) / r) + Math.sqrt(Math.abs(y - cy) / r) < 1;

const symbol = (x: number, y: number) => star(x, y, 0.46, 0.54, 0.34) || star(x, y, 0.72, 0.28, 0.14);

function png(size: number, color: (x: number, y: number) => [...Rgb, number]): Buffer {
  const SAMPLES = 4;
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      let [r, g, b, a] = [0, 0, 0, 0];
      for (let i = 0; i < SAMPLES * SAMPLES; i++) {
        const x = (column + ((i % SAMPLES) + 0.5) / SAMPLES) / size;
        const y = (row + (Math.floor(i / SAMPLES) + 0.5) / SAMPLES) / size;
        const c = color(x, y);
        r += c[0] * c[3];
        g += c[1] * c[3];
        b += c[2] * c[3];
        a += c[3];
      }
      const at = row * (size * 4 + 1) + 1 + column * 4;
      if (a) rows.set([r / a, g / a, b / a, (a / (SAMPLES * SAMPLES)) * 255].map(Math.round), at);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The two icons that Microsoft 365 asks for. The color comes from the name, so each plugin keeps its own. */
export function icons(name: string): { color: Buffer; outline: Buffer; accent: string } {
  const [from, to] = TONES[(createHash('sha256').update(name).digest()[0] ?? 0) % TONES.length]!;
  const mix = (t: number) => from.map((v, i) => v + ((to[i] ?? v) - v) * t) as Rgb;
  return {
    color: png(192, (x, y) => (symbol(x, y) ? [255, 255, 255, 1] : [...mix((x + y) / 2), 1])),
    outline: png(32, (x, y) => (symbol(x, y) ? [255, 255, 255, 1] : [255, 255, 255, 0])),
    accent: `#${to.map((v) => v.toString(16).padStart(2, '0')).join('')}`,
  };
}

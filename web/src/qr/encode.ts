// QR codes for short text: byte mode, error correction level M (15%), versions 1 to 10.
// How it works: docs/phases/phase-3/phase-3.md. Standard: ISO/IEC 18004.

/** Codewords in total, check codewords per block, blocks, and alignment centres, for each version. */
const versions = [
  { total: 26, check: 10, blocks: 1, align: [] },
  { total: 44, check: 16, blocks: 1, align: [6, 18] },
  { total: 70, check: 26, blocks: 1, align: [6, 22] },
  { total: 100, check: 18, blocks: 2, align: [6, 26] },
  { total: 134, check: 24, blocks: 2, align: [6, 30] },
  { total: 172, check: 16, blocks: 4, align: [6, 34] },
  { total: 196, check: 18, blocks: 4, align: [6, 22, 38] },
  { total: 242, check: 22, blocks: 4, align: [6, 24, 42] },
  { total: 292, check: 22, blocks: 5, align: [6, 26, 46] },
  { total: 346, check: 26, blocks: 5, align: [6, 28, 50] },
];

type Masker = (x: number, y: number) => boolean;

/** The eight patterns that may be laid over the data to avoid large blank areas. */
const masks: Masker[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** A square of modules; true is dark. */
export type QrModules = boolean[][];

/** Encodes text as a QR code, choosing the smallest version that fits. */
export function encodeQr(text: string): QrModules {
  const bytes = new TextEncoder().encode(text);
  const index = versions.findIndex((v, i) => bytes.length + (i >= 9 ? 3 : 2) <= v.total - v.check * v.blocks);
  const spec = versions[index];
  if (spec === undefined) throw new Error("text is too long for a QR code");
  const version = index + 1;
  const codewords = addCheckBytes(packData(bytes, version, spec.total - spec.check * spec.blocks), spec);

  let best: Grid | undefined;
  let lowest = Infinity;
  for (let mask = 0; mask < masks.length; mask++) {
    const grid = new Grid(version, spec.align);
    grid.placeData(codewords);
    grid.applyMask(mask);
    const penalty = grid.penalty();
    if (penalty < lowest) [best, lowest] = [grid, penalty];
  }
  if (best === undefined) throw new Error("no mask chosen");
  return best.dark;
}

/** Writes the mode, length and bytes, then pads to the full size. */
function packData(bytes: Uint8Array, version: number, size: number): number[] {
  const bits: number[] = [];
  const push = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, version >= 10 ? 16 : 8);
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, size * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; out.length < size; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

/** Splits the data into blocks, adds check bytes to each, and weaves the blocks together. */
function addCheckBytes(data: number[], spec: { total: number; check: number; blocks: number }): number[] {
  const divisor = checkDivisor(spec.check);
  const shortSize = Math.floor(data.length / spec.blocks);
  const longBlocks = data.length % spec.blocks;
  const blocks: number[][] = [];
  let start = 0;
  for (let i = 0; i < spec.blocks; i++) {
    const end = start + shortSize + (i >= spec.blocks - longBlocks ? 1 : 0);
    blocks.push(data.slice(start, end));
    start = end;
  }
  const checks = blocks.map((block) => checkBytes(block, divisor));

  const out: number[] = [];
  for (const group of [blocks, checks]) {
    const longest = Math.max(...group.map((block) => block.length));
    for (let i = 0; i < longest; i++) {
      for (const block of group) {
        const value = block[i];
        if (value !== undefined) out.push(value);
      }
    }
  }
  return out;
}

/** Multiplies two numbers in the field GF(256) that Reed-Solomon codes use. */
function multiply(a: number, b: number): number {
  let result = 0;
  for (let bit = 7; bit >= 0; bit--) {
    result = (result << 1) ^ ((result >>> 7) * 0x11d);
    result ^= ((b >>> bit) & 1) * a;
  }
  return result;
}

/** Builds the polynomial (x - 1)(x - 2)(x - 4)... without its leading 1. */
function checkDivisor(degree: number): number[] {
  let poly = [1];
  let root = 1;
  for (let i = 0; i < degree; i++) {
    const next = [...poly, 0];
    poly.forEach((factor, j) => {
      next[j + 1] = (next[j + 1] ?? 0) ^ multiply(factor, root);
    });
    poly = next;
    root = multiply(root, 2);
  }
  return poly.slice(1);
}

/** The remainder of dividing the data by the divisor. */
function checkBytes(data: number[], divisor: number[]): number[] {
  let rest = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ (rest[0] ?? 0);
    rest = [...rest.slice(1), 0].map((value, i) => value ^ multiply(divisor[i] ?? 0, factor));
  }
  return rest;
}

/** The square being drawn, and which modules belong to fixed patterns. */
class Grid {
  readonly size: number;
  readonly dark: boolean[][];
  private readonly fixed: boolean[][];

  constructor(version: number, align: number[]) {
    this.size = version * 4 + 17;
    this.dark = Array.from({ length: this.size }, () => Array<boolean>(this.size).fill(false));
    this.fixed = Array.from({ length: this.size }, () => Array<boolean>(this.size).fill(false));

    for (let i = 0; i < this.size; i++) {
      this.setFixed(6, i, i % 2 === 0);
      this.setFixed(i, 6, i % 2 === 0);
    }
    const last = this.size - 4;
    for (const [x, y] of [[3, 3], [last, 3], [3, last]] as const) this.rings(x, y, 4, (d) => d !== 2 && d !== 4);
    const edge = align[align.length - 1];
    for (const x of align) {
      for (const y of align) {
        const onCorner = (x === 6 && y === 6) || (x === 6 && y === edge) || (x === edge && y === 6);
        if (!onCorner) this.rings(x, y, 2, (d) => d !== 1);
      }
    }
    this.drawFormat(0);
    if (version >= 7) this.drawVersion(version);
  }

  /** Fills the free modules in the zigzag order the standard gives. */
  placeData(codewords: number[]): void {
    let i = 0;
    for (let right = this.size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let step = 0; step < this.size; step++) {
        const y = upward ? this.size - 1 - step : step;
        for (const x of [right, right - 1]) {
          if (this.fixed[y]?.[x] === true) continue;
          this.put(x, y, (((codewords[i >>> 3] ?? 0) >>> (7 - (i & 7))) & 1) === 1);
          i++;
        }
      }
    }
  }

  applyMask(mask: number): void {
    const flip = masks[mask];
    if (flip === undefined) throw new Error("no such mask");
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        if (this.fixed[y]?.[x] !== true && flip(x, y)) this.put(x, y, !this.at(x, y));
      }
    }
    this.drawFormat(mask);
  }

  /** Scores how hard the code is to scan; lower is better. */
  penalty(): number {
    let score = 0;
    let darkCount = 0;
    for (const turned of [false, true]) {
      for (let a = 0; a < this.size; a++) {
        let line = "";
        for (let b = 0; b < this.size; b++) line += (turned ? this.at(a, b) : this.at(b, a)) ? "1" : "0";
        for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
        // These look like the corner squares a scanner searches for.
        score += 40 * (line.match(/(?=10111010000|00001011101)/g) ?? []).length;
        if (!turned) darkCount += line.split("1").length - 1;
      }
    }
    for (let y = 0; y < this.size - 1; y++) {
      for (let x = 0; x < this.size - 1; x++) {
        const here = this.at(x, y);
        if (here === this.at(x + 1, y) && here === this.at(x, y + 1) && here === this.at(x + 1, y + 1)) score += 3;
      }
    }
    const percent = (darkCount * 100) / this.size ** 2;
    return score + 10 * Math.floor(Math.abs(percent - 50) / 5);
  }

  private at(x: number, y: number): boolean {
    return this.dark[y]?.[x] === true;
  }

  private put(x: number, y: number, dark: boolean): void {
    const row = this.dark[y];
    if (row !== undefined && x >= 0 && x < this.size) row[x] = dark;
  }

  private setFixed(x: number, y: number, dark: boolean): void {
    this.put(x, y, dark);
    const row = this.fixed[y];
    if (row !== undefined && x >= 0 && x < this.size) row[x] = true;
  }

  /** Draws nested squares around a centre; isDark says which distances are dark. */
  private rings(cx: number, cy: number, reach: number, isDark: (distance: number) => boolean): void {
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        this.setFixed(cx + dx, cy + dy, isDark(Math.max(Math.abs(dx), Math.abs(dy))));
      }
    }
  }

  /** Writes the level and mask twice, with their own error correction. */
  private drawFormat(mask: number): void {
    // Level M is 00, so the data is just the mask number.
    let rest = mask;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((mask << 10) | rest) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;

    for (let i = 0; i <= 5; i++) this.setFixed(8, i, bit(i));
    this.setFixed(8, 7, bit(6));
    this.setFixed(8, 8, bit(7));
    this.setFixed(7, 8, bit(8));
    for (let i = 9; i < 15; i++) this.setFixed(14 - i, 8, bit(i));

    for (let i = 0; i < 8; i++) this.setFixed(this.size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) this.setFixed(8, this.size - 15 + i, bit(i));
    this.setFixed(8, this.size - 8, true);
  }

  /** Writes the version number twice, which larger codes need. */
  private drawVersion(version: number): void {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const bits = (version << 12) | rest;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.setFixed(a, b, dark);
      this.setFixed(b, a, dark);
    }
  }
}

import { disassembleThumb } from './thumbDisassembler';

const GBA_ROM_BASE = 0x08000000;

const GEN3_CODES: Record<number, string> = {
  0x00: ' ',
  0xad: '.',
  0xac: '?',
  0xf0: ':',
  0xa1: '0',
  0xa2: '1',
  0xa3: '2',
  0xa4: '3',
  0xa5: '4',
  0xa6: '5',
  0xa7: '6',
  0xa8: '7',
  0xa9: '8',
  0xaa: '9',
};

for (let i = 0; i < 26; i++) {
  GEN3_CODES[0xbb + i] = String.fromCharCode(65 + i);
  GEN3_CODES[0xd5 + i] = String.fromCharCode(97 + i);
}

interface IdStringHit {
  fileOffset: number;
  text: string;
  codeRefs: number[];
}

interface FunctionCandidate {
  start: number;
  callSites: Set<number>;
  hasFormatter: boolean;
  hasPrinter: boolean;
  hasIdStringRef: boolean;
  score: number;
}

function readU16(bytes: Uint8Array, off: number): number {
  if (off < 0 || off + 1 >= bytes.length) return 0;
  return bytes[off] | (bytes[off + 1] << 8);
}

function readU32(bytes: Uint8Array, off: number): number {
  if (off < 0 || off + 3 >= bytes.length) return 0;
  return (
    (bytes[off] |
      (bytes[off + 1] << 8) |
      (bytes[off + 2] << 16) |
      (bytes[off + 3] << 24)) >>>
    0
  );
}

function decodeBlTarget(bytes: Uint8Array, off: number): number | null {
  if (off < 0 || off + 3 >= bytes.length) return null;
  const hi = readU16(bytes, off);
  const lo = readU16(bytes, off + 2);
  if ((hi & 0xf800) !== 0xf000 || (lo & 0xf800) !== 0xf800) return null;
  let displacement = ((hi & 0x07ff) << 12) | ((lo & 0x07ff) << 1);
  if (displacement & 0x00400000) displacement |= ~0x007fffff;
  const target = (GBA_ROM_BASE + off + 4 + displacement) >>> 0;
  return target >= GBA_ROM_BASE && target < GBA_ROM_BASE + bytes.length ? target : null;
}

function readGen3String(bytes: Uint8Array, off: number): string | null {
  const chars: string[] = [];
  for (let i = 0; i < 48 && off + i < bytes.length; i++) {
    const code = bytes[off + i];
    if (code === 0xff) return chars.join('');
    const decoded = GEN3_CODES[code];
    if (decoded === undefined) return null;
    chars.push(decoded);
  }
  return null;
}

function findIdStrings(bytes: Uint8Array): IdStringHit[] {
  const hits: IdStringHit[] = [];
  for (let off = 0; off + 2 < bytes.length && hits.length < 100; off++) {
    if (bytes[off] !== 0xc3 || bytes[off + 1] !== 0xbe) continue;
    const text = readGen3String(bytes, off);
    if (!text || text.length < 2) continue;
    hits.push({ fileOffset: off, text, codeRefs: [] });
  }
  return hits;
}

function scanLiteralReferences(
  bytes: Uint8Array,
  idStrings: IdStringHit[]
): { ramRefs: Map<number, number[]>; idStringRefInstructions: Set<number> } {
  const idByAddress = new Map<number, IdStringHit>();
  for (const hit of idStrings) {
    const address = (GBA_ROM_BASE + hit.fileOffset) >>> 0;
    idByAddress.set(address, hit);
    idByAddress.set((address | 1) >>> 0, hit);
  }

  const ramRefs = new Map<number, number[]>();
  const idStringRefInstructions = new Set<number>();
  for (let off = 0; off + 1 < bytes.length; off += 2) {
    const insn = readU16(bytes, off);
    if ((insn & 0xf800) !== 0x4800) continue;
    const poolOff = (((off + 4) & ~3) + ((insn & 0xff) << 2)) >>> 0;
    if (poolOff + 4 > bytes.length) continue;
    const value = readU32(bytes, poolOff);
    const idHit = idByAddress.get(value);
    if (idHit) {
      idHit.codeRefs.push((GBA_ROM_BASE + off) >>> 0);
      idStringRefInstructions.add(off);
    }

    if (
      (value >= 0x03005000 && value < 0x03008000) ||
      (value >= 0x02020000 && value < 0x02040000)
    ) {
      const refs = ramRefs.get(value) ?? [];
      refs.push((GBA_ROM_BASE + off) >>> 0);
      ramRefs.set(value, refs);
    }
  }
  return { ramRefs, idStringRefInstructions };
}

function findFunctionStart(bytes: Uint8Array, callOff: number): number {
  const start = Math.max(0, callOff - 0x180) & ~1;
  for (let off = callOff & ~1; off >= start; off -= 2) {
    if ((readU16(bytes, off) & 0xff00) === 0xb500) return off;
  }
  return callOff & ~1;
}

function findCandidateCalls(
  bytes: Uint8Array,
  formatterTargets: number[],
  printerTargets: number[],
  idStringRefInstructions: Set<number>
): FunctionCandidate[] {
  const formatterSet = new Set(formatterTargets.filter(Boolean).map((addr) => addr >>> 0));
  const printerSet = new Set(printerTargets.filter(Boolean).map((addr) => addr >>> 0));
  const candidates = new Map<number, FunctionCandidate>();

  for (let off = 0; off + 3 < bytes.length; off += 2) {
    const target = decodeBlTarget(bytes, off);
    if (!target || (!formatterSet.has(target) && !printerSet.has(target))) continue;
    const start = findFunctionStart(bytes, off);
    const candidate = candidates.get(start) ?? {
      start,
      callSites: new Set<number>(),
      hasFormatter: false,
      hasPrinter: false,
      hasIdStringRef: false,
      score: 0,
    };
    candidate.callSites.add(off);
    if (formatterSet.has(target)) candidate.hasFormatter = true;
    if (printerSet.has(target)) candidate.hasPrinter = true;
    candidates.set(start, candidate);
  }

  for (const instructionOff of idStringRefInstructions) {
    const start = findFunctionStart(bytes, instructionOff);
    const candidate = candidates.get(start);
    if (candidate) candidate.hasIdStringRef = true;
  }

  for (const candidate of candidates.values()) {
    candidate.score =
      Number(candidate.hasFormatter) * 4 +
      Number(candidate.hasPrinter) * 4 +
      Number(candidate.hasIdStringRef) * 8 +
      candidate.callSites.size;
  }

  return [...candidates.values()].sort((a, b) => b.score - a.score || a.start - b.start);
}

function formatIdStrings(idStrings: IdStringHit[]): string[] {
  const lines = [
    `ID text hits: ${idStrings.length} (Gen 3 encoded strings beginning with "ID"; capped at 100)`,
  ];
  for (const hit of idStrings.slice(0, 60)) {
    const refs = hit.codeRefs.slice(0, 8).map((addr) => `0x${addr.toString(16).toUpperCase()}`);
    lines.push(
      `  ROM+0x${hit.fileOffset.toString(16).toUpperCase().padStart(6, '0')}: ${JSON.stringify(hit.text)} | LDR refs: ${refs.join(', ') || 'none found'}`
    );
  }
  return lines;
}

function formatRamRefs(ramRefs: Map<number, number[]>): string[] {
  const ranked = [...ramRefs.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
    .slice(0, 30);
  const lines = [`EWRAM/SRAM-like literal refs (unclassified): ${ranked.length} top locations`];
  for (const [value, refs] of ranked) {
    lines.push(
      `  0x${value.toString(16).toUpperCase().padStart(8, '0')}: ${refs.length} code literal load(s); sites ${refs.slice(0, 10).map((addr) => `0x${addr.toString(16).toUpperCase()}`).join(', ')}`
    );
  }
  return lines;
}

export function buildTrainerCardForensics(
  rom: Uint8Array,
  formatterTargets: number[],
  printerTargets: number[]
): string[] {
  const idStrings = findIdStrings(rom);
  const { ramRefs, idStringRefInstructions } = scanLiteralReferences(rom, idStrings);
  const candidates = findCandidateCalls(
    rom,
    formatterTargets,
    printerTargets,
    idStringRefInstructions
  );
  const lines = [
    '',
    '=== TRAINER CARD / SID FORENSIC DATA (READ-ONLY) ===',
    'Candidatos heurísticos para análisis; no son offsets confirmados y no modifican la ROM.',
    `ROM size: ${rom.length} bytes | Formatter candidates: ${formatterTargets.filter(Boolean).map((a) => `0x${(a >>> 0).toString(16).toUpperCase()}`).join(', ') || 'N/A'}`,
    `Text-printer candidates: ${printerTargets.filter(Boolean).map((a) => `0x${(a >>> 0).toString(16).toUpperCase()}`).join(', ') || 'N/A'}`,
    '',
    ...formatIdStrings(idStrings),
    '',
    ...formatRamRefs(ramRefs),
    '',
    `Numeric/text routine candidates: ${candidates.length}`,
  ];

  for (const candidate of candidates.slice(0, 18)) {
    const startAddr = (GBA_ROM_BASE + candidate.start) >>> 0;
    lines.push(
      '',
      `--- Candidate ${startAddr.toString(16).toUpperCase()} score=${candidate.score} formatter=${candidate.hasFormatter} printer=${candidate.hasPrinter} ID-string-ref=${candidate.hasIdStringRef} ---`
    );
    const instructions = disassembleThumb(rom, candidate.start, 90);
    for (const ins of instructions) {
      const raw = readU16(rom, ins.address - GBA_ROM_BASE);
      lines.push(
        `  0x${ins.address.toString(16).toUpperCase().padStart(8, '0')}  ${ins.rawHex.padEnd(9)}  ${ins.mnemonic} ${ins.operands}${ins.comment ? ` ; ${ins.comment}` : ''}`
      );
      if ((raw & 0xfe00) === 0xbc00 && (raw & 0x0100) !== 0) break;
    }
  }

  return lines;
}

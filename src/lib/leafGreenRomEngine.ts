/**
 * Isolated GBA ROM Binary Analyzer & Deep Dissector v2 for Pokémon LeafGreen (pokefirered)
 * Supports Spanish (BPGS) and English (BPGE) without touching Ruby/Sapphire (pokeruby).
 */

import { computeCrc32, formatHex, FreeSpaceBlock } from './gbaRomEngine';
import { disassembleThumb } from './thumbDisassembler';
import { RepelEngineSymbols, scanRepelEngineSymbols } from './reusableRepelEngine';
import { buildTrainerCardForensics } from './trainerCardForensics';

export type LeafGreenTargetId = 'BPGS' | 'BPGE' | 'BPRS' | 'BPRE';
export type PokefireredEdition = 'LEAFGREEN' | 'FIRERED';

export interface LeafGreenHeaderInfo {
  fileName: string;
  fileSize: number;
  title: string;
  gameCode: string;
  makerCode: string;
  version: number;
  checksumByte: number;
  checksumValid: boolean;
  crc32: string;
  matchedDumpName: string | null;
  detectedTarget: LeafGreenTargetId | 'OTHER';
  isLeafGreen: boolean;
}

export interface LeafGreenSymbols {
  coreReady: boolean;
  patcherCalibrated: boolean;
  missingCore: string[];
  missingPatchSymbols: string[];
  gBaseStats: number;
  gNatureStatTable: number;
  gNatureNamePointers: number;
  gTypeNames: number;
  getMonData: number;
  convertIntToDecimalString: number;
  playSE: number;
  gMain: number;
  gTasks: number;
  gPaletteFade: number;
  sMonSummaryScreenPtr: number;
  sHpBarSpritesPtr: number;
  sExpBarSpritesPtr: number;
  summaryHandleInput: number;
  summaryPrintSkills: number;
  windowPrintHelper: number;
  windowFillHelper: number;
  // Full pokefirered native Window/BG/Hook symbols
  addTextPrinter3: number;
  addWindow: number;
  removeWindow: number;
  removePageWindows: number;
  copyWindowToVram: number;
  putWindowTilemap: number;
  clearWindowTilemap: number;
  fillWindowPixelBuffer: number;
  fillWindowPixelRect: number;
  loadPalette: number;
  fillBgTilemapBufferRect0: number;
  scheduleBgCopyTilemapToVram: number;
  buttonAHookAddr: number;
  taskHandleInputExitAddr: number;
  printControlsTailAddr: number;
}

export interface LeafGreenAnalysisResult {
  target: LeafGreenTargetId;
  header: LeafGreenHeaderInfo;
  freeSpaceBlocks: FreeSpaceBlock[];
  selectedFreeSpace: number;
  symbols: LeafGreenSymbols;
  repelSymbols?: RepelEngineSymbols;
  diagnosticSummary: string;
  rawRom: Uint8Array;
}

// Known No-Intro clean base LeafGreen & FireRed (pokefirered) ROM CRC32s
const KNOWN_LEAFGREEN_DUMPS: Record<string, { name: string; target: LeafGreenTargetId }> = {
  D69C96CC: { name: 'Pokémon LeafGreen Version (USA) [BPGE Rev 0]', target: 'BPGE' },
  DAFFECEC: { name: 'Pokémon LeafGreen Version (USA, Europe) (Rev 1) [BPGE Rev 1]', target: 'BPGE' },
  '2CA11D59': { name: 'Pokémon Edición Verde Hoja (Spain) [BPGS Rev 0]', target: 'BPGS' },
  '59217C48': { name: 'Pokémon Edición Verde Hoja (Spain) [BPGS Rev 0 alt]', target: 'BPGS' },
  '053B41D5': { name: 'Pokémon Edición Verde Hoja (Spain) (Rev 1) [BPGS Rev 1]', target: 'BPGS' },
  DD88761C: { name: 'Pokémon FireRed Version (USA) [BPRE Rev 0]', target: 'BPRE' },
  '84EE4776': { name: 'Pokémon FireRed Version (USA, Europe) (Rev 1) [BPRE Rev 1]', target: 'BPRE' },
  '9F08064E': { name: 'Pokémon Edición Rojo Fuego (Spain) [BPRS Rev 0]', target: 'BPRS' },
  '900B0B1B': { name: 'Pokémon Edición Rojo Fuego (Spain) (Rev 1) [BPRS Rev 1]', target: 'BPRS' },
};

const GEN3_CHAR_ENCODE: Record<string, number> = {
  ' ': 0x00,
  '0': 0xa1, '1': 0xa2, '2': 0xa3, '3': 0xa4, '4': 0xa5,
  '5': 0xa6, '6': 0xa7, '7': 0xa8, '8': 0xa9, '9': 0xaa,
  'A': 0xbb, 'B': 0xbc, 'C': 0xbd, 'D': 0xbe, 'E': 0xbf,
  'F': 0xc0, 'G': 0xc1, 'H': 0xc2, 'I': 0xc3, 'J': 0xc4,
  'K': 0xc5, 'L': 0xc6, 'M': 0xc7, 'N': 0xc8, 'O': 0xc9,
  'P': 0xca, 'Q': 0xcb, 'R': 0xcc, 'S': 0xcd, 'T': 0xce,
  'U': 0xcf, 'V': 0xd0, 'W': 0xd1, 'X': 0xd2, 'Y': 0xd3, 'Z': 0xd4,
  'a': 0xd5, 'b': 0xd6, 'c': 0xd7, 'd': 0xd8, 'e': 0xd9,
  'f': 0xda, 'g': 0xdb, 'h': 0xdc, 'i': 0xdd, 'j': 0xde,
  'k': 0xdf, 'l': 0xe0, 'm': 0xe1, 'n': 0xe2, 'o': 0xe3,
  'p': 0xe4, 'q': 0xe5, 'r': 0xe6, 's': 0xe7, 't': 0xe8,
  'u': 0xe9, 'v': 0xea, 'w': 0xeb, 'x': 0xec, 'y': 0xed, 'z': 0xee,
};

function encodeGen3(str: string): number[] {
  const out: number[] = [];
  for (const ch of str) {
    out.push(GEN3_CHAR_ENCODE[ch] ?? 0x00);
  }
  out.push(0xff);
  return out;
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
  let imm = ((hi & 0x07ff) << 12) | ((lo & 0x07ff) << 1);
  if (imm & 0x00400000) imm |= ~0x007fffff;
  const pc = 0x08000000 + off + 4;
  return (pc + imm) >>> 0;
}

function findPattern(
  bytes: Uint8Array,
  pattern: number[],
  start = 0,
  end = bytes.length
): number {
  const limit = Math.min(end, bytes.length) - pattern.length;
  for (let i = Math.max(0, start); i <= limit; i++) {
    let ok = true;
    for (let j = 0; j < pattern.length; j++) {
      if (bytes[i + j] !== pattern[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function findFreeSpaceBlocks(
  bytes: Uint8Array,
  minSize = 4096,
  startOffset = 0x600000
): FreeSpaceBlock[] {
  const blocks: FreeSpaceBlock[] = [];
  let runStart = -1;
  for (let i = Math.max(0, startOffset); i < bytes.length; i++) {
    if (bytes[i] === 0xff) {
      if (runStart === -1) runStart = i;
    } else {
      if (runStart !== -1) {
        const alignedStart = (runStart + 3) & ~3;
        const size = i - alignedStart;
        if (size >= minSize) {
          blocks.push({
            fileOffset: alignedStart,
            gbaAddress: (0x08000000 + alignedStart) >>> 0,
            sizeBytes: size,
            fillByte: 0xff,
          });
        }
        runStart = -1;
      }
    }
  }
  if (runStart !== -1) {
    const alignedStart = (runStart + 3) & ~3;
    const size = bytes.length - alignedStart;
    if (size >= minSize) {
      blocks.push({
        fileOffset: alignedStart,
        gbaAddress: (0x08000000 + alignedStart) >>> 0,
        sizeBytes: size,
        fillByte: 0xff,
      });
    }
  }
  blocks.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return blocks.slice(0, 12);
}

export function parseLeafGreenHeader(bytes: Uint8Array, fileName: string): LeafGreenHeaderInfo {
  const decodeAscii = (start: number, len: number) => {
    let out = '';
    for (let i = 0; i < len && start + i < bytes.length; i++) {
      const b = bytes[start + i];
      if (b === 0) break;
      out += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
    }
    return out.trim();
  };

  const title = decodeAscii(0xa0, 12);
  const gameCode = decodeAscii(0xac, 4);
  const makerCode = decodeAscii(0xb0, 2);
  const version = bytes[0xbc] ?? 0;
  const checksumByte = bytes[0xbd] ?? 0;

  let chk = 0;
  for (let i = 0xa0; i <= 0xbc && i < bytes.length; i++) {
    chk = (chk - bytes[i]) & 0xff;
  }
  chk = (chk - 0x19) & 0xff;
  const checksumValid = chk === checksumByte;

  const crc32 = computeCrc32(bytes);
  const known = KNOWN_LEAFGREEN_DUMPS[crc32];

  let detectedTarget: LeafGreenTargetId | 'OTHER' = 'OTHER';
  if (gameCode === 'BPGS') detectedTarget = 'BPGS';
  else if (gameCode === 'BPGE') detectedTarget = 'BPGE';
  else if (gameCode === 'BPRS') detectedTarget = 'BPRS';
  else if (gameCode === 'BPRE') detectedTarget = 'BPRE';

  return {
    fileName,
    fileSize: bytes.length,
    title,
    gameCode,
    makerCode,
    version,
    checksumByte,
    checksumValid,
    crc32,
    matchedDumpName: known?.name ?? null,
    detectedTarget,
    isLeafGreen: detectedTarget !== 'OTHER',
  };
}

function scanBaseStats(bytes: Uint8Array): number {
  const bulb = [45, 49, 49, 45, 65, 65];
  const ivy = [60, 62, 63, 60, 80, 80];
  const venu = [80, 82, 83, 80, 100, 100];
  for (let off = 0x100000; off < bytes.length - 120; off += 4) {
    let ok = true;
    for (let i = 0; i < 6; i++) {
      if (
        bytes[off + i] !== bulb[i] ||
        bytes[off + 28 + i] !== ivy[i] ||
        bytes[off + 56 + i] !== venu[i]
      ) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return (0x08000000 + off - 28) >>> 0;
    }
  }
  return 0;
}

function scanNatureStatTable(bytes: Uint8Array): number {
  const sig = [
    0, 0, 0, 0, 0,
    1, 0xff, 0, 0, 0,
    1, 0, 0xff, 0, 0,
    1, 0, 0, 0xff, 0,
    1, 0, 0, 0, 0xff,
  ];
  const off = findPattern(bytes, sig, 0x100000);
  return off >= 0 ? (0x08000000 + off) >>> 0 : 0;
}

function scanNatureNamePointers(bytes: Uint8Array, isES: boolean): number {
  // Proven Gen 3 pointer-table scan (independent of Ñ encoding):
  // ES: Fuerte/FUERTE -> 2nd starts with 'H' (0xC2, Huraña), 3rd starts with 'A' (0xBB, Audaz)
  // EN: Hardy/HARDY   -> 2nd starts with 'L' (0xC6, Lonely), 3rd starts with 'B' (0xBC, Brave)
  const firstPatterns = isES
    ? [encodeGen3('FUERTE'), encodeGen3('Fuerte')]
    : [encodeGen3('HARDY'), encodeGen3('Hardy')];
  const expectedSecond = isES ? 0xc2 : 0xc6;
  const expectedThird = isES ? 0xbb : 0xbc;

  for (const pat of firstPatterns) {
    let nPos = 0x180000;
    while (nPos < bytes.length - 16) {
      const strOff = findPattern(bytes, pat, nPos);
      if (strOff < 0) break;
      const strPtr = (0x08000000 + strOff) >>> 0;
      for (let p = 0x180000; p < bytes.length - 100; p += 4) {
        if (readU32(bytes, p) === strPtr) {
          const p1 = readU32(bytes, p + 4);
          const p2 = readU32(bytes, p + 8);
          if (
            p1 > 0x08100000 &&
            p2 > 0x08100000 &&
            p1 < 0x08000000 + bytes.length &&
            p2 < 0x08000000 + bytes.length &&
            p1 !== p2
          ) {
            const c1 = bytes[p1 - 0x08000000];
            const c2 = bytes[p2 - 0x08000000];
            if (c1 === expectedSecond && c2 === expectedThird) {
              return (0x08000000 + p) >>> 0;
            }
          }
        }
      }
      nPos = strOff + 1;
    }
  }
  return 0;
}

function scanTypeNames(bytes: Uint8Array, isES: boolean): number {
  const normal = encodeGen3('NORMAL');
  const fight = isES ? encodeGen3('LUCHA') : encodeGen3('FIGHT');
  for (const stride of [7, 13]) {
    let from = 0x100000;
    while (from < bytes.length - stride * 4) {
      const off = findPattern(bytes, normal, from);
      if (off < 0) break;
      from = off + 1;
      let ok = true;
      for (let k = 0; k < fight.length; k++) {
        if (bytes[off + stride + k] !== fight[k]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        return (0x08000000 + off) >>> 0;
      }
    }
  }
  return 0;
}

interface SummaryFuncInfo {
  addr: number;
  loadsSummaryPtr: boolean;
  loadsXposPtr: boolean;
  loadsGMain: boolean;
  loadsGTasks: boolean;
  loadsGPaletteFade: boolean;
  checksA: boolean;
  checksLR: boolean;
  statFieldsCount: number;
  getMonDataAddr: number;
  gMain: number;
  gTasks: number;
  gPaletteFade: number;
  blTargets: number[];
  literals: number[];
}

function scanPokefireredSummaryModule(bytes: Uint8Array): {
  sMonSummaryScreenPtr: number;
  sMonSkillsPrinterXposPtr: number;
  sHpBarSpritesPtr: number;
  sExpBarSpritesPtr: number;
  getMonData: number;
  gMain: number;
  gTasks: number;
  gPaletteFade: number;
  bufferMonSkillsAddr: number;
  exactTaskHandleInput: number;
  addTextPrinter3Addr: number;
  textColorsAddr: number;
  removePageWindowsAddr: number;
  addWindowAddr: number;
  removeWindowAddr: number;
  taskFlipPageAddr: number;
  createTaskAddr: number;
  changeMonAddr: number;
  windowTemplateAddrs: number[];
  textPrinterCallers: number[];
  copyWindowToVramAddr: number;
  putWindowTilemapAddr: number;
  clearWindowTilemapAddr: number;
  fillWindowPixelBufferAddr: number;
  fillWindowPixelRectAddr: number;
  loadPaletteAddr: number;
  fillBgTilemapBufferRect0Addr: number;
  scheduleBgCopyTilemapToVramAddr: number;
  buttonAHookAddr: number;
  taskHandleInputExitAddr: number;
  printControlsTailAddr: number;
  inputFuncs: SummaryFuncInfo[];
  printSkillsFuncs: SummaryFuncInfo[];
  allSummaryFuncsCount: number;
} {
  // Pass 1: Locate BufferMonSkills in 0x130000..0x146000 to lock sMonSummaryScreenPtr (e.g. 0x0203B140) & GetMonData
  const regionStart = 0x130000;
  const regionEnd = Math.min(bytes.length - 0x40, 0x146000);

  let sMonSummaryScreenPtr = 0;
  let getMonData = 0;
  let bufferMonSkillsAddr = 0;

  for (let off = regionStart; off < regionEnd; off += 2) {
    const ins = readU16(bytes, off);
    if ((ins & 0xff00) !== 0xb500) continue;

    let lastMovR1 = -1;
    const statFields = new Set<number>();
    const blCounts = new Map<number, number>();
    const ewramPtrs: number[] = [];

    const scanLen = Math.min(0x280, regionEnd - off);
    for (let cur = off; cur < off + scanLen; cur += 2) {
      const w = readU16(bytes, cur);
      if ((w & 0xf800) === 0x4800) {
        const po = (((cur + 4) & ~3) + (w & 0xff) * 4) >>> 0;
        if (po + 4 <= bytes.length) {
          const val = readU32(bytes, po);
          if (val >= 0x0203a000 && val <= 0x0203d000) ewramPtrs.push(val);
        }
      }
      if ((w & 0xff00) === 0x2100) lastMovR1 = w & 0xff;
      const bl = decodeBlTarget(bytes, cur);
      if (bl !== null) {
        if (lastMovR1 >= 56 && lastMovR1 <= 63) {
          statFields.add(lastMovR1);
          blCounts.set(bl, (blCounts.get(bl) ?? 0) + 1);
        }
        lastMovR1 = -1;
        cur += 2;
      }
      if (cur > off + 0x20 && (w === 0x4700 || (w & 0xff00) === 0xbd00)) break;
    }

    if (statFields.size >= 4 && ewramPtrs.length > 0) {
      bufferMonSkillsAddr = (0x08000000 + off) >>> 0;
      sMonSummaryScreenPtr = ewramPtrs[0];
      let bestCnt = 0;
      for (const [bl, c] of blCounts.entries()) {
        if (c > bestCnt) {
          bestCnt = c;
          getMonData = bl;
        }
      }
      break;
    }
  }

  const sMonSkillsPrinterXposPtr = sMonSummaryScreenPtr ? (sMonSummaryScreenPtr + 4) >>> 0 : 0;

  // Pass 2: Scan pokemon_summary_screen.o specifically around bufferMonSkillsAddr (-0x5000 .. +0x5000)
  // Filtering ONLY functions that reference sMonSummaryScreenPtr or sMonSkillsPrinterXposPtr!
  const modStart = bufferMonSkillsAddr
    ? Math.max(0x12c000, bufferMonSkillsAddr - 0x08000000 - 0x5000)
    : 0x132000;
  const modEnd = bufferMonSkillsAddr
    ? Math.min(bytes.length - 0x40, bufferMonSkillsAddr - 0x08000000 + 0x5000)
    : Math.min(bytes.length - 0x40, 0x140000);

  const gMainVotes = new Map<number, number>();
  const gTasksVotes = new Map<number, number>();
  const gPaletteVotes = new Map<number, number>();
  const inputFuncs: SummaryFuncInfo[] = [];
  const printSkillsFuncs: SummaryFuncInfo[] = [];
  let allSummaryFuncsCount = 0;

  for (let off = modStart; off < modEnd; off += 2) {
    const ins = readU16(bytes, off);
    if ((ins & 0xff00) !== 0xb500) continue;

    let loadsSummaryPtr = false;
    let loadsXposPtr = false;
    let loadsGMain = false;
    let loadsGTasks = false;
    let loadsGPaletteFade = false;
    let checksA = false;
    let checksLR = false;
    let localGMain = 0;
    let localGTasks = 0;
    let localGPalette = 0;
    const blTargets: number[] = [];
    const literals: number[] = [];

    const scanLen = Math.min(0x280, modEnd - off);
    for (let cur = off; cur < off + scanLen; cur += 2) {
      const w = readU16(bytes, cur);
      if ((w & 0xf800) === 0x4800) {
        const po = (((cur + 4) & ~3) + (w & 0xff) * 4) >>> 0;
        if (po + 4 <= bytes.length) {
          const val = readU32(bytes, po);
          if (!literals.includes(val)) literals.push(val);
          if (sMonSummaryScreenPtr && val === sMonSummaryScreenPtr) loadsSummaryPtr = true;
          if (sMonSkillsPrinterXposPtr && val === sMonSkillsPrinterXposPtr) loadsXposPtr = true;

          if (val >= 0x03000000 && val < 0x03008000) {
            for (let k = 2; k <= 8 && cur + k < off + scanLen; k += 2) {
              const nw = readU16(bytes, cur + k);
              if ((nw & 0xffc0) === 0x8dc0) {
                loadsGMain = true;
                localGMain = val;
              }
              if ((nw & 0xffc0) === 0x00c0) {
                loadsGTasks = true;
                localGTasks = val;
              }
            }
          } else if (val >= 0x02030000 && val < 0x02040000) {
            const nw = readU16(bytes, cur + 2);
            if ((nw & 0xffc0) === 0x79c0) {
              loadsGPaletteFade = true;
              localGPalette = val;
            }
          }
        }
      }

      if (w === 0x2001 || w === 0x2101) checksA = true;
      if (w === 0x2010 || w === 0x2020) checksLR = true;

      const bl = decodeBlTarget(bytes, cur);
      if (bl !== null) {
        blTargets.push(bl);
        cur += 2;
      }

      if (cur > off + 0x18 && (w === 0x4700 || (w & 0xff00) === 0xbd00)) break;
    }

    if (!loadsSummaryPtr && !loadsXposPtr) continue;
    allSummaryFuncsCount++;

    if (localGMain) gMainVotes.set(localGMain, (gMainVotes.get(localGMain) ?? 0) + 1);
    if (localGTasks) gTasksVotes.set(localGTasks, (gTasksVotes.get(localGTasks) ?? 0) + 1);
    if (localGPalette) gPaletteVotes.set(localGPalette, (gPaletteVotes.get(localGPalette) ?? 0) + 1);

    const info: SummaryFuncInfo = {
      addr: (0x08000000 + off) >>> 0,
      loadsSummaryPtr,
      loadsXposPtr,
      loadsGMain,
      loadsGTasks,
      loadsGPaletteFade,
      checksA,
      checksLR,
      statFieldsCount: 0,
      getMonDataAddr: getMonData,
      gMain: localGMain,
      gTasks: localGTasks,
      gPaletteFade: localGPalette,
      blTargets: [...new Set(blTargets)],
      literals,
    };

    if (loadsGMain || (loadsGPaletteFade && (checksA || checksLR))) {
      inputFuncs.push(info);
    }
    if (loadsXposPtr && info.addr !== bufferMonSkillsAddr) {
      printSkillsFuncs.push(info);
    }
  }

  const pickTop = (m: Map<number, number>) => {
    let bestK = 0;
    let bestV = 0;
    for (const [k, v] of m.entries()) {
      if (v > bestV) {
        bestV = v;
        bestK = k;
      }
    }
    return bestK;
  };

  let resolvedGTasks = pickTop(gTasksVotes);
  if (!resolvedGTasks) {
    // Scan task.o (0x076000..0x079000) or wider ROM for gTasks stride: lsl r0, rX, #2; add r0, r0, rX; lsl r0, r0, #3
    const tVotes = new Map<number, number>();
    const scanTaskEnd = Math.min(bytes.length - 0x40, 0x090000);
    for (let off = 0x070000; off < scanTaskEnd; off += 2) {
      const w = readU16(bytes, off);
      if ((w & 0xf800) !== 0x4800) continue;
      const po = (((off + 4) & ~3) + (w & 0xff) * 4) >>> 0;
      if (po + 4 > bytes.length) continue;
      const val = readU32(bytes, po);
      if (val < 0x03004000 || val > 0x03006000 || (val & 3) !== 0) continue;
      for (let k = -10; k <= 12; k += 2) {
        const nw = readU16(bytes, off + k);
        if ((nw & 0xffc0) === 0x00c0) {
          tVotes.set(val, (tVotes.get(val) ?? 0) + 1);
          break;
        }
      }
    }
    resolvedGTasks = pickTop(tVotes);
  }

  // Locate exact Task_HandleInput: starts with push, loads sMonSummaryScreenPtr + 0x3270 + cmp r0, #5 + mov pc, r0
  let exactTaskHandleInput = 0;
  let removePageWindowsAddr = 0;
  let addTextPrinter3Addr = 0;
  let textColorsAddr = 0;

  if (sMonSummaryScreenPtr) {
    for (let off = modStart; off < modEnd; off += 2) {
      if ((readU16(bytes, off) & 0xff00) !== 0xb500) continue;
      let hasSummary = false;
      let has3270 = false;
      let hasSwitch = false;
      for (let cur = off; cur < Math.min(modEnd, off + 0x40); cur += 2) {
        const w = readU16(bytes, cur);
        if ((w & 0xf800) === 0x4800) {
          const po = (((cur + 4) & ~3) + (w & 0xff) * 4) >>> 0;
          if (po + 4 <= bytes.length) {
            const val = readU32(bytes, po);
            if (val === sMonSummaryScreenPtr) hasSummary = true;
            if (val === 0x00003270) has3270 = true;
          }
        }
        if (w === 0x4687) hasSwitch = true; // mov pc, r0
      }
      if (hasSummary && has3270 && hasSwitch) {
        exactTaskHandleInput = (0x08000000 + off) >>> 0;
        break;
      }
    }
  }

  // Locate AddTextPrinterParameterized3 via call frequency + exact prologue (push {r4-r6, lr}; sub sp, #0x10; mov r1, #2; ... mov r1, #3 -> GetFontAttribute)
  const blCounts = new Map<number, number>();
  for (let off = modStart; off < modEnd; off += 2) {
    const bl = decodeBlTarget(bytes, off);
    if (bl !== null) {
      blCounts.set(bl, (blCounts.get(bl) ?? 0) + 1);
      off += 2;
    }
  }
  for (const [target, count] of [...blCounts.entries()].sort((a, b) => b[1] - a[1])) {
    if (count < 4) break;
    if (target < 0x080f0000 || target > 0x08140000) continue;
    const toff = target - 0x08000000;
    if (toff < 0 || toff + 0x50 > bytes.length) continue;
    if (readU16(bytes, toff) === 0xb570 && readU16(bytes, toff + 2) === 0xb084) {
      let hasFontAttr2 = false;
      let hasFontAttr3 = false;
      for (let k = 4; k < 0x48; k += 2) {
        const w = readU16(bytes, toff + k);
        if (w === 0x2102) hasFontAttr2 = true;
        if (w === 0x2103) hasFontAttr3 = true;
      }
      if (hasFontAttr2 && hasFontAttr3) {
        addTextPrinter3Addr = target;
        break;
      }
    }
  }

  // Locate functions calling AddTextPrinterParameterized3 (Info/Skills/Moves page printers) + sTextColors literal
  const textPrinterCallers: number[] = [];
  if (addTextPrinter3Addr) {
    const colorVotes = new Map<number, number>();
    let currentFuncStart = 0;
    for (let off = modStart; off < modEnd; off += 2) {
      const w = readU16(bytes, off);
      if ((w & 0xff00) === 0xb500) currentFuncStart = (0x08000000 + off) >>> 0;
      const bl = decodeBlTarget(bytes, off);
      if (bl === addTextPrinter3Addr) {
        if (currentFuncStart && !textPrinterCallers.includes(currentFuncStart)) {
          textPrinterCallers.push(currentFuncStart);
        }
        for (let b = 2; b <= 0x2c && off - b >= modStart; b += 2) {
          const bw = readU16(bytes, off - b);
          if ((bw & 0xf800) === 0x4800) {
            const po = ((((off - b) + 4) & ~3) + (bw & 0xff) * 4) >>> 0;
            if (po + 4 <= bytes.length) {
              const val = readU32(bytes, po);
              if (val >= 0x08300000 && val < 0x08800000) {
                const nw = readU16(bytes, off - b + 2);
                if ((nw & 0xf8ff) === 0x9000) {
                  colorVotes.set(val, (colorVotes.get(val) ?? 0) + 1);
                }
              }
            }
          }
        }
        off += 2;
      }
    }
    textColorsAddr = pickTop(colorVotes);
  }

  // Locate RemovePageWindows, AddWindow, RemoveWindow, Task_FlipPage, CreateTask, ChangeMon
  let addWindowAddr = 0;
  let removeWindowAddr = 0;
  let taskFlipPageAddr = 0;
  let createTaskAddr = 0;
  let changeMonAddr = 0;
  const windowTemplateAddrs: number[] = [];

  if (exactTaskHandleInput && bufferMonSkillsAddr) {
    const tOff = exactTaskHandleInput - 0x08000000;
    for (let cur = tOff + 0x100; cur < Math.min(modEnd, tOff + 0x340); cur += 2) {
      const w = readU16(bytes, cur);
      const bl = decodeBlTarget(bytes, cur);
      if (bl !== null) {
        if (!removePageWindowsAddr && bl > bufferMonSkillsAddr + 0x1000 && bl < bufferMonSkillsAddr + 0x4000) {
          removePageWindowsAddr = bl;
        }
        // ChangeMon called right after mov r0, #0x80 (DPAD_DOWN)
        if (!changeMonAddr && bl > bufferMonSkillsAddr + 0x3000 && bl < bufferMonSkillsAddr + 0x8000) {
          changeMonAddr = bl;
        }
        // CreateTask(Task_FlipPage, 0): ldr r0, [pc,#..]; mov r1, #0; bl CreateTask
        if (
          !createTaskAddr &&
          bl >= 0x08070000 &&
          bl <= 0x08085000 &&
          cur >= 4 &&
          readU16(bytes, cur - 2) === 0x2100 &&
          (readU16(bytes, cur - 4) & 0xf800) === 0x4800
        ) {
          const lw = readU16(bytes, cur - 4);
          const po = (((cur - 4 + 4) & ~3) + (lw & 0xff) * 4) >>> 0;
          if (po + 4 <= bytes.length) {
            const fn = readU32(bytes, po);
            if (fn > exactTaskHandleInput && fn < exactTaskHandleInput + 0x1000 && (fn & 1) === 1) {
              taskFlipPageAddr = (fn & ~1) >>> 0;
              createTaskAddr = bl;
            }
          }
        }
        cur += 2;
      }
      void w;
    }
  }

  if (removePageWindowsAddr) {
    const rOff = removePageWindowsAddr - 0x08000000;
    for (let cur = rOff; cur < Math.min(bytes.length - 4, rOff + 0x28); cur += 2) {
      const bl = decodeBlTarget(bytes, cur);
      if (bl !== null && bl >= 0x08002000 && bl <= 0x08006000) {
        removeWindowAddr = bl;
        break;
      }
    }
    // Scan CreatePageWindows right before RemovePageWindows for AddWindow & sWindowTemplates pointers
    for (let cur = Math.max(0, rOff - 0x180); cur < rOff; cur += 2) {
      const w = readU16(bytes, cur);
      if ((w & 0xf800) === 0x4800) {
        const po = (((cur + 4) & ~3) + (w & 0xff) * 4) >>> 0;
        if (po + 4 <= bytes.length) {
          const val = readU32(bytes, po);
          if (val >= 0x08380000 && val < 0x08700000 && !windowTemplateAddrs.includes(val)) {
            windowTemplateAddrs.push(val);
          }
        }
      }
      const bl = decodeBlTarget(bytes, cur);
      if (bl !== null && bl >= 0x08002000 && bl <= 0x08006000) {
        addWindowAddr = bl;
        cur += 2;
      }
    }
  }

  // Dynamically resolve CopyWindowToVram, PutWindowTilemap, ClearWindowTilemap, FillWindowPixelRect, FillWindowPixelBuffer from window.o
  let copyWindowToVramAddr = 0;
  let putWindowTilemapAddr = 0;
  let clearWindowTilemapAddr = 0;
  let fillWindowPixelRectAddr = 0;
  let fillWindowPixelBufferAddr = 0;
  let loadPaletteAddr = 0;
  let fillBgTilemapBufferRect0Addr = 0;
  let scheduleBgCopyTilemapToVramAddr = 0;
  let buttonAHookAddr = 0;
  let taskHandleInputExitAddr = 0;

  if (removeWindowAddr) {
    const wStart = removeWindowAddr - 0x08000000;
    const wEnd = Math.min(bytes.length - 0x20, wStart + 0x900);
    for (let cur = wStart + 0x20; cur < wEnd; cur += 2) {
      const w0 = readU16(bytes, cur);
      const w1 = readU16(bytes, cur + 2);
      const fnAddr = (0x08000000 + cur) >>> 0;

      // CopyWindowToVram: push {r4-r6, lr} (0xB570); sub sp, #0x0C (0xB083)
      if (!copyWindowToVramAddr && w0 === 0xb570 && w1 === 0xb083) {
        copyWindowToVramAddr = fnAddr;
      }
      // PutWindowTilemap: first push {r4, lr} (0xB510); sub sp, #0x1C (0xB087) after CopyWindowToVram
      if (copyWindowToVramAddr && !putWindowTilemapAddr && w0 === 0xb510 && w1 === 0xb087) {
        putWindowTilemapAddr = fnAddr;
      }
      // ClearWindowTilemap: first push {r4, lr} (0xB510); sub sp, #0x18 (0xB086) after PutWindowTilemap
      if (putWindowTilemapAddr && !clearWindowTilemapAddr && w0 === 0xb510 && w1 === 0xb086) {
        clearWindowTilemapAddr = fnAddr;
      }
      // FillWindowPixelRect: push {r4-r6, lr}; mov r6, r9; mov r5, r8; push {r5-r6}; sub sp, #0x10
      if (
        clearWindowTilemapAddr &&
        !fillWindowPixelRectAddr &&
        w0 === 0xb570 &&
        w1 === 0x464e &&
        readU16(bytes, cur + 4) === 0x4645 &&
        readU16(bytes, cur + 6) === 0xb460 &&
        readU16(bytes, cur + 8) === 0xb084
      ) {
        fillWindowPixelRectAddr = fnAddr;
      }
      // FillWindowPixelBuffer: push {r4-r5, lr} (0xB530); sub sp, #0x04 (0xB081) with mul in first 32 bytes
      if (clearWindowTilemapAddr && !fillWindowPixelBufferAddr && w0 === 0xb530 && w1 === 0xb081) {
        let hasMul = false;
        for (let k = 4; k < 0x28 && cur + k < wEnd; k += 2) {
          if ((readU16(bytes, cur + k) & 0xffc0) === 0x4340) {
            hasMul = true;
            break;
          }
        }
        if (hasMul) {
          fillWindowPixelBufferAddr = fnAddr;
        }
      }
    }
  }

  // Cross-verify PutWindowTilemap & FillWindowPixelBuffer from PrintPageText callers if needed
  if ((!putWindowTilemapAddr || !fillWindowPixelBufferAddr) && textPrinterCallers.length > 0 && addTextPrinter3Addr) {
    for (const caller of textPrinterCallers) {
      const cOff = caller - 0x08000000;
      if (cOff < 0 || cOff + 0x50 > bytes.length) continue;
      let sawPrint = false;
      for (let cur = cOff; cur < cOff + 0x48; cur += 2) {
        const bl = decodeBlTarget(bytes, cur);
        if (bl !== null) {
          if (bl === addTextPrinter3Addr) {
            sawPrint = true;
          } else if (!sawPrint && !fillWindowPixelBufferAddr && bl >= 0x08003000 && bl <= 0x08005000 && readU16(bytes, cur - 2) === 0x2100) {
            fillWindowPixelBufferAddr = bl;
          } else if (sawPrint && !putWindowTilemapAddr && bl >= 0x08003000 && bl <= 0x08005000) {
            putWindowTilemapAddr = bl;
          }
          cur += 2;
        }
      }
      if (putWindowTilemapAddr && fillWindowPixelBufferAddr) break;
    }
  }

  // Locate FillBgTilemapBufferRect_Palette0 & ScheduleBgCopyTilemapToVram from Task_FlipPage:
  // mov r0, #0x1E (201E); str r0, [sp, #0] (9000); mov r0, #0x14 (2014); str r0, [sp, #4] (9001); ... bl FillBg0; mov r0, #0; bl ScheduleBgCopy
  if (taskFlipPageAddr) {
    const fOff = taskFlipPageAddr - 0x08000000;
    for (let cur = fOff + 0x80; cur < Math.min(bytes.length - 0x20, fOff + 0x160); cur += 2) {
      if (
        readU16(bytes, cur) === 0x201e &&
        readU16(bytes, cur + 2) === 0x9000 &&
        readU16(bytes, cur + 4) === 0x2014 &&
        readU16(bytes, cur + 6) === 0x9001
      ) {
        const bl1 = decodeBlTarget(bytes, cur + 16);
        const bl2 = decodeBlTarget(bytes, cur + 22);
        if (bl1 !== null && bl1 >= 0x08001000 && bl1 <= 0x08004000) {
          fillBgTilemapBufferRect0Addr = bl1;
        }
        if (bl2 !== null && bl2 >= 0x08001000 && bl2 <= 0x08004000) {
          scheduleBgCopyTilemapToVramAddr = bl2;
        }
        break;
      }
    }
  }

  // Locate exact Button A hook site & Task_HandleInput epilogue inside Task_HandleInput:
  // Pattern: mov r0, #1 (2001); and r0, r1 (4008); cmp r0, #0 (2800); beq B_check (D0xx) -> hook starts at cur+8!
  // Followed ~0x2A bytes later by: cmp r0, #2 (2802); beq +0 (D000); b epilogue (E0xx)
  if (exactTaskHandleInput) {
    const tOff = exactTaskHandleInput - 0x08000000;
    for (let cur = tOff + 0x1a0; cur < Math.min(bytes.length - 0x60, tOff + 0x2a0); cur += 2) {
      if (
        readU16(bytes, cur) === 0x2001 &&
        readU16(bytes, cur + 2) === 0x4008 &&
        readU16(bytes, cur + 4) === 0x2800 &&
        (readU16(bytes, cur + 6) & 0xff00) === 0xd000
      ) {
        // Verify hook+10 is cmp r0, #0 (2800) so our 10-byte veneer sits cleanly before cmp r0, #0!
        if (readU16(bytes, cur + 18) === 0x2800) {
          buttonAHookAddr = (0x08000000 + cur + 8) >>> 0;
          for (let k = 20; k < 0x50; k += 2) {
            if (readU16(bytes, cur + k) === 0x2802 && readU16(bytes, cur + k + 2) === 0xd000) {
              const bIns = readU16(bytes, cur + k + 4);
              if ((bIns & 0xf800) === 0xe000) {
                let imm11 = bIns & 0x7ff;
                if (imm11 & 0x400) imm11 -= 0x800;
                taskHandleInputExitAddr = (0x08000000 + cur + k + 4 + 4 + imm11 * 2) >>> 0;
                break;
              }
            }
          }
          break;
        }
      }
    }
  }

  // Locate SlideOutHpAndExpBars to resolve sHpBarSpritesPtr (11 sprites) & sExpBarSpritesPtr (9 sprites):
  // Signature inside pokemon_summary_screen.o: push {..., lr} containing cmp rX, #0xEF; add rY, #0x3C; add rZ, #0x78
  let sHpBarSpritesPtr = 0;
  let sExpBarSpritesPtr = 0;
  for (let off = modStart; off < modEnd; off += 2) {
    if ((readU16(bytes, off) & 0xff00) !== 0xb500) continue;
    let hasCmpEf = false;
    let hasAdd3c = false;
    let hasAdd78 = false;
    const barPtrs: number[] = [];
    for (let cur = off; cur < Math.min(modEnd, off + 0x70); cur += 2) {
      const w = readU16(bytes, cur);
      if ((w & 0xf8ff) === 0x28ef) hasCmpEf = true;
      if ((w & 0xf8ff) === 0x303c) hasAdd3c = true;
      if ((w & 0xf8ff) === 0x3078) hasAdd78 = true;
      if ((w & 0xf800) === 0x4800) {
        const po = (((cur + 4) & ~3) + (w & 0xff) * 4) >>> 0;
        if (po + 4 <= bytes.length) {
          const val = readU32(bytes, po);
          if (
            val >= 0x0203a000 &&
            val <= 0x0203d000 &&
            val !== sMonSummaryScreenPtr &&
            !barPtrs.includes(val)
          ) {
            barPtrs.push(val);
          }
        }
      }
      if (cur > off + 0x10 && (w === 0x4700 || (w & 0xff00) === 0xbd00)) break;
    }
    if (hasCmpEf && hasAdd3c && hasAdd78 && barPtrs.length >= 2) {
      sHpBarSpritesPtr = barPtrs[0];
      sExpBarSpritesPtr = barPtrs[1];
      break;
    }
  }

  // Dynamically resolve LoadPalette(const void *src, u16 offset, u16 size) in palette.o:
  // Exact structural signature: push {..., lr} (no sub sp), ends within 0x54 bytes, makes exactly 2 BL calls
  // to the same CpuSet helper, and loads 2 EWRAM palette buffers (gPlttBufferUnfaded & gPlttBufferFaded) 0x400 bytes apart.
  const isLoadPaletteFunc = (fnAddr: number): boolean => {
    if (fnAddr < 0x08068000 || fnAddr > 0x0807c000) return false;
    const fOff = fnAddr - 0x08000000;
    if (fOff < 0 || fOff + 0x68 > bytes.length) return false;
    const p0 = readU16(bytes, fOff);
    const p1 = readU16(bytes, fOff + 2);
    if ((p0 & 0xff00) !== 0xb500) return false;
    if ((p1 & 0xff80) === 0xb080) return false; // reject FillPalette (uses sub sp, #4)
    const bls: number[] = [];
    const ewramLits: number[] = [];
    let ended = false;
    for (let cur = fOff + 2; cur < fOff + 0x68; cur += 2) {
      const w = readU16(bytes, cur);
      if ((w & 0xf800) === 0x4800) {
        const po = (((cur + 4) & ~3) + (w & 0xff) * 4) >>> 0;
        if (po + 4 <= bytes.length) {
          const val = readU32(bytes, po);
          if (val >= 0x02030000 && val < 0x0203e000 && !ewramLits.includes(val)) {
            ewramLits.push(val);
          }
        }
      }
      const bl = decodeBlTarget(bytes, cur);
      if (bl !== null) {
        bls.push(bl);
        cur += 2;
        continue;
      }
      if ((w & 0xff87) === 0x4700 || (w & 0xff00) === 0xbd00) {
        ended = true;
        break;
      }
    }
    if (!ended || bls.length !== 2 || bls[0] !== bls[1]) return false;
    for (let i = 0; i < ewramLits.length; i++) {
      for (let j = i + 1; j < ewramLits.length; j++) {
        if (Math.abs(ewramLits[j] - ewramLits[i]) === 0x400) return true;
      }
    }
    return false;
  };

  // Prefer LoadPalette candidate called directly from pokemon_summary_screen.o
  for (const [target] of [...blCounts.entries()].sort((a, b) => b[1] - a[1])) {
    if (isLoadPaletteFunc(target)) {
      loadPaletteAddr = target;
      break;
    }
  }
  // Fallback: direct scan in palette.o (0x06E000..0x076000)
  if (!loadPaletteAddr) {
    const palEnd = Math.min(bytes.length - 0x60, 0x076000);
    for (let off = 0x06e000; off < palEnd; off += 2) {
      if ((readU16(bytes, off) & 0xff00) !== 0xb500) continue;
      const addr = (0x08000000 + off) >>> 0;
      if (isLoadPaletteFunc(addr)) {
        loadPaletteAddr = addr;
        break;
      }
    }
  }

  // Dynamically locate PrintControlsString tail (windowIds[1], 84px right-align)
  // Signature: push {r4-r6, lr} (B570); sub sp, #0x0C (B083); refs literal 0x3001; mov r2, #0x54 (2254);
  // ends with: bl PutWindowTilemap (4B) + add sp, #0x0C (B003) + pop {r4-r6} (BC70) + pop {r0} (BC01) + bx r0 (4700).
  let printControlsTailAddr = 0;
  if (putWindowTilemapAddr && textPrinterCallers.length > 0) {
    for (const caller of textPrinterCallers) {
      const cOff = caller - 0x08000000;
      if (cOff < 0 || cOff + 0x60 > bytes.length) continue;
      if (readU16(bytes, cOff) !== 0xb570 || readU16(bytes, cOff + 2) !== 0xb083) continue;
      let hasWin1Lit = false;
      let hasWidth84 = false;
      let tailAddr = 0;
      for (let cur = cOff; cur < cOff + 0x58; cur += 2) {
        const w = readU16(bytes, cur);
        if ((w & 0xff00) === 0x2200 && (w & 0xff) >= 0x48 && (w & 0xff) <= 0x58) {
          hasWidth84 = true;
        }
        if ((w & 0xf800) === 0x4800) {
          const po = (((cur + 4) & ~3) + (w & 0xff) * 4) >>> 0;
          if (po + 4 <= bytes.length && readU32(bytes, po) === 0x00003001) {
            hasWin1Lit = true;
          }
        }
        const bl = decodeBlTarget(bytes, cur);
        if (bl === putWindowTilemapAddr) {
          if (
            readU16(bytes, cur + 4) === 0xb003 &&
            readU16(bytes, cur + 6) === 0xbc70 &&
            readU16(bytes, cur + 8) === 0xbc01 &&
            (readU16(bytes, cur + 10) & 0xff87) === 0x4700
          ) {
            tailAddr = (0x08000000 + cur) >>> 0;
            break;
          }
        }
      }
      if (hasWin1Lit && hasWidth84 && tailAddr) {
        printControlsTailAddr = tailAddr;
        break;
      }
    }
  }

  return {
    sMonSummaryScreenPtr,
    sMonSkillsPrinterXposPtr,
    sHpBarSpritesPtr,
    sExpBarSpritesPtr,
    getMonData,
    gMain: pickTop(gMainVotes),
    gTasks: resolvedGTasks,
    gPaletteFade: pickTop(gPaletteVotes),
    bufferMonSkillsAddr,
    exactTaskHandleInput,
    addTextPrinter3Addr,
    textColorsAddr,
    removePageWindowsAddr,
    addWindowAddr,
    removeWindowAddr,
    taskFlipPageAddr,
    createTaskAddr,
    changeMonAddr,
    windowTemplateAddrs,
    textPrinterCallers,
    copyWindowToVramAddr,
    putWindowTilemapAddr,
    clearWindowTilemapAddr,
    fillWindowPixelBufferAddr,
    fillWindowPixelRectAddr,
    loadPaletteAddr,
    fillBgTilemapBufferRect0Addr,
    scheduleBgCopyTilemapToVramAddr,
    buttonAHookAddr,
    taskHandleInputExitAddr,
    printControlsTailAddr,
    inputFuncs,
    printSkillsFuncs,
    allSummaryFuncsCount,
  };
}

function scanHelpersFromSummary(
  bytes: Uint8Array,
  bufferMonSkillsAddr: number,
  printSkillsFuncs: SummaryFuncInfo[]
): { playSE: number; convertInt: number; windowPrintHelper: number; windowFillHelper: number } {
  let playSE = 0;
  let convertInt = 0;
  let windowPrintHelper = 0;
  let windowFillHelper = 0;

  const modStart = bufferMonSkillsAddr
    ? Math.max(0x12c000, bufferMonSkillsAddr - 0x08000000 - 0x5000)
    : 0x132000;
  const modEnd = bufferMonSkillsAddr
    ? Math.min(bytes.length - 8, bufferMonSkillsAddr - 0x08000000 + 0x5000)
    : Math.min(bytes.length - 8, 0x140000);

  // PlaySE(SE_SELECT = 5)
  const seVotes = new Map<number, number>();
  for (let off = modStart; off < modEnd; off += 2) {
    if (readU16(bytes, off) === 0x2005) {
      const bl = decodeBlTarget(bytes, off + 2);
      if (bl !== null && bl >= 0x08060000 && bl <= 0x08090000) {
        seVotes.set(bl, (seVotes.get(bl) ?? 0) + 1);
      }
    }
  }
  let topSe = 0;
  for (const [k, v] of seVotes.entries()) {
    if (v > topSe) {
      topSe = v;
      playSE = k;
    }
  }

  // ConvertIntToDecimalStringN called directly inside BufferMonSkills
  if (bufferMonSkillsAddr) {
    const off = bufferMonSkillsAddr - 0x08000000;
    for (let cur = off; cur < Math.min(bytes.length - 4, off + 0x120); cur += 2) {
      const bl = decodeBlTarget(bytes, cur);
      if (bl !== null && bl >= 0x08006000 && bl <= 0x0800b000) {
        const prev1 = readU16(bytes, cur - 2);
        const prev2 = readU16(bytes, cur - 4);
        if (prev1 === 0x2303 && prev2 === 0x2200) {
          convertInt = bl;
          break;
        }
      }
    }
  }

  // Scan the actual PrintSkillsPage functions for window/text callees
  for (const psf of [...printSkillsFuncs].reverse()) {
    for (const bl of psf.blTargets) {
      if (!windowPrintHelper && bl >= 0x0812a000 && bl <= 0x08142000) {
        windowPrintHelper = bl;
      }
      if (!windowFillHelper && bl >= 0x08002000 && bl <= 0x08006000) {
        windowFillHelper = bl;
      }
    }
  }

  return { playSE, convertInt, windowPrintHelper, windowFillHelper };
}

export function analyzeLeafGreenRom(
  bytes: Uint8Array,
  fileName: string,
  target: LeafGreenTargetId
): LeafGreenAnalysisResult {
  const header = parseLeafGreenHeader(bytes, fileName);
  const isES = target === 'BPGS' || target === 'BPRS';

  const freeSpaceBlocks = findFreeSpaceBlocks(bytes, 4096, 0x600000);
  const selectedFreeSpace = freeSpaceBlocks[0]?.gbaAddress ?? 0x08800000;

  const gBaseStats = scanBaseStats(bytes);
  const gNatureStatTable = scanNatureStatTable(bytes);
  const gNatureNamePointers = scanNatureNamePointers(bytes, isES);
  const gTypeNames = scanTypeNames(bytes, isES);

  const summary = scanPokefireredSummaryModule(bytes);
  const helpers = scanHelpersFromSummary(
    bytes,
    summary.bufferMonSkillsAddr,
    summary.printSkillsFuncs
  );

  const summaryHandleInput = summary.exactTaskHandleInput || summary.inputFuncs[0]?.addr || 0;
  const summaryPrintSkills =
    summary.textPrinterCallers.find((a) => a > summary.bufferMonSkillsAddr) ??
    summary.printSkillsFuncs[0]?.addr ??
    summary.bufferMonSkillsAddr;

  const missingCore: string[] = [];
  if (!gBaseStats) missingCore.push('gBaseStats');
  if (!gNatureStatTable) missingCore.push('gNatureStatTable');
  if (!gNatureNamePointers) missingCore.push('gNatureNamePointers');
  if (!gTypeNames) missingCore.push('gTypeNames');
  if (!summary.getMonData) missingCore.push('GetMonData');
  if (!summary.gMain) missingCore.push('gMain');
  if (!summary.gTasks) missingCore.push('gTasks');
  if (!summary.gPaletteFade) missingCore.push('gPaletteFade');
  if (!summary.sMonSummaryScreenPtr) missingCore.push('sMonSummaryScreenPtr');
  if (!summaryHandleInput) missingCore.push('Task_InputHandler');
  if (!summaryPrintSkills) missingCore.push('PrintSkillsPage');

  const missingPatchSymbols: string[] = [];
  if (!helpers.convertInt) missingPatchSymbols.push('ConvertIntToDecimalStringN');
  if (!helpers.playSE) missingPatchSymbols.push('PlaySE');
  if (!summary.addTextPrinter3Addr) missingPatchSymbols.push('AddTextPrinterParameterized3');
  if (!summary.addWindowAddr) missingPatchSymbols.push('AddWindow');
  if (!summary.removeWindowAddr) missingPatchSymbols.push('RemoveWindow');
  if (!summary.removePageWindowsAddr) missingPatchSymbols.push('RemovePageWindows');
  if (!summary.copyWindowToVramAddr) missingPatchSymbols.push('CopyWindowToVram');
  if (!summary.putWindowTilemapAddr) missingPatchSymbols.push('PutWindowTilemap');
  if (!summary.clearWindowTilemapAddr) missingPatchSymbols.push('ClearWindowTilemap');
  if (!summary.fillWindowPixelBufferAddr) missingPatchSymbols.push('FillWindowPixelBuffer');
  if (!summary.fillWindowPixelRectAddr) missingPatchSymbols.push('FillWindowPixelRect');
  if (!summary.loadPaletteAddr) missingPatchSymbols.push('LoadPalette');
  if (!summary.fillBgTilemapBufferRect0Addr) missingPatchSymbols.push('FillBgTilemapBufferRect_Palette0');
  if (!summary.scheduleBgCopyTilemapToVramAddr) missingPatchSymbols.push('ScheduleBgCopyTilemapToVram');
  if (!summary.buttonAHookAddr) missingPatchSymbols.push('ButtonA_HookSite');
  if (!summary.taskHandleInputExitAddr) missingPatchSymbols.push('Task_HandleInput_Exit');
  if (!summary.sHpBarSpritesPtr) missingPatchSymbols.push('sHpBarSpritesPtr');
  if (!summary.sExpBarSpritesPtr) missingPatchSymbols.push('sExpBarSpritesPtr');

  const coreReady = missingCore.length === 0;
  const patcherCalibrated = coreReady && missingPatchSymbols.length === 0;

  const symbols: LeafGreenSymbols = {
    coreReady,
    patcherCalibrated,
    missingCore,
    missingPatchSymbols,
    gBaseStats,
    gNatureStatTable,
    gNatureNamePointers,
    gTypeNames,
    getMonData: summary.getMonData,
    convertIntToDecimalString: helpers.convertInt,
    playSE: helpers.playSE,
    gMain: summary.gMain,
    gTasks: summary.gTasks,
    gPaletteFade: summary.gPaletteFade,
    sMonSummaryScreenPtr: summary.sMonSummaryScreenPtr,
    sHpBarSpritesPtr: summary.sHpBarSpritesPtr,
    sExpBarSpritesPtr: summary.sExpBarSpritesPtr,
    summaryHandleInput,
    summaryPrintSkills,
    windowPrintHelper: summary.addTextPrinter3Addr || helpers.windowPrintHelper,
    windowFillHelper: summary.fillWindowPixelBufferAddr || helpers.windowFillHelper,
    addTextPrinter3: summary.addTextPrinter3Addr,
    addWindow: summary.addWindowAddr,
    removeWindow: summary.removeWindowAddr,
    removePageWindows: summary.removePageWindowsAddr,
    copyWindowToVram: summary.copyWindowToVramAddr,
    putWindowTilemap: summary.putWindowTilemapAddr,
    clearWindowTilemap: summary.clearWindowTilemapAddr,
    fillWindowPixelBuffer: summary.fillWindowPixelBufferAddr,
    fillWindowPixelRect: summary.fillWindowPixelRectAddr,
    loadPalette: summary.loadPaletteAddr,
    fillBgTilemapBufferRect0: summary.fillBgTilemapBufferRect0Addr,
    scheduleBgCopyTilemapToVram: summary.scheduleBgCopyTilemapToVramAddr,
    buttonAHookAddr: summary.buttonAHookAddr,
    taskHandleInputExitAddr: summary.taskHandleInputExitAddr,
    printControlsTailAddr: summary.printControlsTailAddr,
  };

  // Build diagnostic summary showing all dynamically resolved symbols
  const lines: string[] = [];
  const editionLabel = target === 'BPRS' || target === 'BPRE' ? 'FIRERED' : 'LEAFGREEN';
  lines.push(`=== ${editionLabel} CALIBRATED ROM ANALYSIS (pokefirered) ===`);
  lines.push(`ROM: ${header.gameCode} | Target: ${target} | Rev: ${header.version} | CRC32: ${header.crc32}`);
  lines.push(
    `Status: ${patcherCalibrated ? 'PATCHER READY (29/29 verified)' : `INCOMPLETE (missing: ${[...missingCore, ...missingPatchSymbols].join(', ')})`}`
  );
  lines.push(
    `Tables: gBaseStats=${formatHex(gBaseStats)} gNatureStatTable=${formatHex(gNatureStatTable)} gNatureNamePointers=${formatHex(gNatureNamePointers)} gTypeNames=${formatHex(gTypeNames)}`
  );
  lines.push(
    `CoreFuncs: GetMonData=${formatHex(summary.getMonData)} ConvInt=${formatHex(helpers.convertInt)} PlaySE=${formatHex(helpers.playSE)} AddTextPrinter3=${formatHex(summary.addTextPrinter3Addr)} LoadPal=${formatHex(summary.loadPaletteAddr)}`
  );
  lines.push(
    `WindowAPI: AddWin=${formatHex(summary.addWindowAddr)} RemWin=${formatHex(summary.removeWindowAddr)} RemPageWin=${formatHex(summary.removePageWindowsAddr)} CopyToVram=${formatHex(summary.copyWindowToVramAddr)} PutTilemap=${formatHex(summary.putWindowTilemapAddr)} ClearTilemap=${formatHex(summary.clearWindowTilemapAddr)} FillBuf=${formatHex(summary.fillWindowPixelBufferAddr)} FillRect=${formatHex(summary.fillWindowPixelRectAddr)}`
  );
  lines.push(
    `BgAndHook: FillBg0=${formatHex(summary.fillBgTilemapBufferRect0Addr)} SchedBg=${formatHex(summary.scheduleBgCopyTilemapToVramAddr)} TaskInput=${formatHex(summaryHandleInput)} HookA=${formatHex(summary.buttonAHookAddr)} Exit=${formatHex(summary.taskHandleInputExitAddr)} CtrlTail=${formatHex(summary.printControlsTailAddr)}`
  );
  const repelSymbols = scanRepelEngineSymbols(bytes, 'pokefirered');
  lines.push(
    `RAM: gMain=${formatHex(summary.gMain)} gTasks=${formatHex(summary.gTasks)} gPaletteFade=${formatHex(summary.gPaletteFade)} sMonSummaryScreenPtr=${formatHex(summary.sMonSummaryScreenPtr)} sHpBarSpritesPtr=${formatHex(summary.sHpBarSpritesPtr)} sExpBarSpritesPtr=${formatHex(summary.sExpBarSpritesPtr)}`
  );
  lines.push(
    `RepelEngine: ${repelSymbols.ready ? `READY (Update=${formatHex(repelSymbols.updateRepelCounterAddr)} VarGet=${formatHex(repelSymbols.varGetAddr)} VarSet=${formatHex(repelSymbols.varSetAddr)} Setup=${formatHex(repelSymbols.scriptContextSetupAddr)} Vanilla=${formatHex(repelSymbols.vanillaRepelScriptAddr)})` : `NOT READY (${repelSymbols.diagnosticNote})`}`
  );

  if (summary.textColorsAddr >= 0x08000000) {
    const off = summary.textColorsAddr - 0x08000000;
    const hexBytes = Array.from(bytes.slice(off, off + 36))
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join(' ');
    lines.push(`sTextColors(${formatHex(summary.textColorsAddr)}): ${hexBytes}`);
  }

  for (const wt of summary.windowTemplateAddrs.slice(0, 6)) {
    const off = wt - 0x08000000;
    if (off >= 0 && off + 32 <= bytes.length) {
      const entries: string[] = [];
      for (let i = 0; i < 4; i++) {
        const b = off + i * 8;
        const bg = bytes[b];
        const left = bytes[b + 1];
        const top = bytes[b + 2];
        const width = bytes[b + 3];
        const height = bytes[b + 4];
        const pal = bytes[b + 5];
        const base = readU16(bytes, b + 6);
        entries.push(`{bg=${bg},x=${left},y=${top},w=${width},h=${height},pal=${pal},base=0x${base.toString(16)}}`);
      }
      lines.push(`WindowTemplates(${formatHex(wt)}): ${entries.join(' | ')}`);
    }
  }

  lines.push(
    `FreeSpace: ${freeSpaceBlocks.slice(0, 3).map((b) => `${formatHex(b.gbaAddress)}(${Math.round(b.sizeBytes / 1024)}KB)`).join(', ')}`
  );

  const dumpAsm = (label: string, addr: number, count: number) => {
    if (!addr || addr < 0x08000000) return;
    lines.push('');
    lines.push(`--- ASM: ${label} (${formatHex(addr)}) ---`);
    const insns = disassembleThumb(bytes, addr - 0x08000000, count);
    for (const ins of insns) {
      const hex = ins.rawHex.padEnd(9, ' ');
      const cmt = ins.comment ? `  ; ${ins.comment}` : '';
      lines.push(`  ${formatHex(ins.address)}  ${hex}  ${ins.mnemonic} ${ins.operands}${cmt}`);
    }
  };

  // 1. Dump Task_FlipPage (shows exact page redraw + CopyWindowToVram + PutWindowTilemap + FillWindowPixelBuffer!)
  if (summary.taskFlipPageAddr) {
    dumpAsm('Task_FlipPage', summary.taskFlipPageAddr, 130);
  }
  if ((!patcherCalibrated || !summary.printControlsTailAddr) && summaryHandleInput) {
    dumpAsm('Task_HandleInput', summaryHandleInput, 140);
  }

  // 2. Dump first 2 Print*Page functions after BufferMonSkills (PrintInfoPage / PrintSkillsPage)
  const pagePrinters = summary.textPrinterCallers.filter(
    (a) => a >= (summary.bufferMonSkillsAddr || 0x08136000) && a < (summary.removePageWindowsAddr || 0x08138500)
  );
  for (const pp of pagePrinters.slice(0, 2)) {
    dumpAsm('PrintPageText', pp, 90);
  }

  // 3. Dump window.o functions right after RemoveWindow (CopyWindowToVram, PutWindowTilemap, ClearWindowTilemap, FillWindowPixelBuffer!)
  if (summary.removeWindowAddr) {
    const wStart = summary.removeWindowAddr - 0x08000000;
    const wEnd = Math.min(bytes.length - 0x20, wStart + 0x900);
    lines.push('');
    lines.push(`--- WINDOW.O FUNCTIONS (${formatHex(summary.removeWindowAddr)}..${formatHex(0x08000000 + wEnd)}) ---`);
    let found = 0;
    for (let cur = wStart; cur < wEnd && found < 16; cur += 2) {
      const w = readU16(bytes, cur);
      if ((w & 0xff00) === 0xb500) {
        const fnAddr = (0x08000000 + cur) >>> 0;
        const insns = disassembleThumb(bytes, cur, 14);
        const preview = insns
          .map((i) => `${i.mnemonic} ${i.operands}${i.comment ? `[${i.comment}]` : ''}`)
          .join(' ; ');
        lines.push(`  ${formatHex(fnAddr)}: ${preview}`);
        found++;
      }
    }
  }

  lines.push(
    ...buildTrainerCardForensics(bytes, [helpers.convertInt], [summary.addTextPrinter3Addr])
  );

  return {
    target,
    header,
    freeSpaceBlocks,
    selectedFreeSpace,
    symbols,
    repelSymbols,
    diagnosticSummary: lines.join('\n'),
    rawRom: bytes,
  };
}

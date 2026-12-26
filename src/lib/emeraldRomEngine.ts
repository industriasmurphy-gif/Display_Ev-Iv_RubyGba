/**
 * Dynamic Calibrated ROM Scanner for Pokémon Emerald (pokeemerald: BPES Spanish / BPEE English)
 * Strictly isolated from Ruby/Sapphire (pokeruby) and LeafGreen/FireRed (pokefirered).
 *
 * Dynamically resolves all 22 core pokeemerald symbols plus:
 *  - Reusable Repels Engine (reusableRepelEngine.ts)
 *  - Auto-RTC Bedroom Wall Clock Engine (wallClockEngine.ts, pokeemerald mode)
 */

import { computeCrc32, formatHex, FreeSpaceBlock } from './gbaRomEngine';
import { RepelEngineSymbols, scanRepelEngineSymbols } from './reusableRepelEngine';
import { scanWallClockSymbols, WallClockSymbols } from './wallClockEngine';
import { buildTrainerCardForensics } from './trainerCardForensics';

export type EmeraldTargetId = 'BPES' | 'BPEE';

export interface EmeraldRomHeader {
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
  detectedTarget: EmeraldTargetId | 'OTHER';
}

export interface EmeraldNativeSymbols {
  // Data tables
  gBaseStats: number;
  gNatureStatTable: number;
  gNatureNamePointers: number;
  gTypeNames: number;
  // Core RAM
  sMonSummaryScreenPtr: number;
  gMain: number;
  gTasks: number;
  gPaletteFade: number;
  gWindows: number;
  // Core functions
  getMonData: number;
  convertIntToDecimalString: number;
  playSE: number;
  loadPalette: number;
  // Window & Text API
  addWindow: number;
  removeWindow: number;
  copyWindowToVram: number;
  putWindowTilemap: number;
  clearWindowTilemap: number;
  fillWindowPixelRect: number;
  fillWindowPixelBuffer: number;
  scheduleBgCopyTilemapToVram: number;
  addTextPrinter4: number;
  // Summary Screen hook
  summaryHandleInput: number;
  inputGateHookAddr: number;
  promptHookAddr: number;
  buttonAHookAddr: number;
  taskHandleInputExitAddr: number;
  summaryChangeMon: number;
  // Verification flags
  patcherCalibrated: boolean;
  missingPatchSymbols: string[];
}

export interface EmeraldAnalysisResult {
  target: EmeraldTargetId;
  header: EmeraldRomHeader;
  romBytes: Uint8Array;
  freeSpaceBlocks: FreeSpaceBlock[];
  symbols: EmeraldNativeSymbols;
  repelSymbols: RepelEngineSymbols;
  wallClockSymbols: WallClockSymbols;
  diagnosticSummary: string;
}

const KNOWN_EMERALD_DUMPS: Record<string, { target: EmeraldTargetId; label: string }> = {
  '8C4D3108': {
    target: 'BPES',
    label: 'Pokémon Edición Esmeralda (Spain) [BPES Rev 0]',
  },
  '1F1C08FB': {
    target: 'BPEE',
    label: 'Pokémon Emerald Version (USA, Europe) [BPEE Rev 0]',
  },
};

const GEN3_CHAR: Record<string, number> = {
  ' ': 0x00,
  A: 0xbb, B: 0xbc, C: 0xbd, D: 0xbe, E: 0xbf, F: 0xc0, G: 0xc1, H: 0xc2,
  I: 0xc3, J: 0xc4, K: 0xc5, L: 0xc6, M: 0xc7, N: 0xc8, O: 0xc9, P: 0xca,
  Q: 0xcb, R: 0xcc, S: 0xcd, T: 0xce, U: 0xcf, V: 0xd0, W: 0xd1, X: 0xd2,
  Y: 0xd3, Z: 0xd4,
  a: 0xd5, b: 0xd6, c: 0xd7, d: 0xd8, e: 0xd9, f: 0xda, g: 0xdb, h: 0xdc,
  i: 0xdd, j: 0xde, k: 0xdf, l: 0xe0, m: 0xe1, n: 0xe2, o: 0xe3, p: 0xe4,
  q: 0xe5, r: 0xe6, s: 0xe7, t: 0xe8, u: 0xe9, v: 0xea, w: 0xeb, x: 0xec,
  y: 0xed, z: 0xee,
};

function encodeGen3(str: string): number[] {
  const out: number[] = [];
  for (const ch of str) out.push(GEN3_CHAR[ch] ?? 0x00);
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
  let offset = ((hi & 0x07ff) << 12) | ((lo & 0x07ff) << 1);
  if (offset & 0x00400000) offset |= ~0x007fffff;
  const target = (0x08000000 + off + 4 + offset) >>> 0;
  if (target < 0x08000000 || target >= 0x08000000 + bytes.length) return null;
  return target;
}

function findPattern(bytes: Uint8Array, pat: number[], start: number, end: number, align = 1): number {
  const limit = Math.min(end, bytes.length - pat.length);
  for (let i = start; i <= limit; i += align) {
    let ok = true;
    for (let j = 0; j < pat.length; j++) {
      if (bytes[i + j] !== pat[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function findWordRefs(bytes: Uint8Array, targetWord: number, start: number, end: number): number[] {
  const refs: number[] = [];
  if (!targetWord) return refs;
  const lim = Math.min(end, bytes.length - 4);
  for (let i = Math.max(0, start) & ~3; i <= lim; i += 4) {
    if (readU32(bytes, i) === targetWord) {
      refs.push((0x08000000 + i) >>> 0);
    }
  }
  return refs;
}

function findFreeSpaceBlocks(bytes: Uint8Array): FreeSpaceBlock[] {
  const blocks: FreeSpaceBlock[] = [];
  const startOff = Math.min(0x00600000, bytes.length);
  let runStart = -1;
  for (let i = startOff; i < bytes.length; i++) {
    if (bytes[i] === 0xff) {
      if (runStart < 0) runStart = i;
    } else if (runStart >= 0) {
      const aligned = (runStart + 15) & ~15;
      const size = i - aligned;
      if (size >= 4096) {
        blocks.push({
          fileOffset: aligned,
          gbaAddress: (0x08000000 + aligned) >>> 0,
          sizeBytes: size,
          fillByte: 0xff,
        });
      }
      runStart = -1;
    }
  }
  if (runStart >= 0) {
    const aligned = (runStart + 15) & ~15;
    const size = bytes.length - aligned;
    if (size >= 4096) {
      blocks.push({
        fileOffset: aligned,
        gbaAddress: (0x08000000 + aligned) >>> 0,
        sizeBytes: size,
        fillByte: 0xff,
      });
    }
  }
  blocks.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return blocks;
}

export function parseEmeraldHeader(bytes: Uint8Array, fileName: string): EmeraldRomHeader {
  const readAscii = (start: number, len: number) => {
    let s = '';
    for (let i = 0; i < len && start + i < bytes.length; i++) {
      const c = bytes[start + i];
      if (c >= 0x20 && c <= 0x7e) s += String.fromCharCode(c);
    }
    return s.trim();
  };

  const title = readAscii(0xa0, 12);
  const gameCode = readAscii(0xac, 4);
  const makerCode = readAscii(0xb0, 2);
  const version = bytes.length > 0xbc ? bytes[0xbc] : 0;
  const checksumByte = bytes.length > 0xbd ? bytes[0xbd] : 0;

  let chk = 0;
  for (let i = 0xa0; i <= 0xbc && i < bytes.length; i++) {
    chk = (chk - bytes[i]) & 0xff;
  }
  chk = (chk - 0x19) & 0xff;

  const crc32 = computeCrc32(bytes);
  const known = KNOWN_EMERALD_DUMPS[crc32];
  const detectedTarget: EmeraldTargetId | 'OTHER' =
    gameCode === 'BPES' ? 'BPES' : gameCode === 'BPEE' ? 'BPEE' : 'OTHER';

  return {
    fileName,
    fileSize: bytes.length,
    title,
    gameCode,
    makerCode,
    version,
    checksumByte,
    checksumValid: chk === checksumByte,
    crc32,
    matchedDumpName: known?.label ?? null,
    detectedTarget,
  };
}

function scanUniversalTables(bytes: Uint8Array, isSpanish: boolean) {
  // 1. gBaseStats (Bulbasaur -> Ivysaur -> Venusaur, stride 28)
  const bulba = [45, 49, 49, 45, 65, 65];
  const ivy = [60, 62, 63, 60, 80, 80];
  const venu = [80, 82, 83, 80, 100, 100];
  let gBaseStats = 0;
  for (let i = 0x100000; i < bytes.length - 84; i += 4) {
    if (
      bytes[i] === bulba[0] &&
      bytes[i + 1] === bulba[1] &&
      bytes[i + 2] === bulba[2] &&
      bytes[i + 3] === bulba[3] &&
      bytes[i + 4] === bulba[4] &&
      bytes[i + 5] === bulba[5] &&
      bytes[i + 28] === ivy[0] &&
      bytes[i + 29] === ivy[1] &&
      bytes[i + 30] === ivy[2] &&
      bytes[i + 56] === venu[0] &&
      bytes[i + 57] === venu[1]
    ) {
      gBaseStats = (0x08000000 + i - 28) >>> 0;
      break;
    }
  }

  // 2. gNatureStatTable (25 x 5 s8)
  const natSig = [
    0, 0, 0, 0, 0,
    1, 0xff, 0, 0, 0,
    1, 0, 0xff, 0, 0,
    1, 0, 0, 0xff, 0,
  ];
  const natOff = findPattern(bytes, natSig, 0x100000, bytes.length - 125, 1);
  const gNatureStatTable = natOff >= 0 ? (0x08000000 + natOff) >>> 0 : 0;

  // 3. gNatureNamePointers (25 pointers)
  const firstUpper = encodeGen3(isSpanish ? 'FUERTE' : 'HARDY');
  const firstTitle = encodeGen3(isSpanish ? 'Fuerte' : 'Hardy');
  const secondInitial = isSpanish ? GEN3_CHAR['H'] : GEN3_CHAR['L'];
  const thirdInitial = isSpanish ? GEN3_CHAR['A'] : GEN3_CHAR['B'];
  let gNatureNamePointers = 0;
  for (let i = 0x200000; i < bytes.length - 100; i += 4) {
    const p0 = readU32(bytes, i);
    if (p0 < 0x08000000 || p0 >= 0x08000000 + bytes.length - 16) continue;
    const o0 = p0 - 0x08000000;
    let match0 = true;
    for (let k = 0; k < firstUpper.length; k++) {
      if (bytes[o0 + k] !== firstUpper[k] && bytes[o0 + k] !== firstTitle[k]) {
        match0 = false;
        break;
      }
    }
    if (!match0) continue;
    const p1 = readU32(bytes, i + 4);
    const p2 = readU32(bytes, i + 8);
    if (
      p1 >= 0x08000000 &&
      p1 < 0x08000000 + bytes.length - 8 &&
      p2 >= 0x08000000 &&
      p2 < 0x08000000 + bytes.length - 8 &&
      bytes[p1 - 0x08000000] === secondInitial &&
      bytes[p2 - 0x08000000] === thirdInitial
    ) {
      gNatureNamePointers = (0x08000000 + i) >>> 0;
      break;
    }
  }

  // 4. gTypeNames (7-byte stride)
  const normalPat = encodeGen3('NORMAL');
  const fightPat = encodeGen3(isSpanish ? 'LUCHA' : 'FIGHT');
  let gTypeNames = 0;
  for (let i = 0x100000; i < bytes.length - 32; i++) {
    let ok = true;
    for (let k = 0; k < normalPat.length; k++) {
      if (bytes[i + k] !== normalPat[k]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    let ok2 = true;
    for (let k = 0; k < fightPat.length; k++) {
      if (bytes[i + 7 + k] !== fightPat[k]) {
        ok2 = false;
        break;
      }
    }
    if (ok2) {
      gTypeNames = (0x08000000 + i) >>> 0;
      break;
    }
  }

  return { gBaseStats, gNatureStatTable, gNatureNamePointers, gTypeNames };
}

function scanGetMonData(bytes: Uint8Array): number {
  const scanRange = (start: number, end: number) => {
    let bestGetMonData = 0;
    let bestHits = 0;
    const lim = Math.min(end, bytes.length - 0x120);
    for (let p = start; p < lim; p += 2) {
      if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
      const statBlCounts = new Map<number, Set<number>>();
      for (let q = p + 2; q < p + 0x140 && q + 6 < bytes.length; q += 2) {
        const w = readU16(bytes, q);
        if ((w & 0xff00) === 0x2100) {
          const imm = w & 0xff;
          if (imm >= 57 && imm <= 63) {
            for (let k = 2; k <= 8; k += 2) {
              const target = decodeBlTarget(bytes, q + k);
              if (target) {
                let s = statBlCounts.get(target);
                if (!s) {
                  s = new Set<number>();
                  statBlCounts.set(target, s);
                }
                s.add(imm);
                break;
              }
            }
          }
        }
      }
      for (const [target, set] of statBlCounts.entries()) {
        if (set.size > bestHits) {
          bestHits = set.size;
          bestGetMonData = target;
        }
      }
    }
    return { bestGetMonData, bestHits };
  };

  let res = scanRange(0x1a0000, 0x200000);
  if (res.bestHits < 5) res = scanRange(0x080000, 0x240000);
  return res.bestGetMonData;
}

/**
 * Full dynamic pokeemerald analysis for BPES (Spanish) or BPEE (English).
 */
export function analyzeEmeraldRom(
  bytes: Uint8Array,
  fileName: string,
  target: EmeraldTargetId
): EmeraldAnalysisResult {
  const header = parseEmeraldHeader(bytes, fileName);
  const freeSpaceBlocks = findFreeSpaceBlocks(bytes);
  const isSpanish = target === 'BPES';

  const tables = scanUniversalTables(bytes, isSpanish);
  const getMonData = scanGetMonData(bytes);

  // Locate pokemon_summary_screen.o via gNatureNamePointers xref
  const natRefs = findWordRefs(bytes, tables.gNatureNamePointers, 0x000000, 0x260000);
  const summaryNatRef =
    natRefs.find((a) => a >= 0x081b8000 && a <= 0x081e0000) ??
    natRefs.find((a) => a >= 0x08100000 && a <= 0x08220000) ??
    natRefs[natRefs.length - 1] ??
    0;
  const summaryCenter = summaryNatRef || 0x081c2000;
  const modStart = Math.max(0x180000, (summaryCenter - 0x08000000) - 0x5000);
  const modEnd = Math.min(bytes.length - 0x100, (summaryCenter - 0x08000000) + 0x5000);

  // Resolve sMonSummaryScreenPtr (most frequent 0x0203Cxxx..0x0203Dxxx EWRAM literal in summary module)
  const ewramCounts = new Map<number, number>();
  for (let i = modStart & ~3; i < modEnd; i += 4) {
    const w = readU32(bytes, i);
    if (w >= 0x0203c000 && w <= 0x0203e000 && (w & 3) === 0) {
      ewramCounts.set(w, (ewramCounts.get(w) ?? 0) + 1);
    }
  }
  const sMonSummaryScreenPtr =
    [...ewramCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;

  // Scan pokemon_summary_screen.o for Task_HandleInput, gMain, gTasks, gPaletteFade, and BL frequencies
  let summaryHandleInput = 0;
  let gMain = 0;
  let gTasks = 0;
  let gPaletteFade = 0;
  const blFreq = new Map<number, number>();

  for (let p = modStart; p < modEnd; p += 2) {
    if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
    let hasJoyNew = false;
    let hasMainPtr = 0;
    let hasTasksPtr = 0;
    let hasPalFade = 0;
    let keyTests = 0;
    let fnBls = 0;

    for (let q = p + 2; q < Math.min(modEnd, p + 0x220); q += 2) {
      const w = readU16(bytes, q);
      if (q > p + 8 && (w & 0xff00) === 0xb500) break;

      if ((w & 0xf800) === 0x4800) {
        const litOff = ((q + 4) & ~3) + ((w & 0xff) << 2);
        const lit = readU32(bytes, litOff);
        if (lit >= 0x03002000 && lit <= 0x03007000) {
          for (let k = 2; k <= 10; k += 2) {
            if ((readU16(bytes, q + k) & 0xffc0) === 0x8dc0) {
              hasJoyNew = true;
              hasMainPtr = lit;
            }
          }
          if (lit >= 0x03005000 && lit <= 0x03006800 && !hasTasksPtr) {
            for (let k = -10; k <= 10; k += 2) {
              if ((readU16(bytes, q + k) & 0xffc0) === 0x00c0) {
                hasTasksPtr = lit;
              }
            }
          }
        }
        if (lit >= 0x02037800 && lit <= 0x02039000) {
          hasPalFade = lit;
        }
      }

      if ((w & 0xf800) === 0x2000) {
        const imm = w & 0xff;
        if (imm === 0x40 || imm === 0x80 || imm === 0x10 || imm === 0x20) keyTests++;
      }

      const bl = decodeBlTarget(bytes, q);
      if (bl) {
        fnBls++;
        blFreq.set(bl, (blFreq.get(bl) ?? 0) + 1);
        q += 2;
      }
    }

    const fnAddr = (0x08000000 + p) >>> 0;
    if (hasJoyNew && keyTests >= 2 && fnBls >= 2 && !summaryHandleInput) {
      summaryHandleInput = fnAddr;
      if (hasMainPtr) gMain = hasMainPtr;
      if (hasTasksPtr) gTasks = hasTasksPtr;
      if (hasPalFade) gPaletteFade = hasPalFade;
    }
    if (hasPalFade && !gPaletteFade) gPaletteFade = hasPalFade;
    if (hasTasksPtr && !gTasks) gTasks = hasTasksPtr;
  }

  // Ensure gTasks points to base of gTasks[] (if +8 offset like 0x03005E08 was picked, snap to 0x03005E00)
  if ((gTasks & 0x0f) === 0x08) {
    gTasks = (gTasks - 8) >>> 0;
  }

  // Exact Prompt hook site (Task_HandleInput + 0x20), Button A hook site, PlaySE, and exit epilogue
  let promptHookAddr = 0;
  let inputGateHookAddr = 0;
  let buttonAHookAddr = 0;
  let taskHandleInputExitAddr = 0;
  let playSE = 0;
  let summaryChangeMon = 0;

  if (summaryHandleInput >= 0x08000000) {
    const tOff = summaryHandleInput - 0x08000000;
    // Locate 4-byte aligned `ldr r5, =gMain; ldrh r1, [r5, #0x2E]; mov r0, #0x40; and r0, r1; cmp r0, #0`
    for (let cur = tOff + 0x10; cur < Math.min(bytes.length - 0x20, tOff + 0x50); cur += 2) {
      if (
        ((cur - 2) & 3) === 0 &&
        (readU16(bytes, cur - 2) & 0xff00) === 0x4d00 &&
        readU16(bytes, cur) === 0x8de9 &&
        readU16(bytes, cur + 2) === 0x2040 &&
        readU16(bytes, cur + 4) === 0x4008 &&
        readU16(bytes, cur + 6) === 0x2800
      ) {
        promptHookAddr = (0x08000000 + cur - 2) >>> 0;
        break;
      }
    }

    if (promptHookAddr >= 0x08000000) {
      const gateOff = promptHookAddr - 0x08000000 - 0x16;
      const ldrOff = gateOff + 8;
      const ldr = readU16(bytes, ldrOff);
      const literalOff = ((ldrOff + 4) & ~3) + ((ldr & 0xff) << 2);
      if (
        (gateOff & 3) === 2 &&
        readU16(bytes, gateOff) === 0x0600 &&
        readU16(bytes, gateOff + 2) === 0x0e00 &&
        readU16(bytes, gateOff + 4) === 0x2801 &&
        (readU16(bytes, gateOff + 6) & 0xff00) === 0xd000 &&
        (ldr & 0xff00) === 0x4800 &&
        readU16(bytes, gateOff + 10) === 0x79c1 &&
        literalOff + 4 <= bytes.length &&
        readU32(bytes, literalOff) === gPaletteFade
      ) {
        inputGateHookAddr = (0x08000000 + gateOff) >>> 0;
      }
    }

    for (let cur = tOff + 0x60; cur < Math.min(bytes.length - 0x50, tOff + 0x100); cur += 2) {
      // mov r0, #1 (2001); and r0, r1 (4008); cmp r0, #0 (2800); beq (D0xx)
      if (
        readU16(bytes, cur) === 0x2001 &&
        readU16(bytes, cur + 2) === 0x4008 &&
        readU16(bytes, cur + 4) === 0x2800 &&
        (readU16(bytes, cur + 6) & 0xff00) === 0xd000
      ) {
        const hookOff = cur + 8;
        // Verify hook+10 is cmp r0, #1 (2801) and hook+12 is beq Exit (D0xx)
        const cmp1 = readU16(bytes, hookOff + 10);
        const beqExit = readU16(bytes, hookOff + 12);
        if ((hookOff & 3) === 0 && cmp1 === 0x2801 && (beqExit & 0xff00) === 0xd000) {
          buttonAHookAddr = (0x08000000 + hookOff) >>> 0;
          let imm8 = beqExit & 0xff;
          if (imm8 & 0x80) imm8 -= 0x100;
          taskHandleInputExitAddr = (0x08000000 + hookOff + 12 + 4 + imm8 * 2) >>> 0;

          // Extract PlaySE from `mov r0, #5 (2005); bl PlaySE` just below hook+14
          for (let k = hookOff + 14; k < hookOff + 0x40; k += 2) {
            if (readU16(bytes, k) === 0x2005) {
              const bl = decodeBlTarget(bytes, k + 2);
              if (bl && bl >= 0x08090000 && bl <= 0x080c0000) {
                playSE = bl;
                break;
              }
            }
          }
          break;
        }
      }
    }
  }

  // ChangeSummaryPokemon(u8 taskId, s8 delta) — verified on BPES (0x081C0224) & BPEE (0x081C0604).
  // Must run AFTER promptHookAddr is resolved. In vanilla Task_HandleInput, right at promptHookAddr:
  //   +0x04 mov r0,#0x40; +0x06 and r0,r1; +0x08 cmp r0,#0; +0x0A beq down
  //   +0x0C mov r1,#1; +0x0E neg r1,r1; +0x10 add r0,r4,#0; +0x12 bl ChangeSummaryPokemon (delta -1)
  //   +0x20 add r0,r2,#0  (r2=0x80); +0x22 and r0,r1; +0x24 cmp r0,#0; +0x26 beq exit
  //   +0x28 add r0,r4,#0; +0x2A mov r1,#1; +0x2C bl ChangeSummaryPokemon (delta +1)
  // Target prologue is `push {r4-r7, lr}` (0xB5F0). Requiring both BLs to agree avoids
  // picking ChangePage (0x081C06AC / 0x081C0A8C), which shares a similar register setup.
  if (promptHookAddr >= 0x08000000) {
    const pOff = promptHookAddr - 0x08000000;
    const upBl = decodeBlTarget(bytes, pOff + 0x12);
    const downBl = decodeBlTarget(bytes, pOff + 0x2c);
    if (
      upBl && upBl === downBl &&
      upBl >= 0x081c0000 && upBl < 0x081e0000 &&
      readU16(bytes, pOff + 0x04) === 0x2040 &&
      readU16(bytes, pOff + 0x10) === 0x1c20 &&
      readU16(bytes, pOff + 0x28) === 0x1c20 &&
      readU16(bytes, upBl - 0x08000000) === 0xb5f0
    ) {
      summaryChangeMon = upBl;
    }
  }

  const sortedCalls = [...blFreq.entries()].sort((a, b) => b[1] - a[1]);

  // ConvertIntToDecimalStringN (called heavily in 0x08007800..0x0800A800)
  const convertIntToDecimalString =
    sortedCalls.find(([a]) => a >= 0x08007800 && a <= 0x0800a800)?.[0] ?? 0;

  // PrintTextOnWindow (#1 summary call) -> single BL inside is AddTextPrinterParameterized4!
  let addTextPrinter4 = 0;
  const printTextOnWindow =
    sortedCalls.find(([a]) => a >= 0x081b8000 && a <= 0x081d0000)?.[0] ?? 0;
  if (printTextOnWindow >= 0x08000000) {
    const pOff = printTextOnWindow - 0x08000000;
    for (let q = pOff; q < Math.min(bytes.length - 4, pOff + 0x50); q += 2) {
      const bl = decodeBlTarget(bytes, q);
      if (bl && bl >= 0x08180000 && bl <= 0x081b0000) {
        addTextPrinter4 = bl;
        break;
      }
    }
  }

  // ScheduleBgCopyTilemapToVram (exact signature in menu.o: lsl r0,#24; lsr r0,#24; ldr r1,=ewram; add r0,r0,r1; mov r1,#1; strb r1,[r0]; bx lr)
  let scheduleBgCopyTilemapToVram = 0;
  for (const [addr] of sortedCalls) {
    if (addr < 0x08180000 || addr > 0x081b0000) continue;
    const o = addr - 0x08000000;
    if (
      readU16(bytes, o) === 0x0600 &&
      readU16(bytes, o + 2) === 0x0e00 &&
      (readU16(bytes, o + 4) & 0xff00) === 0x4900 &&
      readU16(bytes, o + 6) === 0x1840 &&
      readU16(bytes, o + 8) === 0x2101 &&
      readU16(bytes, o + 10) === 0x7001 &&
      readU16(bytes, o + 12) === 0x4770
    ) {
      scheduleBgCopyTilemapToVram = addr;
      break;
    }
  }

  // Scan window.o (0x08003200..0x08004000) for exact Window API + gWindows
  let gWindows = 0;
  let addWindow = 0;
  let removeWindow = 0;
  let copyWindowToVram = 0;
  let putWindowTilemap = 0;
  let clearWindowTilemap = 0;
  let fillWindowPixelRect = 0;
  let fillWindowPixelBuffer = 0;

  // Resolve ClearWindowTilemap & PutWindowTilemap & FillWindowPixelBuffer from top summary calls (0x08003200..0x08003F00)
  for (let p = 0x003200; p < 0x003e00; p += 2) {
    if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
    const fnAddr = (0x08000000 + p) >>> 0;
    const w0 = readU16(bytes, p);
    const w1 = readU16(bytes, p + 2);

    // Check if function references gWindows (0x02020004 or nearby 0x0202000x)
    let refsGWindows = 0;
    let hasLdmia = false;
    let hasMul = false;
    for (let q = p; q < p + 0x50 && q + 2 < bytes.length; q += 2) {
      const w = readU16(bytes, q);
      if (q > p + 6 && (w & 0xff00) === 0xb500) break;
      if ((w & 0xf800) === 0x4800) {
        const lo = ((q + 4) & ~3) + ((w & 0xff) << 2);
        const lit = readU32(bytes, lo);
        if (lit >= 0x02020000 && lit <= 0x02020040) refsGWindows = lit;
      }
      if ((w & 0xf800) === 0xc800) hasLdmia = true;
      if ((w & 0xffc0) === 0x4340) hasMul = true;
    }
    if (refsGWindows && !gWindows) gWindows = refsGWindows;

    // AddWindow: push {r4-r7, lr}; ... scans 0..31 (0x20) slots with 0xFF bg check and calls Alloc
    if (!addWindow && w0 === 0xb5f0 && refsGWindows) {
      let hasCmpFF = false;
      for (let q = p; q < p + 0x70; q += 2) {
        if ((readU16(bytes, q) & 0xf8ff) === 0x28ff) {
          hasCmpFF = true;
          break;
        }
      }
      if (hasCmpFF) addWindow = fnAddr;
    }

    // RemoveWindow: push {r4-r7, lr} (or r4-r6/r4-r5); lsl r0, r0, #24 (0x0600); lsr r?, r0, #24; refs gWindows
    // Note: rejects AddWindow8Bit (0x080034D8, which has w1 = add r5, r0, #0) by requiring w1 === 0x0600!
    if (
      !removeWindow &&
      addWindow &&
      fnAddr > addWindow &&
      refsGWindows &&
      (w0 === 0xb5f0 || w0 === 0xb570 || w0 === 0xb530) &&
      w1 === 0x0600 &&
      (readU16(bytes, p + 4) & 0xffc0) === 0x0e00
    ) {
      removeWindow = fnAddr;
    }

    // CopyWindowToVram: after RemoveWindow, switches on mode (1..3) with cmp r?, #1/#2/#3
    if (!copyWindowToVram && removeWindow && fnAddr > removeWindow && refsGWindows) {
      let hasCmp2 = false;
      let hasCmp3 = false;
      for (let q = p; q < p + 0x60; q += 2) {
        const w = readU16(bytes, q);
        if ((w & 0xf8ff) === 0x2802) hasCmp2 = true;
        if ((w & 0xf8ff) === 0x2803) hasCmp3 = true;
      }
      if (hasCmp2 && hasCmp3) copyWindowToVram = fnAddr;
    }

    // PutWindowTilemap (sub sp, #0x1C -> 0xB087) & ClearWindowTilemap (sub sp, #0x18 -> 0xB086):
    // Both have push {r4, lr}; sub sp, #imm; lsl r0, r0, #24; refs gWindows; ldmia r1!, {r2-r4}
    if (
      copyWindowToVram &&
      fnAddr > copyWindowToVram &&
      w0 === 0xb510 &&
      (w1 === 0xb087 || w1 === 0xb086) &&
      readU16(bytes, p + 4) === 0x0600 &&
      refsGWindows &&
      hasLdmia
    ) {
      if (!putWindowTilemap) putWindowTilemap = fnAddr;
      else if (!clearWindowTilemap) clearWindowTilemap = fnAddr;
    }

    // FillWindowPixelRect: push {r4-r6, lr}; mov r6, r9; mov r5, r8; push {r5-r6}; sub sp, #0x10; mov r9, r3; ldr r3, [sp, #0x28]; ldr r4, [sp, #0x2C]
    if (
      !fillWindowPixelRect &&
      copyWindowToVram &&
      fnAddr > copyWindowToVram &&
      w0 === 0xb570 &&
      readU16(bytes, p + 8) === 0xb084 &&
      readU16(bytes, p + 12) === 0x9b0a &&
      readU16(bytes, p + 14) === 0x9c0b
    ) {
      fillWindowPixelRect = fnAddr;
    }

    // FillWindowPixelBuffer: push {r4-r5, lr}; sub sp, #4; lsl r0, r0, #24; refs gWindows; mul r2, r0
    if (
      !fillWindowPixelBuffer &&
      copyWindowToVram &&
      fnAddr > copyWindowToVram &&
      w0 === 0xb530 &&
      w1 === 0xb081 &&
      readU16(bytes, p + 4) === 0x0600 &&
      refsGWindows &&
      hasMul
    ) {
      fillWindowPixelBuffer = fnAddr;
    }
  }

  // Dynamically locate LoadPalette(const void *src, u16 offset, u16 size) in palette.o:
  // Exact structural signature: push {..., lr} (no sub sp), ends within 0x60 bytes,
  // makes 2 identical BL calls (CpuSet) OR 2 swi #0x0B, and references 2 EWRAM palette buffers 0x400 bytes apart!
  let loadPalette = 0;
  const isLoadPaletteFn = (pOff: number): boolean => {
    if (pOff < 0 || pOff + 0x84 > bytes.length) return false;
    const p0 = readU16(bytes, pOff);
    const p1 = readU16(bytes, pOff + 2);
    if ((p0 & 0xff00) !== 0xb500) return false;
    if ((p1 & 0xff80) === 0xb080) return false; // reject FillPalette (sub sp)
    const bls: number[] = [];
    let swiCount = 0;
    const ewramLits: number[] = [];
    let ended = false;
    for (let cur = pOff + 2; cur < pOff + 0x80; cur += 2) {
      const w = readU16(bytes, cur);
      if ((w & 0xf800) === 0x4800) {
        const po = ((cur + 4) & ~3) + ((w & 0xff) << 2);
        if (po + 4 <= bytes.length) {
          const val = readU32(bytes, po);
          if (val >= 0x02000000 && val < 0x0203fc00 && !ewramLits.includes(val)) {
            ewramLits.push(val);
          }
        }
      }
      if (w === 0xdf0b) swiCount++;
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
    if (!ended) return false;
    const hasTwoCopies = (bls.length === 2 && bls[0] === bls[1]) || swiCount === 2;
    if (!hasTwoCopies) return false;
    for (let i = 0; i < ewramLits.length; i++) {
      for (let j = i + 1; j < ewramLits.length; j++) {
        if (Math.abs(ewramLits[j] - ewramLits[i]) === 0x400) return true;
      }
    }
    return false;
  };

  // Scan palette.o region (0x098000..0x0A8000 in pokeemerald, fallback wider 0x060000..0x0D0000)
  const scanLoadPalRange = (start: number, end: number) => {
    const lim = Math.min(bytes.length - 0x68, end);
    for (let p = start; p < lim; p += 2) {
      if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
      if (isLoadPaletteFn(p)) return (0x08000000 + p) >>> 0;
    }
    return 0;
  };
  loadPalette = scanLoadPalRange(0x09e000, 0x0a5000) || scanLoadPalRange(0x060000, 0x0d0000);

  // Bonus modules: Reusable Repels & Auto-RTC Bedroom Wall Clock
  const repelSymbols = scanRepelEngineSymbols(bytes, 'pokeruby');
  const wallClockSymbols = scanWallClockSymbols(bytes, 'pokeemerald');

  const requiredMap: Array<[string, number]> = [
    ['gBaseStats', tables.gBaseStats],
    ['gNatureStatTable', tables.gNatureStatTable],
    ['gNatureNamePointers', tables.gNatureNamePointers],
    ['gTypeNames', tables.gTypeNames],
    ['sMonSummaryScreenPtr', sMonSummaryScreenPtr],
    ['gMain', gMain],
    ['gTasks', gTasks],
    ['gPaletteFade', gPaletteFade],
    ['gWindows', gWindows],
    ['GetMonData', getMonData],
    ['ConvertIntToDecimalStringN', convertIntToDecimalString],
    ['PlaySE', playSE],
    ['LoadPalette', loadPalette],
    ['AddWindow', addWindow],
    ['RemoveWindow', removeWindow],
    ['CopyWindowToVram', copyWindowToVram],
    ['PutWindowTilemap', putWindowTilemap],
    ['ClearWindowTilemap', clearWindowTilemap],
    ['FillWindowPixelRect', fillWindowPixelRect],
    ['FillWindowPixelBuffer', fillWindowPixelBuffer],
    ['ScheduleBgCopyTilemapToVram', scheduleBgCopyTilemapToVram],
    ['AddTextPrinterParameterized4', addTextPrinter4],
    ['Task_HandleInput', summaryHandleInput],
    ['InputGateHookAddr', inputGateHookAddr],
    ['PromptHookAddr', promptHookAddr],
    ['ButtonAHookAddr', buttonAHookAddr],
    ['Task_HandleInput_Exit', taskHandleInputExitAddr],
  ];

  const missingPatchSymbols = requiredMap.filter(([, addr]) => !addr).map(([name]) => name);
  const patcherCalibrated = missingPatchSymbols.length === 0;

  const symbols: EmeraldNativeSymbols = {
    gBaseStats: tables.gBaseStats,
    gNatureStatTable: tables.gNatureStatTable,
    gNatureNamePointers: tables.gNatureNamePointers,
    gTypeNames: tables.gTypeNames,
    sMonSummaryScreenPtr,
    gMain,
    gTasks,
    gPaletteFade,
    gWindows,
    getMonData,
    convertIntToDecimalString,
    playSE,
    loadPalette,
    addWindow,
    removeWindow,
    copyWindowToVram,
    putWindowTilemap,
    clearWindowTilemap,
    fillWindowPixelRect,
    fillWindowPixelBuffer,
    scheduleBgCopyTilemapToVram,
    addTextPrinter4,
    summaryHandleInput,
    inputGateHookAddr,
    promptHookAddr,
    buttonAHookAddr,
    taskHandleInputExitAddr,
    summaryChangeMon,
    patcherCalibrated,
    missingPatchSymbols,
  };

  const lines = [
    '=== EMERALD CALIBRATED ROM ANALYSIS (pokeemerald) ===',
    `ROM: ${header.gameCode} | Target: ${target} | Rev: ${header.version} | CRC32: ${header.crc32}`,
    `Status: ${patcherCalibrated ? 'PATCHER READY (27/27 verified)' : `INCOMPLETE (missing: ${missingPatchSymbols.join(', ')})`}`,
    `Tables: gBaseStats=${formatHex(tables.gBaseStats)} gNatureStatTable=${formatHex(tables.gNatureStatTable)} gNatureNamePointers=${formatHex(tables.gNatureNamePointers)} gTypeNames=${formatHex(tables.gTypeNames)}`,
    `CoreRAM: sMonSummaryScreenPtr=${formatHex(sMonSummaryScreenPtr)} gMain=${formatHex(gMain)} gTasks=${formatHex(gTasks)} gPaletteFade=${formatHex(gPaletteFade)} gWindows=${formatHex(gWindows)}`,
    `CoreFuncs: GetMonData=${formatHex(getMonData)} ConvInt=${formatHex(convertIntToDecimalString)} PlaySE=${formatHex(playSE)} LoadPalette=${formatHex(loadPalette)} AddTextPrinter4=${formatHex(addTextPrinter4)}`,
    `WindowAPI: AddWin=${formatHex(addWindow)} RemWin=${formatHex(removeWindow)} CopyToVram=${formatHex(copyWindowToVram)} PutTilemap=${formatHex(putWindowTilemap)} ClearTilemap=${formatHex(clearWindowTilemap)} FillRect=${formatHex(fillWindowPixelRect)} FillBuf=${formatHex(fillWindowPixelBuffer)} SchedBg=${formatHex(scheduleBgCopyTilemapToVram)}`,
    `SummaryHook: TaskInput=${formatHex(summaryHandleInput)} InputGate=${formatHex(inputGateHookAddr)} PromptHook=${formatHex(promptHookAddr)} ButtonAHook=${formatHex(buttonAHookAddr)} Exit=${formatHex(taskHandleInputExitAddr)} ChangeMon=${formatHex(summaryChangeMon)}`,
    `RepelEngine: ${repelSymbols.ready ? `READY (Update=${formatHex(repelSymbols.updateRepelCounterAddr)} VarGet=${formatHex(repelSymbols.varGetAddr)} VarSet=${formatHex(repelSymbols.varSetAddr)} Setup=${formatHex(repelSymbols.scriptContextSetupAddr)} Vanilla=${formatHex(repelSymbols.vanillaRepelScriptAddr)})` : `NOT READY (${repelSymbols.diagnosticNote})`}`,
    `WallClockRtc: ${wallClockSymbols.ready ? `READY (${wallClockSymbols.diagnosticNote})` : `NOT READY (${wallClockSymbols.diagnosticNote})`}`,
    `FreeSpace: ${freeSpaceBlocks.slice(0, 4).map((b) => `${formatHex(b.gbaAddress)}(${Math.round(b.sizeBytes / 1024)}KB)`).join(', ')}`,
  ];
  lines.push(...buildTrainerCardForensics(bytes, [convertIntToDecimalString], [addTextPrinter4]));

  return {
    target,
    header,
    romBytes: bytes,
    freeSpaceBlocks,
    symbols,
    repelSymbols,
    wallClockSymbols,
    diagnosticSummary: lines.join('\n'),
  };
}

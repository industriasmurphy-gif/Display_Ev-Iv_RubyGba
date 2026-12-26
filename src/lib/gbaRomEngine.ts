/**
 * GBA ROM Binary Parser, Signature Scanner, Free Space Locator & IPS Patch Builder
 * Specialized for Pokémon Ruby English (AXVE) and Spanish (AXVS)
 */

import { disassembleThumb } from './thumbDisassembler';
import { RepelEngineSymbols, scanRepelEngineSymbols } from './reusableRepelEngine';
import { scanWallClockDissection, WallClockSymbols } from './wallClockEngine';
import { buildTrainerCardForensics } from './trainerCardForensics';

export type GameEditionId = 'RUBY' | 'SAPPHIRE';
export type RubyTargetId = 'AXVE' | 'AXVS' | 'AXPE' | 'AXPS';

export interface RomHeaderInfo {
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
  detectedTarget: RubyTargetId | 'OTHER';
  isRuby: boolean;
  isSapphire: boolean;
}

export type SymbolConfidence = 'verified' | 'heuristic' | 'reference' | 'manual';

export interface DiscoveredSymbol {
  id: string;
  name: string;
  category: 'data' | 'core' | 'summary' | 'ram';
  description: string;
  address: number; // Full GBA address (0x08XXXXXX or 0x02/0x03XXXXXX)
  confidence: SymbolConfidence;
  signatureNote: string;
  isThumbCode: boolean;
}

export interface FreeSpaceBlock {
  fileOffset: number;
  gbaAddress: number;
  sizeBytes: number;
  fillByte: number;
}

export interface StatClusterCandidate {
  prologueAddr: number;
  rangeStart: number;
  rangeEnd: number;
  getMonDataAddr: number;
  statCount: number;
  hasHpAndMaxHp: boolean;
  hasExpNearby: boolean;
  inSummaryRegion: boolean;
  score: number;
  innerBlTargets: number[];
}

export interface NativeWindowSymbols {
  ready: boolean;
  missing: string[];
  gBaseStats: number;
  gNatureStatTable: number;
  gNatureNamePointers: number;
  gTypeNames: number;
  getMonData: number;
  convertIntToDecimalString: number;
  gStringVar1: number;
  gMain: number;
  gTasks: number;
  gPaletteFade: number;
  gPlttBufferUnfaded: number;
  gPlttBufferFaded: number;
  eSummaryScreenData: number;
  summaryHandleInput: number;
  summaryPrintSkills: number;
  summaryEnterSkills: number;
  summaryPrintSkillsLabels: number;
  summaryRedrawSkills: number;
  summaryClearSkills: number;
  summaryGetCurrentMon: number;
  summaryPrintColoredText: number;
  menuPrintText: number;
  menuEraseWindowRect: number;
  menuBlankWindowRect: number;
  playSE: number;
  summaryChangeMon: number;
}

export interface RomAnalysisResult {
  mode: 'live-rom' | 'reference';
  target: RubyTargetId;
  header: RomHeaderInfo;
  symbols: DiscoveredSymbol[];
  freeSpaceBlocks: FreeSpaceBlock[];
  selectedFreeSpace: number; // GBA address 0x08XXXXXX
  skillsRangeStart: number; // Exact lower bound for lr check during Summary Skills
  skillsRangeEnd: number; // Exact upper bound for lr check during Summary Skills
  statCandidates: StatClusterCandidate[];
  nativeSymbols: NativeWindowSymbols;
  repelSymbols?: RepelEngineSymbols;
  wallClockSymbols?: WallClockSymbols;
  diagnosticSummary: string;
  rawRom: Uint8Array | null;
}

// Known No-Intro clean ROM CRC32 signatures
const KNOWN_DUMPS: Record<string, { name: string; target: RubyTargetId }> = {
  F0815EE7: { name: 'Pokémon Ruby (USA) v1.0 [AXVE Rev 0]', target: 'AXVE' },
  '61641576': { name: 'Pokémon Ruby (USA) v1.1 [AXVE Rev 1]', target: 'AXVE' },
  AEAC73E6: { name: 'Pokémon Ruby (USA) v1.2 [AXVE Rev 2]', target: 'AXVE' },
  '26397592': { name: 'Pokémon Edición Rubí (Spain) v1.0 [AXVS Rev 0]', target: 'AXVS' },
  '610B9B39': { name: 'Pokémon Edición Rubí (Spain) v1.1 [AXVS Rev 1]', target: 'AXVS' },
};

// Precomputed CRC32 table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function computeCrc32(bytes: Uint8Array): string {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

export function formatHex(addr: number, digits = 8): string {
  return `0x${(addr >>> 0).toString(16).toUpperCase().padStart(digits, '0')}`;
}

export function parseRomHeader(bytes: Uint8Array, fileName: string): RomHeaderInfo {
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
  const known = KNOWN_DUMPS[crc32];

  let detectedTarget: RubyTargetId | 'OTHER' = 'OTHER';
  if (gameCode === 'AXVE') detectedTarget = 'AXVE';
  else if (gameCode === 'AXVS') detectedTarget = 'AXVS';
  else if (gameCode === 'AXPE') detectedTarget = 'AXPE';
  else if (gameCode === 'AXPS') detectedTarget = 'AXPS';
  else if (known) detectedTarget = known.target;

  return {
    fileName,
    fileSize: bytes.length,
    title: title || 'UNKNOWN',
    gameCode: gameCode || '????',
    makerCode: makerCode || '00',
    version,
    checksumByte,
    checksumValid,
    crc32,
    matchedDumpName: known?.name ?? null,
    detectedTarget,
    isRuby: detectedTarget === 'AXVE' || detectedTarget === 'AXVS',
    isSapphire: detectedTarget === 'AXPE' || detectedTarget === 'AXPS',
  };
}

/**
 * Search for exact byte pattern with optional null wildcards
 */
function findBytePattern(
  rom: Uint8Array,
  pattern: (number | null)[],
  start = 0,
  end = rom.length,
  step = 1
): number {
  const limit = Math.min(end, rom.length) - pattern.length;
  for (let i = start; i <= limit; i += step) {
    let match = true;
    for (let j = 0; j < pattern.length; j++) {
      const p = pattern[j];
      if (p !== null && rom[i + j] !== p) {
        match = false;
        break;
      }
    }
    if (match) return i;
  }
  return -1;
}

/**
 * Decode a 32-bit Thumb BL instruction at fileOffset to get target GBA address
 */
function decodeBlTarget(rom: Uint8Array, fileOffset: number): number | null {
  if (fileOffset < 0 || fileOffset + 4 > rom.length) return null;
  const hw1 = rom[fileOffset] | (rom[fileOffset + 1] << 8);
  const hw2 = rom[fileOffset + 2] | (rom[fileOffset + 3] << 8);
  if ((hw1 & 0xf800) !== 0xf000 || (hw2 & 0xf800) !== 0xf800) return null;
  const hi = (((hw1 & 0x7ff) << 21) >> 21) << 12;
  const lo = (hw2 & 0x7ff) << 1;
  return (0x08000000 + fileOffset + 4 + hi + lo) >>> 0;
}

/**
 * Scan backwards from an offset to find the nearest Thumb function prologue (`push {..., lr}`)
 */
function findNearestPrologue(rom: Uint8Array, offset: number, maxBack = 0x180): number {
  const start = Math.max(0, (offset & ~1) - maxBack);
  for (let p = offset & ~1; p >= start; p -= 2) {
    const hw = rom[p] | (rom[p + 1] << 8);
    // Thumb PUSH {..., lr} is 0xB5xx
    if ((hw & 0xff00) === 0xb500) {
      return p;
    }
  }
  return offset & ~1;
}

/**
 * Scan for contiguous 0xFF free space blocks (4-byte / 16-byte aligned)
 */
export function scanFreeSpace(
  rom: Uint8Array,
  minSize = 0x4000,
  startOffset = 0x710000
): FreeSpaceBlock[] {
  const blocks: FreeSpaceBlock[] = [];
  const start = Math.min(startOffset, rom.length);
  let i = start;

  while (i < rom.length) {
    if (rom[i] === 0xff) {
      const alignedStart = (i + 15) & ~15;
      let j = i;
      while (j < rom.length && rom[j] === 0xff) j++;
      const usableSize = j - alignedStart;
      if (usableSize >= minSize) {
        blocks.push({
          fileOffset: alignedStart,
          gbaAddress: (0x08000000 + alignedStart) >>> 0,
          sizeBytes: usableSize,
          fillByte: 0xff,
        });
      }
      i = j;
    } else {
      i++;
    }
  }

  return blocks.sort((a, b) => b.sizeBytes - a.sizeBytes).slice(0, 8);
}

/**
 * Reference symbol sets (pokeruby AXVE Rev 0 & AXVS Rev 0 structural map)
 * Clearly labeled as 'reference' until verified against an uploaded .gba binary.
 */
export function getReferenceSymbols(target: RubyTargetId): DiscoveredSymbol[] {
  const isES = target === 'AXVS' || target === 'AXPS';
  return [
    {
      id: 'gBaseStats',
      name: 'gBaseStats',
      category: 'data',
      description: 'Tabla de estadísticas base de especies (28 bytes/especie: HP, Atk, Def, Spe, SpA, SpD)',
      address: isES ? 0x081fec34 : 0x081fec18,
      confidence: 'reference',
      signatureNote: 'Firma determinista: Bulbasaur (2D 31 31 2D 41 41) + stride 0x1C a Ivysaur/Venusaur',
      isThumbCode: false,
    },
    {
      id: 'gNatureStatTable',
      name: 'gNatureStatTable',
      category: 'data',
      description: 'Matriz 25×5 (s8) de modificadores de Naturaleza (+1 rojo, -1 azul, 0 neutro)',
      address: isES ? 0x08207f64 : 0x08207f48,
      confidence: 'reference',
      signatureNote: 'Firma determinista: 00 00 00 00 00 01 FF 00 00 00 01 00 FF 00 00',
      isThumbCode: false,
    },
    {
      id: 'GetMonData',
      name: 'GetMonData',
      category: 'core',
      description: 'Desencripta y extrae campos MON_DATA_HP_EV (26..31), MON_DATA_HP_IV (39..44), MON_DATA_IS_EGG (45)',
      address: isES ? 0x0803ceb4 : 0x0803ce8c,
      confidence: 'reference',
      signatureNote: 'Localizada en código vía BL desde PrintSkillsPage tras mov r1, #0x39..#0x3F',
      isThumbCode: true,
    },
    {
      id: 'ConvertIntToDecimalStringN',
      name: 'ConvertIntToDecimalStringN',
      category: 'core',
      description: 'Formatea enteros (0–255 / 0–31 / 0–510) a codificación de texto Gen 3 (0xA1="0", 0xFF=EOS)',
      address: isES ? 0x08008e7c : 0x08008e78,
      confidence: 'reference',
      signatureNote: 'Bucle de potencias de 10 con conversión +0xA1 y terminador 0xFF',
      isThumbCode: true,
    },
    {
      id: 'SummaryScreen_PrintSkillsPage',
      name: 'SummaryScreen_PrintSkillsPage',
      category: 'summary',
      description: 'Rutina de renderizado de la página Habilidades/Stats del menú de resumen (punto de hook principal)',
      address: isES ? 0x080a16b0 : 0x080a15e8,
      confidence: 'reference',
      signatureNote: 'Secuencia consecutiva mov r1, #0x39..0x3F + bl GetMonData en bloque 0x0809E000–0x080A4000',
      isThumbCode: true,
    },
    {
      id: 'SummaryScreen_HandleInput',
      name: 'SummaryScreen_HandleInput',
      category: 'summary',
      description: 'Manejador de entradas D-Pad Izq/Der y botones L/R/SELECT dentro del menú de resumen',
      address: isES ? 0x0809f680 : 0x0809f5c0,
      confidence: 'reference',
      signatureNote: 'Comprobación de gMain.newKeys (0x03001770+0x2E) con máscaras DPAD_LEFT/RIGHT/SELECT',
      isThumbCode: true,
    },
    {
      id: 'Text_InitWindow8002EB0',
      name: 'Text_InitWindow / Menu_PrintText',
      category: 'summary',
      description: 'Motor de texto de Ruby (Gen 3.0 text.c, distinto al window.c de FireRed/Emerald)',
      address: isES ? 0x08002eb0 : 0x08002eb0,
      confidence: 'reference',
      signatureNote: 'Diferencia clave frente a Acimut BPRE/BPEE: Ruby usa struct Window de text.c y VRAM directa',
      isThumbCode: true,
    },
    {
      id: 'gPlayerParty',
      name: 'gPlayerParty (IWRAM)',
      category: 'ram',
      description: 'Array de 6 struct Pokemon (100 bytes c/u) en IWRAM; accesible en equipo, PC y combate vía puntero de resumen',
      address: 0x03004360,
      confidence: 'verified',
      signatureNote: 'Dirección fija IWRAM en AXVE y AXVS (struct Pokemon[6] = 600 bytes)',
      isThumbCode: false,
    },
    {
      id: 'gStringVar4',
      name: 'gStringVar4 (EWRAM)',
      category: 'ram',
      description: 'Buffer temporal de texto (1000 bytes) para formateo de cadenas EV/IV y Poder Oculto',
      address: 0x02021fc0,
      confidence: 'verified',
      signatureNote: 'Dirección EWRAM estándar en Pokémon Ruby (AXVE / AXVS)',
      isThumbCode: false,
    },
    {
      id: 'sSummaryScreen',
      name: 'eSummaryScreenData (EWRAM)',
      category: 'ram',
      description: 'Estructura compartida del Resumen (página activa, índice mon, puntero *monList para Equipo/PC)',
      address: 0x02018000,
      confidence: 'verified',
      signatureNote: 'Bloque EWRAM compartido en gSharedMem (0x02000000 + offset) durante Summary Screen',
      isThumbCode: false,
    },
  ];
}

function createEmptyNativeSymbols(): NativeWindowSymbols {
  return {
    ready: false,
    missing: ['ROM no cargada'],
    gBaseStats: 0,
    gNatureStatTable: 0,
    gNatureNamePointers: 0,
    gTypeNames: 0,
    getMonData: 0,
    convertIntToDecimalString: 0,
    gStringVar1: 0,
    gMain: 0,
    gTasks: 0,
    gPaletteFade: 0,
    gPlttBufferUnfaded: 0,
    gPlttBufferFaded: 0,
    eSummaryScreenData: 0,
    summaryHandleInput: 0,
    summaryPrintSkills: 0,
    summaryEnterSkills: 0,
    summaryPrintSkillsLabels: 0,
    summaryRedrawSkills: 0,
    summaryClearSkills: 0,
    summaryGetCurrentMon: 0,
    summaryPrintColoredText: 0,
    menuPrintText: 0,
    menuEraseWindowRect: 0,
    menuBlankWindowRect: 0,
    playSE: 0,
    summaryChangeMon: 0,
  };
}

export function createReferenceAnalysis(target: RubyTargetId): RomAnalysisResult {
  const isES = target === 'AXVS' || target === 'AXPS';
  const isSapphire = target === 'AXPE' || target === 'AXPS';
  return {
    mode: 'reference',
    target,
    header: {
      fileName: `Perfil referencia ${target} (sin ROM cargada)`,
      fileSize: 16 * 1024 * 1024,
      title: isSapphire ? 'POKEMON SAPP' : 'POKEMON RUBY',
      gameCode: target,
      makerCode: '01',
      version: 0,
      checksumByte: isES ? 0x0f : 0x21,
      checksumValid: true,
      crc32: isSapphire ? '00000000' : isES ? '26397592' : 'F0815EE7',
      matchedDumpName: isSapphire
        ? isES
          ? 'Perfil base Pokémon Edición Zafiro (ES) [AXPS]'
          : 'Perfil base Pokémon Sapphire (EN) [AXPE]'
        : isES
          ? 'Perfil base Pokémon Edición Rubí (ES) [AXVS]'
          : 'Perfil base Pokémon Ruby (EN) [AXVE]',
      detectedTarget: target,
      isRuby: !isSapphire,
      isSapphire,
    },
    symbols: getReferenceSymbols(target),
    freeSpaceBlocks: [
      { fileOffset: 0x720000, gbaAddress: 0x08720000, sizeBytes: 0x0e0000, fillByte: 0xff },
      { fileOffset: 0x800000, gbaAddress: 0x08800000, sizeBytes: 0x200000, fillByte: 0xff },
      { fileOffset: 0xe3cf00, gbaAddress: 0x08e3cf00, sizeBytes: 0x1c3100, fillByte: 0xff },
    ],
    selectedFreeSpace: 0x08800000,
    skillsRangeStart: isES ? 0x080a16b0 : 0x080a15e8,
    skillsRangeEnd: isES ? 0x080a1bb0 : 0x080a1ae8,
    statCandidates: [],
    nativeSymbols: createEmptyNativeSymbols(),
    diagnosticSummary: '',
    rawRom: null,
  };
}

/**
 * Perform real reverse-engineering signature scans on an uploaded .gba ROM binary
 */
export function analyzeGbaRom(
  bytes: Uint8Array,
  fileName: string,
  expectedTarget?: RubyTargetId
): RomAnalysisResult {
  const header = parseRomHeader(bytes, fileName);
  const target: RubyTargetId =
    expectedTarget ??
    (header.detectedTarget !== 'OTHER' ? header.detectedTarget : 'AXVE');
  const isSpanishTarget = target === 'AXVS' || target === 'AXPS';
  const symbols = getReferenceSymbols(target).map((s) => ({ ...s }));

  // 1. Deterministic scan for gBaseStats (Bulbasaur -> Ivysaur -> Venusaur at stride 0x1C)
  // Bulbasaur stats: HP 45(2D), Atk 49(31), Def 49(31), Spe 45(2D), SpA 65(41), SpD 65(41), Types Grass(0C) Poison(03)
  const bulbaPattern = [0x2d, 0x31, 0x31, 0x2d, 0x41, 0x41, 0x0c, 0x03];
  const ivyPattern = [0x3c, 0x3e, 0x3f, 0x3c, 0x50, 0x50, 0x0c, 0x03];
  const venuPattern = [0x50, 0x52, 0x53, 0x50, 0x64, 0x64, 0x0c, 0x03];

  let searchPos = 0x100000;
  let foundBaseStats = -1;
  while (searchPos < bytes.length - 0x60) {
    const idx = findBytePattern(bytes, bulbaPattern, searchPos, bytes.length - 0x60, 4);
    if (idx === -1) break;
    const matchIvy = ivyPattern.every((v, k) => bytes[idx + 0x1c + k] === v);
    const matchVenu = venuPattern.every((v, k) => bytes[idx + 0x38 + k] === v);
    if (matchIvy && matchVenu) {
      foundBaseStats = idx - 0x1c; // Species 0 (SPECIES_NONE) starts 28 bytes before Bulbasaur
      break;
    }
    searchPos = idx + 4;
  }

  if (foundBaseStats >= 0) {
    const sym = symbols.find((s) => s.id === 'gBaseStats')!;
    sym.address = (0x08000000 + foundBaseStats) >>> 0;
    sym.confidence = 'verified';
    sym.signatureNote = `Verificado en binario: Bulbasaur/Ivysaur/Venusaur (stride 0x1C) en ${formatHex(sym.address)}`;
  }

  // 2. Deterministic scan for gNatureStatTable (25x5 signed int8 table)
  const naturePattern = [
    0x00, 0x00, 0x00, 0x00, 0x00, // Hardy
    0x01, 0xff, 0x00, 0x00, 0x00, // Lonely (+Atk -Def)
    0x01, 0x00, 0xff, 0x00, 0x00, // Brave (+Atk -Spe)
    0x01, 0x00, 0x00, 0xff, 0x00, // Adamant (+Atk -SpA)
    0x01, 0x00, 0x00, 0x00, 0xff, // Naughty (+Atk -SpD)
    0xff, 0x01, 0x00, 0x00, 0x00, // Bold (-Atk +Def)
  ];
  const natureIdx = findBytePattern(bytes, naturePattern, 0x100000, bytes.length, 1);
  if (natureIdx >= 0) {
    const sym = symbols.find((s) => s.id === 'gNatureStatTable')!;
    sym.address = (0x08000000 + natureIdx) >>> 0;
    sym.confidence = 'verified';
    sym.signatureNote = `Verificado en binario: tabla exacta 25×5 naturalezas en ${formatHex(sym.address)}`;
  }

  // 3. Full-ROM multi-candidate scanner for SummaryScreen_PrintSkillsPage & GetMonData
  // Collects ALL clusters where >= 5 of MON_DATA_HP..MON_DATA_SPDEF (0x39..0x3F) call the same BL,
  // then ranks them so pokemon_summary_screen.o (0x08094000..0x080B2000 + HP/MaxHP + EXP) wins
  // over earlier battle/level-up stat functions!
  let skillsMatch = -1;
  let skillsRangeStart = isSpanishTarget ? 0x080a16b0 : 0x080a15e8;
  let skillsRangeEnd = skillsRangeStart + 0x500;
  let discoveredGetMonData: number | null = null;
  let matchedStatCount = 0;
  const statCandidates: StatClusterCandidate[] = [];

  const scanStart = Math.min(0x030000, bytes.length);
  const scanEnd = Math.min(0x180000, bytes.length - 0x40);
  const statSet = new Set([0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f]);

  // Pass A: Direct `mov r1, #0x39..0x3F` -> `bl GetMonData` across entire code region
  for (let p = scanStart; p < scanEnd; p += 2) {
    const hw = bytes[p] | (bytes[p + 1] << 8);
    if (hw !== 0x213b && hw !== 0x2139) continue;

    let candidateBl: number | null = null;
    for (let k = 2; k <= 18; k += 2) {
      const t = decodeBlTarget(bytes, p + k);
      if (t && t >= 0x08020000 && t <= 0x08090000) {
        candidateBl = t;
        break;
      }
    }
    if (!candidateBl) continue;

    const winStart = Math.max(scanStart, p - 0x120);
    const winEnd = Math.min(scanEnd, p + 0x2a0);
    const seenStats = new Set<number>();
    const innerBlSet = new Set<number>();
    let minCall = Number.MAX_SAFE_INTEGER;
    let maxCall = 0;
    let hasExpNearby = false;

    for (let q = winStart; q < winEnd; q += 2) {
      const qhw = bytes[q] | (bytes[q + 1] << 8);
      const imm = qhw & 0xff;
      if (qhw === 0x2119) {
        // MON_DATA_EXP (25) — SummaryScreen Page 2 prints EXP right below stats
        hasExpNearby = true;
      }
      const anyBl = decodeBlTarget(bytes, q);
      if (anyBl && anyBl >= 0x08000000 && anyBl < 0x08200000) {
        innerBlSet.add(anyBl);
      }
      if ((qhw & 0xff00) === 0x2100 && statSet.has(imm)) {
        for (let k = 2; k <= 18; k += 2) {
          const t = decodeBlTarget(bytes, q + k);
          if (t === candidateBl) {
            seenStats.add(imm);
            if (q < minCall) minCall = q;
            if (q + k + 4 > maxCall) maxCall = q + k + 4;
            break;
          }
        }
      }
    }

    if (seenStats.size >= 5) {
      const prologueOff = findNearestPrologue(bytes, minCall, 0x1a0);
      const prologueAddr = (0x08000000 + prologueOff) >>> 0;
      const hasHpAndMaxHp = seenStats.has(0x39) && seenStats.has(0x3a);
      const inSummaryRegion = prologueAddr >= 0x08094000 && prologueAddr <= 0x080b4000;
      const score =
        seenStats.size * 15 +
        (inSummaryRegion ? 120 : 0) +
        (hasHpAndMaxHp ? 60 : 0) +
        (hasExpNearby ? 80 : 0);

      statCandidates.push({
        prologueAddr,
        rangeStart: (0x08000000 + Math.max(scanStart, prologueOff - 0x400)) >>> 0,
        rangeEnd: (0x08000000 + maxCall + 0x400) >>> 0,
        getMonDataAddr: candidateBl,
        statCount: seenStats.size,
        hasHpAndMaxHp,
        hasExpNearby,
        inSummaryRegion,
        score,
        innerBlTargets: Array.from(innerBlSet).slice(0, 12),
      });

      // Advance past this cluster so we don't duplicate the same function
      p = Math.max(p, maxCall);
    }
  }

  // Pass B (Fallback): Helper-wrapped stat printing
  if (statCandidates.length === 0) {
    for (let p = scanStart; p < scanEnd; p += 2) {
      const hw = bytes[p] | (bytes[p + 1] << 8);
      const imm = hw & 0xff;
      if ((hw & 0xf800) !== 0x2000 || (imm !== 0x3b && imm !== 0x39)) continue;

      let helperBl: number | null = null;
      for (let k = 2; k <= 24; k += 2) {
        const t = decodeBlTarget(bytes, p + k);
        if (t && t >= 0x08070000 && t <= 0x08180000) {
          helperBl = t;
          break;
        }
      }
      if (!helperBl) continue;

      const winStart = Math.max(scanStart, p - 0x120);
      const winEnd = Math.min(scanEnd, p + 0x2c0);
      const seenStats = new Set<number>();
      let maxCall = p;

      for (let q = winStart; q < winEnd; q += 2) {
        const qhw = bytes[q] | (bytes[q + 1] << 8);
        const qimm = qhw & 0xff;
        if ((qhw & 0xf800) === 0x2000 && statSet.has(qimm)) {
          for (let k = 2; k <= 24; k += 2) {
            if (decodeBlTarget(bytes, q + k) === helperBl) {
              seenStats.add(qimm);
              if (q + k + 4 > maxCall) maxCall = q + k + 4;
              break;
            }
          }
        }
      }

      if (seenStats.size >= 5) {
        const helperOff = helperBl - 0x08000000;
        for (let h = 0; h < 120 && helperOff + h + 4 <= bytes.length; h += 2) {
          const innerTarget = decodeBlTarget(bytes, helperOff + h);
          if (innerTarget && innerTarget >= 0x08020000 && innerTarget <= 0x08070000) {
            const inSummaryRegion = helperBl >= 0x08094000 && helperBl <= 0x080b4000;
            statCandidates.push({
              prologueAddr: helperBl,
              rangeStart: helperBl,
              rangeEnd: (helperBl + 0x100) >>> 0,
              getMonDataAddr: innerTarget,
              statCount: seenStats.size,
              hasHpAndMaxHp: seenStats.has(0x39) && seenStats.has(0x3a),
              hasExpNearby: false,
              inSummaryRegion,
              score: seenStats.size * 15 + (inSummaryRegion ? 120 : 0),
              innerBlTargets: [innerTarget],
            });
            break;
          }
        }
        p = Math.max(p, maxCall);
      }
    }
  }

  // Pick best-ranked candidate (SummaryScreen_PrintSkillsPage)
  statCandidates.sort((a, b) => b.score - a.score);
  const bestCandidate = statCandidates[0];

  // Helper: read little-endian u32
  const readU32 = (off: number): number =>
    (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;

  let printHpAddr: number | null = null;
  if (bestCandidate) {
    skillsMatch = bestCandidate.prologueAddr - 0x08000000;
    skillsRangeStart = bestCandidate.rangeStart;
    skillsRangeEnd = bestCandidate.rangeEnd;
    discoveredGetMonData = bestCandidate.getMonDataAddr;
    matchedStatCount = bestCandidate.statCount;

    // Also locate SummaryScreen_PrintHP called from SummaryScreen_PrintSkills (calls GetMonData with 0x39/0x3A)
    for (const blTarget of bestCandidate.innerBlTargets) {
      if (blTarget < 0x0809c000 || blTarget > 0x080a4000) continue;
      const off = blTarget - 0x08000000;
      let hasHp = false;
      let hasMaxHp = false;
      for (let k = 0; k < 0x100 && off + k + 2 < bytes.length; k += 2) {
        const hw = bytes[off + k] | (bytes[off + k + 1] << 8);
        if (hw === 0x2139) hasHp = true;
        if (hw === 0x213a) hasMaxHp = true;
      }
      if (hasHp && hasMaxHp) {
        printHpAddr = blTarget;
        skillsRangeEnd = Math.max(skillsRangeEnd, (blTarget + 0x120) >>> 0);
        break;
      }
    }

    const sym = symbols.find((s) => s.id === 'SummaryScreen_PrintSkillsPage')!;
    sym.address = bestCandidate.prologueAddr;
    sym.confidence = 'verified';
    sym.signatureNote = `Verificado (${matchedStatCount}/7 stats${
      bestCandidate.hasExpNearby ? ' + EXP' : ''
    }${printHpAddr ? ` + PrintHP ${formatHex(printHpAddr)}` : ''}, rango ${formatHex(skillsRangeStart)}–${formatHex(skillsRangeEnd)})`;
  }

  if (discoveredGetMonData) {
    const sym = symbols.find((s) => s.id === 'GetMonData')!;
    sym.address = discoveredGetMonData;
    sym.confidence = 'verified';
    sym.signatureNote = `Verificado vía BL común desde ${matchedStatCount} stats (${formatHex(discoveredGetMonData)})`;
  }

  // 4. Scan for REAL SummaryScreen_HandleInput strictly inside pokemon_summary_screen.o
  // (excludes pokemon_storage_system.o while covering all Ruby & Sapphire Rev 0/1/2 builds)
  const summaryScanBase = skillsMatch >= 0 ? Math.max(0x09b000, skillsMatch - 0x2800) : 0x09b000;
  const summaryScanEnd = skillsMatch >= 0 ? Math.min(bytes.length - 0x40, skillsMatch + 0x1800) : Math.min(0x0a5000, bytes.length);
  const realInputFuncs: Array<{ addr: number; gMainAddr: number; testsA: boolean; testsLR: boolean }> = [];
  let detectedGMainAddr: number | null = null;

  for (let p = summaryScanBase; p < summaryScanEnd; p += 2) {
    const hw = bytes[p] | (bytes[p + 1] << 8);
    // Thumb Format 6: LDR rd, [pc, #imm]
    if ((hw & 0xf800) !== 0x4800) continue;
    const imm = (hw & 0xff) << 2;
    const poolOff = (((p + 4) & ~3) + imm);
    if (poolOff + 4 > bytes.length) continue;
    const poolVal = readU32(poolOff);
    if (poolVal < 0x03001500 || poolVal > 0x03001c00) continue;

    // Look ahead up to 0x90 bytes for ldrh r?, [r?, #0x2E] (gMain.newKeys -> 0x8DC0..0x8DFF)
    let readsNewKeys = false;
    let testsA = false;
    let testsLR = false;
    for (let k = 2; k <= 0x90 && p + k + 2 <= summaryScanEnd; k += 2) {
      const nh = bytes[p + k] | (bytes[p + k + 1] << 8);
      if ((nh & 0xffc0) === 0x8dc0) readsNewKeys = true;
      if ((nh & 0xf8ff) === 0x2001) testsA = true;
      if ((nh & 0xf8ff) === 0x2010 || (nh & 0xf8ff) === 0x2020) testsLR = true;
    }
    if (readsNewKeys) {
      detectedGMainAddr = poolVal;
      const funcOff = findNearestPrologue(bytes, p, 0x1c0);
      const funcAddr = (0x08000000 + funcOff) >>> 0;
      if (!realInputFuncs.some((f) => f.addr === funcAddr)) {
        realInputFuncs.push({ addr: funcAddr, gMainAddr: poolVal, testsA, testsLR });
      }
      p += 0x40;
    }
  }

  realInputFuncs.sort((a, b) => Number(b.testsLR && b.testsA) - Number(a.testsLR && a.testsA));

  if (realInputFuncs.length > 0) {
    const sym = symbols.find((s) => s.id === 'SummaryScreen_HandleInput')!;
    sym.address = realInputFuncs[0].addr;
    sym.confidence = 'verified';
    sym.signatureNote = `Verificado vía gMain=${formatHex(realInputFuncs[0].gMainAddr)} + ldrh [newKeys #0x2E] (${realInputFuncs.length} funciones)`;
  }

  // 4b. Find callers of SummaryScreen_PrintSkills + first BL inside each caller (ClearSkills / PrintSkillsLabels)
  const skillsCallers: number[] = [];
  const labelHelpers: number[] = [];
  if (bestCandidate) {
    const targetAddr = bestCandidate.prologueAddr;
    for (let p = summaryScanBase; p < summaryScanEnd; p += 2) {
      if (decodeBlTarget(bytes, p) === targetAddr) {
        const callerOff = findNearestPrologue(bytes, p, 0x1a0);
        const callerAddr = (0x08000000 + callerOff) >>> 0;
        if (!skillsCallers.includes(callerAddr)) {
          skillsCallers.push(callerAddr);
          // Find the BL right before BL PrintSkills (draws static labels / header)
          for (let q = callerOff; q < p; q += 2) {
            const blT = decodeBlTarget(bytes, q);
            if (blT && blT !== targetAddr && blT >= 0x0809b000 && blT < 0x080a6000) {
              if (!labelHelpers.includes(blT)) labelHelpers.push(blT);
            }
          }
        }
      }
    }
  }

  // 4b2. Find functions in SummaryScreen that read eSummaryScreenData->currentPage (0x02018000 + 0x0B)
  const pageCheckFuncs: number[] = [];
  for (let p = summaryScanBase; p < summaryScanEnd; p += 2) {
    const hw = bytes[p] | (bytes[p + 1] << 8);
    if ((hw & 0xf800) !== 0x4800) continue;
    const poolOff = (((p + 4) & ~3) + ((hw & 0xff) << 2));
    if (poolOff + 4 > bytes.length) continue;
    if (readU32(poolOff) !== 0x02018000) continue;
    for (let k = 2; k <= 0x38 && p + k + 2 <= summaryScanEnd; k += 2) {
      const nh = bytes[p + k] | (bytes[p + k + 1] << 8);
      // ldrb rd, [rb, #0x0B] -> 0x7800 | (0x0B << 6) = 0x7AC0..0x7AFF
      if ((nh & 0xffc0) === 0x7ac0) {
        const fnAddr = (0x08000000 + findNearestPrologue(bytes, p, 0x160)) >>> 0;
        if (!pageCheckFuncs.includes(fnAddr)) pageCheckFuncs.push(fnAddr);
        break;
      }
    }
  }

  // 4c. Scan for gNatureNamePointers (mixed-case "Fuerte\xFF"/"Hardy\xFF" or all-caps) & gTypeNames
  let natureNamesTableAddr: number | null = null;
  const naturePatterns: number[][] = isSpanishTarget
    ? [
        [0xc0, 0xe9, 0xd9, 0xe6, 0xe8, 0xd9, 0xff], // Fuerte\xFF
        [0xc0, 0xcf, 0xbf, 0xcc, 0xce, 0xbf, 0xff], // FUERTE\xFF
      ]
    : [
        [0xc2, 0xd5, 0xe6, 0xd8, 0xed, 0xff], // Hardy\xFF
        [0xc2, 0xbb, 0xcc, 0xbe, 0xd3, 0xff], // HARDY\xFF
      ];
  for (const pat of naturePatterns) {
    if (natureNamesTableAddr) break;
    let nPos = 0x180000;
    while (nPos < bytes.length - 16) {
      const natureStrOff = findBytePattern(bytes, pat, nPos, bytes.length, 1);
      if (natureStrOff < 0) break;
      const strPtr = (0x08000000 + natureStrOff) >>> 0;
      for (let p = 0x180000; p < bytes.length - 100; p += 4) {
        if (readU32(p) === strPtr) {
          const p1 = readU32(p + 4);
          const p2 = readU32(p + 8);
          const p3 = readU32(p + 12);
          if (p1 > 0x08100000 && p2 > 0x08100000 && p3 > 0x08100000 && p1 < 0x08800000 && p1 !== p2 && p2 !== p3) {
            const secondChar = bytes[p1 - 0x08000000];
            // Verify 2nd entry starts with 'H' (HURAÑA in AXVS/AXPS) or 'L' (LONELY in AXVE/AXPE)
            const expectedSecond = isSpanishTarget ? 0xc2 : 0xc6;
            if (secondChar === expectedSecond) {
              natureNamesTableAddr = (0x08000000 + p) >>> 0;
              break;
            }
          }
        }
      }
      if (natureNamesTableAddr) break;
      nPos = natureStrOff + 1;
    }
  }

  let typeNamesAddr: number | null = null;
  const normalStr = [0xc8, 0xc9, 0xcc, 0xc7, 0xbb, 0xc6, 0xff]; // NORMAL\xFF
  let tPos = 0x180000;
  while (tPos < bytes.length - 32) {
    const idx = findBytePattern(bytes, normalStr, tPos, bytes.length - 32, 1);
    if (idx < 0) break;
    const nextB0 = bytes[idx + 7];
    const nextB1 = bytes[idx + 8];
    const thirdB0 = bytes[idx + 14];
    const isEsTypes = nextB0 === 0xc6 && nextB1 === 0xcf && thirdB0 === 0xd0; // LUCHA + VOLAD.
    const isEnTypes = nextB0 === 0xc0 && nextB1 === 0xc3 && thirdB0 === 0xc0; // FIGHT + FLYING
    if (isEsTypes || isEnTypes) {
      typeNamesAddr = (0x08000000 + idx) >>> 0;
      break;
    }
    tPos = idx + 1;
  }

  // 4d. Scan for Menu_DrawStdWindowFrame in menu.c (takes 4 u8 args: left, top, right, bottom, near 0x08072268..0x08072B00)
  const menuBls = bestCandidate
    ? bestCandidate.innerBlTargets.filter((a) => a >= 0x08070000 && a < 0x08075000)
    : [];
  const menuFrameCandidates: number[] = [];
  if (menuBls.length > 0) {
    const mStart = Math.max(0x072000, Math.min(...menuBls) - 0x08000000);
    const mEnd = Math.min(bytes.length - 0x40, mStart + 0x900);
    for (let p = mStart; p < mEnd; p += 2) {
      const hw = bytes[p] | (bytes[p + 1] << 8);
      // Functions starting with push {r4-r7, lr} or push {r4-r6, lr} that load sMenuWindowPtr (0x0202E9C8)
      if (hw === 0xb570 || hw === 0xb5f0) {
        let loadsMenuWin = false;
        let blCount = 0;
        for (let k = 2; k < 0x60 && p + k + 4 <= mEnd; k += 2) {
          const nh = bytes[p + k] | (bytes[p + k + 1] << 8);
          if ((nh & 0xf800) === 0x4800) {
            const po = (((p + k + 4) & ~3) + ((nh & 0xff) << 2));
            if (po + 4 <= bytes.length) {
              const v = readU32(po);
              if (v >= 0x0202e9c0 && v <= 0x0202e9e0) loadsMenuWin = true;
            }
          }
          if (decodeBlTarget(bytes, p + k)) blCount++;
        }
        if (loadsMenuWin && blCount >= 1) {
          menuFrameCandidates.push((0x08000000 + p) >>> 0);
        }
      }
    }
  }

  // 5. Scan for ConvertIntToDecimalStringN (powers of 10 table + 0xA1 digit offset in 0x002000..0x00C000)
  const pow10Pattern = [
    0x01, 0x00, 0x00, 0x00,
    0x0a, 0x00, 0x00, 0x00,
    0x64, 0x00, 0x00, 0x00,
    0xe8, 0x03, 0x00, 0x00,
  ];
  const pow10Idx = findBytePattern(bytes, pow10Pattern, 0x001000, Math.min(0x250000, bytes.length), 4);
  if (pow10Idx >= 0) {
    for (let p = 0x002000; p < Math.min(0x00c000, bytes.length - 4); p += 2) {
      const hw = bytes[p] | (bytes[p + 1] << 8);
      if ((hw & 0xf8ff) === 0x30a1) {
        const funcStart = findNearestPrologue(bytes, p, 0xa0);
        const sym = symbols.find((s) => s.id === 'ConvertIntToDecimalStringN')!;
        sym.address = (0x08000000 + funcStart) >>> 0;
        sym.confidence = 'heuristic';
        sym.signatureNote = `Candidato heurístico: rutina con offset de dígito Gen3 +0xA1 cerca de tabla sPowersOfTen`;
        break;
      }
    }
  }

  // 6. Scan Free Space (all contiguous 0xFF blocks >= 16 KB)
  const freeSpaceBlocks = scanFreeSpace(bytes, 0x4000, 0x700000);
  const selectedFreeSpace =
    freeSpaceBlocks.length > 0 ? freeSpaceBlocks[0].gbaAddress : 0x08800000;

  // 7. Build Deep Reverse-Engineering Dissection Report v3 (focused on SummaryScreen input + header + native window)
  const symMap = new Map<number, string>();
  for (const s of symbols) {
    symMap.set(s.address, s.name);
    symMap.set(s.address | 1, s.name);
  }
  if (printHpAddr) symMap.set(printHpAddr, 'SummaryScreen_PrintHP');
  if (detectedGMainAddr) symMap.set(detectedGMainAddr, 'gMain');

  const fmtAsm = (fileOff: number, count: number): string[] => {
    if (fileOff < 0 || fileOff + 4 >= bytes.length) return ['  (fuera de rango)'];
    return disassembleThumb(bytes, fileOff, count, symMap).map(
      (ins) =>
        `  ${formatHex(ins.address)}  ${ins.rawHex.padEnd(9)}  ${ins.mnemonic} ${ins.operands}${
          ins.comment ? `  ; ${ins.comment}` : ''
        }`
    );
  };

  const diagnosticLines: string[] = [
    `=== RUBY DEEP ROM DISSECTION v3 (SUMMARY INPUT & NATIVE WINDOW) ===`,
    `ROM: ${header.gameCode} | Rev: ${header.version} | CRC32: ${header.crc32}`,
    `gNatureNamePointers: ${natureNamesTableAddr ? formatHex(natureNamesTableAddr) : 'N/A'} | gTypeNames: ${typeNamesAddr ? formatHex(typeNamesAddr) : 'N/A'}`,
    `SummaryInputFuncs: [${realInputFuncs.map((f) => `${formatHex(f.addr)}(A=${f.testsA},LR=${f.testsLR})`).join(', ')}]`,
    `PageCheckFuncs(+0x0B): [${pageCheckFuncs.map((a) => formatHex(a)).join(', ')}]`,
    `LabelHelpers: [${labelHelpers.map((a) => formatHex(a)).join(', ')}]`,
    `MenuFrameCandidates: [${menuFrameCandidates.map((a) => formatHex(a)).join(', ')}]`,
  ];

  // Dump ALL real SummaryScreen input handlers (strictly inside pokemon_summary_screen.o!)
  for (const fn of realInputFuncs.slice(0, 4)) {
    diagnosticLines.push(``, `--- ASM: SummaryInput (${formatHex(fn.addr)}) ---`);
    diagnosticLines.push(...fmtAsm(fn.addr - 0x08000000, 68));
  }

  // Dump LabelHelpers (e.g. 0x080A00EC = PrintSkillsStaticLabels)
  for (const lh of labelHelpers.slice(0, 2)) {
    diagnosticLines.push(``, `--- ASM: LabelHelper (${formatHex(lh)}) ---`);
    diagnosticLines.push(...fmtAsm(lh - 0x08000000, 45));
  }

  // Dump ColoredTextPrinter if present in bestCandidate BLs (e.g. 0x080A2230)
  const highSummaryBls = bestCandidate
    ? bestCandidate.innerBlTargets.filter((a) => a >= 0x080a1d00 && a <= 0x080a2800)
    : [];
  for (const hbl of highSummaryBls.slice(0, 2)) {
    diagnosticLines.push(``, `--- ASM: SummaryTextHelper (${formatHex(hbl)}) ---`);
    diagnosticLines.push(...fmtAsm(hbl - 0x08000000, 32));
  }

  // Dump MenuFrameCandidates (to confirm exact Menu_DrawStdWindowFrame!)
  for (const mf of menuFrameCandidates.slice(0, 4)) {
    diagnosticLines.push(``, `--- ASM: MenuFrameCand (${formatHex(mf)}) ---`);
    diagnosticLines.push(...fmtAsm(mf - 0x08000000, 26));
  }

  // 6b. Deterministically resolve all 22 Native Ruby Window & Input symbols (works for both AXVS & AXVE)
  const readLdrPoolAt = (fileOff: number): number | null => {
    if (fileOff < 0 || fileOff + 2 > bytes.length) return null;
    const hw = bytes[fileOff] | (bytes[fileOff + 1] << 8);
    if ((hw & 0xf800) !== 0x4800) return null;
    const po = (((fileOff + 4) & ~3) + ((hw & 0xff) << 2));
    if (po + 4 > bytes.length) return null;
    return readU32(po);
  };

  let gStringVar1Addr = 0;
  let convertIntAddr = 0;
  if (bestCandidate) {
    const skOff = bestCandidate.prologueAddr - 0x08000000;
    for (let k = 0; k < 0x90 && skOff + k + 4 <= bytes.length; k += 2) {
      if (!gStringVar1Addr) {
        const pv = readLdrPoolAt(skOff + k);
        if (pv && pv >= 0x02020000 && pv < 0x02026000) gStringVar1Addr = pv;
      }
      if (!convertIntAddr) {
        const blT = decodeBlTarget(bytes, skOff + k);
        if (blT && blT >= 0x08005000 && blT < 0x0800c000) convertIntAddr = blT;
      }
    }
  }

  // Classify skillsCallers into SummaryScreen_EnterSkills (calls PrintLabels) vs SummaryScreen_RedrawSkills (calls ClearSkills)
  let summaryEnterSkills = 0;
  let summaryPrintSkillsLabels = 0;
  let summaryRedrawSkills = 0;
  let summaryClearSkills = 0;
  let menuEraseWindowRect = 0;
  let menuPrintText = 0;
  let summaryPrintColoredText = 0;

  if (bestCandidate) {
    const printSkillsAddr = bestCandidate.prologueAddr;
    for (const callerAddr of skillsCallers) {
      const cOff = callerAddr - 0x08000000;
      let firstHelper = 0;
      for (let k = 0; k < 0x20 && cOff + k + 4 <= bytes.length; k += 2) {
        const blT = decodeBlTarget(bytes, cOff + k);
        if (blT && blT !== printSkillsAddr && blT >= 0x0809b000 && blT < 0x080a6000) {
          firstHelper = blT;
          break;
        }
      }
      if (!firstHelper) continue;
      // Count repeated calls to a single 0x08070xxx..0x08075xxx Menu function inside firstHelper
      const hOff = firstHelper - 0x08000000;
      const menuCallCounts = new Map<number, number>();
      let firstHighSummaryBl = 0;
      let firstMenuPrintBl = 0;
      // Structurally verify the 4-argument SummaryScreen_PrintColoredText(str, color, x, y)
      // and reject the 5-argument right-aligned variant (e.g. AXVE Rev 2 0x080A1F68) which uses
      // `sub sp, #4` (0xB081) and `ldr r3, [sp, #0x1C]` (0x9B07).
      const is4ArgColoredTextPrinter = (fnAddr: number): boolean => {
        const fnOff = fnAddr - 0x08000000;
        if (fnOff < 0 || fnOff + 0x38 > bytes.length) return false;
        for (let m = 0; m < 0x1c; m += 2) {
          const hw = bytes[fnOff + m] | (bytes[fnOff + m + 1] << 8);
          if (hw === 0xb081 || hw === 0x9b07) return false;
        }
        for (let m = 0; m < 0x40 && fnOff + m + 4 <= bytes.length; m += 2) {
          const innerBl = decodeBlTarget(bytes, fnOff + m);
          if (innerBl && innerBl >= 0x08070000 && innerBl < 0x08075000) return true;
        }
        return false;
      };
      for (let k = 0; k < 0x80 && hOff + k + 4 <= bytes.length; k += 2) {
        const blT = decodeBlTarget(bytes, hOff + k);
        if (!blT) continue;
        if (blT >= 0x08070000 && blT < 0x08075000) {
          menuCallCounts.set(blT, (menuCallCounts.get(blT) ?? 0) + 1);
          if (!firstMenuPrintBl) firstMenuPrintBl = blT;
        } else if (
          blT >= printSkillsAddr &&
          blT < printSkillsAddr + 0x3000 &&
          !firstHighSummaryBl &&
          is4ArgColoredTextPrinter(blT)
        ) {
          firstHighSummaryBl = blT;
        }
      }
      let maxRepeatBl = 0;
      let maxRepeatCnt = 0;
      for (const [t, cnt] of menuCallCounts.entries()) {
        if (cnt > maxRepeatCnt) {
          maxRepeatCnt = cnt;
          maxRepeatBl = t;
        }
      }
      if (maxRepeatCnt >= 4) {
        summaryRedrawSkills = callerAddr;
        summaryClearSkills = firstHelper;
        menuEraseWindowRect = maxRepeatBl;
      } else if (firstHighSummaryBl) {
        summaryEnterSkills = callerAddr;
        summaryPrintSkillsLabels = firstHelper;
        summaryPrintColoredText = firstHighSummaryBl;
        if (firstMenuPrintBl) menuPrintText = firstMenuPrintBl;
      }
    }
  }

  // Fallback for menuPrintText: look inside summaryPrintColoredText (calls Menu_PrintText at end)
  if (!menuPrintText && summaryPrintColoredText) {
    const pOff = summaryPrintColoredText - 0x08000000;
    for (let k = 0; k < 0x40 && pOff + k + 4 <= bytes.length; k += 2) {
      const blT = decodeBlTarget(bytes, pOff + k);
      if (blT && blT >= 0x08070000 && blT < 0x08075000) {
        menuPrintText = blT;
        break;
      }
    }
  }

  // Menu_BlankWindowRect immediately follows Menu_EraseWindowRect in menu.c
  let menuBlankWindowRect = 0;
  if (menuEraseWindowRect) {
    const eOff = menuEraseWindowRect - 0x08000000;
    for (let k = 0x20; k <= 0x80 && eOff + k + 4 <= bytes.length; k += 2) {
      const hw = bytes[eOff + k] | (bytes[eOff + k + 1] << 8);
      if (hw === 0xb570 || hw === 0xb5f0 || hw === 0xb530) {
        menuBlankWindowRect = (0x08000000 + eOff + k) >>> 0;
        break;
      }
    }
  }

  // SummaryScreen_GetCurrentMon: loads 0x02018000 (eSummaryScreenData) and has mov r0,#0x64 + mov r2,#0x64
  let summaryGetCurrentMon = 0;
  let eSummaryScreenDataAddr = 0;
  const monSearchStart = summaryRedrawSkills ? summaryRedrawSkills - 0x08000000 : summaryScanBase;
  const monSearchEnd = Math.min(bytes.length - 0x40, monSearchStart + 0x400);
  for (let p = monSearchStart; p < monSearchEnd; p += 2) {
    const pv = readLdrPoolAt(p);
    if (pv && pv >= 0x02010000 && pv < 0x02020000) {
      let has64r0 = false;
      let has64r2 = false;
      for (let k = 2; k <= 0x28 && p + k + 2 <= monSearchEnd; k += 2) {
        const nh = bytes[p + k] | (bytes[p + k + 1] << 8);
        if (nh === 0x2064) has64r0 = true;
        if (nh === 0x2264) has64r2 = true;
      }
      if (has64r0 && has64r2) {
        summaryGetCurrentMon = (0x08000000 + findNearestPrologue(bytes, p, 0x20)) >>> 0;
        eSummaryScreenDataAddr = pv;
        break;
      }
    }
  }

  // SummaryScreenHandleKeyInput: in realInputFuncs & pageCheckFuncs, starts with push {r4-r5, lr} (0xB530),
  // loads gPaletteFade (0x0202xxxx) at +6, and does NOT load gTasks in first 0x30 bytes
  let summaryHandleInput = 0;
  let gPaletteFadeAddr = 0;
  let gTasksAddr = 0;
  for (const fn of realInputFuncs) {
    const fOff = fn.addr - 0x08000000;
    const hw0 = bytes[fOff] | (bytes[fOff + 1] << 8);
    const pf = readLdrPoolAt(fOff + 6);
    if (
      !summaryHandleInput &&
      fn.testsA &&
      fn.testsLR &&
      pageCheckFuncs.includes(fn.addr) &&
      hw0 === 0xb530 &&
      pf &&
      pf >= 0x02020000 &&
      pf < 0x02038000
    ) {
      let loadsGTasksEarly = false;
      for (let k = 8; k < 0x30; k += 2) {
        const pv = readLdrPoolAt(fOff + k);
        if (pv && pv >= 0x03004800 && pv < 0x03005200) loadsGTasksEarly = true;
      }
      if (!loadsGTasksEarly) {
        summaryHandleInput = fn.addr;
        gPaletteFadeAddr = pf;
      }
    }
    if (!gTasksAddr) {
      for (let k = 0; k < 0x50 && fOff + k + 4 <= bytes.length; k += 2) {
        const pv = readLdrPoolAt(fOff + k);
        if (pv && pv >= 0x03004800 && pv < 0x03005200) {
          // Verify next instruction is lsl r0, r?, #2 (0x0080..0x00BF) for taskId*40
          const nh = bytes[fOff + k + 2] | (bytes[fOff + k + 3] << 8);
          if ((nh & 0xffc0) === 0x0080) {
            gTasksAddr = pv;
            break;
          }
        }
      }
    }
  }

  // PlaySE(u16 songNum): called repeatedly as `mov r0, #5 (SE_SELECT); bl PlaySE` across SummaryScreen
  let playSEAddr = 0;
  const playSeScores = new Map<number, number>();
  const scanForPlaySe = (startOff: number, endOff: number) => {
    for (let p = startOff; p < endOff - 6; p += 2) {
      const hw = bytes[p] | (bytes[p + 1] << 8);
      if (hw !== 0x2005) continue; // mov r0, #5 (SE_SELECT)
      const blT = decodeBlTarget(bytes, p + 2);
      if (!blT || blT < 0x08040000 || blT >= 0x08090000) continue;
      if (blT === menuPrintText || blT === menuEraseWindowRect || blT === menuBlankWindowRect) continue;
      const tOff = blT - 0x08000000;
      if (tOff + 2 >= bytes.length || bytes[tOff + 1] !== 0xb5) continue; // must start with push {..., lr}
      const inHandleInput =
        summaryHandleInput &&
        0x08000000 + p >= summaryHandleInput &&
        0x08000000 + p < summaryHandleInput + 0x100;
      playSeScores.set(blT, (playSeScores.get(blT) ?? 0) + (inHandleInput ? 6 : 1));
    }
  };
  scanForPlaySe(summaryScanBase, summaryScanEnd);
  if (playSeScores.size === 0) {
    scanForPlaySe(0x090000, Math.min(0x0b0000, bytes.length));
  }
  let bestPlaySeScore = 0;
  for (const [addr, sc] of playSeScores.entries()) {
    if (sc > bestPlaySeScore) {
      bestPlaySeScore = sc;
      playSEAddr = addr;
    }
  }

  // SummaryScreen_ChangeMon(u8 taskId, s8 delta): called inside summaryHandleInput right after mov r0, #0x40 (DPAD_UP)
  let summaryChangeMon = 0;
  if (summaryHandleInput) {
    const hOff = summaryHandleInput - 0x08000000;
    for (let k = 0; k < 0x60 && hOff + k + 4 <= bytes.length; k += 2) {
      const hw = bytes[hOff + k] | (bytes[hOff + k + 1] << 8);
      if (hw === 0x2040) {
        // Look ahead up to 24 bytes for BL SummaryScreen_ChangeMon
        for (let m = 2; m <= 24 && hOff + k + m + 4 <= bytes.length; m += 2) {
          const blT = decodeBlTarget(bytes, hOff + k + m);
          if (blT && blT >= 0x0809b000 && blT < 0x080a6000) {
            summaryChangeMon = blT;
            break;
          }
        }
        if (summaryChangeMon) break;
      }
    }
  }

  // Dynamically resolve gPlttBufferUnfaded & gPlttBufferFaded from palette.o (2 EWRAM buffers 0x400 bytes apart)
  let gPlttBufferUnfadedAddr = 0;
  let gPlttBufferFadedAddr = 0;
  const palScanStart = 0x06c000;
  const palScanEnd = Math.min(bytes.length - 0x60, 0x07a000);
  for (let off = palScanStart; off < palScanEnd && !gPlttBufferUnfadedAddr; off += 2) {
    const p0 = bytes[off] | (bytes[off + 1] << 8);
    if ((p0 & 0xff00) !== 0xb500) continue;
    const p1 = bytes[off + 2] | (bytes[off + 3] << 8);
    if ((p1 & 0xff80) === 0xb080) continue; // skip FillPalette (uses sub sp)
    const ewramLits: number[] = [];
    for (let cur = off + 2; cur < off + 0x58 && cur + 2 <= bytes.length; cur += 2) {
      const w = bytes[cur] | (bytes[cur + 1] << 8);
      if ((w & 0xf800) === 0x4800) {
        const pv = readLdrPoolAt(cur);
        if (pv && pv >= 0x0202c000 && pv <= 0x02030000 && !ewramLits.includes(pv)) {
          ewramLits.push(pv);
        }
      }
      if ((w & 0xff87) === 0x4700 || (w & 0xff00) === 0xbd00) break;
    }
    for (let i = 0; i < ewramLits.length && !gPlttBufferUnfadedAddr; i++) {
      for (let j = i + 1; j < ewramLits.length; j++) {
        const lo = Math.min(ewramLits[i], ewramLits[j]);
        const hi = Math.max(ewramLits[i], ewramLits[j]);
        if (hi - lo === 0x400 && (!gPaletteFadeAddr || hi < gPaletteFadeAddr)) {
          gPlttBufferUnfadedAddr = lo;
          gPlttBufferFadedAddr = hi;
          break;
        }
      }
    }
  }
  if (!gPlttBufferUnfadedAddr && gPaletteFadeAddr) {
    gPlttBufferUnfadedAddr = (gPaletteFadeAddr - 0x800) >>> 0;
    gPlttBufferFadedAddr = (gPaletteFadeAddr - 0x400) >>> 0;
  }

  const baseStatsSym = symbols.find((s) => s.id === 'gBaseStats')!;
  const natureStatSym = symbols.find((s) => s.id === 'gNatureStatTable')!;
  const getMonSym = symbols.find((s) => s.id === 'GetMonData')!;

  const nativeMap: Omit<NativeWindowSymbols, 'ready' | 'missing'> = {
    gBaseStats: baseStatsSym.confidence === 'verified' ? baseStatsSym.address : 0,
    gNatureStatTable: natureStatSym.confidence === 'verified' ? natureStatSym.address : 0,
    gNatureNamePointers: natureNamesTableAddr ?? 0,
    gTypeNames: typeNamesAddr ?? 0,
    getMonData: getMonSym.confidence === 'verified' ? getMonSym.address : 0,
    convertIntToDecimalString: convertIntAddr,
    gStringVar1: gStringVar1Addr,
    gMain: detectedGMainAddr ?? 0,
    gTasks: gTasksAddr,
    gPaletteFade: gPaletteFadeAddr,
    gPlttBufferUnfaded: gPlttBufferUnfadedAddr,
    gPlttBufferFaded: gPlttBufferFadedAddr,
    eSummaryScreenData: eSummaryScreenDataAddr,
    summaryHandleInput,
    summaryPrintSkills: bestCandidate ? bestCandidate.prologueAddr : 0,
    summaryEnterSkills,
    summaryPrintSkillsLabels,
    summaryRedrawSkills,
    summaryClearSkills,
    summaryGetCurrentMon,
    summaryPrintColoredText,
    menuPrintText,
    menuEraseWindowRect,
    menuBlankWindowRect,
    playSE: playSEAddr,
    summaryChangeMon,
  };

  const missingNative = Object.entries(nativeMap)
    .filter(
      ([key, val]) =>
        key !== 'playSE' &&
        key !== 'summaryChangeMon' &&
        key !== 'gPlttBufferUnfaded' &&
        key !== 'gPlttBufferFaded' &&
        !val
    )
    .map(([key]) => key);

  const nativeSymbols: NativeWindowSymbols = {
    ready: missingNative.length === 0,
    missing: missingNative,
    ...nativeMap,
  };

  if (summaryHandleInput) {
    const sym = symbols.find((s) => s.id === 'SummaryScreen_HandleInput')!;
    sym.address = summaryHandleInput;
    sym.confidence = 'verified';
    sym.signatureNote = `Verificado: botón A/página en ${formatHex(summaryHandleInput)} | ChangeMon=${summaryChangeMon ? formatHex(summaryChangeMon) : 'N/A'}`;
  }
  if (convertIntAddr) {
    const sym = symbols.find((s) => s.id === 'ConvertIntToDecimalStringN')!;
    sym.address = convertIntAddr;
    sym.confidence = 'verified';
    sym.signatureNote = `Verificado vía BL desde PrintSkills (${formatHex(convertIntAddr)})`;
  }
  if (menuPrintText) {
    const sym = symbols.find((s) => s.id === 'Text_InitWindow8002EB0')!;
    sym.address = menuPrintText;
    sym.confidence = 'verified';
    sym.signatureNote = `Menu_PrintText=${formatHex(menuPrintText)} | Erase=${formatHex(menuEraseWindowRect)} | PlaySE=${playSEAddr ? formatHex(playSEAddr) : 'N/A'}`;
  }

  const repelSymbols = scanRepelEngineSymbols(bytes, 'pokeruby');
  const wallClockDissection = scanWallClockDissection(bytes, gTasksAddr);

  diagnosticLines.splice(
    2,
    0,
    `NativeWindowSymbols: ${nativeSymbols.ready ? 'READY (22/22 verified)' : `MISSING [${missingNative.join(', ')}]`}`,
    `RepelEngine: ${repelSymbols.ready ? `READY (Update=${formatHex(repelSymbols.updateRepelCounterAddr)} VarGet=${formatHex(repelSymbols.varGetAddr)} VarSet=${formatHex(repelSymbols.varSetAddr)} Setup=${formatHex(repelSymbols.scriptContextSetupAddr)} Vanilla=${formatHex(repelSymbols.vanillaRepelScriptAddr)})` : `NOT READY (${repelSymbols.diagnosticNote})`}`,
    `Resolved: Input=${formatHex(summaryHandleInput)} ChangeMon=${summaryChangeMon ? formatHex(summaryChangeMon) : 'N/A'} EnterSkills=${formatHex(summaryEnterSkills)} RedrawSkills=${formatHex(summaryRedrawSkills)} GetMon=${formatHex(summaryGetCurrentMon)}`,
    `ResolvedMenu: PrintText=${formatHex(menuPrintText)} Blank=${formatHex(menuBlankWindowRect)} Erase=${formatHex(menuEraseWindowRect)} Colored=${formatHex(summaryPrintColoredText)} ConvInt=${formatHex(convertIntAddr)} StrVar1=${formatHex(gStringVar1Addr)} PlaySE=${playSEAddr ? formatHex(playSEAddr) : 'N/A'}`,
    `ResolvedRAM: gMain=${formatHex(nativeMap.gMain)} gTasks=${formatHex(gTasksAddr)} gPaletteFade=${formatHex(gPaletteFadeAddr)} eSummary=${formatHex(eSummaryScreenDataAddr)}`
  );

  diagnosticLines.push('', ...wallClockDissection.diagnosticLines);
  diagnosticLines.push(
    ...buildTrainerCardForensics(
      bytes,
      [convertIntAddr ?? 0],
      [menuPrintText ?? 0]
    )
  );

  return {
    mode: 'live-rom',
    target,
    header,
    symbols,
    freeSpaceBlocks,
    selectedFreeSpace,
    skillsRangeStart,
    skillsRangeEnd,
    statCandidates,
    nativeSymbols,
    repelSymbols,
    wallClockSymbols: wallClockDissection.symbols,
    diagnosticSummary: diagnosticLines.join('\n'),
    rawRom: bytes,
  };
}

/**
 * Assemble a Thumb-1 trampoline hook (8 bytes: LDR r3, [pc, #0]; BX r3; .word target|1)
 */
export function assembleThumbHookTrampoline(targetGbaAddr: number): Uint8Array {
  const targetThumb = (targetGbaAddr | 1) >>> 0;
  // 00 4B -> ldr r3, [pc, #0]
  // 18 47 -> bx r3
  // xx xx xx xx -> target | 1 (little-endian)
  return new Uint8Array([
    0x00, 0x4b,
    0x18, 0x47,
    targetThumb & 0xff,
    (targetThumb >>> 8) & 0xff,
    (targetThumb >>> 16) & 0xff,
    (targetThumb >>> 24) & 0xff,
  ]);
}

/**
 * Generate a standard Lunar IPS patch file from offset->bytes records
 */
export function buildIpsPatch(records: Array<{ fileOffset: number; data: Uint8Array }>): Uint8Array {
  const chunks: Uint8Array[] = [];
  chunks.push(new Uint8Array([0x50, 0x41, 0x54, 0x43, 0x48])); // "PATCH"

  for (const rec of records) {
    if (rec.fileOffset < 0 || rec.fileOffset > 0xffffff || rec.data.length === 0) continue;
    // Split into max 65535-byte chunks if needed
    let pos = 0;
    while (pos < rec.data.length) {
      const len = Math.min(0xffff, rec.data.length - pos);
      const off = rec.fileOffset + pos;
      const header = new Uint8Array([
        (off >>> 16) & 0xff,
        (off >>> 8) & 0xff,
        off & 0xff,
        (len >>> 8) & 0xff,
        len & 0xff,
      ]);
      chunks.push(header);
      chunks.push(rec.data.subarray(pos, pos + len));
      pos += len;
    }
  }

  chunks.push(new Uint8Array([0x45, 0x4f, 0x46])); // "EOF"

  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const c of chunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  return out;
}

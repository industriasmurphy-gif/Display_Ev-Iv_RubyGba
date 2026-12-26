import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  Microscope,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { formatHex } from '../lib/gbaRomEngine';
import {
  analyzeEmeraldRom,
  EmeraldAnalysisResult,
  EmeraldTargetId,
  parseEmeraldHeader,
} from '../lib/emeraldRomEngine';
import { EmeraldPatchResult, patchEmeraldRom } from '../lib/emeraldPatcher';
import { UiLang } from '../lib/i18n';
import { EmeraldPreview } from './EmeraldPreview';

interface EmeraldSlotState {
  analysis: EmeraldAnalysisResult | null;
  patchResult: EmeraldPatchResult | null;
  selectedFreeSpace: number;
  enableEvIvScreen: boolean;
  censorEggIv: boolean;
  enableReusableRepel: boolean;
  enableAutoRtcClock: boolean;
  errorMsg: string | null;
  isScanning: boolean;
  isPatching: boolean;
  showDissection: boolean;
}

const createInitialEmeraldSlot = (): EmeraldSlotState => ({
  analysis: null,
  patchResult: null,
  selectedFreeSpace: 0,
  enableEvIvScreen: true,
  censorEggIv: true,
  enableReusableRepel: true,
  enableAutoRtcClock: true,
  errorMsg: null,
  isScanning: false,
  isPatching: false,
  showDissection: false,
});

function downloadBlob(data: Uint8Array, filename: string, mime = 'application/octet-stream') {
  const safeCopy = new Uint8Array(data.byteLength);
  safeCopy.set(data);
  const blob = new Blob([safeCopy.buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadText(text: string, filename: string) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

interface EmeraldPageProps {
  uiLang: UiLang;
  embedded?: boolean;
}

const EMERALD_COPY = {
  es: {
    prompt:
      'Parcheador nativo para Pokémon Esmeralda (motor pokeemerald · 25/25 símbolos verificados). Selecciona tu ROM base limpia sin modificación en español (BPES) o inglés (BPEE).',
    collapsedHint: 'Toca para abrir',
    openHint: 'Abierto',
    anotherRom: 'Cambiar ROM',
    scanning: (label: string) => `Analizando ROM ${label}...`,
    dropTitle: (code: string) => `Coloca aquí tu ROM base limpia ${code} (.gba)`,
    dropHint: (code: string) =>
      `Acepta archivos ${code} sin modificación (16 MB). Verifica automáticamente las 25 rutinas nativas, Repelentes y Reloj RTC de Esmeralda antes de parchar.`,
    selectBtn: (code: string) => `Seleccionar ROM ${code} (.gba)`,
    checkTitle: (label: string) => `Verificación nativa · ${label}`,
    patchReady: 'LISTO PARA PARCHAR',
    coreMissing: (n: number) => `Faltan ${n}`,
    freeSpace: 'Espacio libre (0xFF)',
    evIvScreenLabel: 'Incluir pantalla nativa EV-IV',
    evIvScreenDesc: 'Añade la pantalla EV-IV y sus colores de Naturaleza. Repelentes y reloj RTC siguen siendo independientes.',
    eggCensorLabel: 'Ocultar IVs y Naturaleza en Huevos como "??" (mostrar solo ciclos)',
    eggCensorDesc:
      'Si está desactivado, verás los IVs reales del Huevo además de los ciclos restantes para eclosionar.',
    reusableRepelLabel: 'Repelentes reutilizables al acabarse (aviso [!] Sí / No)',
    reusableRepelDesc:
      'Al terminarse cualquier repelente muestra un aviso corto para aplicar otro igual o el siguiente disponible en tu mochila.',
    reusableRepelMissing: 'No disponible en esta ROM (no se localizó UpdateRepelCounter).',
    wallClockLabel: 'Reloj de habitación sincronizado con la hora real (Auto-RTC)',
    wallClockDesc:
      'Al iniciar partida y ajustar el reloj en Villa Raíz, precarga automáticamente la hora actual del RTC de tu consola o emulador en lugar de las 10:00 AM.',
    wallClockMissing: 'No disponible en esta ROM (no se localizó CB2_StartWallClock / RtcCalcLocalTime).',
    patchBtn: (code: string) => `Aplicar parche EV-IV nativo (${code})`,
    patchingBtn: 'Ensamblando Thumb-1...',
    patchedTitle: 'Parche aplicado correctamente',
    patchedControls:
      'En el emulador: entra a Datos del Pokémon y pulsa A en la página de Habilidades (o en un Huevo) para abrir EV-IV. Pulsa A o B para volver.',
    patchedModules: {
      evIvOn: 'Pantalla EV-IV y Naturalezas: Incluidas',
      evIvOff: 'Pantalla EV-IV y Naturalezas: Omitidas',
      natures: 'Naturalezas rojo/azul + Poder Oculto: Incluido',
      repelOn: 'Repelentes Sí/No: Activado',
      repelOff: 'Repelentes Sí/No: Desactivado',
      rtcOn: 'Reloj Auto-RTC: Activado',
      rtcOff: 'Reloj Auto-RTC: Desactivado',
    },
    downloadGba: 'Descargar ROM parcheada (.gba)',
    downloadIps: 'Descargar parche .ips',
    calibrationTitle: 'Símbolos incompletos en esta ROM',
    calibrationBody:
      'Esta ROM no coincide con una ROM base limpia sin modificación o tiene hooks incompatibles. Copia o descarga el análisis (.txt) para revisar qué símbolo faltó.',
    copyDump: 'Copiar análisis',
    copied: 'Copiado',
    downloadTxt: 'Descargar .txt',
    previewTitle: 'Vista previa en emulador (Esmeralda)',
    previewDesc:
      'Ventana nativa BG0 con Paleta 14 verde esmeralda, badges por Naturaleza (rojo +10%, azul -10%), IVs 31 y EVs ≥252 en verde, Poder Oculto, Repelentes y Reloj Auto-RTC.',
    dissectorTitle: 'Detalle técnico binario (pokeemerald Thumb-1)',
    errors: {
      invalidSize:
        'El archivo no parece una ROM de GBA válida (debe pesar entre 1 MB y 32 MB).',
      wrongEmeraldRegion: (uploaded: string, expected: string) =>
        `Esta ROM es Esmeralda ${uploaded}, pero abriste el bloque ${expected}. Abre el acordeón de ${uploaded} para mantener cada idioma separado.`,
      wrongGame: (code: string, expected: string) =>
        `La ROM cargada (${code}) no es Pokémon Esmeralda ${expected}. Usa una ROM base limpia sin modificación (${expected}).`,
      readFailed: 'No se pudo leer el archivo binario. Verifica que sea una ROM .gba válida.',
      copyFailed: 'No se pudo copiar al portapapeles. Usa el botón Descargar .txt.',
      patchFailed: (msg: string) => `Error al construir el parche: ${msg}`,
    },
    regions: {
      BPES: {
        code: 'BPES' as EmeraldTargetId,
        label: 'Español (BPES)',
        gameTitle: 'Pokémon Edición Esmeralda',
        revisions: 'España · Rev 0 · CRC32 8C4D3108',
        status: 'Parcheador activo',
        description:
          'Bloque dedicado para Pokémon Edición Esmeralda en español (BPES). Inyecta el visor (A) EV-IV nativo con naturalezas a color, Poder Oculto, Repelentes reutilizables y Reloj Auto-RTC.',
      },
      BPEE: {
        code: 'BPEE' as EmeraldTargetId,
        label: 'Inglés (BPEE)',
        gameTitle: 'Pokémon Emerald Version',
        revisions: 'USA / Europe · Rev 0 · CRC32 1F1C08FB',
        status: 'Parcheador activo',
        description:
          'Bloque dedicado para Pokémon Emerald en inglés (BPEE). Escanea dinámicamente las 25 rutinas pokeemerald e inyecta EV-IV, naturalezas a color, Poder Oculto, Repelentes y Reloj Auto-RTC.',
      },
    },
  },
  en: {
    prompt:
      'Native patcher for Pokémon Emerald (pokeemerald engine · 25/25 verified symbols). Load your clean unmodified base ROM in Spanish (BPES) or English (BPEE).',
    collapsedHint: 'Tap to open',
    openHint: 'Open',
    anotherRom: 'Change ROM',
    scanning: (label: string) => `Analyzing ${label} ROM...`,
    dropTitle: (code: string) => `Drop your clean base ${code} ROM here (.gba)`,
    dropHint: (code: string) =>
      `Accepts clean unmodified ${code} ROMs (16 MB). Dynamically verifies all 25 native Emerald routines, Repels, and RTC Wall Clock before patching.`,
    selectBtn: (code: string) => `Select ${code} ROM (.gba)`,
    checkTitle: (label: string) => `Native verification · ${label}`,
    patchReady: 'READY TO PATCH',
    coreMissing: (n: number) => `Missing ${n}`,
    freeSpace: 'Free space (0xFF)',
    evIvScreenLabel: 'Include native EV-IV screen',
    evIvScreenDesc: 'Adds the EV-IV screen and Nature colors. Repel and RTC remain independent modules.',
    eggCensorLabel: 'Censor Egg IVs & Nature as "??" (show egg cycles only)',
    eggCensorDesc:
      'When disabled, Eggs show full IVs alongside remaining hatch cycles.',
    reusableRepelLabel: 'Reusable Repels when worn off ([!] Yes / No prompt)',
    reusableRepelDesc:
      'Shows a compact Yes/No warning when any Repel runs out to reuse the same kind or the next available in your Bag.',
    reusableRepelMissing: 'Unavailable in this ROM (UpdateRepelCounter was not found).',
    wallClockLabel: 'Bedroom Wall Clock synced to real RTC time (Auto-RTC)',
    wallClockDesc:
      'When starting a new game and setting the Littleroot bedroom clock, pre-loads your real console/emulator RTC time instead of 10:00 AM.',
    wallClockMissing: 'Unavailable in this ROM (CB2_StartWallClock / RtcCalcLocalTime not found).',
    patchBtn: (code: string) => `Apply native EV-IV patch (${code})`,
    patchingBtn: 'Assembling Thumb-1...',
    patchedTitle: 'Patch applied cleanly',
    patchedControls:
      'In emulator: open Pokémon Summary → Skills page (or an Egg) and press A to open EV-IV. Press A or B to return.',
    patchedModules: {
      evIvOn: 'EV-IV screen and Natures: Included',
      evIvOff: 'EV-IV screen and Natures: Omitted',
      natures: 'Red/blue natures + Hidden Power: Built-in',
      repelOn: 'Yes/No Repels: Enabled',
      repelOff: 'Yes/No Repels: Disabled',
      rtcOn: 'Auto-RTC Clock: Enabled',
      rtcOff: 'Auto-RTC Clock: Disabled',
    },
    downloadGba: 'Download patched ROM (.gba)',
    downloadIps: 'Download .ips patch',
    calibrationTitle: 'Incomplete symbols in this ROM',
    calibrationBody:
      'This ROM does not match a clean unmodified base ROM or has conflicting hooks. Copy or download the .txt report to inspect missing symbols.',
    copyDump: 'Copy analysis',
    copied: 'Copied',
    downloadTxt: 'Download .txt',
    previewTitle: 'Emulator preview (Emerald)',
    previewDesc:
      'Native BG0 window with custom Emerald Palette 14, nature-colored badges (red +10%, blue -10%), emerald-highlighted 31 IVs / ≥252 EVs, Hidden Power, Repels & Auto-RTC Clock.',
    dissectorTitle: 'Binary technical breakdown (pokeemerald Thumb-1)',
    errors: {
      invalidSize:
        'This file does not look like a valid GBA ROM (must be between 1 MB and 32 MB).',
      wrongEmeraldRegion: (uploaded: string, expected: string) =>
        `This ROM is Emerald ${uploaded}, but you opened ${expected}. Switch to the ${uploaded} block to keep languages separate.`,
      wrongGame: (code: string, expected: string) =>
        `The uploaded ROM (${code}) is not Pokémon Emerald ${expected}. Please upload a clean unmodified base ROM (${expected}).`,
      readFailed: 'Could not read the binary file. Make sure it is a valid .gba ROM.',
      copyFailed: 'Could not copy to clipboard. Use the Download .txt button instead.',
      patchFailed: (msg: string) => `Patch build error: ${msg}`,
    },
    regions: {
      BPES: {
        code: 'BPES' as EmeraldTargetId,
        label: 'Spanish (BPES)',
        gameTitle: 'Pokémon Edición Esmeralda',
        revisions: 'Spain · Rev 0 · CRC32 8C4D3108',
        status: 'Patcher active',
        description:
          'Dedicated profile for Spanish Pokémon Emerald (BPES). Injects the native (A) EV-IV viewer with colored natures, Hidden Power, Reusable Repels, and Auto-RTC Wall Clock.',
      },
      BPEE: {
        code: 'BPEE' as EmeraldTargetId,
        label: 'English (BPEE)',
        gameTitle: 'Pokémon Emerald Version',
        revisions: 'USA / Europe · Rev 0 · CRC32 1F1C08FB',
        status: 'Patcher active',
        description:
          'Dedicated profile for English Pokémon Emerald (BPEE). Dynamically scans all 25 pokeemerald routines and injects EV-IV, colored natures, Hidden Power, Repels, and Auto-RTC Wall Clock.',
      },
    },
  },
} as const;

export const EmeraldPage: React.FC<EmeraldPageProps> = ({
  uiLang,
  embedded = true,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = useRef<EmeraldTargetId>('BPES');

  const [openAccordion, setOpenAccordion] = useState<EmeraldTargetId | null>(null);
  const [draggingRegion, setDraggingRegion] = useState<EmeraldTargetId | null>(null);
  const [copiedRegion, setCopiedRegion] = useState<EmeraldTargetId | null>(null);
  const [slots, setSlots] = useState<Record<EmeraldTargetId, EmeraldSlotState>>({
    BPES: createInitialEmeraldSlot(),
    BPEE: createInitialEmeraldSlot(),
  });

  const t = EMERALD_COPY[uiLang];
  const targets: EmeraldTargetId[] = ['BPES', 'BPEE'];

  const updateSlot = (region: EmeraldTargetId, patch: Partial<EmeraldSlotState>) => {
    setSlots((prev) => ({
      ...prev,
      [region]: { ...prev[region], ...patch },
    }));
  };

  const triggerFilePicker = (region: EmeraldTargetId) => {
    uploadTargetRef.current = region;
    fileInputRef.current?.click();
  };

  const handleLoadRom = async (region: EmeraldTargetId, file: File) => {
    updateSlot(region, { errorMsg: null, patchResult: null });

    if (file.size < 0x100000 || file.size > 32 * 1024 * 1024 + 4096) {
      updateSlot(region, { errorMsg: t.errors.invalidSize });
      return;
    }

    updateSlot(region, { isScanning: true });
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const header = parseEmeraldHeader(bytes, file.name);

      if (header.detectedTarget !== region) {
        if (header.detectedTarget !== 'OTHER') {
          updateSlot(region, {
            errorMsg: t.errors.wrongEmeraldRegion(
              t.regions[header.detectedTarget].label,
              t.regions[region].label
            ),
          });
        } else {
          updateSlot(region, {
            errorMsg: t.errors.wrongGame(header.gameCode, t.regions[region].label),
          });
        }
        return;
      }

      const result = analyzeEmeraldRom(bytes, file.name, region);
      updateSlot(region, {
        analysis: result,
        patchResult: null,
        selectedFreeSpace: result.freeSpaceBlocks[0]?.gbaAddress ?? 0,
        showDissection: !result.symbols.patcherCalibrated,
        errorMsg: null,
      });
    } catch {
      updateSlot(region, { errorMsg: t.errors.readFailed });
    } finally {
      updateSlot(region, { isScanning: false });
    }
  };

  const handleApplyPatch = (region: EmeraldTargetId) => {
    const slot = slots[region];
    if (!slot.analysis || !slot.analysis.symbols.patcherCalibrated) return;

    updateSlot(region, { isPatching: true, errorMsg: null });
    try {
      const result = patchEmeraldRom(slot.analysis, {
        target: region,
        freeSpaceAddress: slot.selectedFreeSpace || slot.analysis.freeSpaceBlocks[0]?.gbaAddress || 0,
        enableEvIvScreen: slot.enableEvIvScreen,
        censorEggIv: slot.censorEggIv,
        enableReusableRepel:
          slot.enableReusableRepel && Boolean(slot.analysis.repelSymbols.ready),
        enableAutoRtcClock:
          slot.enableAutoRtcClock && Boolean(slot.analysis.wallClockSymbols.ready),
      });
      updateSlot(region, { patchResult: result, errorMsg: null });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      updateSlot(region, { errorMsg: t.errors.patchFailed(msg), patchResult: null });
    } finally {
      updateSlot(region, { isPatching: false });
    }
  };

  const handleDownloadPatchedGba = (region: EmeraldTargetId) => {
    const slot = slots[region];
    if (!slot.analysis || !slot.patchResult) return;
    downloadBlob(slot.patchResult.patchedRom, slot.patchResult.outputFileName);
  };

  const handleDownloadIps = (region: EmeraldTargetId) => {
    const slot = slots[region];
    if (!slot.analysis || !slot.patchResult) return;
    const base = slot.patchResult.outputFileName.replace(/\.gba$/i, '');
    downloadBlob(slot.patchResult.ipsPatch, `${base}.ips`);
  };

  const handleCopyDissection = async (region: EmeraldTargetId) => {
    const summary = slots[region].analysis?.diagnosticSummary;
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedRegion(region);
      setTimeout(() => setCopiedRegion((cur) => (cur === region ? null : cur)), 2000);
    } catch {
      updateSlot(region, { errorMsg: t.errors.copyFailed });
    }
  };

  const handleDownloadDissection = (region: EmeraldTargetId) => {
    const analysis = slots[region].analysis;
    if (!analysis?.diagnosticSummary) return;
    const base = analysis.header.fileName.replace(/\.gba$/i, '');
    downloadText(analysis.diagnosticSummary, `${base}_dissection_${analysis.target}.txt`);
  };

  return (
    <div className={embedded ? 'space-y-6' : 'min-h-screen flex flex-col bg-[#090C11] text-[#E6ECF5]'}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".gba,.bin"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleLoadRom(uploadTargetRef.current, f);
          e.target.value = '';
        }}
      />

      <div className="space-y-6">
        <p className="text-xs sm:text-sm text-[#9BA8BE] text-center sm:text-left">
          {t.prompt}
        </p>

        <div className="space-y-4">
          {targets.map((regionId) => {
            const meta = t.regions[regionId];
            const slot = slots[regionId];
            const isOpen = openAccordion === regionId;
            const isDragging = draggingRegion === regionId;
            const sym = slot.analysis?.symbols;

            const verifiedList = sym
              ? [
                  {
                    name: 'gBaseStats + NatureTable + Types',
                    addr:
                      sym.gBaseStats && sym.gNatureStatTable && sym.gNatureNamePointers && sym.gTypeNames
                        ? sym.gBaseStats
                        : 0,
                  },
                  {
                    name: 'GetMonData / ConvInt / PlaySE',
                    addr:
                      sym.getMonData && sym.convertIntToDecimalString && sym.playSE
                        ? sym.getMonData
                        : 0,
                  },
                  {
                    name: 'BG0 Window API (Add/Rem/Fill/Rect/Copy)',
                    addr:
                      sym.addWindow &&
                      sym.removeWindow &&
                      sym.fillWindowPixelBuffer &&
                      sym.fillWindowPixelRect &&
                      sym.copyWindowToVram &&
                      sym.putWindowTilemap &&
                      sym.clearWindowTilemap
                        ? sym.addWindow
                        : 0,
                  },
                  {
                    name: 'AddTextPrinter4 + ScheduleBg + LoadPalette',
                    addr:
                      sym.addTextPrinter4 && sym.scheduleBgCopyTilemapToVram && sym.loadPalette
                        ? sym.addTextPrinter4
                        : 0,
                  },
                  {
                    name: 'Task_HandleInput + Button A Hook',
                    addr:
                      sym.summaryHandleInput && sym.buttonAHookAddr && sym.taskHandleInputExitAddr
                        ? sym.buttonAHookAddr
                        : 0,
                  },
                  {
                    name: 'UpdateRepelCounter (Repelentes Sí/No)',
                    addr: slot.analysis?.repelSymbols.ready
                      ? slot.analysis.repelSymbols.updateRepelCounterAddr
                      : 0,
                  },
                  {
                    name: 'RtcCalcLocalTime + WallClock (Auto-RTC)',
                    addr: slot.analysis?.wallClockSymbols.ready
                      ? slot.analysis.wallClockSymbols.startWallClockInitAddr
                      : 0,
                  },
                ]
              : [];

            return (
              <section
                key={regionId}
                className={`rounded-xl border transition-colors overflow-hidden ${
                  isOpen
                    ? 'bg-[#0E1815] border-[#10B981]/55 shadow-[0_12px_36px_rgba(0,0,0,0.45)]'
                    : 'bg-[#10151D] border-[#232C3C] hover:border-[#2C4A3E]'
                }`}
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`emerald-region-panel-${regionId}`}
                  onClick={() => setOpenAccordion((cur) => (cur === regionId ? null : regionId))}
                  className="w-full min-h-[76px] px-5 sm:px-6 py-4 flex items-center justify-between gap-4 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#10B981]"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <span
                      className={`font-mono text-sm sm:text-base font-bold tracking-wider shrink-0 ${
                        regionId === 'BPES' ? 'text-[#34D399]' : 'text-[#6EE7B7]'
                      }`}
                    >
                      {meta.code}
                    </span>

                    <span aria-hidden="true" className="w-px h-7 bg-[#253832] shrink-0" />

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <h2 className="text-base sm:text-lg font-bold text-white truncate">
                          {meta.label}
                        </h2>
                        <span className="text-xs font-medium inline-flex items-center gap-1 text-[#34D399]">
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>{meta.status}</span>
                        </span>
                      </div>
                      <p className="text-xs text-[#8E9BB0] truncate mt-0.5">
                        {meta.gameTitle} · {meta.revisions}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="hidden sm:inline text-xs text-[#8E9BB0]">
                      {isOpen ? t.openHint : t.collapsedHint}
                    </span>
                    <span
                      className={`w-9 h-9 rounded-lg flex items-center justify-center border transition-colors ${
                        isOpen
                          ? 'bg-[#059669]/20 border-[#10B981]/45 text-white'
                          : 'bg-[#161D29] border-[#263144] text-[#9BA8BE]'
                      }`}
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform duration-200 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </span>
                  </div>
                </button>

                {isOpen && (
                  <div
                    id={`emerald-region-panel-${regionId}`}
                    className="border-t border-[#1D2D27] px-5 sm:px-6 py-6 space-y-6"
                  >
                    <p className="text-xs text-[#9BA8BE] leading-relaxed pb-4 border-b border-[#1A2823]">
                      {meta.description}
                    </p>

                    {slot.errorMsg && (
                      <div className="bg-[#2A151B] border border-[#7F2435] rounded-lg px-4 py-3 text-xs text-[#FCA5A5] flex items-center gap-2.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>{slot.errorMsg}</span>
                      </div>
                    )}

                    {!slot.analysis ? (
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDraggingRegion(regionId);
                        }}
                        onDragLeave={() => setDraggingRegion(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDraggingRegion(null);
                          const f = e.dataTransfer.files?.[0];
                          if (f) handleLoadRom(regionId, f);
                        }}
                        onClick={() => triggerFilePicker(regionId)}
                        className={`rounded-xl border-2 border-dashed px-6 py-10 sm:py-12 text-center transition-colors cursor-pointer ${
                          isDragging
                            ? 'border-[#10B981] bg-[#0E1E19]'
                            : 'border-[#253C33] bg-[#0B1110] hover:border-[#34D399]/60'
                        }`}
                      >
                        <div className="w-12 h-12 mx-auto mb-4 rounded-xl border flex items-center justify-center bg-[#13241E] border-[#224438]">
                          <Upload className="w-5 h-5 text-[#34D399]" />
                        </div>
                        <h3 className="text-base sm:text-lg font-semibold text-white">
                          {slot.isScanning ? t.scanning(meta.label) : t.dropTitle(meta.code)}
                        </h3>
                        <p className="text-xs text-[#8E9BB0] mt-2 max-w-md mx-auto leading-relaxed">
                          {t.dropHint(meta.code)}
                        </p>
                        <div className="mt-6">
                          <span className="inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-semibold text-white rounded-lg transition-colors bg-[#059669] hover:bg-[#047857]">
                            {t.selectBtn(meta.code)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                          {/* Left column: Binary Verification + Toggles + Patch & Download */}
                          <div className="lg:col-span-7 space-y-5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-[#8E9BB0]">
                                  <span className="font-mono font-semibold text-white">
                                    {slot.analysis.header.gameCode} Rev{' '}
                                    {slot.analysis.header.version}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    CRC32 {slot.analysis.header.crc32}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {(slot.analysis.header.fileSize / (1024 * 1024)).toFixed(0)} MB
                                  </span>
                                </div>
                                <h3 className="text-base font-semibold text-white truncate">
                                  {slot.analysis.header.matchedDumpName ??
                                    slot.analysis.header.fileName}
                                </h3>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  updateSlot(regionId, {
                                    analysis: null,
                                    patchResult: null,
                                    errorMsg: null,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#9BA8BE] hover:text-white bg-[#171E2B] hover:bg-[#1F2838] border border-[#2B374B] rounded-lg transition-colors cursor-pointer shrink-0"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                {t.anotherRom}
                              </button>
                            </div>

                            {/* Symbol Verification Checklist */}
                            <div className="divide-y divide-[#1B2B25] border-y border-[#1B2B25]">
                              <div className="py-2.5 flex items-center justify-between gap-3 text-xs">
                                <span className="font-semibold text-white">
                                  {t.checkTitle(meta.label)}
                                </span>
                                <span
                                  className={`font-mono font-semibold ${
                                    slot.analysis.symbols.patcherCalibrated
                                      ? 'text-[#34D399]'
                                      : 'text-[#FBBF24]'
                                  }`}
                                >
                                  {slot.analysis.symbols.patcherCalibrated
                                    ? t.patchReady
                                    : t.coreMissing(
                                        slot.analysis.symbols.missingPatchSymbols.length
                                      )}
                                </span>
                              </div>

                              {verifiedList.map((item) => {
                                const ok = item.addr > 0;
                                return (
                                  <div
                                    key={item.name}
                                    className="py-2 flex items-center justify-between gap-3 text-xs"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      {ok ? (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                                      ) : (
                                        <AlertTriangle className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
                                      )}
                                      <span className="font-mono text-[#DCE3F0] truncate">
                                        {item.name}
                                      </span>
                                    </div>
                                    <span className="font-mono tabular-nums text-[#8E9BB0] shrink-0">
                                      {ok ? formatHex(item.addr) : 'N/A'}
                                    </span>
                                  </div>
                                );
                              })}

                              <div className="py-2.5 flex items-center justify-between gap-3 text-xs">
                                <div className="flex items-center gap-2">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                                  <span className="text-[#E6ECF5]">{t.freeSpace}</span>
                                </div>
                                <select
                                  value={slot.selectedFreeSpace}
                                  onChange={(e) =>
                                    updateSlot(regionId, {
                                      selectedFreeSpace: Number(e.target.value),
                                      patchResult: null,
                                    })
                                  }
                                  disabled={slot.analysis.freeSpaceBlocks.length === 0}
                                  className="bg-[#0B1210] border border-[#234136] rounded px-2 py-1 text-xs font-mono text-[#DCE3F0] disabled:opacity-50"
                                >
                                  {slot.analysis.freeSpaceBlocks.length > 0
                                    ? slot.analysis.freeSpaceBlocks.slice(0, 5).map((blk) => (
                                        <option key={blk.gbaAddress} value={blk.gbaAddress}>
                                          {formatHex(blk.gbaAddress)} (
                                          {Math.round(blk.sizeBytes / 1024)} KB)
                                        </option>
                                      ))
                                    : (
                                        <option value={slot.selectedFreeSpace}>
                                          {formatHex(slot.selectedFreeSpace)} (0 KB)
                                        </option>
                                      )}
                                </select>
                              </div>
                            </div>

                            {slot.analysis.symbols.patcherCalibrated ? (
                              <div className="space-y-4">
                                {/* Patch module toggles */}
                                <div className="space-y-2.5">
                                  <label className="flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer select-none bg-[#0D1614] border-[#1E332B]">
                                    <input
                                      type="checkbox"
                                      checked={slot.enableEvIvScreen}
                                      onChange={(e) =>
                                        updateSlot(regionId, {
                                          enableEvIvScreen: e.target.checked,
                                          patchResult: null,
                                        })
                                      }
                                      className="mt-0.5 accent-[#10B981] w-4 h-4 cursor-pointer shrink-0"
                                    />
                                    <div className="space-y-0.5 text-xs">
                                      <div className="font-semibold text-[#E6ECF5]">
                                        {t.evIvScreenLabel}
                                      </div>
                                      <div className="text-[#8E9BB0] leading-relaxed">
                                        {t.evIvScreenDesc}
                                      </div>
                                    </div>
                                  </label>

                                  <label className="flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer select-none bg-[#0D1614] border-[#1E332B]">
                                    <input
                                      type="checkbox"
                                      disabled={!slot.enableEvIvScreen}
                                      checked={slot.censorEggIv}
                                      onChange={(e) =>
                                        updateSlot(regionId, {
                                          censorEggIv: e.target.checked,
                                          patchResult: null,
                                        })
                                      }
                                      className="mt-0.5 accent-[#10B981] w-4 h-4 cursor-pointer shrink-0"
                                    />
                                    <div className="space-y-0.5 text-xs">
                                      <div className="font-semibold text-[#E6ECF5]">
                                        {t.eggCensorLabel}
                                      </div>
                                      <div className="text-[#8E9BB0] leading-relaxed">
                                        {t.eggCensorDesc}
                                      </div>
                                    </div>
                                  </label>

                                  <label
                                    className={`flex items-start gap-3 p-3.5 rounded-lg border select-none bg-[#0D1614] border-[#1E332B] ${
                                      slot.analysis.repelSymbols.ready
                                        ? 'cursor-pointer'
                                        : 'opacity-70 cursor-not-allowed'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={!slot.analysis.repelSymbols.ready}
                                      checked={
                                        slot.analysis.repelSymbols.ready && slot.enableReusableRepel
                                      }
                                      onChange={(e) =>
                                        updateSlot(regionId, {
                                          enableReusableRepel: e.target.checked,
                                          patchResult: null,
                                        })
                                      }
                                      className="mt-0.5 accent-[#10B981] w-4 h-4 cursor-pointer shrink-0"
                                    />
                                    <div className="space-y-0.5 text-xs">
                                      <div className="font-semibold text-[#E6ECF5]">
                                        {t.reusableRepelLabel}
                                      </div>
                                      <div className="text-[#8E9BB0] leading-relaxed">
                                        {slot.analysis.repelSymbols.ready
                                          ? t.reusableRepelDesc
                                          : t.reusableRepelMissing}
                                      </div>
                                    </div>
                                  </label>

                                  <label
                                    className={`flex items-start gap-3 p-3.5 rounded-lg border select-none bg-[#0D1614] border-[#1E332B] ${
                                      slot.analysis.wallClockSymbols.ready
                                        ? 'cursor-pointer'
                                        : 'opacity-70 cursor-not-allowed'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={!slot.analysis.wallClockSymbols.ready}
                                      checked={
                                        slot.analysis.wallClockSymbols.ready &&
                                        slot.enableAutoRtcClock
                                      }
                                      onChange={(e) =>
                                        updateSlot(regionId, {
                                          enableAutoRtcClock: e.target.checked,
                                          patchResult: null,
                                        })
                                      }
                                      className="mt-0.5 accent-[#10B981] w-4 h-4 cursor-pointer shrink-0"
                                    />
                                    <div className="space-y-0.5 text-xs">
                                      <div className="font-semibold text-[#E6ECF5]">
                                        {t.wallClockLabel}
                                      </div>
                                      <div className="text-[#8E9BB0] leading-relaxed">
                                        {slot.analysis.wallClockSymbols.ready
                                          ? t.wallClockDesc
                                          : t.wallClockMissing}
                                      </div>
                                    </div>
                                  </label>
                                </div>

                                {!slot.patchResult ? (
                                  <button
                                    type="button"
                                    disabled={slot.isPatching}
                                    onClick={() => handleApplyPatch(regionId)}
                                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 text-sm font-semibold disabled:opacity-60 rounded-xl transition-colors cursor-pointer text-[#051B12] bg-[#34D399] hover:bg-[#2BC08A] shadow-[0_8px_24px_rgba(16,185,129,0.22)]"
                                  >
                                    <Sparkles className="w-4 h-4" />
                                    <span>
                                      {slot.isPatching ? t.patchingBtn : t.patchBtn(meta.code)}
                                    </span>
                                  </button>
                                ) : (
                                  <div className="bg-[#0D211A] border border-[#1E6248] rounded-xl p-5 space-y-4">
                                    <div className="space-y-1.5">
                                      <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 text-sm font-semibold text-[#34D399]">
                                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                                          <span>{t.patchedTitle}</span>
                                        </div>
                                        <span className="font-mono text-[11px] text-[#86EFAC]">
                                          {slot.patchResult.payloadSize} B · CRC{' '}
                                          {slot.patchResult.patchedCrc32}
                                        </span>
                                      </div>
                                      <p className="text-xs text-[#C7ECDD] leading-relaxed">
                                        {slot.enableEvIvScreen
                                          ? t.patchedControls
                                          : uiLang === 'es'
                                            ? 'La pantalla EV-IV no se incluyó. Repelentes y el reloj RTC se aplican según las casillas seleccionadas.'
                                            : 'The EV-IV screen was not included. Repels and the RTC clock are applied according to the selected checkboxes.'}
                                      </p>
                                      <p className="text-xs text-[#86EFAC] font-medium">
                                        {slot.enableEvIvScreen
                                          ? t.patchedModules.evIvOn
                                          : t.patchedModules.evIvOff}{' '}
                                        ·{' '}
                                        {slot.patchResult.verificationLog.some((l) =>
                                          l.includes('Reusable Repels')
                                        )
                                          ? t.patchedModules.repelOn
                                          : t.patchedModules.repelOff}{' '}
                                        ·{' '}
                                        {slot.patchResult.verificationLog.some((l) =>
                                          l.includes('Auto-RTC Wall Clock')
                                        )
                                          ? t.patchedModules.rtcOn
                                          : t.patchedModules.rtcOff}
                                      </p>
                                    </div>

                                    <div className="flex flex-col sm:flex-row gap-2.5">
                                      <button
                                        type="button"
                                        onClick={() => handleDownloadPatchedGba(regionId)}
                                        className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#051B12] bg-[#34D399] hover:bg-[#2BC08A] rounded-lg transition-colors cursor-pointer"
                                      >
                                        <Download className="w-4 h-4" />
                                        {t.downloadGba}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDownloadIps(regionId)}
                                        className="inline-flex items-center justify-center gap-1.5 px-4 py-3 text-xs font-medium text-[#D1F5E5] bg-[#143026] hover:bg-[#1A3E31] border border-[#25634A] rounded-lg transition-colors cursor-pointer"
                                      >
                                        <FileCode2 className="w-3.5 h-3.5" />
                                        {t.downloadIps}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="bg-[#1F1A10] border border-[#5B451B] rounded-xl p-5 space-y-4">
                                <div className="space-y-1.5">
                                  <div className="flex items-center gap-2 text-sm font-semibold text-[#FBBF24]">
                                    <Microscope className="w-4 h-4 shrink-0" />
                                    <span>{t.calibrationTitle}</span>
                                  </div>
                                  <p className="text-xs text-[#E8D5B0] leading-relaxed">
                                    {t.calibrationBody}
                                  </p>
                                </div>

                                <div className="flex flex-col sm:flex-row gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadDissection(regionId)}
                                    className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#1A1305] bg-[#FBBF24] hover:bg-[#F59E0B] rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Download className="w-4 h-4" />
                                    {t.downloadTxt}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyDissection(regionId)}
                                    className="inline-flex items-center justify-center gap-1.5 px-4 py-3 text-xs font-medium text-[#FDE68A] bg-[#2C2414] hover:bg-[#3A2F1B] border border-[#6B5322] rounded-lg transition-colors cursor-pointer"
                                  >
                                    {copiedRegion === regionId ? (
                                      <>
                                        <Check className="w-3.5 h-3.5 text-[#34D399]" />
                                        {t.copied}
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3.5 h-3.5" />
                                        {t.copyDump}
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Right column: Live Emerald Preview */}
                          <div className="lg:col-span-5 lg:border-l lg:border-[#1B2B25] lg:pl-7 space-y-3.5">
                            <div>
                              <h3 className="text-sm font-semibold text-white">
                                {t.previewTitle}
                              </h3>
                              <p className="text-xs text-[#8E9BB0] mt-1 leading-relaxed">
                                {t.previewDesc}
                              </p>
                            </div>
                            <EmeraldPreview target={regionId} uiLang={uiLang} />
                          </div>
                        </div>

                        {/* Collapsible Binary Detail + Optional .txt Export */}
                        <div className="pt-4 border-t border-[#1D2D27] flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              updateSlot(regionId, { showDissection: !slot.showDissection })
                            }
                            className="inline-flex items-center gap-2 text-xs font-semibold text-[#9BA8BE] hover:text-white cursor-pointer"
                          >
                            <Microscope className="w-4 h-4 text-[#34D399]" />
                            <span>{t.dissectorTitle}</span>
                            {slot.showDissection ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {slot.showDissection && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleCopyDissection(regionId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-[#9BA8BE] hover:text-white border rounded cursor-pointer bg-[#131D1A] border-[#233831]"
                              >
                                {copiedRegion === regionId ? (
                                  <Check className="w-3 h-3 text-[#34D399]" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                {copiedRegion === regionId ? t.copied : t.copyDump}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadDissection(regionId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-[#9BA8BE] hover:text-white border rounded cursor-pointer bg-[#131D1A] border-[#233831]"
                              >
                                <Download className="w-3 h-3" />
                                {t.downloadTxt}
                              </button>
                            </div>
                          )}
                        </div>

                        {slot.showDissection && (
                          <pre className="p-4 rounded-lg bg-[#090C11] border border-[#1B2B25] text-[11px] font-mono leading-5 text-[#DCE3F0] overflow-x-auto max-h-80 overflow-y-auto">
                            <code>
                              {slot.patchResult
                                ? `${slot.patchResult.verificationLog.join('\n')}\n\n${slot.analysis.diagnosticSummary}`
                                : slot.analysis.diagnosticSummary}
                            </code>
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  FileCode2,
  Languages,
  Microscope,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { formatHex } from '../lib/gbaRomEngine';
import {
  analyzeLeafGreenRom,
  LeafGreenAnalysisResult,
  LeafGreenTargetId,
  parseLeafGreenHeader,
} from '../lib/leafGreenRomEngine';
import { buildLeafGreenPatch, LeafGreenPatchResult } from '../lib/leafGreenPatcher';
import { UiLang } from '../lib/i18n';
import { LeafGreenPreview } from './LeafGreenPreview';

interface LeafGreenSlotState {
  analysis: LeafGreenAnalysisResult | null;
  patchResult: LeafGreenPatchResult | null;
  selectedFreeSpace: number;
  enableEvIvScreen: boolean;
  censorEggIv: boolean;
  enableReusableRepel: boolean;
  errorMsg: string | null;
  isScanning: boolean;
  isPatching: boolean;
  showDissection: boolean;
}

const createInitialLgSlot = (): LeafGreenSlotState => ({
  analysis: null,
  patchResult: null,
  selectedFreeSpace: 0,
  enableEvIvScreen: true,
  censorEggIv: false,
  enableReusableRepel: true,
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

/** Bespoke geometric LeafGreen emblem */
export function LeafGreenMark({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M19.5 4.5C13.5 4.5 7.5 7.5 5.2 13.4C4.5 15.2 4.3 17.2 4.5 19.5C6.8 19.7 8.8 19.5 10.6 18.8C16.5 16.5 19.5 10.5 19.5 4.5Z"
        fill="url(#leafGreenGrad)"
        stroke="#34D399"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M5 19L15.5 8.5"
        stroke="#A7F3D0"
        strokeOpacity="0.7"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <path
        d="M10.5 13.5H14.5M12.5 11.5V7.8"
        stroke="#A7F3D0"
        strokeOpacity="0.45"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
      <defs>
        <linearGradient id="leafGreenGrad" x1="19" y1="4.5" x2="5" y2="19.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="#34D399" />
          <stop offset="1" stopColor="#065F46" />
        </linearGradient>
      </defs>
    </svg>
  );
}

interface LeafGreenPageProps {
  uiLang: UiLang;
  onChangeUiLang: (lang: UiLang) => void;
  onBackToHoenn: () => void;
  onOpenGuide: () => void;
  onOpenPreview: () => void;
  embedded?: boolean;
  edition?: 'LEAFGREEN' | 'FIRERED';
}

const LG_COPY = {
  es: {
    bannerSubtitle: 'Pokémon GBA · Verde Hoja',
    bannerTitle: 'Pantalla de EV-IV',
    toolbarBrand: 'Verde Hoja EV-IV',
    backBtn: 'Rubí / Zafiro',
    backBtnShort: 'R/Z',
    previewBtn: 'Vista previa',
    previewBtnShort: 'Previa',
    guideBtn: 'Guía',
    langSelectLabel: 'Idioma de la aplicación',
    prompt:
      'Parcheador aislado para Pokémon Verde Hoja (motor pokefirered · 29/29 símbolos). Selecciona tu ROM base limpia sin modificación en español (BPGS) o inglés (BPGE).',
    collapsedHint: 'Toca para abrir',
    openHint: 'Abierto',
    anotherRom: 'Cambiar ROM',
    scanning: (label: string) => `Analizando ROM ${label}...`,
    dropTitle: (code: string) => `Coloca aquí tu ROM base limpia ${code} (.gba)`,
    dropHint: (code: string) =>
      `Acepta archivos ${code} sin modificación (16 MB). Verifica automáticamente las 29 rutinas y punteros nativos de Verde Hoja antes de parchar.`,
    selectBtn: (code: string) => `Seleccionar ROM ${code} (.gba)`,
    checkTitle: (label: string) => `Verificación nativa · ${label}`,
    patchReady: 'LISTO PARA PARCHAR',
    coreMissing: (n: number) => `Faltan ${n}`,
    freeSpace: 'Espacio libre (0xFF)',
    evIvScreenLabel: 'Incluir pantalla nativa EV-IV',
    evIvScreenDesc: 'Añade la pantalla EV-IV y sus colores de Naturaleza. Repelentes sigue siendo independiente.',
    eggCensorLabel: 'Ocultar IVs y Naturaleza en Huevos como "?" (mostrar solo pasos)',
    eggCensorDesc: 'Si está desactivado, verás los IVs reales del Huevo además de los pasos y ciclos para eclosionar.',
    reusableRepelLabel: 'Repelentes reutilizables al acabarse (aviso [!] Sí / No)',
    reusableRepelDesc:
      'Al terminarse cualquier repelente muestra un aviso corto para aplicar otro igual o el siguiente disponible en tu mochila.',
    reusableRepelMissing: 'No disponible en esta ROM (no se localizó UpdateRepelCounter).',
    patchBtn: (code: string) => `Aplicar parche EV-IV nativo (${code})`,
    patchingBtn: 'Ensamblando Thumb-1...',
    patchedTitle: 'Parche aplicado correctamente',
    patchedControls:
      'En el emulador: entra a Datos → página de Habilidades (o en un Huevo) y pulsa A para abrir EV-IV. Pulsa A o B para volver.',
    patchedModules: {
      evIvOn: 'Pantalla EV-IV y Naturalezas: Incluidas',
      evIvOff: 'Pantalla EV-IV y Naturalezas: Omitidas',
      natures: 'Naturalezas rojo/azul: Incluido',
      repelOn: 'Repelentes Sí/No: Activado',
      repelOff: 'Repelentes Sí/No: Desactivado',
    },
    downloadGba: 'Descargar ROM parcheada (.gba)',
    downloadIps: 'Descargar parche .ips',
    calibrationTitle: 'Símbolos incompletos en esta ROM',
    calibrationBody:
      'Esta ROM no coincide con una ROM base limpia estándar o está modificada. Copia o descarga el análisis (.txt) para revisar qué símbolo faltó.',
    copyDump: 'Copiar análisis',
    copied: 'Copiado',
    downloadTxt: 'Descargar .txt',
    previewTitle: 'Vista previa en emulador (Verde Hoja)',
    previewDesc:
      'Usa ventanas nativas BG0, Paleta 14 con rayas amarillas nativas, etiquetas e IVs coloreados por Naturaleza (rojo sube, azul baja) y cajas crema.',
    dissectorTitle: 'Detalle técnico binario (pokefirered Thumb-1)',
    footer:
      '100 % local en tu navegador · Página aparte para Pokémon Verde Hoja (BPGS / BPGE) · Sin tocar Rubí ni Zafiro',
    errors: {
      invalidSize:
        'El archivo no parece una ROM de GBA válida (debe pesar entre 1 MB y 32 MB).',
      wrongLeafGreenRegion: (uploaded: string, expected: string) =>
        `Esta ROM es Verde Hoja ${uploaded}, pero abriste el bloque ${expected}. Abre el acordeón de ${uploaded} para mantenerlos separados.`,
      wrongGame: (code: string, expected: string) =>
        `La ROM cargada (${code}) no es Pokémon Verde Hoja ${expected}. Usa una ROM base limpia sin modificación (${expected}).`,
      readFailed: 'No se pudo leer el archivo binario. Verifica que sea una ROM .gba válida.',
      copyFailed: 'No se pudo copiar al portapapeles. Usa el botón Descargar .txt.',
      patchFailed: (msg: string) => `Error al construir el parche: ${msg}`,
    },
    regions: {
      BPGS: {
        code: 'BPGS' as LeafGreenTargetId,
        label: 'Español (BPGS)',
        gameTitle: 'Pokémon Edición Verde Hoja',
        revisions: 'España · Rev 0 / Rev 1',
        status: 'Parcheador activo',
        description:
          'Bloque dedicado para Pokémon Edición Verde Hoja en español (BPGS). Inyecta el visor (A) EV-IV con diseño nativo amarillo a rayas, badges y tablas nativas de Naturaleza y Tipo.',
      },
      BPGE: {
        code: 'BPGE' as LeafGreenTargetId,
        label: 'Inglés (BPGE)',
        gameTitle: 'Pokémon LeafGreen Version',
        revisions: 'USA / Europe · Rev 0 / Rev 1',
        status: 'Parcheador activo',
        description:
          'Bloque dedicado para Pokémon LeafGreen en inglés (BPGE). Escanea dinámicamente las 29 rutinas pokefirered y aplica el visor (A) EV-IV sin tocar Rubí ni Zafiro.',
      },
      BPRS: {
        code: 'BPRS' as LeafGreenTargetId,
        label: 'Español (BPRS)',
        gameTitle: 'Pokémon Edición Rojo Fuego',
        revisions: 'España · Rev 0 / Rev 1',
        status: 'Parcheador activo',
        description:
          'Bloque dedicado para Pokémon Edición Rojo Fuego en español (BPRS). Inyecta el visor (A) EV-IV nativo con naturalezas a color y repelentes reutilizables (29/29 símbolos pokefirered verificados).',
      },
      BPRE: {
        code: 'BPRE' as LeafGreenTargetId,
        label: 'Inglés (BPRE)',
        gameTitle: 'Pokémon FireRed Version',
        revisions: 'USA / Europe · Rev 0 / Rev 1',
        status: 'Parcheador activo',
        description:
          'Bloque dedicado para Pokémon FireRed en inglés (BPRE). Escanea dinámicamente las 29 rutinas pokefirered y aplica EV-IV, naturalezas a color y repelentes reutilizables en total aislamiento.',
      },
    },
    fireRedPrompt:
      'Parcheador aislado para Pokémon Rojo Fuego (motor pokefirered · 29/29 símbolos verificados). Selecciona tu ROM base limpia sin modificación en español (BPRS) o inglés (BPRE).',
    fireRedDropHint: (code: string) =>
      `Acepta archivos ${code} sin modificación (16 MB). Verifica automáticamente las 29 rutinas y punteros nativos de Rojo Fuego antes de parchar.`,
    fireRedPreviewTitle: 'Vista previa en emulador (Rojo Fuego)',
    fireRedWrongEdition: (uploaded: string, expected: string) =>
      `Esta ROM es ${uploaded}, pero abriste el bloque ${expected}. Cambia a su pestaña correspondiente en Kanto para mantener cada edición separada.`,
    fireRedWrongGame: (code: string, expected: string) =>
      `La ROM cargada (${code}) no es Pokémon Rojo Fuego ${expected}. Usa una ROM base limpia sin modificación (${expected}).`,
  },
  en: {
    bannerSubtitle: 'Pokémon GBA · LeafGreen',
    bannerTitle: 'EV-IV Screen',
    toolbarBrand: 'LeafGreen EV-IV',
    backBtn: 'Ruby / Sapphire',
    backBtnShort: 'R/S',
    previewBtn: 'Preview',
    previewBtnShort: 'Prev',
    guideBtn: 'Guide',
    langSelectLabel: 'Application language',
    prompt:
      'Dedicated standalone page for Pokémon LeafGreen (pokefirered engine). Load your clean unmodified base ROM in Spanish (BPGS) or English (BPGE).',
    collapsedHint: 'Tap to open',
    openHint: 'Open',
    anotherRom: 'Change ROM',
    scanning: (label: string) => `Analyzing ${label} ROM...`,
    dropTitle: (code: string) => `Drop your clean base ${code} ROM here (.gba)`,
    dropHint: (code: string) =>
      `Accepts clean unmodified ${code} ROMs (16 MB). Dynamically verifies all 29 native LeafGreen routines and pointers before patching.`,
    selectBtn: (code: string) => `Select ${code} ROM (.gba)`,
    checkTitle: (label: string) => `Native verification · ${label}`,
    patchReady: 'READY TO PATCH',
    coreMissing: (n: number) => `Missing ${n}`,
    freeSpace: 'Free space (0xFF)',
    evIvScreenLabel: 'Include native EV-IV screen',
    evIvScreenDesc: 'Adds the EV-IV screen and Nature colors. Repel remains an independent module.',
    eggCensorLabel: 'Censor Egg IVs & Nature as "?" (show hatch steps only)',
    eggCensorDesc: 'When disabled, Eggs show full IVs alongside remaining hatch steps and cycles.',
    reusableRepelLabel: 'Reusable Repels when worn off ([!] Yes / No prompt)',
    reusableRepelDesc:
      'Shows a compact Yes/No warning when any Repel runs out to reuse the same kind or the next available in your Bag.',
    reusableRepelMissing: 'Unavailable in this ROM (UpdateRepelCounter was not found).',
    patchBtn: (code: string) => `Apply native EV-IV patch (${code})`,
    patchingBtn: 'Assembling Thumb-1...',
    patchedTitle: 'Patch applied cleanly',
    patchedControls:
      'In emulator: open Summary → Skills page (or an Egg) and press A to open EV-IV. Press A or B to return.',
    patchedModules: {
      evIvOn: 'EV-IV screen and Natures: Included',
      evIvOff: 'EV-IV screen and Natures: Omitted',
      natures: 'Red/blue natures: Built-in',
      repelOn: 'Yes/No Repels: Enabled',
      repelOff: 'Yes/No Repels: Disabled',
    },
    downloadGba: 'Download patched ROM (.gba)',
    downloadIps: 'Download .ips patch',
    calibrationTitle: 'Incomplete symbols in this ROM',
    calibrationBody:
      'This ROM does not match a clean unmodified base ROM or has conflicting hooks. Copy or download the .txt report to inspect missing symbols.',
    copyDump: 'Copy analysis',
    copied: 'Copied',
    downloadTxt: 'Download .txt',
    previewTitle: 'Emulator preview (LeafGreen)',
    previewDesc:
      'Uses native BG0 windows, custom Palette 14 with LeafGreen yellow stripes, nature-colored stat pills & IVs (red +10%, blue -10%), and cream value boxes.',
    dissectorTitle: 'Binary technical breakdown (pokefirered Thumb-1)',
    footer:
      '100% local in your browser · Dedicated Pokémon LeafGreen page (BPGS / BPGE) · Ruby & Sapphire untouched',
    errors: {
      invalidSize:
        'This file does not look like a valid GBA ROM (must be between 1 MB and 32 MB).',
      wrongLeafGreenRegion: (uploaded: string, expected: string) =>
        `This ROM is ${uploaded}, but you opened ${expected}. Switch to the ${uploaded} block to keep editions and languages separate.`,
      wrongGame: (code: string, expected: string) =>
        `The uploaded ROM (${code}) is not Pokémon LeafGreen ${expected}. Please upload a clean unmodified base ROM (${expected}).`,
      readFailed: 'Could not read the binary file. Make sure it is a valid .gba ROM.',
      copyFailed: 'Could not copy to clipboard. Use the Download .txt button instead.',
      patchFailed: (msg: string) => `Patch build error: ${msg}`,
    },
    regions: {
      BPGS: {
        code: 'BPGS' as LeafGreenTargetId,
        label: 'Spanish (BPGS)',
        gameTitle: 'Pokémon Edición Verde Hoja',
        revisions: 'Spain · Rev 0 / Rev 1',
        status: 'Patcher active',
        description:
          'Dedicated profile for Spanish Pokémon LeafGreen (BPGS). Injects the native (A) EV-IV viewer with authentic yellow-striped cards, pill badges, and native Nature/Type tables.',
      },
      BPGE: {
        code: 'BPGE' as LeafGreenTargetId,
        label: 'English (BPGE)',
        gameTitle: 'Pokémon LeafGreen Version',
        revisions: 'USA / Europe · Rev 0 / Rev 1',
        status: 'Patcher active',
        description:
          'Dedicated profile for English Pokémon LeafGreen (BPGE). Dynamically scans all 29 pokefirered routines and injects the (A) EV-IV viewer in complete isolation.',
      },
      BPRS: {
        code: 'BPRS' as LeafGreenTargetId,
        label: 'Spanish (BPRS)',
        gameTitle: 'Pokémon Edición Rojo Fuego',
        revisions: 'Spain · Rev 0 / Rev 1',
        status: 'Patcher active',
        description:
          'Dedicated profile for Spanish Pokémon FireRed (BPRS). Injects the native (A) EV-IV viewer with colored natures and reusable repels (29/29 pokefirered symbols verified).',
      },
      BPRE: {
        code: 'BPRE' as LeafGreenTargetId,
        label: 'English (BPRE)',
        gameTitle: 'Pokémon FireRed Version',
        revisions: 'USA / Europe · Rev 0 / Rev 1',
        status: 'Patcher active',
        description:
          'Dedicated profile for English Pokémon FireRed (BPRE). Dynamically scans all 29 pokefirered routines and injects EV-IV, colored natures, and reusable repels in full isolation.',
      },
    },
    fireRedPrompt:
      'Dedicated patcher for Pokémon FireRed (pokefirered engine · 29/29 verified symbols). Load your clean unmodified base ROM in Spanish (BPRS) or English (BPRE).',
    fireRedDropHint: (code: string) =>
      `Accepts clean unmodified ${code} ROMs (16 MB). Dynamically verifies all 29 native FireRed routines and pointers before patching.`,
    fireRedPreviewTitle: 'Emulator preview (FireRed)',
    fireRedWrongEdition: (uploaded: string, expected: string) =>
      `This ROM is ${uploaded}, but you opened ${expected}. Switch to its matching Kanto tab to keep editions separate.`,
    fireRedWrongGame: (code: string, expected: string) =>
      `The uploaded ROM (${code}) is not Pokémon FireRed ${expected}. Please upload a clean unmodified base ROM (${expected}).`,
  },
} as const;

export const LeafGreenPage: React.FC<LeafGreenPageProps> = ({
  uiLang,
  onChangeUiLang,
  onBackToHoenn,
  onOpenGuide,
  onOpenPreview,
  embedded = false,
  edition = 'LEAFGREEN',
}) => {
  const isFireRed = edition === 'FIRERED';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = useRef<LeafGreenTargetId>(isFireRed ? 'BPRS' : 'BPGS');

  const [openAccordionByEd, setOpenAccordionByEd] = useState<
    Record<'LEAFGREEN' | 'FIRERED', LeafGreenTargetId | null>
  >({
    LEAFGREEN: null,
    FIRERED: null,
  });
  const openAccordion = openAccordionByEd[edition];
  const setOpenAccordion = (
    updater:
      | LeafGreenTargetId
      | null
      | ((cur: LeafGreenTargetId | null) => LeafGreenTargetId | null)
  ) => {
    setOpenAccordionByEd((prev) => ({
      ...prev,
      [edition]: typeof updater === 'function' ? updater(prev[edition]) : updater,
    }));
  };

  const [draggingRegion, setDraggingRegion] = useState<LeafGreenTargetId | null>(null);
  const [copiedRegion, setCopiedRegion] = useState<LeafGreenTargetId | null>(null);
  const [slots, setSlots] = useState<Record<LeafGreenTargetId, LeafGreenSlotState>>({
    BPGS: createInitialLgSlot(),
    BPGE: createInitialLgSlot(),
    BPRS: createInitialLgSlot(),
    BPRE: createInitialLgSlot(),
  });

  const t = LG_COPY[uiLang];

  const updateSlot = (region: LeafGreenTargetId, patch: Partial<LeafGreenSlotState>) => {
    setSlots((prev) => ({
      ...prev,
      [region]: { ...prev[region], ...patch },
    }));
  };

  const triggerFilePicker = (region: LeafGreenTargetId) => {
    uploadTargetRef.current = region;
    fileInputRef.current?.click();
  };

  const handleLoadRom = async (region: LeafGreenTargetId, file: File) => {
    updateSlot(region, { errorMsg: null, patchResult: null });

    if (file.size < 0x100000 || file.size > 32 * 1024 * 1024 + 4096) {
      updateSlot(region, { errorMsg: t.errors.invalidSize });
      return;
    }

    updateSlot(region, { isScanning: true });
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const header = parseLeafGreenHeader(bytes, file.name);

      if (header.detectedTarget !== region) {
        if (header.detectedTarget !== 'OTHER') {
          updateSlot(region, {
            errorMsg: isFireRed
              ? t.fireRedWrongEdition(
                  t.regions[header.detectedTarget].label,
                  t.regions[region].label
                )
              : t.errors.wrongLeafGreenRegion(
                  t.regions[header.detectedTarget].label,
                  t.regions[region].label
                ),
          });
        } else {
          updateSlot(region, {
            errorMsg: isFireRed
              ? t.fireRedWrongGame(header.gameCode, t.regions[region].label)
              : t.errors.wrongGame(header.gameCode, t.regions[region].label),
          });
        }
        return;
      }

      const result = analyzeLeafGreenRom(bytes, file.name, region);
      updateSlot(region, {
        analysis: result,
        patchResult: null,
        selectedFreeSpace: result.selectedFreeSpace,
        showDissection: !result.symbols.patcherCalibrated,
        errorMsg: null,
      });
    } catch {
      updateSlot(region, { errorMsg: t.errors.readFailed });
    } finally {
      updateSlot(region, { isScanning: false });
    }
  };

  const handleApplyPatch = (region: LeafGreenTargetId) => {
    const slot = slots[region];
    if (!slot.analysis || !slot.analysis.symbols.patcherCalibrated) return;

    updateSlot(region, { isPatching: true, errorMsg: null });
    try {
      const result = buildLeafGreenPatch(slot.analysis, {
        target: region,
        freeSpaceAddress: slot.selectedFreeSpace || slot.analysis.selectedFreeSpace,
        enableEvIvScreen: slot.enableEvIvScreen,
        censorEggIv: slot.censorEggIv,
        enableReusableRepel:
          slot.enableReusableRepel && Boolean(slot.analysis.repelSymbols?.ready),
      });
      updateSlot(region, { patchResult: result, errorMsg: null });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      updateSlot(region, { errorMsg: t.errors.patchFailed(msg), patchResult: null });
    } finally {
      updateSlot(region, { isPatching: false });
    }
  };

  const handleDownloadPatchedGba = (region: LeafGreenTargetId) => {
    const slot = slots[region];
    if (!slot.analysis || !slot.patchResult) return;
    const base = slot.analysis.header.fileName.replace(/\.gba$/i, '');
    const hasRepel = slot.patchResult.verificationLog.some((l) =>
      l.startsWith('Reusable Repels: ON')
    );
    const suffix = slot.enableEvIvScreen
      ? hasRepel
        ? `_EV-IV_REPEL_${region}`
        : `_EV-IV_v2_${region}`
      : hasRepel
        ? `_REPEL_${region}`
        : `_${region}`;
    downloadBlob(slot.patchResult.patchedRom, `${base}${suffix}.gba`);
  };

  const handleDownloadIps = (region: LeafGreenTargetId) => {
    const slot = slots[region];
    if (!slot.analysis || !slot.patchResult) return;
    const base = slot.analysis.header.fileName.replace(/\.gba$/i, '');
    const hasRepel = slot.patchResult.verificationLog.some((l) =>
      l.startsWith('Reusable Repels: ON')
    );
    const suffix = slot.enableEvIvScreen
      ? hasRepel
        ? `_EV-IV_REPEL_${region}`
        : `_EV-IV_v2_${region}`
      : hasRepel
        ? `_REPEL_${region}`
        : `_${region}`;
    downloadBlob(slot.patchResult.ipsPatch, `${base}${suffix}.ips`);
  };

  const handleCopyDissection = async (region: LeafGreenTargetId) => {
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

  const handleDownloadDissection = (region: LeafGreenTargetId) => {
    const analysis = slots[region].analysis;
    if (!analysis?.diagnosticSummary) return;
    const base = analysis.header.fileName.replace(/\.gba$/i, '');
    downloadText(analysis.diagnosticSummary, `${base}_dissection_${analysis.target}.txt`);
  };

  const targets: LeafGreenTargetId[] = isFireRed ? ['BPRS', 'BPRE'] : ['BPGS', 'BPGE'];
  const theme = isFireRed
    ? {
        openCard: 'bg-[#1A120E] border-[#F97316]/55 shadow-[0_12px_36px_rgba(0,0,0,0.45)]',
        closedCard: 'bg-[#10151D] border-[#232C3C] hover:border-[#5C3118]',
        focusRing: 'focus-visible:ring-[#F97316]',
        codeEs: 'text-[#FB923C]',
        codeEn: 'text-[#FDBA74]',
        divider: 'bg-[#3C2418]',
        statusText: 'text-[#FB923C]',
        chevronOpen: 'bg-[#EA580C]/20 border-[#F97316]/45 text-white',
        panelBorder: 'border-[#331F15]',
        descBorder: 'border-[#2B1A12]',
        dropActive: 'border-[#F97316] bg-[#21140D]',
        dropIdle: 'border-[#472A1A] bg-[#120D0A] hover:border-[#FB923C]/60',
        dropIconWrap: 'bg-[#26160D] border-[#4A2816]',
        dropIcon: 'text-[#FB923C]',
        selectBtn: 'bg-[#EA580C] hover:bg-[#C2410C]',
        checkDivider: 'divide-[#2C1C14] border-[#2C1C14]',
        toggleCard: 'bg-[#16100C] border-[#382317]',
        checkboxAccent: 'accent-[#F97316]',
        primaryBtn:
          'text-white bg-[#EA580C] hover:bg-[#C2410C] shadow-[0_8px_24px_rgba(234,88,12,0.25)]',
        previewBorder: 'lg:border-[#2C1C14]',
        microscopeIcon: 'text-[#FB923C]',
        dissectorBtn: 'bg-[#1E140E] border-[#3B2518]',
      }
    : {
        openCard: 'bg-[#101816] border-[#10B981]/55 shadow-[0_12px_36px_rgba(0,0,0,0.45)]',
        closedCard: 'bg-[#10151D] border-[#232C3C] hover:border-[#2C4A3E]',
        focusRing: 'focus-visible:ring-[#10B981]',
        codeEs: 'text-[#34D399]',
        codeEn: 'text-[#6EE7B7]',
        divider: 'bg-[#253832]',
        statusText: 'text-[#34D399]',
        chevronOpen: 'bg-[#059669]/20 border-[#10B981]/45 text-white',
        panelBorder: 'border-[#1D2D27]',
        descBorder: 'border-[#1A2823]',
        dropActive: 'border-[#10B981] bg-[#0E1E19]',
        dropIdle: 'border-[#253C33] bg-[#0B1110] hover:border-[#34D399]/60',
        dropIconWrap: 'bg-[#13241E] border-[#224438]',
        dropIcon: 'text-[#34D399]',
        selectBtn: 'bg-[#059669] hover:bg-[#047857]',
        checkDivider: 'divide-[#1B2B25] border-[#1B2B25]',
        toggleCard: 'bg-[#0D1614] border-[#1E332B]',
        checkboxAccent: 'accent-[#10B981]',
        primaryBtn:
          'text-[#051B12] bg-[#34D399] hover:bg-[#2BC08A] shadow-[0_8px_24px_rgba(16,185,129,0.22)]',
        previewBorder: 'lg:border-[#1B2B25]',
        microscopeIcon: 'text-[#34D399]',
        dissectorBtn: 'bg-[#131D1A] border-[#233831]',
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

      {!embedded && (
        <>
          {/* TOP HERO BANNER — LeafGreen Emerald Theme */}
          <div className="relative overflow-hidden bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.22),transparent_68%)]">
            <div className="max-w-[960px] mx-auto px-4 sm:px-6 pt-8 pb-6 sm:pt-10 sm:pb-8 text-center space-y-2">
              <div className="inline-flex items-center justify-center gap-2 text-xs font-mono font-semibold uppercase tracking-[0.2em] text-[#34D399]">
                <LeafGreenMark className="w-4 h-4" />
                <span>{t.bannerSubtitle}</span>
              </div>
              <h1 className="text-3xl sm:text-4xl md:text-[42px] font-bold tracking-tight text-white leading-tight">
                {t.bannerTitle}
              </h1>
            </div>
          </div>

      {/* STICKY TOOLBAR */}
      <header className="sticky top-0 z-30 border-y border-[#1C2D27] bg-[#0B0E14]/95 backdrop-blur-md">
        <div className="max-w-[960px] mx-auto px-3 sm:px-6 h-14 sm:h-15 flex items-center justify-between gap-1.5 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
            <button
              type="button"
              onClick={onBackToHoenn}
              title={t.backBtn}
              aria-label={t.backBtn}
              className="inline-flex items-center gap-1 sm:gap-1.5 h-9 sm:h-10 px-2 sm:px-3 text-xs font-semibold text-[#E6ECF5] hover:text-white bg-[#131924] hover:bg-[#1B2433] border border-[#2A3548] hover:border-[#3E4E68] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#FB7185] shrink-0" />
              <span className="sm:hidden">{t.backBtnShort}</span>
              <span className="hidden sm:inline">{t.backBtn}</span>
            </button>

            <div className="hidden md:flex items-center gap-2 min-w-0">
              <LeafGreenMark className="w-4 h-4 shrink-0" />
              <span
                className="text-sm sm:text-base font-bold tracking-tight text-white truncate"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {t.toolbarBrand}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenPreview}
              title={t.previewBtn}
              aria-label={t.previewBtn}
              className="inline-flex items-center gap-1 sm:gap-1.5 h-9 sm:h-10 px-2 sm:px-3.5 text-xs font-semibold text-[#E6ECF5] hover:text-white bg-[#131924] hover:bg-[#1B2433] border border-[#2A3548] hover:border-[#3E4E68] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5 shrink-0 text-[#34D399]" />
              <span className="sm:hidden">{t.previewBtnShort}</span>
              <span className="hidden sm:inline">{t.previewBtn}</span>
            </button>

            <button
              type="button"
              onClick={onOpenGuide}
              className="inline-flex items-center gap-1 sm:gap-1.5 h-9 sm:h-10 px-2 sm:px-3.5 text-xs font-semibold text-[#E6ECF5] hover:text-white bg-[#131924] hover:bg-[#1B2433] border border-[#2A3548] hover:border-[#3E4E68] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0 text-[#34D399]" />
              <span>{t.guideBtn}</span>
            </button>

            <div className="relative flex items-center">
              <Languages
                aria-hidden="true"
                className="w-3.5 h-3.5 text-[#8E9BB0] absolute left-2 sm:left-2.5 pointer-events-none"
              />
              <select
                aria-label={t.langSelectLabel}
                value={uiLang}
                onChange={(e) => {
                  onChangeUiLang(e.target.value as UiLang);
                  setSlots((prev) => ({
                    BPGS: { ...prev.BPGS, errorMsg: null },
                    BPGE: { ...prev.BPGE, errorMsg: null },
                    BPRS: { ...prev.BPRS, errorMsg: null },
                    BPRE: { ...prev.BPRE, errorMsg: null },
                  }));
                }}
                className="h-9 sm:h-10 pl-7 sm:pl-8 pr-6 sm:pr-7 text-xs font-semibold text-[#E6ECF5] bg-[#131924] hover:bg-[#1B2433] border border-[#2A3548] hover:border-[#3E4E68] rounded-lg transition-colors cursor-pointer appearance-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]"
              >
                <option value="es">Español</option>
                <option value="en">English</option>
              </select>
              <ChevronDown
                aria-hidden="true"
                className="w-3.5 h-3.5 text-[#8E9BB0] absolute right-1.5 sm:right-2 pointer-events-none"
              />
            </div>
          </div>
        </div>
      </header>
        </>
      )}

      {/* MAIN LEAFGREEN WORKSPACE */}
      <div
        className={
          embedded
            ? 'space-y-6'
            : 'flex-1 max-w-[960px] w-full mx-auto px-4 sm:px-6 py-7 sm:py-9 space-y-6'
        }
      >
        <p className="text-xs sm:text-sm text-[#9BA8BE] text-center sm:text-left">
          {isFireRed ? t.fireRedPrompt : t.prompt}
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
                  { name: 'gBaseStats + NatureTable', addr: sym.gNatureNamePointers && sym.gBaseStats ? sym.gNatureNamePointers : 0 },
                  { name: 'gTypeNames (7-byte FRLG)', addr: sym.gTypeNames },
                  { name: 'GetMonData / ConvInt / PlaySE', addr: sym.getMonData && sym.convertIntToDecimalString && sym.playSE ? sym.getMonData : 0 },
                  { name: 'AddTextPrinterParameterized3', addr: sym.addTextPrinter3 },
                  { name: 'BG0 Window API (Add/Rem/Fill/Rect/Copy)', addr: sym.addWindow && sym.removeWindow && sym.fillWindowPixelBuffer && sym.fillWindowPixelRect && sym.copyWindowToVram && sym.putWindowTilemap && sym.clearWindowTilemap ? sym.addWindow : 0 },
                  { name: 'BG0 Tilemap + Palette 14 (LoadPalette)', addr: sym.fillBgTilemapBufferRect0 && sym.scheduleBgCopyTilemapToVram && sym.loadPalette ? sym.loadPalette : 0 },
                  { name: 'HP/EXP Bar OAM Sprites', addr: sym.sHpBarSpritesPtr && sym.sExpBarSpritesPtr ? sym.sHpBarSpritesPtr : 0 },
                  { name: 'Task_HandleInput + Button A Hook', addr: sym.buttonAHookAddr && sym.taskHandleInputExitAddr ? sym.buttonAHookAddr : 0 },
                  { name: 'Page 2 EV-IV (A) Badge (PrintControls)', addr: sym.printControlsTailAddr },
                  {
                    name: 'UpdateRepelCounter (Repelentes Sí/No)',
                    addr: slot.analysis?.repelSymbols?.ready
                      ? slot.analysis.repelSymbols.updateRepelCounterAddr
                      : 0,
                  },
                ]
              : [];

            return (
              <section
                key={regionId}
                className={`rounded-xl border transition-colors overflow-hidden ${
                  isOpen ? theme.openCard : theme.closedCard
                }`}
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`lg-region-panel-${regionId}`}
                  onClick={() => setOpenAccordion((cur) => (cur === regionId ? null : regionId))}
                  className={`w-full min-h-[76px] px-5 sm:px-6 py-4 flex items-center justify-between gap-4 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset ${theme.focusRing}`}
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <span
                      className={`font-mono text-sm sm:text-base font-bold tracking-wider shrink-0 ${
                        regionId === 'BPGS' || regionId === 'BPRS' ? theme.codeEs : theme.codeEn
                      }`}
                    >
                      {meta.code}
                    </span>

                    <span aria-hidden="true" className={`w-px h-7 ${theme.divider} shrink-0`} />

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <h2 className="text-base sm:text-lg font-bold text-white truncate">
                          {meta.label}
                        </h2>
                        <span className={`text-xs font-medium inline-flex items-center gap-1 ${theme.statusText}`}>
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
                          ? theme.chevronOpen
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
                    id={`lg-region-panel-${regionId}`}
                    className={`border-t ${theme.panelBorder} px-5 sm:px-6 py-6 space-y-6`}
                  >
                    <p className={`text-xs text-[#9BA8BE] leading-relaxed pb-4 border-b ${theme.descBorder}`}>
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
                          isDragging ? theme.dropActive : theme.dropIdle
                        }`}
                      >
                        <div className={`w-12 h-12 mx-auto mb-4 rounded-xl border flex items-center justify-center ${theme.dropIconWrap}`}>
                          <Upload className={`w-5 h-5 ${theme.dropIcon}`} />
                        </div>
                        <h3 className="text-base sm:text-lg font-semibold text-white">
                          {slot.isScanning ? t.scanning(meta.label) : t.dropTitle(meta.code)}
                        </h3>
                        <p className="text-xs text-[#8E9BB0] mt-2 max-w-md mx-auto leading-relaxed">
                          {isFireRed ? t.fireRedDropHint(meta.code) : t.dropHint(meta.code)}
                        </p>
                        <div className="mt-6">
                          <span className={`inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-semibold text-white rounded-lg transition-colors ${theme.selectBtn}`}>
                            {t.selectBtn(meta.code)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                          {/* Left column: Binary Verification + Patch & Download */}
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
                                        slot.analysis.symbols.missingCore.length +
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
                                  <label className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer select-none ${theme.toggleCard}`}>
                                    <input
                                      type="checkbox"
                                      checked={slot.enableEvIvScreen}
                                      onChange={(e) =>
                                        updateSlot(regionId, {
                                          enableEvIvScreen: e.target.checked,
                                          patchResult: null,
                                        })
                                      }
                                      className={`mt-0.5 ${theme.checkboxAccent} w-4 h-4 cursor-pointer shrink-0`}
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

                                  <label className={`flex items-start gap-3 p-3.5 rounded-lg border select-none ${theme.toggleCard} ${!slot.enableEvIvScreen ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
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
                                      className={`mt-0.5 ${theme.checkboxAccent} w-4 h-4 cursor-pointer shrink-0`}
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
                                    className={`flex items-start gap-3 p-3.5 rounded-lg border select-none ${theme.toggleCard} ${
                                      slot.analysis.repelSymbols?.ready
                                        ? 'cursor-pointer'
                                        : 'opacity-70 cursor-not-allowed'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={!slot.analysis.repelSymbols?.ready}
                                      checked={
                                        Boolean(slot.analysis.repelSymbols?.ready) &&
                                        slot.enableReusableRepel
                                      }
                                      onChange={(e) =>
                                        updateSlot(regionId, {
                                          enableReusableRepel: e.target.checked,
                                          patchResult: null,
                                        })
                                      }
                                      className={`mt-0.5 ${theme.checkboxAccent} w-4 h-4 cursor-pointer shrink-0`}
                                    />
                                    <div className="space-y-0.5 text-xs">
                                      <div className="font-semibold text-[#E6ECF5]">
                                        {t.reusableRepelLabel}
                                      </div>
                                      <div className="text-[#8E9BB0] leading-relaxed">
                                        {slot.analysis.repelSymbols?.ready
                                          ? t.reusableRepelDesc
                                          : t.reusableRepelMissing}
                                      </div>
                                    </div>
                                  </label>
                                </div>

                                {!slot.patchResult ? (
                                  <button
                                    type="button"
                                    disabled={slot.isPatching}
                                    onClick={() => handleApplyPatch(regionId)}
                                    className={`w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 text-sm font-semibold disabled:opacity-60 rounded-xl transition-colors cursor-pointer ${theme.primaryBtn}`}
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
                                          {slot.patchResult.payloadSize} B · CRC {slot.patchResult.patchedCrc32}
                                        </span>
                                      </div>
                                      <p className="text-xs text-[#C7ECDD] leading-relaxed">
                                        {slot.enableEvIvScreen
                                          ? t.patchedControls
                                          : uiLang === 'es'
                                            ? 'La pantalla EV-IV no se incluyó. Los módulos opcionales se aplican según las casillas seleccionadas.'
                                            : 'The EV-IV screen was not included. Optional modules are applied according to the selected checkboxes.'}
                                      </p>
                                      <p className="text-xs text-[#86EFAC] font-medium">
                                        {slot.enableEvIvScreen
                                          ? t.patchedModules.evIvOn
                                          : t.patchedModules.evIvOff}{' '}
                                        ·{' '}
                                        {slot.patchResult.verificationLog.some((l) =>
                                          l.startsWith('Reusable Repels: ON')
                                        )
                                          ? t.patchedModules.repelOn
                                          : t.patchedModules.repelOff}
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
                              /* Fallback diagnostic export when a ROM is modified/unrecognized */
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

                          {/* Right column: Live Kanto Preview */}
                          <div className={`lg:col-span-5 lg:border-l ${theme.previewBorder} lg:pl-7 space-y-3.5`}>
                            <div>
                              <h3 className="text-sm font-semibold text-white">
                                {isFireRed ? t.fireRedPreviewTitle : t.previewTitle}
                              </h3>
                              <p className="text-xs text-[#8E9BB0] mt-1 leading-relaxed">
                                {t.previewDesc}
                              </p>
                            </div>
                            <LeafGreenPreview target={regionId} uiLang={uiLang} />
                          </div>
                        </div>

                        {/* Collapsible Binary Detail + Optional .txt Export */}
                        <div className={`pt-4 border-t ${theme.panelBorder} flex flex-wrap items-center justify-between gap-2`}>
                          <button
                            type="button"
                            onClick={() =>
                              updateSlot(regionId, { showDissection: !slot.showDissection })
                            }
                            className="inline-flex items-center gap-2 text-xs font-semibold text-[#9BA8BE] hover:text-white cursor-pointer"
                          >
                            <Microscope className={`w-4 h-4 ${theme.microscopeIcon}`} />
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
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-[#9BA8BE] hover:text-white border rounded cursor-pointer ${theme.dissectorBtn}`}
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
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-[#9BA8BE] hover:text-white border rounded cursor-pointer ${theme.dissectorBtn}`}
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

      {!embedded && (
        <footer className="border-t border-[#18202D] py-5 px-4 sm:px-6 text-center text-xs text-[#6E7D96]">
          {t.footer}
        </footer>
      )}
    </div>
  );
};

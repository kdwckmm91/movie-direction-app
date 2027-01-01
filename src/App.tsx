import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardCopy,
  Download,
  FileSpreadsheet,
  FolderPlus,
  FolderSync,
  Keyboard,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import { BulkClearModal, type BulkClearPayload } from './components/BulkClearModal';
import { BlockInspectorPane } from './components/BlockInspectorPane';
import {
  BlockPalettePane,
  buildStageItemFromPreset,
  type BlockPresetDef,
} from './components/BlockPalettePane';
import { CueSheetPane } from './components/CueSheetPane';
import { EpisodePickerPopover } from './components/EpisodePickerPopover';
import { LocalImportModal } from './components/LocalImportModal';
import { QuickCommentDock } from './components/QuickCommentDock';
import { ShortcutHelpModal } from './components/ShortcutHelpModal';
import {
  applyStageItemPatchToManifest,
  type LiveBeatRange,
  type LiveRemotionStageHandle,
  type LiveStageItemPatch,
} from './components/LiveRemotionStage';
import { VideoStage } from './components/VideoStage';
import {
  addHiddenServerEpisodeKey,
  clearHiddenServerEpisodeKeys,
  exportServerCsv,
  fetchServerEpisodes,
  fetchServerRemotionProps,
  fetchServerRenderMeta,
  fetchServerSheet,
  fetchServerSubtitles,
  getServerThumbnailUrl,
  getServerVideoUrl,
  loadHiddenServerEpisodeKeys,
  loadLocalSheetDraft,
  patchServerScriptBeat,
  removeHiddenServerEpisodeKey,
  removeLocalSheetDraft,
  saveLocalSheetDraft,
  saveServerSheet,
} from './services/directionApi';
import type {
  AnnotationType,
  CompareLayoutMode,
  CoordBaseMode,
  CueStatus,
  DirectionAnnotation,
  DirectionRow,
  DirectionSheet,
  EpisodeSummary,
  FilterMode,
  FrameCapture,
  OrientationOverride,
  RenderMeta,
  SaveState,
  SrtEntry,
  StageMode,
  VideoOrientation,
} from './types/direction';
import type { ComposedBeatPayload, EpisodeManifest, StageItem } from '@remotion-studio/types';
import { findActiveBeatAtFrame } from './utils/measureLiveStageGeometry';
import {
  buildAiPromptMarkdown,
  buildDirectionCsv,
  decodeSubtitleBytes,
  detectVideoOrientation,
  downloadDataUrl,
  downloadTextFile,
  findActiveCueIndex,
  formatAnnotationToken,
  formatTimecode,
  insertTokenAtCursor,
  isActionableDirectionRow,
  normalizeUploadedSheet,
  parseSrt,
  removeTokenFromComment,
  replaceTokenInComment,
} from './utils/directionUtils';
import {
  LAST_FOLDER_KEY,
  buildLocalEpisodeFromFiles,
  deleteFolderHandle,
  ensureDirectoryReadPermission,
  generateLocalVideoThumbnail,
  getFolderHandle,
  getLastFolderHandle,
  isHandleNotFoundError,
  peekEpisodeIdFromSheetFile,
  readRenderMetaFile,
  saveEpisodeAndLastFolderHandle,
  scanDirectoryHandle,
  type StoredFolderRecord,
} from './utils/localFolderStore';

interface AnnotationUndoEntry {
  rowId: string;
  prevComment: string;
  prevAnnotations: DirectionAnnotation[] | undefined;
  prevStatus: CueStatus;
}

interface LiveBeatUndoEntry {
  beatId: string;
  prevComposed: ComposedBeatPayload;
  nextComposed: ComposedBeatPayload;
}

function replaceBeatComposedInManifest(
  manifest: EpisodeManifest,
  beatId: string,
  composed: ComposedBeatPayload
): EpisodeManifest {
  const idx = manifest.beats.findIndex((b) => b.beatId === beatId);
  if (idx < 0) return manifest;
  const nextBeats = manifest.beats.slice();
  const prevBeat = nextBeats[idx];
  nextBeats[idx] = {
    ...prevBeat,
    payload: {
      ...(prevBeat.payload ?? {}),
      composed: structuredClone(composed),
    },
  };
  return { ...manifest, beats: nextBeats };
}

interface ToastState {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'warning';
  actionLabel?: string;
  onAction?: () => void;
}

function episodeKey(ep: Pick<EpisodeSummary, 'source' | 'channel' | 'episode_id'>): string {
  return `${ep.source}::${ep.channel}::${ep.episode_id}`;
}

const LAYOUT_PREFS_KEY = 'cutcue_layout_prefs_v2';
const LEGACY_LAYOUT_PREFS_KEY = 'cutcue_layout_prefs_v1';

interface ModeLayoutPrefs {
  leftPanePct: number;
  videoHeightVh: number;
}

type DualLayoutPrefs = Record<VideoOrientation, ModeLayoutPrefs>;

interface LayoutBounds {
  defaultLeftPanePct: number;
  minLeftPanePct: number;
  maxLeftPanePct: number;
  defaultVideoHeightVh: number;
  minVideoHeightVh: number;
  maxVideoHeightVh: number;
  expandedLeftPanePct: number;
  expandedVideoHeightVh: number;
}

const LAYOUT_BOUNDS: Record<VideoOrientation, LayoutBounds> = {
  landscape: {
    defaultLeftPanePct: 58,
    minLeftPanePct: 36,
    maxLeftPanePct: 78,
    defaultVideoHeightVh: 44,
    minVideoHeightVh: 20,
    maxVideoHeightVh: 74,
    expandedLeftPanePct: 74,
    expandedVideoHeightVh: 68,
  },
  portrait: {
    defaultLeftPanePct: 33,
    minLeftPanePct: 24,
    maxLeftPanePct: 48,
    defaultVideoHeightVh: 76,
    minVideoHeightVh: 42,
    maxVideoHeightVh: 86,
    expandedLeftPanePct: 44,
    expandedVideoHeightVh: 86,
  },
};

function clampModeLayout(
  mode: VideoOrientation,
  raw?: Partial<ModeLayoutPrefs> | null
): ModeLayoutPrefs {
  const b = LAYOUT_BOUNDS[mode];
  const leftPanePct =
    typeof raw?.leftPanePct === 'number' && Number.isFinite(raw.leftPanePct)
      ? Math.min(b.maxLeftPanePct, Math.max(b.minLeftPanePct, raw.leftPanePct))
      : b.defaultLeftPanePct;
  const videoHeightVh =
    typeof raw?.videoHeightVh === 'number' && Number.isFinite(raw.videoHeightVh)
      ? Math.min(b.maxVideoHeightVh, Math.max(b.minVideoHeightVh, raw.videoHeightVh))
      : b.defaultVideoHeightVh;
  return { leftPanePct, videoHeightVh };
}

function loadDualLayoutPrefs(): DualLayoutPrefs {
  const defaults: DualLayoutPrefs = {
    landscape: clampModeLayout('landscape'),
    portrait: clampModeLayout('portrait'),
  };
  try {
    const rawV2 = localStorage.getItem(LAYOUT_PREFS_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<Record<VideoOrientation, Partial<ModeLayoutPrefs>>>;
      return {
        landscape: clampModeLayout('landscape', parsed.landscape),
        portrait: clampModeLayout('portrait', parsed.portrait),
      };
    }
    const rawV1 = localStorage.getItem(LEGACY_LAYOUT_PREFS_KEY);
    if (rawV1) {
      const parsedLegacy = JSON.parse(rawV1) as Partial<ModeLayoutPrefs>;
      return {
        landscape: clampModeLayout('landscape', parsedLegacy),
        portrait: defaults.portrait,
      };
    }
    return defaults;
  } catch {
    return defaults;
  }
}

function inferOrientationFromSheet(loadedSheet: DirectionSheet | null): VideoOrientation | null {
  if (!loadedSheet) return null;
  for (const row of loadedSheet.rows) {
    if (!row.annotations) continue;
    for (const ann of row.annotations) {
      const br = ann.base_resolution;
      if (br && br.width > 0 && br.height > 0) {
        return detectVideoOrientation(br.width, br.height);
      }
    }
  }
  return null;
}

export default function App() {
  const [episodes, setEpisodes] = useState<EpisodeSummary[]>([]);
  const [selectedEpKey, setSelectedEpKey] = useState<string>('');
  const [episodeReloadNonce, setEpisodeReloadNonce] = useState<number>(0);
  const [isLoadingEpisodes, setIsLoadingEpisodes] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [sheet, setSheet] = useState<DirectionSheet | null>(null);
  const [isLoadingSheet, setIsLoadingSheet] = useState(false);
  const [srtEntries, setSrtEntries] = useState<SrtEntry[]>([]);

  // Video & Sync State
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const compareVideoRef = useRef<HTMLVideoElement | null>(null);
  const commentInputRef = useRef<HTMLTextAreaElement | null>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [volume, setVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [activeRowIndex, setActiveRowIndex] = useState(0);
  const [isBeatLoopEnabled, setIsBeatLoopEnabled] = useState(false);
  const activeRowIndexRef = useRef(0);
  activeRowIndexRef.current = activeRowIndex;
  const isBeatLoopEnabledRef = useRef(false);
  isBeatLoopEnabledRef.current = isBeatLoopEnabled;

  // Phase 2 Review Features
  const [showSrtOverlay, setShowSrtOverlay] = useState(false);
  const [compareMode, setCompareMode] = useState<CompareLayoutMode>('off');
  const [compareEpisode, setCompareEpisode] = useState<EpisodeSummary | null>(null);
  const [customCompareUrl, setCustomCompareUrl] = useState<string | null>(null);
  const [abShowingCompare, setAbShowingCompare] = useState(false);

  // Coordinate Picker & Annotation State
  const [pickModeEnabled, setPickModeEnabled] = useState(false);
  const [pickTool, setPickTool] = useState<AnnotationType>('point');
  const [coordBaseMode, setCoordBaseMode] = useState<CoordBaseMode>('1080p');
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [annotationUndoStack, setAnnotationUndoStack] = useState<AnnotationUndoEntry[]>([]);
  const annotationUndoStackRef = useRef<AnnotationUndoEntry[]>([]);
  annotationUndoStackRef.current = annotationUndoStack;
  const commentCursorRef = useRef<{ rowId: string; start: number | null; end: number | null }>({
    rowId: '',
    start: null,
    end: null,
  });

  // Filters & Export
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [selectedTagFilter, setSelectedTagFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [includeExtraCsvColumns, setIncludeExtraCsvColumns] = useState(false);

  // Persistence
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const latestSheetRef = useRef<DirectionSheet | null>(null);

  // Modals & Feedback
  const [isLocalImportOpen, setIsLocalImportOpen] = useState(false);
  const [isBulkClearOpen, setIsBulkClearOpen] = useState(false);
  const [isShortcutHelpOpen, setIsShortcutHelpOpen] = useState(false);
  const [promptPreviewText, setPromptPreviewText] = useState<string | null>(null);
  const [promptPreviewSkippedCount, setPromptPreviewSkippedCount] = useState<number>(0);
  const [previewCapture, setPreviewCapture] = useState<FrameCapture | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Video Orientation (9:16 Portrait vs 16:9 Landscape) & Dual-Mode Layout State
  const [detectedOrientation, setDetectedOrientation] = useState<VideoOrientation>('landscape');
  const [orientationOverride, setOrientationOverride] = useState<OrientationOverride>('auto');
  const [showShortsGuide, setShowShortsGuide] = useState(false);
  const lastLoadedVideoUrlRef = useRef<string>('');
  const [activeRenderMeta, setActiveRenderMeta] = useState<RenderMeta | null>(null);
  const [videoReloadNonce, setVideoReloadNonce] = useState(0);
  const [isReloadingVideo, setIsReloadingVideo] = useState(false);
  const pendingSeekRestoreRef = useRef<{ time: number; wasPlaying: boolean } | null>(null);

  // Live Remotion Player state (docs/19 direct integration)
  const [stageMode, setStageMode] = useState<StageMode>('mp4');
  const stageModeRef = useRef<StageMode>('mp4');
  stageModeRef.current = stageMode;
  const liveStageRef = useRef<LiveRemotionStageHandle | null>(null);
  const [liveManifest, setLiveManifest] = useState<EpisodeManifest | null>(null);
  const [liveComposition, setLiveComposition] = useState<string>('ExplainerVideo');
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveInitialTimeSec, setLiveInitialTimeSec] = useState(0);
  const [liveBeatSoloEnabled, setLiveBeatSoloEnabled] = useState(false);
  const [liveQaDebug, setLiveQaDebug] = useState(false);
  const [liveSelectMode, setLiveSelectMode] = useState(false);
  const [rightPaneTab, setRightPaneTab] = useState<'cuesheet' | 'inspector' | 'palette'>('cuesheet');
  const [selectedLiveBlock, setSelectedLiveBlock] = useState<{
    blockId: string;
    itemIndex: number;
    beatId: string;
  } | null>(null);
  const liveSelectModeRef = useRef(false);
  liveSelectModeRef.current = liveSelectMode;
  const selectedLiveBlockRef = useRef<{ blockId: string; itemIndex: number; beatId: string } | null>(
    null
  );
  selectedLiveBlockRef.current = selectedLiveBlock;
  const [liveUndoStack, setLiveUndoStack] = useState<LiveBeatUndoEntry[]>([]);
  const [liveRedoStack, setLiveRedoStack] = useState<LiveBeatUndoEntry[]>([]);
  const [dirtyLiveBeatIds, setDirtyLiveBeatIds] = useState<string[]>([]);
  const [isSavingLiveScript, setIsSavingLiveScript] = useState(false);
  const liveManifestRef = useRef<EpisodeManifest | null>(null);
  liveManifestRef.current = liveManifest;
  const liveUndoStackRef = useRef<LiveBeatUndoEntry[]>([]);
  liveUndoStackRef.current = liveUndoStack;
  const liveRedoStackRef = useRef<LiveBeatUndoEntry[]>([]);
  liveRedoStackRef.current = liveRedoStack;
  const dirtyLiveBeatIdsRef = useRef<string[]>([]);
  dirtyLiveBeatIdsRef.current = dirtyLiveBeatIds;
  const pickModeEnabledRef = useRef(false);
  pickModeEnabledRef.current = pickModeEnabled;

  // Local Folder Handle Persistence & 1-Click Reload State
  const localHandlesRef = useRef<Map<string, FileSystemDirectoryHandle>>(new Map());
  const [localHandleKeys, setLocalHandleKeys] = useState<Set<string>>(() => new Set());
  const [lastSavedFolder, setLastSavedFolder] = useState<StoredFolderRecord | null>(null);
  const [isResumingLastFolder, setIsResumingLastFolder] = useState(false);
  const [isReloadingSheet, setIsReloadingSheet] = useState(false);
  const [showSheetReloadConfirm, setShowSheetReloadConfirm] = useState(false);
  const [isEpisodePickerOpen, setIsEpisodePickerOpen] = useState(false);
  const [hiddenServerKeys, setHiddenServerKeys] = useState<string[]>(() =>
    loadHiddenServerEpisodeKeys()
  );
  const [serverThumbNonces, setServerThumbNonces] = useState<Record<string, number>>({});
  const trackedBlobUrlsRef = useRef<Set<string>>(new Set());

  const revokeBlobUrlSafely = useCallback((url?: string | null) => {
    if (!url || !url.startsWith('blob:')) return;
    trackedBlobUrlsRef.current.delete(url);
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke errors
      }
    }, 0);
  }, []);

  // Revoke any remaining local blob URLs on unmount to avoid memory leaks
  useEffect(() => {
    const tracked = trackedBlobUrlsRef.current;
    return () => {
      tracked.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke errors
        }
      });
      tracked.clear();
    };
  }, []);

  const effectiveOrientation: VideoOrientation =
    orientationOverride === 'auto' ? detectedOrientation : orientationOverride;
  const isPortrait = effectiveOrientation === 'portrait';
  const activeBounds = LAYOUT_BOUNDS[effectiveOrientation];

  const [layoutPrefs, setLayoutPrefs] = useState<DualLayoutPrefs>(() => loadDualLayoutPrefs());
  const activeLayout = layoutPrefs[effectiveOrientation];
  const leftPanePct = activeLayout.leftPanePct;
  const videoHeightVh = activeLayout.videoHeightVh;

  const [isVideoExpanded, setIsVideoExpanded] = useState(false);
  const [isResizingPane, setIsResizingPane] = useState(false);
  const preExpandLayoutRef = useRef<ModeLayoutPrefs | null>(null);
  const workspaceRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_PREFS_KEY, JSON.stringify(layoutPrefs));
    } catch {
      // Ignore storage write errors
    }
  }, [layoutPrefs]);

  const updateActiveLayout = useCallback(
    (updater: (prev: ModeLayoutPrefs, bounds: LayoutBounds) => ModeLayoutPrefs) => {
      setLayoutPrefs((prev) => {
        const bounds = LAYOUT_BOUNDS[effectiveOrientation];
        const nextMode = clampModeLayout(
          effectiveOrientation,
          updater(prev[effectiveOrientation], bounds)
        );
        return { ...prev, [effectiveOrientation]: nextMode };
      });
    },
    [effectiveOrientation]
  );

  const handleChangeVideoHeightVh = useCallback(
    (nextVh: number) => {
      updateActiveLayout((prev) => ({ ...prev, videoHeightVh: nextVh }));
      setIsVideoExpanded(false);
    },
    [updateActiveLayout]
  );

  const handleResetVideoHeight = useCallback(() => {
    updateActiveLayout((prev, bounds) => ({
      ...prev,
      videoHeightVh: bounds.defaultVideoHeightVh,
    }));
    setIsVideoExpanded(false);
  }, [updateActiveLayout]);

  const handleToggleExpandVideo = useCallback(() => {
    if (!isVideoExpanded) {
      preExpandLayoutRef.current = { leftPanePct, videoHeightVh };
      updateActiveLayout((_prev, bounds) => ({
        leftPanePct: bounds.expandedLeftPanePct,
        videoHeightVh: bounds.expandedVideoHeightVh,
      }));
      setIsVideoExpanded(true);
    } else {
      const prevSaved = preExpandLayoutRef.current;
      updateActiveLayout((_prev, bounds) => ({
        leftPanePct: prevSaved?.leftPanePct ?? bounds.defaultLeftPanePct,
        videoHeightVh: prevSaved?.videoHeightVh ?? bounds.defaultVideoHeightVh,
      }));
      setIsVideoExpanded(false);
    }
  }, [isVideoExpanded, leftPanePct, videoHeightVh, updateActiveLayout]);

  const handlePaneResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsResizingPane(true);
  };

  const handlePaneResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isResizingPane || !workspaceRef.current) return;
    const rect = workspaceRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    const rounded = Math.round(pct * 2) / 2;
    updateActiveLayout((prev) => ({ ...prev, leftPanePct: rounded }));
    setIsVideoExpanded(false);
  };

  const handlePaneResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isResizingPane) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      setIsResizingPane(false);
    }
  };

  const showToast = useCallback(
    (
      message: string,
      tone: ToastState['tone'] = 'info',
      action?: { label: string; onClick: () => void },
      durationMs = 3600
    ) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setToast({
        id: Date.now(),
        message,
        tone,
        actionLabel: action?.label,
        onAction: action?.onClick,
      });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, durationMs);
    },
    []
  );

  const handleToggleOrientation = useCallback(() => {
    const nextMode: VideoOrientation = effectiveOrientation === 'portrait' ? 'landscape' : 'portrait';
    setOrientationOverride(nextMode === detectedOrientation ? 'auto' : nextMode);
    setIsVideoExpanded(false);
    preExpandLayoutRef.current = null;
    showToast(
      nextMode === 'portrait'
        ? '縦型（9:16）レイアウトへ切替ました'
        : '横型（16:9）レイアウトへ切替ました',
      'info'
    );
  }, [effectiveOrientation, detectedOrientation, showToast]);

  const handleToggleShortsGuide = useCallback(() => {
    setShowShortsGuide((prev) => !prev);
  }, []);

  const hiddenServerKeySet = useMemo(() => new Set(hiddenServerKeys), [hiddenServerKeys]);

  const visibleEpisodes = useMemo(
    () =>
      episodes.filter(
        (ep) => ep.source === 'local' || !hiddenServerKeySet.has(episodeKey(ep))
      ),
    [episodes, hiddenServerKeySet]
  );

  const hiddenServerEpisodes = useMemo(
    () =>
      episodes.filter(
        (ep) => ep.source === 'server' && hiddenServerKeySet.has(episodeKey(ep))
      ),
    [episodes, hiddenServerKeySet]
  );

  const selectedEpisode = useMemo(
    () => visibleEpisodes.find((ep) => episodeKey(ep) === selectedEpKey) ?? null,
    [visibleEpisodes, selectedEpKey]
  );

  const compareCandidates = useMemo(() => {
    if (!selectedEpisode) return [];
    return visibleEpisodes.filter(
      (ep) =>
        episodeKey(ep) !== episodeKey(selectedEpisode) &&
        ep.has_video &&
        (ep.channel === selectedEpisode.channel || ep.source === 'local')
    );
  }, [visibleEpisodes, selectedEpisode]);

  const getEpisodeThumbnailUrl = useCallback(
    (ep: EpisodeSummary): string | undefined => {
      if (ep.source === 'local') {
        return ep.thumbnail_url;
      }
      if (!ep.has_video && !ep.thumbnail_url) return undefined;
      const key = episodeKey(ep);
      const reloadN = serverThumbNonces[key] ?? 0;
      const baseVer = ep.render_meta?.video_version?.trim() || '';
      if (reloadN > 0) {
        const ver = baseVer ? `${baseVer}_${reloadN}` : `r${reloadN}`;
        return getServerThumbnailUrl(ep.channel, ep.episode_id, ver);
      }
      if (ep.thumbnail_url) {
        return ep.thumbnail_url;
      }
      return getServerThumbnailUrl(ep.channel, ep.episode_id, baseVer || undefined);
    },
    [serverThumbNonces]
  );

  // Sync activeRenderMeta when episode changes & enforce 1080p coordinate base on Draft videos (Phase 3)
  useEffect(() => {
    const meta = selectedEpisode?.render_meta ?? null;
    setActiveRenderMeta(meta);
    if (meta?.render_profile === 'draft') {
      setCoordBaseMode('1080p');
    }
  }, [selectedEpisode]);

  const activeVideoUrl = useMemo(() => {
    if (!selectedEpisode || !selectedEpisode.has_video) return '';
    if (selectedEpisode.source === 'local') {
      return selectedEpisode.local_video_url ?? '';
    }
    const ver = activeRenderMeta?.video_version
      ? `${activeRenderMeta.video_version}${videoReloadNonce > 0 ? `_${videoReloadNonce}` : ''}`
      : videoReloadNonce > 0
        ? `r${videoReloadNonce}`
        : undefined;
    return getServerVideoUrl(selectedEpisode.channel, selectedEpisode.episode_id, ver);
  }, [selectedEpisode, activeRenderMeta?.video_version, videoReloadNonce]);

  const clearStaleLocalHandle = useCallback(
    async (key: string) => {
      localHandlesRef.current.delete(key);
      setLocalHandleKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      await deleteFolderHandle(key);
      if (lastSavedFolder && (lastSavedFolder.key === key || lastSavedFolder.episodeId === selectedEpisode?.episode_id)) {
        await deleteFolderHandle(LAST_FOLDER_KEY);
        setLastSavedFolder(null);
      }
    },
    [lastSavedFolder, selectedEpisode?.episode_id]
  );

  const handleReloadVideoInPlace = useCallback(async () => {
    if (!selectedEpisode) return;

    const vid = videoRef.current;
    const savedTime = vid && Number.isFinite(vid.currentTime) ? vid.currentTime : currentTime;
    const wasPlaying = Boolean(vid && !vid.paused);

    // Server mode: reload final.mp4 & render_meta.json from Express API
    if (selectedEpisode.source === 'server') {
      if (!selectedEpisode.has_video) return;
      pendingSeekRestoreRef.current = { time: savedTime, wasPlaying };
      setIsReloadingVideo(true);
      try {
        const res = await fetchServerRenderMeta(selectedEpisode.channel, selectedEpisode.episode_id);
        const nextMeta = res.render_meta ?? null;
        setActiveRenderMeta(nextMeta);
        if (nextMeta?.render_profile === 'draft') {
          setCoordBaseMode('1080p');
        }
        const serverKey = episodeKey(selectedEpisode);
        setEpisodes((prev) =>
          prev.map((ep) =>
            ep.source === 'server' &&
            ep.channel === selectedEpisode.channel &&
            ep.episode_id === selectedEpisode.episode_id
              ? { ...ep, render_meta: nextMeta }
              : ep
          )
        );
        setServerThumbNonces((prev) => ({
          ...prev,
          [serverKey]: (prev[serverKey] ?? 0) + 1,
        }));
        setVideoReloadNonce((n) => n + 1);
        showToast(
          `動画を再読込しました（${formatTimecode(savedTime)} 位置を維持）`,
          'success'
        );
      } catch {
        const serverKey = episodeKey(selectedEpisode);
        setServerThumbNonces((prev) => ({
          ...prev,
          [serverKey]: (prev[serverKey] ?? 0) + 1,
        }));
        setVideoReloadNonce((n) => n + 1);
        showToast('動画を再読込しました（再生位置を維持）', 'info');
      } finally {
        setIsReloadingVideo(false);
      }
      return;
    }

    // Local mode: re-scan stored FileSystemDirectoryHandle (video + render_meta + subtitles only; protect edited sheet)
    const key = episodeKey(selectedEpisode);
    let handle = localHandlesRef.current.get(key) ?? null;
    if (!handle) {
      const stored = await getFolderHandle(key);
      if (stored?.handle) {
        handle = stored.handle;
        localHandlesRef.current.set(key, handle);
        setLocalHandleKeys((prev) => new Set(prev).add(key));
      }
    }

    if (!handle) {
      showToast(
        'このエピソードには再読込用フォルダが紐付いていません。「ローカル読込」→「フォルダを選択（再読込対応）」から開き直してください。',
        'info'
      );
      return;
    }

    setIsReloadingVideo(true);
    try {
      const granted = await ensureDirectoryReadPermission(handle, { allowPrompt: true });
      if (!granted) {
        showToast('フォルダへの読み込み許可が得られませんでした', 'warning');
        return;
      }

      const scan = await scanDirectoryHandle(handle);
      if (!scan.videoFile) {
        showToast('フォルダ内に動画ファイル（final.mp4 等）が見つかりませんでした', 'warning');
        return;
      }

      const nextVideoUrl = URL.createObjectURL(scan.videoFile);
      trackedBlobUrlsRef.current.add(nextVideoUrl);
      const [nextMeta, nextThumbUrl] = await Promise.all([
        readRenderMetaFile(scan.renderMetaFile),
        generateLocalVideoThumbnail(nextVideoUrl).catch(() => undefined),
      ]);
      const nextSrtContent = scan.srtFile
        ? decodeSubtitleBytes(await scan.srtFile.arrayBuffer())
        : '';

      const prevVideoUrl = selectedEpisode.local_video_url;
      pendingSeekRestoreRef.current = { time: savedTime, wasPlaying };

      setEpisodes((prev) =>
        prev.map((ep) =>
          episodeKey(ep) === key
            ? {
                ...ep,
                has_video: true,
                local_video_url: nextVideoUrl,
                video_size_bytes: scan.videoFile!.size,
                render_meta: nextMeta,
                has_srt: Boolean(nextSrtContent),
                local_srt_content: nextSrtContent,
                thumbnail_url: nextThumbUrl ?? ep.thumbnail_url,
              }
            : ep
        )
      );

      setSrtEntries(parseSrt(nextSrtContent));
      setActiveRenderMeta(nextMeta);
      if (nextMeta?.render_profile === 'draft') {
        setCoordBaseMode('1080p');
      }

      if (prevVideoUrl && prevVideoUrl !== nextVideoUrl) {
        revokeBlobUrlSafely(prevVideoUrl);
      }

      showToast(
        `動画を再読込しました（${formatTimecode(savedTime)} 位置・編集中コメントを維持）`,
        'success'
      );
    } catch (err) {
      pendingSeekRestoreRef.current = null;
      if (isHandleNotFoundError(err)) {
        await clearStaleLocalHandle(key);
        showToast(
          '記憶していたフォルダが見つかりませんでした（移動または削除された可能性があります）。「ローカル読込」から再選択してください。',
          'warning',
          undefined,
          5000
        );
      } else {
        showToast(
          err instanceof Error ? err.message : 'ローカル動画の再読込に失敗しました',
          'warning'
        );
      }
    } finally {
      setIsReloadingVideo(false);
    }
  }, [selectedEpisode, currentTime, showToast, revokeBlobUrlSafely, clearStaleLocalHandle]);

  const executeReloadLocalSheetFromDisk = useCallback(async () => {
    setShowSheetReloadConfirm(false);
    if (!selectedEpisode || selectedEpisode.source !== 'local') return;

    const key = episodeKey(selectedEpisode);
    let handle = localHandlesRef.current.get(key) ?? null;
    if (!handle) {
      const stored = await getFolderHandle(key);
      if (stored?.handle) {
        handle = stored.handle;
        localHandlesRef.current.set(key, handle);
        setLocalHandleKeys((prev) => new Set(prev).add(key));
      }
    }
    if (!handle) {
      showToast('再読込対象のフォルダが見つかりません', 'warning');
      return;
    }

    setIsReloadingSheet(true);
    try {
      const granted = await ensureDirectoryReadPermission(handle, { allowPrompt: true });
      if (!granted) {
        showToast('フォルダへの読み込み許可が得られませんでした', 'warning');
        return;
      }

      const scan = await scanDirectoryHandle(handle);
      if (!scan.sheetFile) {
        showToast('フォルダ内に direction_sheet.json が見つかりませんでした', 'warning');
        return;
      }

      const rawText = await scan.sheetFile.text();
      const nextSheet = normalizeUploadedSheet(JSON.parse(rawText), selectedEpisode.episode_id);

      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      latestSheetRef.current = nextSheet;
      setSheet(nextSheet);
      setSaveState('saved');
      setLastSavedAt(nextSheet.updated_at);
      setSelectedAnnotationId(null);
      setAnnotationUndoStack([]);
      saveLocalSheetDraft(key, nextSheet);

      setEpisodes((prev) =>
        prev.map((ep) =>
          episodeKey(ep) === key
            ? {
                ...ep,
                local_sheet: nextSheet,
                updated_at: nextSheet.updated_at,
                row_count: nextSheet.rows.length,
                needs_fix_count: nextSheet.rows.filter((r) => r.status === 'needs_fix').length,
                ok_count: nextSheet.rows.filter((r) => r.status === 'ok').length,
                commented_count: nextSheet.rows.filter((r) => r.direction_comment.trim()).length,
              }
            : ep
        )
      );

      if (nextSheet.rows.length > 0) {
        const syncedIdx = findActiveCueIndex(nextSheet.rows, currentTime);
        setActiveRowIndex(syncedIdx >= 0 ? syncedIdx : 0);
      } else {
        setActiveRowIndex(0);
      }

      showToast('ディスクの direction_sheet.json を再読込しました', 'success');
    } catch (err) {
      if (isHandleNotFoundError(err)) {
        await clearStaleLocalHandle(key);
        showToast(
          '記憶していたフォルダが見つかりませんでした（移動または削除された可能性があります）。',
          'warning',
          undefined,
          5000
        );
      } else {
        showToast(
          err instanceof Error ? err.message : 'direction_sheet.json の再読込に失敗しました',
          'warning'
        );
      }
    } finally {
      setIsReloadingSheet(false);
    }
  }, [selectedEpisode, currentTime, showToast, clearStaleLocalHandle]);

  const compareVideoUrl = useMemo(() => {
    if (customCompareUrl) return customCompareUrl;
    if (!compareEpisode || !compareEpisode.has_video) return null;
    if (compareEpisode.source === 'local') {
      return compareEpisode.local_video_url ?? null;
    }
    return getServerVideoUrl(compareEpisode.channel, compareEpisode.episode_id);
  }, [compareEpisode, customCompareUrl]);

  // Initial scan / manual rescan of server episodes (F-01)
  const loadEpisodesList = useCallback(async (forceReloadCurrent = false) => {
    setIsLoadingEpisodes(true);
    setLoadError(null);
    try {
      const data = await fetchServerEpisodes();
      const hiddenSet = new Set(loadHiddenServerEpisodeKeys());
      setEpisodes((prev) => {
        const locals = prev.filter((e) => e.source === 'local');
        return [...locals, ...data.episodes];
      });
      setSelectedEpKey((prev) => {
        if (prev && !hiddenSet.has(prev)) return prev;
        const firstVisible = data.episodes.find((ep) => !hiddenSet.has(episodeKey(ep)));
        return firstVisible ? episodeKey(firstVisible) : '';
      });
      if (forceReloadCurrent) {
        setEpisodeReloadNonce((n) => n + 1);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'エピソードの読み込みに失敗しました。');
    } finally {
      setIsLoadingEpisodes(false);
    }
  }, []);

  useEffect(() => {
    loadEpisodesList(false);
  }, [loadEpisodesList]);

  // Load last opened local folder handle metadata from IndexedDB on startup
  useEffect(() => {
    let cancelled = false;
    getLastFolderHandle().then((rec) => {
      if (!cancelled && rec?.handle) {
        setLastSavedFolder(rec);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep latestSheetRef synced
  useEffect(() => {
    latestSheetRef.current = sheet;
  }, [sheet]);

  // Load selected episode's sheet and subtitles
  useEffect(() => {
    if (!selectedEpisode) return;

    let cancelled = false;
    setIsLoadingSheet(true);
    setIsPlaying(false);
    setCurrentTime(0);
    setActiveRowIndex(0);
    setCompareMode('off');
    setAbShowingCompare(false);
    setCustomCompareUrl(null);
    setSaveState('saved');
    setSelectedAnnotationId(null);
    setAnnotationUndoStack([]);
    setOrientationOverride('auto');
    setIsVideoExpanded(false);
    preExpandLayoutRef.current = null;
    commentCursorRef.current = { rowId: '', start: null, end: null };

    const epCandidates = visibleEpisodes.filter(
      (ep) => episodeKey(ep) !== episodeKey(selectedEpisode) && ep.has_video
    );
    setCompareEpisode(epCandidates[0] ?? null);

    const resolveInitialOrientation = (loaded: DirectionSheet | null) => {
      const currentVideo = videoRef.current;
      if (
        activeVideoUrl &&
        lastLoadedVideoUrlRef.current === activeVideoUrl &&
        currentVideo &&
        currentVideo.videoWidth > 0 &&
        currentVideo.videoHeight > 0
      ) {
        setDetectedOrientation(detectVideoOrientation(currentVideo.videoWidth, currentVideo.videoHeight));
        return;
      }
      setDetectedOrientation(inferOrientationFromSheet(loaded) ?? 'landscape');
    };

    const loadData = async () => {
      try {
        if (selectedEpisode.source === 'local') {
          // Prefer the explicitly loaded local_sheet; fall back to localStorage draft only when none is attached
          const localSheet =
            selectedEpisode.local_sheet ?? loadLocalSheetDraft(episodeKey(selectedEpisode)) ?? null;
          if (!cancelled) {
            setSheet(localSheet);
            setDuration(localSheet?.duration_sec ?? 0);
            setLastSavedAt(localSheet?.updated_at ?? null);
            setSrtEntries(parseSrt(selectedEpisode.local_srt_content ?? ''));
            resolveInitialOrientation(localSheet);
          }
        } else {
          const [loadedSheet, srtRes] = await Promise.all([
            fetchServerSheet(selectedEpisode.channel, selectedEpisode.episode_id),
            fetchServerSubtitles(selectedEpisode.channel, selectedEpisode.episode_id),
          ]);
          if (!cancelled) {
            setSheet(loadedSheet);
            setDuration(loadedSheet.duration_sec || 0);
            setLastSavedAt(loadedSheet.updated_at || null);
            setSrtEntries(srtRes.available ? parseSrt(srtRes.content) : []);
            resolveInitialOrientation(loadedSheet);
          }
        }
      } catch (err) {
        if (!cancelled) {
          showToast(
            err instanceof Error ? err.message : 'シートの読み込みに失敗しました',
            'warning'
          );
          setSheet(null);
          setSrtEntries([]);
        }
      } finally {
        if (!cancelled) setIsLoadingSheet(false);
      }
    };

    loadData();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEpKey, episodeReloadNonce]);

  // High-frequency playback synchronization (F-03) + Beat A-B Loop
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;

    const tick = () => {
      const vid = videoRef.current;
      if (vid) {
        let t = vid.currentTime;
        const rows = latestSheetRef.current?.rows;

        if (isBeatLoopEnabledRef.current && rows && rows.length > 0) {
          const loopIdx = activeRowIndexRef.current;
          const loopRow = loopIdx >= 0 && loopIdx < rows.length ? rows[loopIdx] : null;
          if (loopRow && loopRow.end_sec > loopRow.start_sec + 0.05) {
            const vidDur =
              Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : loopRow.end_sec;
            const loopEnd = Math.min(loopRow.end_sec, vidDur) - 0.04;
            if (t >= Math.max(loopRow.start_sec + 0.02, loopEnd) || t < loopRow.start_sec - 0.05) {
              vid.currentTime = loopRow.start_sec;
              if (compareVideoRef.current && compareMode !== 'off') {
                compareVideoRef.current.currentTime = loopRow.start_sec;
              }
              t = loopRow.start_sec;
            }
          }
          setCurrentTime(t);
        } else {
          setCurrentTime(t);
          if (rows && rows.length > 0) {
            const idx = findActiveCueIndex(rows, t);
            if (idx >= 0) {
              setActiveRowIndex((prev) => (prev === idx ? prev : idx));
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, compareMode]);

  // Sync playback rate & volume to HTMLVideoElement
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.playbackRate = playbackRate;
  }, [playbackRate, activeVideoUrl]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.volume = volume;
    vid.muted = isMuted;
  }, [volume, isMuted, activeVideoUrl]);

  // Persist helper (Server PUT or LocalStorage)
  const persistSheetNow = useCallback(
    async (targetSheet: DirectionSheet, ep: EpisodeSummary) => {
      setSaveState('saving');
      try {
        if (ep.source === 'local') {
          const stamped = { ...targetSheet, updated_at: new Date().toISOString() };
          saveLocalSheetDraft(episodeKey(ep), stamped);
          setLastSavedAt(stamped.updated_at);
          setSaveState('saved');
        } else {
          const res = await saveServerSheet(ep.channel, ep.episode_id, targetSheet);
          setLastSavedAt(res.updated_at);
          setSaveState('saved');
        }
        // Keep episode counts synced
        const needsFixCount = targetSheet.rows.filter((r) => r.status === 'needs_fix').length;
        const okCount = targetSheet.rows.filter((r) => r.status === 'ok').length;
        const commentedCount = targetSheet.rows.filter(
          (r) => r.direction_comment.trim().length > 0
        ).length;
        setEpisodes((prev) =>
          prev.map((item) =>
            episodeKey(item) === episodeKey(ep)
              ? {
                  ...item,
                  needs_fix_count: needsFixCount,
                  ok_count: okCount,
                  commented_count: commentedCount,
                  local_sheet: item.source === 'local' ? targetSheet : item.local_sheet,
                }
              : item
          )
        );
      } catch (err) {
        console.error('Save failed:', err);
        setSaveState('error');
        showToast('自動保存に失敗しました。再試行またはJSONダウンロードをご利用ください。', 'warning');
      }
    },
    [showToast]
  );

  // Schedule 500ms debounced auto-save (F-07)
  const scheduleSave = useCallback(
    (nextSheet: DirectionSheet) => {
      if (!selectedEpisode) return;
      setSaveState('dirty');
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
      const epSnapshot = selectedEpisode;
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        persistSheetNow(nextSheet, epSnapshot);
      }, 500);
    },
    [selectedEpisode, persistSheetNow]
  );

  // Flush save before switching episode
  const handleSelectEpisodeKey = (nextKey: string) => {
    if (saveTimerRef.current && latestSheetRef.current && selectedEpisode) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      persistSheetNow(latestSheetRef.current, selectedEpisode);
    }
    setIsBeatLoopEnabled(false);
    setLiveBeatSoloEnabled(false);
    setLiveManifest(null);
    setLiveError(null);
    setLiveSelectMode(false);
    setRightPaneTab('cuesheet');
    setSelectedLiveBlock(null);
    setLiveUndoStack([]);
    setLiveRedoStack([]);
    setDirtyLiveBeatIds([]);
    setStageMode('mp4');
    setSelectedEpKey(nextKey);
  };

  const loadLivePropsForEpisode = useCallback(
    async (ep: EpisodeSummary, preserveSec?: number) => {
      if (ep.source !== 'server') {
        setLiveError('ローカル動画では Live モードを利用できません。');
        return;
      }
      setLiveLoading(true);
      setLiveError(null);
      if (typeof preserveSec === 'number' && Number.isFinite(preserveSec)) {
        setLiveInitialTimeSec(Math.max(0, preserveSec));
      }
      try {
        const res = await fetchServerRemotionProps(ep.channel, ep.episode_id);
        if (!res.available || !res.manifest) {
          setLiveManifest(null);
          setLiveError('remotion_props.json が見つかりません（prepare_remotion.py を実行してください）');
          return;
        }
        setLiveComposition(res.composition || 'ExplainerVideo');
        setLiveManifest(res.manifest);
        if ((res.manifest.lines?.length ?? 0) >= 100) {
          showToast('長尺エピソードを Live で読込しました（重い場合は Solo モードを推奨）', 'info');
        }
      } catch (err) {
        setLiveManifest(null);
        setLiveError(`remotion_props の取得に失敗しました: ${String(err)}`);
      } finally {
        setLiveLoading(false);
      }
    },
    [showToast]
  );

  const handleChangeStageMode = useCallback(
    (nextMode: StageMode) => {
      if (nextMode === stageModeRef.current) return;
      if (nextMode === 'live') {
        if (!selectedEpisode || selectedEpisode.source !== 'server' || !selectedEpisode.has_remotion_props) {
          showToast('このエピソードには remotion_props.json がありません', 'warning');
          return;
        }
        const vid = videoRef.current;
        if (vid && !vid.paused) vid.pause();
        if (compareVideoRef.current && !compareVideoRef.current.paused) compareVideoRef.current.pause();
        const curSec = vid && Number.isFinite(vid.currentTime) ? vid.currentTime : currentTime;
        if (compareMode !== 'off') {
          setCompareMode('off');
          setAbShowingCompare(false);
          showToast('Live モード切替のため比較モードを OFF にしました', 'info');
        }
        setIsPlaying(false);
        setLiveInitialTimeSec(curSec);
        setStageMode('live');
        if (!liveManifest || liveManifest.episodeId !== selectedEpisode.episode_id) {
          void loadLivePropsForEpisode(selectedEpisode, curSec);
        } else {
          requestAnimationFrame(() => liveStageRef.current?.seekToSec(curSec));
        }
      } else {
        const curSec = liveStageRef.current?.getCurrentTime() ?? currentTime;
        liveStageRef.current?.pause();
        setIsPlaying(false);
        setLiveSelectMode(false);
        setSelectedLiveBlock(null);
        pendingSeekRestoreRef.current = { time: curSec, wasPlaying: false };
        setCurrentTime(curSec);
        setStageMode('mp4');
        requestAnimationFrame(() => {
          const vid = videoRef.current;
          if (vid && Number.isFinite(vid.duration) && vid.duration > 0) {
            vid.currentTime = Math.min(Math.max(0, curSec), Math.max(0, vid.duration - 0.05));
            pendingSeekRestoreRef.current = null;
          }
        });
      }
    },
    [selectedEpisode, currentTime, compareMode, liveManifest, loadLivePropsForEpisode, showToast]
  );

  const handleReloadLiveProps = useCallback(() => {
    if (!selectedEpisode) return;
    setSelectedLiveBlock(null);
    setLiveUndoStack([]);
    setLiveRedoStack([]);
    setDirtyLiveBeatIds([]);
    const curSec = liveStageRef.current?.getCurrentTime() ?? currentTime;
    void loadLivePropsForEpisode(selectedEpisode, curSec);
  }, [selectedEpisode, currentTime, loadLivePropsForEpisode]);

  const handleToggleLiveSelectMode = useCallback(() => {
    if (stageModeRef.current !== 'live') return;
    setLiveSelectMode((prev) => {
      const next = !prev;
      if (next) {
        setPickModeEnabled(false);
      } else {
        setSelectedLiveBlock(null);
      }
      return next;
    });
  }, []);

  const handleSelectLiveBlock = useCallback(
    (blockId: string | null, itemIndex: number | null, beatId: string) => {
      if (!blockId || itemIndex === null) {
        setSelectedLiveBlock(null);
      } else {
        setSelectedLiveBlock({ blockId, itemIndex, beatId });
        setRightPaneTab('inspector');
      }
    },
    []
  );

  const commitLiveBeatComposedUpdate = useCallback(
    (beatId: string, updater: (prev: ComposedBeatPayload) => ComposedBeatPayload) => {
      const current = liveManifestRef.current;
      if (!current) return false;
      const beat = current.beats.find((b) => b.beatId === beatId);
      const prevComposed = beat?.payload?.composed;
      if (!prevComposed) return false;

      const prevSnap = structuredClone(prevComposed);
      const nextComposed = updater(structuredClone(prevComposed));
      const nextManifest = replaceBeatComposedInManifest(current, beatId, nextComposed);

      setLiveManifest(nextManifest);
      setLiveUndoStack((prev) => [
        ...prev.slice(-49),
        {
          beatId,
          prevComposed: prevSnap,
          nextComposed: structuredClone(nextComposed),
        },
      ]);
      setLiveRedoStack([]);
      setDirtyLiveBeatIds((prev) => (prev.includes(beatId) ? prev : [...prev, beatId]));
      return true;
    },
    []
  );

  const handleUpdateStageItem = useCallback(
    (beatId: string, itemIndex: number, updater: (prev: StageItem) => StageItem) => {
      commitLiveBeatComposedUpdate(beatId, (prev) => {
        const items = Array.isArray(prev.stage_items) ? prev.stage_items.slice() : [];
        if (itemIndex < 0 || itemIndex >= items.length) return prev;
        items[itemIndex] = updater(items[itemIndex]);
        return { ...prev, stage_items: items };
      });
    },
    [commitLiveBeatComposedUpdate]
  );

  const handleDuplicateStageItem = useCallback(
    (beatId: string, itemIndex: number) => {
      const current = liveManifestRef.current;
      const beat = current?.beats.find((b) => b.beatId === beatId);
      const items = beat?.payload?.composed?.stage_items;
      if (!items || itemIndex < 0 || itemIndex >= items.length) return;

      const orig = items[itemIndex];
      const existingIds = new Set(items.map((it) => it.id).filter(Boolean));
      const baseId = (orig.id || `stage_${itemIndex}`).replace(/_copy\d*$/, '');
      let copyNum = 1;
      let nextId = `${baseId}_copy${copyNum}`;
      while (existingIds.has(nextId)) {
        copyNum += 1;
        nextId = `${baseId}_copy${copyNum}`;
      }
      const maxZ = items.reduce((m, it, i) => Math.max(m, it.z ?? i + 1), 0);
      const cloned: StageItem = {
        ...structuredClone(orig),
        id: nextId,
        x: Math.min(80, Math.round(((orig.x ?? 0) + 3) * 10) / 10),
        y: Math.min(80, Math.round(((orig.y ?? 0) + 3) * 10) / 10),
        z: maxZ + 1,
      };
      const newIndex = items.length;
      commitLiveBeatComposedUpdate(beatId, (prev) => ({
        ...prev,
        stage_items: [...(prev.stage_items ?? []), cloned],
      }));
      setSelectedLiveBlock({ blockId: nextId, itemIndex: newIndex, beatId });
      setRightPaneTab('inspector');
      showToast(`要素を複製しました (${nextId})`, 'info');
    },
    [commitLiveBeatComposedUpdate, showToast]
  );

  const handleDeleteStageItem = useCallback(
    (beatId: string, itemIndex: number) => {
      const current = liveManifestRef.current;
      const beat = current?.beats.find((b) => b.beatId === beatId);
      const items = beat?.payload?.composed?.stage_items;
      if (!items || itemIndex < 0 || itemIndex >= items.length) return;
      const removedId = items[itemIndex].id || `stage_${itemIndex}`;

      commitLiveBeatComposedUpdate(beatId, (prev) => ({
        ...prev,
        stage_items: (prev.stage_items ?? []).filter((_, idx) => idx !== itemIndex),
      }));
      setSelectedLiveBlock(null);
      showToast(`要素を削除しました (${removedId})`, 'info');
    },
    [commitLiveBeatComposedUpdate, showToast]
  );

  const handleAddBlockPreset = useCallback(
    (preset: BlockPresetDef) => {
      const current = liveManifestRef.current;
      if (!current) return;
      const fps = Math.max(1, Number(current.fps) || 30);
      const curF = liveStageRef.current?.getCurrentFrame() ?? Math.round(currentTime * fps);
      const beat = findActiveBeatAtFrame(current, curF);
      const composed = beat?.payload?.composed;
      if (!beat || !composed || composed.grid !== 'free_stage') {
        showToast('現在のビートは free_stage ではないため追加できません', 'warning');
        return;
      }
      const existing = Array.isArray(composed.stage_items) ? composed.stage_items : [];
      const newItem = buildStageItemFromPreset(preset, existing);
      const newIndex = existing.length;

      commitLiveBeatComposedUpdate(beat.beatId, (prev) => ({
        ...prev,
        stage_items: [...(prev.stage_items ?? []), newItem],
      }));
      liveStageRef.current?.pause();
      setIsPlaying(false);
      setPickModeEnabled(false);
      setLiveSelectMode(true);
      setSelectedLiveBlock({
        blockId: newItem.id || `stage_${newIndex}`,
        itemIndex: newIndex,
        beatId: beat.beatId,
      });
      setRightPaneTab('inspector');
      showToast(`${preset.type} を追加しました (${newItem.id})`, 'success');
    },
    [currentTime, commitLiveBeatComposedUpdate, showToast]
  );

  const handleDuplicateStageItemRef = useRef(handleDuplicateStageItem);
  handleDuplicateStageItemRef.current = handleDuplicateStageItem;
  const handleDeleteStageItemRef = useRef(handleDeleteStageItem);
  handleDeleteStageItemRef.current = handleDeleteStageItem;

  const handleCommitStageItemPatch = useCallback(
    (beatId: string, itemIndex: number, patch: LiveStageItemPatch) => {
      const current = liveManifestRef.current;
      if (!current) return;
      const beat = current.beats.find((b) => b.beatId === beatId);
      const prevComposed = beat?.payload?.composed;
      if (!prevComposed) return;

      const nextManifest = applyStageItemPatchToManifest(current, beatId, itemIndex, patch);
      const nextBeat = nextManifest.beats.find((b) => b.beatId === beatId);
      const nextComposed = nextBeat?.payload?.composed;
      if (!nextComposed) return;

      setLiveManifest(nextManifest);
      setLiveUndoStack((prev) => [
        ...prev.slice(-49),
        {
          beatId,
          prevComposed: structuredClone(prevComposed),
          nextComposed: structuredClone(nextComposed),
        },
      ]);
      setLiveRedoStack([]);
      setDirtyLiveBeatIds((prev) => (prev.includes(beatId) ? prev : [...prev, beatId]));
    },
    []
  );

  const handleUndoLiveEdit = useCallback(() => {
    const stack = liveUndoStackRef.current;
    const current = liveManifestRef.current;
    if (stack.length === 0 || !current) return;
    const last = stack[stack.length - 1];
    setLiveUndoStack((prev) => prev.slice(0, -1));
    setLiveRedoStack((prev) => [...prev.slice(-49), last]);
    setLiveManifest(replaceBeatComposedInManifest(current, last.beatId, last.prevComposed));
    setDirtyLiveBeatIds((prev) => (prev.includes(last.beatId) ? prev : [...prev, last.beatId]));
    showToast(`${last.beatId} の配置変更を取り消しました (Undo)`, 'info');
  }, [showToast]);

  const handleRedoLiveEdit = useCallback(() => {
    const stack = liveRedoStackRef.current;
    const current = liveManifestRef.current;
    if (stack.length === 0 || !current) return;
    const last = stack[stack.length - 1];
    setLiveRedoStack((prev) => prev.slice(0, -1));
    setLiveUndoStack((prev) => [...prev.slice(-49), last]);
    setLiveManifest(replaceBeatComposedInManifest(current, last.beatId, last.nextComposed));
    setDirtyLiveBeatIds((prev) => (prev.includes(last.beatId) ? prev : [...prev, last.beatId]));
    showToast(`${last.beatId} の配置変更をやり直しました (Redo)`, 'info');
  }, [showToast]);

  const handleSaveLiveEdits = useCallback(async () => {
    const ep = selectedEpisode;
    const manifest = liveManifestRef.current;
    const dirtyIds = dirtyLiveBeatIdsRef.current;
    if (!ep || ep.source !== 'server' || !manifest || dirtyIds.length === 0 || isSavingLiveScript) {
      return;
    }

    setIsSavingLiveScript(true);
    try {
      let totalWarnings = 0;
      let totalErrors = 0;
      let backupCreatedAny = false;
      const savedIds: string[] = [];

      for (const beatId of dirtyIds) {
        const beat = manifest.beats.find((b) => b.beatId === beatId);
        const composed = beat?.payload?.composed;
        if (!composed) continue;
        const res = await patchServerScriptBeat(
          ep.channel,
          ep.episode_id,
          beatId,
          composed as Record<string, unknown>,
          { runValidate: beatId === dirtyIds[dirtyIds.length - 1] }
        );
        savedIds.push(beatId);
        if (res.backup_created) backupCreatedAny = true;
        totalWarnings += res.validation_warnings?.length ?? 0;
        totalErrors += res.validation_errors?.length ?? 0;
      }

      setDirtyLiveBeatIds((prev) => prev.filter((id) => !savedIds.includes(id)));
      const suffix = [
        backupCreatedAny ? '初回バックアップ作成済' : '',
        totalErrors > 0
          ? `validateエラー ${totalErrors}件`
          : totalWarnings > 0
            ? `警告 ${totalWarnings}件`
            : 'validate OK',
      ]
        .filter(Boolean)
        .join(' / ');
      showToast(
        `script.json へ ${savedIds.length} ビートを保存しました（${suffix}）`,
        totalErrors > 0 ? 'warning' : 'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'script.json の保存に失敗しました';
      showToast(msg, 'warning');
    } finally {
      setIsSavingLiveScript(false);
    }
  }, [selectedEpisode, isSavingLiveScript, showToast]);

  const handleSaveLiveEditsRef = useRef(handleSaveLiveEdits);
  handleSaveLiveEditsRef.current = handleSaveLiveEdits;
  const handleUndoLiveEditRef = useRef(handleUndoLiveEdit);
  handleUndoLiveEditRef.current = handleUndoLiveEdit;
  const handleRedoLiveEditRef = useRef(handleRedoLiveEdit);
  handleRedoLiveEditRef.current = handleRedoLiveEdit;

  const liveLoopRange: LiveBeatRange | null = useMemo(() => {
    if (!liveManifest) return null;
    const fps = Math.max(1, Number(liveManifest.fps) || 30);
    const activeRow = sheet?.rows?.[activeRowIndex];
    if (!activeRow) return null;
    if (liveBeatSoloEnabled) {
      const beat = liveManifest.beats?.find((b) => b.beatId === activeRow.beat_id);
      if (beat && beat.endFrame > beat.startFrame) {
        return { startFrame: beat.startFrame, endFrame: beat.endFrame };
      }
    }
    if (isBeatLoopEnabled && activeRow.end_sec > activeRow.start_sec) {
      return {
        startFrame: Math.max(0, Math.round(activeRow.start_sec * fps)),
        endFrame: Math.max(1, Math.round(activeRow.end_sec * fps)),
      };
    }
    return null;
  }, [liveManifest, sheet?.rows, activeRowIndex, liveBeatSoloEnabled, isBeatLoopEnabled]);

  const handleUpdateRow = useCallback(
    (rowId: string, patch: Partial<DirectionRow>) => {
      setSheet((prev) => {
        if (!prev) return prev;
        const nextRows = prev.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r));
        const nextSheet: DirectionSheet = {
          ...prev,
          rows: nextRows,
        };
        scheduleSave(nextSheet);
        return nextSheet;
      });
    },
    [scheduleSave]
  );

  const handleBulkClear = useCallback(
    (payload: BulkClearPayload) => {
      const prevSheet = latestSheetRef.current;
      const epSnapshot = selectedEpisode;
      if (!prevSheet || !epSnapshot || payload.targetRowIds.length === 0) return;

      const targetSet = new Set(payload.targetRowIds);
      let changedCount = 0;

      const nextRows: DirectionRow[] = prevSheet.rows.map((row) => {
        if (!targetSet.has(row.id)) return row;

        let changed = false;
        const nextRow: DirectionRow = { ...row };

        if (payload.clearComment && row.direction_comment.length > 0) {
          nextRow.direction_comment = '';
          changed = true;
        }
        if (payload.clearTags && row.tags.length > 0) {
          nextRow.tags = [];
          changed = true;
        }
        if (payload.clearAnnotations && (row.annotations?.length ?? 0) > 0) {
          nextRow.annotations = [];
          changed = true;
        }
        if (payload.clearCaptures && (row.captures?.length ?? 0) > 0) {
          nextRow.captures = [];
          changed = true;
        }
        if (payload.statusAction !== 'keep' && row.status !== payload.statusAction) {
          nextRow.status = payload.statusAction;
          changed = true;
        }

        if (changed) {
          changedCount += 1;
          return nextRow;
        }
        return row;
      });

      if (changedCount === 0) {
        showToast('条件に一致する消去対象データはありませんでした', 'info');
        return;
      }

      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const nextSheet: DirectionSheet = {
        ...prevSheet,
        rows: nextRows,
      };
      const undoSnapshot: DirectionSheet = {
        ...prevSheet,
        rows: prevSheet.rows.map((r) => ({
          ...r,
          tags: [...r.tags],
          annotations: r.annotations ? r.annotations.map((a) => ({ ...a })) : undefined,
          captures: r.captures ? r.captures.map((c) => ({ ...c })) : undefined,
        })),
      };

      setSheet(nextSheet);
      latestSheetRef.current = nextSheet;
      if (payload.clearAnnotations) {
        setSelectedAnnotationId(null);
        setAnnotationUndoStack([]);
      }
      persistSheetNow(nextSheet, epSnapshot);

      showToast(
        `${changedCount}件の Cue のディレクション記載を一括クリアしました`,
        'success',
        {
          label: '元に戻す',
          onClick: () => {
            if (saveTimerRef.current) {
              window.clearTimeout(saveTimerRef.current);
              saveTimerRef.current = null;
            }
            setSheet(undoSnapshot);
            latestSheetRef.current = undoSnapshot;
            persistSheetNow(undoSnapshot, epSnapshot);
            showToast('一括クリアを取り消して元に戻しました', 'info');
          },
        },
        8000
      );
    },
    [selectedEpisode, persistSheetNow, showToast]
  );

  const handleSeek = useCallback(
    (timeSec: number) => {
      if (stageModeRef.current === 'live') {
        const liveMax = liveManifest ? Math.max(1, liveManifest.totalFrames) / Math.max(1, liveManifest.fps || 30) : duration || 60;
        const clamped = Math.min(Math.max(0, timeSec), liveMax);
        liveStageRef.current?.seekToSec(clamped);
        setCurrentTime(clamped);
        const rows = latestSheetRef.current?.rows;
        if (rows && rows.length > 0) {
          const idx = findActiveCueIndex(rows, clamped);
          if (idx >= 0) setActiveRowIndex(idx);
        }
        return;
      }
      const vid = videoRef.current;
      const maxDur = vid && Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : duration || 60;
      const clamped = Math.min(Math.max(0, timeSec), maxDur);
      if (vid) {
        vid.currentTime = clamped;
      }
      if (compareVideoRef.current && compareMode !== 'off') {
        compareVideoRef.current.currentTime = clamped;
      }
      setCurrentTime(clamped);
      const rows = latestSheetRef.current?.rows;
      if (rows && rows.length > 0) {
        const idx = findActiveCueIndex(rows, clamped);
        if (idx >= 0) setActiveRowIndex(idx);
      }
    },
    [duration, compareMode, liveManifest]
  );

  const handleTogglePlay = useCallback(() => {
    if (stageModeRef.current === 'live') {
      const live = liveStageRef.current;
      if (!live) return;
      if (!live.isPlaying()) {
        if (isBeatLoopEnabledRef.current) {
          const rows = latestSheetRef.current?.rows;
          const loopRow = rows?.[activeRowIndexRef.current];
          const cur = live.getCurrentTime();
          if (loopRow && (cur < loopRow.start_sec || cur >= loopRow.end_sec - 0.04)) {
            live.seekToSec(loopRow.start_sec);
          }
        }
        live.play();
      } else {
        live.pause();
        const rows = latestSheetRef.current?.rows;
        if (rows && rows.length > 0 && !isBeatLoopEnabledRef.current) {
          const idx = findActiveCueIndex(rows, live.getCurrentTime());
          if (idx >= 0) setActiveRowIndex(idx);
        }
        requestAnimationFrame(() => {
          commentInputRef.current?.focus();
        });
      }
      return;
    }
    const vid = videoRef.current;
    if (!vid || !activeVideoUrl) return;
    if (vid.paused) {
      if (isBeatLoopEnabledRef.current) {
        const rows = latestSheetRef.current?.rows;
        const loopRow = rows?.[activeRowIndexRef.current];
        if (loopRow && (vid.currentTime < loopRow.start_sec || vid.currentTime >= loopRow.end_sec - 0.04)) {
          vid.currentTime = loopRow.start_sec;
          if (compareVideoRef.current && compareMode !== 'off') {
            compareVideoRef.current.currentTime = loopRow.start_sec;
          }
          setCurrentTime(loopRow.start_sec);
        }
      }
      vid.play().catch(() => {});
    } else {
      vid.pause();
      // F-04: Stop & Comment — lock active cue and focus comment textarea immediately
      const rows = latestSheetRef.current?.rows;
      if (rows && rows.length > 0 && !isBeatLoopEnabledRef.current) {
        const idx = findActiveCueIndex(rows, vid.currentTime);
        if (idx >= 0) setActiveRowIndex(idx);
      }
      requestAnimationFrame(() => {
        commentInputRef.current?.focus();
      });
    }
  }, [activeVideoUrl, compareMode]);

  const handleToggleBeatLoop = useCallback(() => {
    const rows = latestSheetRef.current?.rows;
    if (!rows || rows.length === 0) {
      showToast('ループ対象のビートがありません', 'warning');
      return;
    }
    setIsBeatLoopEnabled((prev) => {
      const next = !prev;
      const idx = Math.min(rows.length - 1, Math.max(0, activeRowIndexRef.current));
      const targetRow = rows[idx];
      if (next && targetRow) {
        if (stageModeRef.current === 'live') {
          const cur = liveStageRef.current?.getCurrentTime() ?? currentTime;
          if (cur < targetRow.start_sec || cur >= targetRow.end_sec - 0.04) {
            liveStageRef.current?.seekToSec(targetRow.start_sec);
            setCurrentTime(targetRow.start_sec);
          }
        } else {
          const vid = videoRef.current;
          if (vid && (vid.currentTime < targetRow.start_sec || vid.currentTime >= targetRow.end_sec - 0.04)) {
            vid.currentTime = targetRow.start_sec;
            if (compareVideoRef.current && compareMode !== 'off') {
              compareVideoRef.current.currentTime = targetRow.start_sec;
            }
            setCurrentTime(targetRow.start_sec);
          }
        }
        showToast(
          `ビートループ ON（${targetRow.beat_id}#${targetRow.cue_index} / ${targetRow.time_label}）`,
          'info'
        );
      } else {
        showToast('ビートループ OFF', 'info');
      }
      return next;
    });
  }, [compareMode, currentTime, showToast]);

  const handlePauseAndFocusComment = useCallback(() => {
    if (stageModeRef.current === 'live') {
      liveStageRef.current?.pause();
      if (latestSheetRef.current?.rows.length) {
        const idx = findActiveCueIndex(
          latestSheetRef.current.rows,
          liveStageRef.current?.getCurrentTime() ?? currentTime
        );
        if (idx >= 0) setActiveRowIndex(idx);
      }
      requestAnimationFrame(() => {
        commentInputRef.current?.focus();
      });
      return;
    }
    const vid = videoRef.current;
    if (vid && !vid.paused) {
      vid.pause();
    }
    if (vid && latestSheetRef.current?.rows.length) {
      const idx = findActiveCueIndex(latestSheetRef.current.rows, vid.currentTime);
      if (idx >= 0) setActiveRowIndex(idx);
    }
    requestAnimationFrame(() => {
      commentInputRef.current?.focus();
    });
  }, [currentTime]);

  const handleSkip = useCallback(
    (deltaSec: number) => {
      const current =
        stageModeRef.current === 'live'
          ? (liveStageRef.current?.getCurrentTime() ?? currentTime)
          : (videoRef.current?.currentTime ?? currentTime);
      handleSeek(current + deltaSec);
    },
    [currentTime, handleSeek]
  );

  const handleSelectRow = useCallback(
    (index: number) => {
      const rows = latestSheetRef.current?.rows;
      if (!rows || index < 0 || index >= rows.length) return;
      setActiveRowIndex(index);
      const targetSec = rows[index].start_sec;
      if (stageModeRef.current === 'live') {
        liveStageRef.current?.seekToSec(targetSec);
        setCurrentTime(targetSec);
        return;
      }
      const vid = videoRef.current;
      if (vid) {
        vid.currentTime = targetSec;
      }
      if (compareVideoRef.current && compareMode !== 'off') {
        compareVideoRef.current.currentTime = targetSec;
      }
      setCurrentTime(targetSec);
    },
    [compareMode]
  );

  const handleJumpStep = useCallback(
    (delta: number) => {
      const rows = latestSheetRef.current?.rows;
      if (!rows || rows.length === 0) return;
      const next = Math.min(rows.length - 1, Math.max(0, activeRowIndex + delta));
      handleSelectRow(next);
    },
    [activeRowIndex, handleSelectRow]
  );

  const handleMarkOkAndNext = useCallback(() => {
    const rows = latestSheetRef.current?.rows;
    if (!rows || activeRowIndex < 0 || activeRowIndex >= rows.length) return;
    const current = rows[activeRowIndex];
    handleUpdateRow(current.id, { status: 'ok' });
    if (activeRowIndex < rows.length - 1) {
      handleSelectRow(activeRowIndex + 1);
      showToast(`${current.beat_id}#${current.cue_index} を OK にし、次の Cue へ移動しました`, 'success');
    } else {
      showToast(`${current.beat_id}#${current.cue_index} を OK にしました（最後の Cue です）`, 'success');
    }
  }, [activeRowIndex, handleUpdateRow, handleSelectRow, showToast]);

  const handleCommitComment = useCallback(
    (resumePlay: boolean) => {
      commentInputRef.current?.blur();
      if (saveTimerRef.current && latestSheetRef.current && selectedEpisode) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        persistSheetNow(latestSheetRef.current, selectedEpisode);
      }
      if (resumePlay && videoRef.current && videoRef.current.paused) {
        videoRef.current.play().catch(() => {});
      }
      showToast('コメントを確定しました', 'success');
    },
    [selectedEpisode, persistSheetNow, showToast]
  );

  // F-12: Capture current paused/playing frame as PNG
  const handleCaptureFrame = useCallback(async () => {
    const targetVideo =
      compareMode === 'ab' && abShowingCompare && compareVideoRef.current
        ? compareVideoRef.current
        : videoRef.current;

    if (!targetVideo || targetVideo.videoWidth === 0 || targetVideo.videoHeight === 0) {
      showToast('動画フレームがまだ読み込まれていません', 'warning');
      return;
    }

    const rows = latestSheetRef.current?.rows;
    if (!rows || activeRowIndex < 0 || activeRowIndex >= rows.length) return;
    const activeRow = rows[activeRowIndex];

    const maxEdge = 1280;
    const scale = Math.min(
      1,
      maxEdge / Math.max(targetVideo.videoWidth, targetVideo.videoHeight)
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(targetVideo.videoWidth * scale);
    canvas.height = Math.round(targetVideo.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(targetVideo, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    const ts = targetVideo.currentTime;
    const newCapture: FrameCapture = {
      id: `cap_${Date.now()}`,
      timestamp_sec: ts,
      data_url: dataUrl,
      label: `${activeRow.beat_id}_${formatTimecode(ts, true).replace(/[:.]/g, '-')}.png`,
    };

    const existing = activeRow.captures ?? [];
    handleUpdateRow(activeRow.id, {
      captures: [...existing.slice(-5), newCapture],
      status: 'needs_fix',
    });

    // Also attempt copying PNG directly to clipboard
    let copiedClipboard = false;
    try {
      if (navigator.clipboard && 'ClipboardItem' in window) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png')
        );
        if (blob) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          copiedClipboard = true;
        }
      }
    } catch {
      // Clipboard image write may be restricted in sandboxed iframes
    }

    showToast(
      copiedClipboard
        ? `フレーム静止画（${formatTimecode(ts, true)}）をクリップボードにコピー＆Cueへ添付しました`
        : `フレーム静止画（${formatTimecode(ts, true)}）を現在Cueへ添付しました`,
      'success'
    );
  }, [compareMode, abShowingCompare, activeRowIndex, handleUpdateRow, showToast]);

  const handleCopyCapture = useCallback(
    async (capture: FrameCapture) => {
      try {
        const res = await fetch(capture.data_url);
        const blob = await res.blob();
        if (navigator.clipboard && 'ClipboardItem' in window) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          showToast('フレーム静止画をクリップボードにコピーしました', 'success');
          return;
        }
      } catch {
        // Fallback to download
      }
      downloadDataUrl(capture.label || 'frame.png', capture.data_url);
      showToast('クリップボード制限のためPNGをダウンロードしました', 'info');
    },
    [showToast]
  );

  const handleRemoveCapture = useCallback(
    (rowId: string, captureId: string) => {
      const target = latestSheetRef.current?.rows.find((r) => r.id === rowId);
      if (!target) return;
      handleUpdateRow(rowId, {
        captures: (target.captures ?? []).filter((c) => c.id !== captureId),
      });
    },
    [handleUpdateRow]
  );

  // Coordinate Picker & Annotation Handlers
  const handleTogglePickMode = useCallback(() => {
    setPickModeEnabled((prev) => {
      const next = !prev;
      if (next) {
        setLiveSelectMode(false);
        setSelectedLiveBlock(null);
      }
      showToast(
        next
          ? '座標取得モード ON（プレビューをクリックして座標を取得）'
          : '座標取得モード OFF（通常再生モードへ戻しました）',
        'info'
      );
      return next;
    });
  }, [showToast]);

  const handleEnsurePausedForPick = useCallback((): number => {
    if (stageModeRef.current === 'live') {
      liveStageRef.current?.pause();
      const t = liveStageRef.current?.getCurrentTime() ?? currentTime;
      setCurrentTime(t);
      const currentRows = latestSheetRef.current?.rows;
      if (currentRows && currentRows.length > 0) {
        const idx = findActiveCueIndex(currentRows, t);
        if (idx >= 0) setActiveRowIndex((prev) => (prev === idx ? prev : idx));
      }
      return Math.round(t * 100) / 100;
    }
    const vid = videoRef.current;
    if (vid && !vid.paused) {
      vid.pause();
    }
    if (compareVideoRef.current && !compareVideoRef.current.paused) {
      compareVideoRef.current.pause();
    }
    const t = vid ? vid.currentTime : currentTime;
    setCurrentTime(t);
    const currentRows = latestSheetRef.current?.rows;
    if (currentRows && currentRows.length > 0) {
      const idx = findActiveCueIndex(currentRows, t);
      if (idx >= 0) {
        setActiveRowIndex((prev) => (prev === idx ? prev : idx));
      }
    }
    return Math.round(t * 100) / 100;
  }, [currentTime]);

  const handleUndoAnnotation = useCallback(() => {
    const stack = annotationUndoStackRef.current;
    if (stack.length === 0) return;
    const last = stack[stack.length - 1];
    setAnnotationUndoStack((prev) => prev.slice(0, -1));
    handleUpdateRow(last.rowId, {
      direction_comment: last.prevComment,
      annotations: last.prevAnnotations,
      status: last.prevStatus,
    });
    showToast('直前の座標操作を取り消しました', 'info');
  }, [handleUpdateRow, showToast]);

  const undoAnnotationActionRef = useRef(handleUndoAnnotation);
  undoAnnotationActionRef.current = handleUndoAnnotation;

  const handleAddAnnotation = useCallback(
    (annInput: Omit<DirectionAnnotation, 'id' | 'inserted_text'>) => {
      const currentRows = latestSheetRef.current?.rows;
      if (!currentRows || currentRows.length === 0) {
        showToast('アノテーションを追加できる Cue がありません', 'warning');
        return;
      }

      // Match the exact cue at the picked timestamp if the active row doesn't span it
      let targetIdx = activeRowIndex >= 0 && activeRowIndex < currentRows.length ? activeRowIndex : 0;
      const currentTarget = currentRows[targetIdx];
      const insideCurrent =
        currentTarget &&
        annInput.time_sec >= currentTarget.start_sec - 0.05 &&
        annInput.time_sec <= currentTarget.end_sec + 0.05;
      if (!insideCurrent) {
        const matchedIdx = findActiveCueIndex(currentRows, annInput.time_sec);
        if (matchedIdx >= 0) {
          targetIdx = matchedIdx;
          setActiveRowIndex(matchedIdx);
        }
      }

      const targetRow = currentRows[targetIdx];
      if (!targetRow) return;

      const existing = targetRow.annotations ?? [];
      const idPrefix =
        annInput.type === 'rect'
          ? 'ann_rect_'
          : annInput.type === 'circle'
            ? 'ann_circle_'
            : 'ann_';
      const idPattern = new RegExp(`^${idPrefix}(\\d+)$`);
      let maxNum = 0;
      for (const item of existing) {
        const match = idPattern.exec(item.id);
        if (match) {
          maxNum = Math.max(maxNum, Number.parseInt(match[1], 10));
        }
      }
      const nextId = `${idPrefix}${String(maxNum + 1).padStart(2, '0')}`;
      const draftAnn: DirectionAnnotation = { ...annInput, id: nextId };
      const token = formatAnnotationToken(draftAnn);
      const finalAnn: DirectionAnnotation = { ...draftAnn, inserted_text: token };

      setAnnotationUndoStack((prev) => [
        ...prev.slice(-29),
        {
          rowId: targetRow.id,
          prevComment: targetRow.direction_comment,
          prevAnnotations: targetRow.annotations ? [...targetRow.annotations] : undefined,
          prevStatus: targetRow.status,
        },
      ]);

      const cursorInfo = commentCursorRef.current;
      const useStart = cursorInfo.rowId === targetRow.id ? cursorInfo.start : null;
      const useEnd = cursorInfo.rowId === targetRow.id ? cursorInfo.end : null;
      const { nextText: nextComment, nextCursorPos: nextCursor } = insertTokenAtCursor(
        targetRow.direction_comment,
        token,
        useStart,
        useEnd
      );
      commentCursorRef.current = {
        rowId: targetRow.id,
        start: nextCursor,
        end: nextCursor,
      };

      const patch: Partial<DirectionRow> = {
        direction_comment: nextComment,
        annotations: [...existing, finalAnn],
        status: 'needs_fix',
      };
      handleUpdateRow(targetRow.id, patch);
      setSelectedAnnotationId(nextId);

      if (document.activeElement === commentInputRef.current && commentInputRef.current) {
        requestAnimationFrame(() => {
          commentInputRef.current?.setSelectionRange(nextCursor, nextCursor);
        });
      }

      showToast(`座標・図形を挿入しました: ${token}`, 'success', {
        label: '取り消す',
        onClick: () => undoAnnotationActionRef.current(),
      });
    },
    [activeRowIndex, handleUpdateRow, showToast]
  );

  const handleUpdateAnnotation = useCallback(
    (updated: DirectionAnnotation) => {
      const currentRows = latestSheetRef.current?.rows;
      if (!currentRows) return;
      const targetRow = currentRows.find((r) =>
        (r.annotations ?? []).some((a) => a.id === updated.id)
      );
      if (!targetRow || !targetRow.annotations) return;
      const oldAnn = targetRow.annotations.find((a) => a.id === updated.id);
      if (!oldAnn) return;

      const newToken = formatAnnotationToken(updated);
      const nextComment = replaceTokenInComment(
        targetRow.direction_comment,
        oldAnn.inserted_text,
        newToken
      );

      const prevAnnotations = [...targetRow.annotations];
      setAnnotationUndoStack((prev) => [
        ...prev.slice(-29),
        {
          rowId: targetRow.id,
          prevComment: targetRow.direction_comment,
          prevAnnotations,
          prevStatus: targetRow.status,
        },
      ]);

      const nextAnnotations = targetRow.annotations.map((a) =>
        a.id === updated.id ? { ...updated, inserted_text: newToken } : a
      );

      handleUpdateRow(targetRow.id, {
        direction_comment: nextComment,
        annotations: nextAnnotations,
        status: 'needs_fix',
      });
    },
    [handleUpdateRow]
  );

  const handleDeleteAnnotation = useCallback(
    (annotationId: string) => {
      const currentRows = latestSheetRef.current?.rows;
      if (!currentRows) return;
      const targetRow = currentRows.find((r) =>
        (r.annotations ?? []).some((a) => a.id === annotationId)
      );
      if (!targetRow || !targetRow.annotations) return;
      const targetAnn = targetRow.annotations.find((a) => a.id === annotationId);
      if (!targetAnn) return;

      const prevAnnotations = [...targetRow.annotations];
      setAnnotationUndoStack((prev) => [
        ...prev.slice(-29),
        {
          rowId: targetRow.id,
          prevComment: targetRow.direction_comment,
          prevAnnotations,
          prevStatus: targetRow.status,
        },
      ]);

      const nextComment = removeTokenFromComment(
        targetRow.direction_comment,
        targetAnn.inserted_text
      );
      const remaining = targetRow.annotations.filter((a) => a.id !== annotationId);

      handleUpdateRow(targetRow.id, {
        direction_comment: nextComment,
        annotations: remaining.length > 0 ? remaining : undefined,
      });
      setSelectedAnnotationId((cur) => (cur === annotationId ? null : cur));

      showToast('座標・図形アノテーションを削除しました', 'info', {
        label: '元に戻す',
        onClick: () => undoAnnotationActionRef.current(),
      });
    },
    [handleUpdateRow, showToast]
  );

  const handleSyncAnnotationToComment = useCallback(
    (ann: DirectionAnnotation) => {
      const currentRows = latestSheetRef.current?.rows;
      if (!currentRows) return;
      const targetRow = currentRows.find((r) =>
        (r.annotations ?? []).some((a) => a.id === ann.id)
      );
      if (!targetRow || !targetRow.annotations) return;

      const freshToken = formatAnnotationToken(ann);
      if (!freshToken) return;

      const hasOldToken = Boolean(
        ann.inserted_text && targetRow.direction_comment.includes(ann.inserted_text)
      );
      const alreadyFresh = targetRow.direction_comment.includes(freshToken);

      if (alreadyFresh && (!hasOldToken || ann.inserted_text === freshToken)) {
        const syncedAnnotations = targetRow.annotations.map((a) =>
          a.id === ann.id ? { ...a, inserted_text: freshToken } : a
        );
        handleUpdateRow(targetRow.id, { annotations: syncedAnnotations });
        showToast('コメント欄の数値はすでに最新状態です', 'info');
        return;
      }

      const prevAnnotations = [...targetRow.annotations];
      setAnnotationUndoStack((prev) => [
        ...prev.slice(-29),
        {
          rowId: targetRow.id,
          prevComment: targetRow.direction_comment,
          prevAnnotations,
          prevStatus: targetRow.status,
        },
      ]);

      let nextComment = targetRow.direction_comment;
      if (hasOldToken) {
        nextComment = replaceTokenInComment(
          targetRow.direction_comment,
          ann.inserted_text,
          freshToken
        );
      } else {
        const cursorInfo = commentCursorRef.current;
        const useStart = cursorInfo.rowId === targetRow.id ? cursorInfo.start : null;
        const useEnd = cursorInfo.rowId === targetRow.id ? cursorInfo.end : null;
        const { nextText, nextCursorPos } = insertTokenAtCursor(
          targetRow.direction_comment,
          freshToken,
          useStart,
          useEnd
        );
        nextComment = nextText;
        commentCursorRef.current = {
          rowId: targetRow.id,
          start: nextCursorPos,
          end: nextCursorPos,
        };
      }

      const nextAnnotations = targetRow.annotations.map((a) =>
        a.id === ann.id ? { ...a, inserted_text: freshToken } : a
      );

      const patch: Partial<DirectionRow> = {
        direction_comment: nextComment,
        annotations: nextAnnotations,
        status: 'needs_fix',
      };
      handleUpdateRow(targetRow.id, patch);
      showToast(
        hasOldToken
          ? `コメント内の数値を再同期しました: ${freshToken}`
          : `コメント欄へ挿入しました: ${freshToken}`,
        'success'
      );
    },
    [handleUpdateRow, showToast]
  );

  const handleCopyAnnotationToken = useCallback(
    async (ann: DirectionAnnotation) => {
      const token = formatAnnotationToken(ann);
      try {
        await navigator.clipboard.writeText(token);
        showToast(`座標・図形テキストをコピーしました: ${token}`, 'success');
      } catch {
        showToast('クリップボードへのコピーが制限されています', 'warning');
      }
    },
    [showToast]
  );

  // F-08: 1-Click AI Revision Prompt Copy
  const handleCopyAiPrompt = useCallback(async () => {
    if (!sheet) return;
    const { markdown, count, beatCount, skippedEmptyNeedsFixCount } = buildAiPromptMarkdown(sheet);
    setPromptPreviewSkippedCount(skippedEmptyNeedsFixCount);
    try {
      await navigator.clipboard.writeText(markdown);
      showToast(
        count > 0
          ? `修正指示プロンプト（${count} Cue / ${beatCount} Beat）をコピーしました`
          : '対象Cueが0件ですがテンプレートをコピーしました',
        'success',
        {
          label: '内容を確認',
          onClick: () => setPromptPreviewText(markdown),
        }
      );
    } catch {
      setPromptPreviewText(markdown);
      showToast('クリップボード自動コピーが制限されているためプレビューを開きました', 'info');
    }
  }, [sheet, showToast]);

  // F-07: Export UTF-8 BOM CSV
  const handleExportCsv = useCallback(async () => {
    if (!sheet || !selectedEpisode) return;
    try {
      if (selectedEpisode.source === 'server') {
        const res = await exportServerCsv(
          selectedEpisode.channel,
          selectedEpisode.episode_id,
          sheet,
          includeExtraCsvColumns
        );
        downloadTextFile(
          `${selectedEpisode.episode_id}_direction_sheet.csv`,
          res.csv_content,
          'text/csv;charset=utf-8'
        );
        showToast(`${res.saved_path} を上書き保存＆ダウンロードしました`, 'success');
      } else {
        const csvContent = buildDirectionCsv(sheet, includeExtraCsvColumns);
        downloadTextFile(
          `${sheet.episode_id}_direction_sheet.csv`,
          csvContent,
          'text/csv;charset=utf-8'
        );
        showToast('direction_sheet.csv（UTF-8 BOM）をダウンロードしました', 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'CSV書き出しに失敗しました', 'warning');
    }
  }, [sheet, selectedEpisode, includeExtraCsvColumns, showToast]);

  const handleDownloadJson = useCallback(() => {
    if (!sheet) return;
    const content = JSON.stringify({ ...sheet, updated_at: new Date().toISOString() }, null, 2) + '\n';
    downloadTextFile(
      `${sheet.episode_id}_direction_sheet.json`,
      content,
      'application/json;charset=utf-8'
    );
    showToast('direction_sheet.json をダウンロードしました', 'success');
  }, [sheet, showToast]);

  // Local browser import handler
  const handleImportEpisode = useCallback(
    (
      imported: EpisodeSummary,
      compareUrl?: string | null,
      dirHandle?: FileSystemDirectoryHandle | null,
      renderMetaArg?: RenderMeta | null
    ) => {
      // Cancel any pending debounced save from the previous state so it cannot overwrite the freshly imported JSON
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const resolvedMeta = renderMetaArg !== undefined ? renderMetaArg : (imported.render_meta ?? null);
      const importedWithMeta: EpisodeSummary = {
        ...imported,
        render_meta: resolvedMeta,
      };

      if (importedWithMeta.local_video_url?.startsWith('blob:')) {
        trackedBlobUrlsRef.current.add(importedWithMeta.local_video_url);
      }
      if (compareUrl?.startsWith('blob:')) {
        trackedBlobUrlsRef.current.add(compareUrl);
      }

      const key = episodeKey(importedWithMeta);
      let mergedEpisode = importedWithMeta;
      let oldVideoUrlToRevoke: string | null = null;

      setEpisodes((prev) => {
        const existing = prev.find((item) => episodeKey(item) === key);
        if (
          existing?.local_video_url &&
          importedWithMeta.local_video_url &&
          existing.local_video_url !== importedWithMeta.local_video_url
        ) {
          oldVideoUrlToRevoke = existing.local_video_url;
        }
        // If re-importing only an updated JSON for the same episode, preserve already-loaded local video/SRT/render_meta
        mergedEpisode = existing
          ? {
              ...importedWithMeta,
              has_video: importedWithMeta.has_video || existing.has_video,
              video_size_bytes: importedWithMeta.has_video
                ? importedWithMeta.video_size_bytes
                : existing.video_size_bytes,
              local_video_url: importedWithMeta.local_video_url ?? existing.local_video_url,
              has_srt: importedWithMeta.has_srt || existing.has_srt,
              local_srt_content: importedWithMeta.local_srt_content || existing.local_srt_content,
              render_meta: importedWithMeta.render_meta ?? existing.render_meta ?? null,
              thumbnail_url: importedWithMeta.thumbnail_url ?? existing.thumbnail_url,
            }
          : importedWithMeta;
        const filtered = prev.filter((item) => episodeKey(item) !== key);
        return [mergedEpisode, ...filtered];
      });

      if (oldVideoUrlToRevoke) {
        revokeBlobUrlSafely(oldVideoUrlToRevoke);
      }

      setActiveRenderMeta(mergedEpisode.render_meta ?? null);
      if (mergedEpisode.render_meta?.render_profile === 'draft') {
        setCoordBaseMode('1080p');
      }

      // Persist directory handle to memory & IndexedDB for 1-click reload / post-reload resume
      if (dirHandle) {
        localHandlesRef.current.set(key, dirHandle);
        setLocalHandleKeys((prev) => {
          const next = new Set(prev);
          next.add(key);
          return next;
        });
        saveEpisodeAndLastFolderHandle({
          episodeKey: key,
          folderName: dirHandle.name,
          episodeId: mergedEpisode.episode_id,
          handle: dirHandle,
        }).then((savedRecord) => {
          setLastSavedFolder(savedRecord);
        });
      }

      // Overwrite localStorage draft immediately with the newly imported JSON so old drafts never win
      if (importedWithMeta.local_sheet) {
        saveLocalSheetDraft(key, importedWithMeta.local_sheet);
      }

      setSelectedEpKey(key);
      // Bump reload nonce so even re-importing the exact same episode_id refreshes the active sheet
      setEpisodeReloadNonce((n) => n + 1);

      if (compareUrl) {
        setCustomCompareUrl(compareUrl);
        setCompareMode('ab');
      }
      showToast(
        dirHandle
          ? `ローカルエピソード「${importedWithMeta.episode_id}」を読み込みました（1クリック再読込対応）`
          : `ローカルエピソード「${importedWithMeta.episode_id}」を最新のJSONで読み込みました`,
        'success'
      );
    },
    [revokeBlobUrlSafely, showToast]
  );

  // Resume last opened local folder in 1 click after page reload / browser restart
  const handleResumeLastFolder = useCallback(async () => {
    if (!lastSavedFolder?.handle || isResumingLastFolder) return;
    setIsResumingLastFolder(true);
    try {
      const granted = await ensureDirectoryReadPermission(lastSavedFolder.handle, {
        allowPrompt: true,
      });
      if (!granted) {
        showToast('フォルダへの読み込み許可がキャンセルされました', 'info');
        return;
      }

      const scan = await scanDirectoryHandle(lastSavedFolder.handle);
      if (!scan.videoFile && !scan.sheetFile) {
        showToast(
          '前回のフォルダ内に対象ファイル（final.mp4 / direction_sheet.json）が見つかりませんでした。「ローカル読込」から再選択してください。',
          'warning',
          undefined,
          5000
        );
        return;
      }

      let inferredName = '';
      if (scan.sheetFile) {
        inferredName = (await peekEpisodeIdFromSheetFile(scan.sheetFile)) ?? '';
      }
      if (!inferredName) {
        inferredName = scan.inferredEpisodeName || lastSavedFolder.episodeId || lastSavedFolder.folderName;
      }

      const { summary, compareVideoUrl, renderMeta } = await buildLocalEpisodeFromFiles({
        videoFile: scan.videoFile,
        compareFile: scan.compareFile,
        sheetFile: scan.sheetFile,
        srtFile: scan.srtFile,
        renderMetaFile: scan.renderMetaFile,
        episodeName: inferredName,
        fallbackName: lastSavedFolder.folderName,
      });

      handleImportEpisode(summary, compareVideoUrl, lastSavedFolder.handle, renderMeta);
    } catch (err) {
      if (isHandleNotFoundError(err)) {
        await deleteFolderHandle(LAST_FOLDER_KEY);
        const epKeyToDelete = lastSavedFolder.episodeKey ?? lastSavedFolder.key;
        if (epKeyToDelete && epKeyToDelete !== LAST_FOLDER_KEY) {
          await deleteFolderHandle(epKeyToDelete);
        }
        setLastSavedFolder(null);
        showToast(
          '前回のフォルダが見つかりませんでした（移動または削除された可能性があります）。「ローカル読込」から再選択してください。',
          'warning',
          undefined,
          5000
        );
      } else {
        showToast(
          err instanceof Error ? err.message : '前回フォルダの再読込に失敗しました',
          'warning'
        );
      }
    } finally {
      setIsResumingLastFolder(false);
    }
  }, [lastSavedFolder, isResumingLastFolder, handleImportEpisode, showToast]);

  const resetWorkspaceWhenEmpty = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        // Ignore pause errors
      }
    }
    pendingSeekRestoreRef.current = null;
    latestSheetRef.current = null;
    setSelectedEpKey('');
    setSheet(null);
    setIsLoadingSheet(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setActiveRowIndex(0);
    setSrtEntries([]);
    setActiveRenderMeta(null);
    setLastSavedAt(null);
    setSaveState('saved');
    setSelectedAnnotationId(null);
    setAnnotationUndoStack([]);
    setCompareMode('off');
    setCompareEpisode(null);
    setCustomCompareUrl(null);
    setAbShowingCompare(false);
  }, []);

  const syncAfterEpisodeRemoved = useCallback(
    (removedKey: string, remainingVisible: EpisodeSummary[]) => {
      let nextSelectedKey = selectedEpKey;
      if (selectedEpKey === removedKey) {
        const prevIdx = visibleEpisodes.findIndex((ep) => episodeKey(ep) === removedKey);
        const nextEp =
          remainingVisible.length > 0
            ? remainingVisible[Math.min(Math.max(0, prevIdx), remainingVisible.length - 1)]
            : null;
        if (nextEp) {
          nextSelectedKey = episodeKey(nextEp);
          setSelectedEpKey(nextSelectedKey);
        } else {
          nextSelectedKey = '';
          resetWorkspaceWhenEmpty();
          return;
        }
      }

      if (compareEpisode && episodeKey(compareEpisode) === removedKey) {
        const nextCompare =
          remainingVisible.find(
            (ep) => episodeKey(ep) !== nextSelectedKey && ep.has_video
          ) ?? null;
        setCompareEpisode(nextCompare);
        if (!nextCompare && !customCompareUrl) {
          setCompareMode('off');
          setAbShowingCompare(false);
        }
      }
    },
    [selectedEpKey, visibleEpisodes, compareEpisode, customCompareUrl, resetWorkspaceWhenEmpty]
  );

  const handleDeleteLocalEpisode = useCallback(
    (targetEp: EpisodeSummary) => {
      if (targetEp.source !== 'local') return;
      const key = episodeKey(targetEp);

      if (selectedEpKey === key && saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const remainingVisible = visibleEpisodes.filter((ep) => episodeKey(ep) !== key);

      setEpisodes((prev) => prev.filter((ep) => episodeKey(ep) !== key));
      if (targetEp.local_video_url) {
        revokeBlobUrlSafely(targetEp.local_video_url);
      }
      removeLocalSheetDraft(key);
      localHandlesRef.current.delete(key);
      setLocalHandleKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });

      syncAfterEpisodeRemoved(key, remainingVisible);
      showToast(`「${targetEp.episode_id}」を読み込み済みから削除しました`, 'info');
    },
    [selectedEpKey, visibleEpisodes, revokeBlobUrlSafely, syncAfterEpisodeRemoved, showToast]
  );

  const handleRestoreSingleHiddenServerEpisode = useCallback(
    (key: string) => {
      const nextHidden = removeHiddenServerEpisodeKey(key);
      setHiddenServerKeys(nextHidden);
      if (!selectedEpKey) {
        setSelectedEpKey(key);
      }
      showToast('エピソードを一覧に復元しました', 'success');
    },
    [selectedEpKey, showToast]
  );

  const handleHideServerEpisode = useCallback(
    (targetEp: EpisodeSummary) => {
      if (targetEp.source !== 'server') return;
      const key = episodeKey(targetEp);

      // Flush pending debounced save for this server episode before hiding it from the list
      if (selectedEpKey === key && saveTimerRef.current && latestSheetRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        persistSheetNow(latestSheetRef.current, targetEp);
      }

      const nextHidden = addHiddenServerEpisodeKey(key);
      setHiddenServerKeys(nextHidden);
      const remainingVisible = visibleEpisodes.filter((ep) => episodeKey(ep) !== key);
      syncAfterEpisodeRemoved(key, remainingVisible);

      showToast(
        `「${targetEp.episode_id}」を一覧から非表示にしました（ディスク上のファイルは残っています）`,
        'info',
        {
          label: '元に戻す',
          onClick: () => handleRestoreSingleHiddenServerEpisode(key),
        },
        4800
      );
    },
    [
      selectedEpKey,
      persistSheetNow,
      visibleEpisodes,
      syncAfterEpisodeRemoved,
      showToast,
      handleRestoreSingleHiddenServerEpisode,
    ]
  );

  const handleRestoreAllHiddenServerEpisodes = useCallback(() => {
    const restoredCount = hiddenServerEpisodes.length;
    const firstRestored = hiddenServerEpisodes[0] ?? null;
    clearHiddenServerEpisodeKeys();
    setHiddenServerKeys([]);
    if (!selectedEpKey && firstRestored) {
      setSelectedEpKey(episodeKey(firstRestored));
    }
    if (restoredCount > 0) {
      showToast(`非表示のエピソード ${restoredCount}件を復元しました`, 'success');
    }
  }, [hiddenServerEpisodes, selectedEpKey, showToast]);

  const episodeHasLocalEdits = useCallback(
    (ep: EpisodeSummary): boolean => {
      if (ep.source !== 'local') return false;
      const key = episodeKey(ep);
      if (key === selectedEpKey && sheet) {
        if (saveState === 'dirty') return true;
        return sheet.rows.some(
          (r) =>
            r.direction_comment.trim().length > 0 ||
            r.tags.length > 0 ||
            (r.annotations && r.annotations.length > 0) ||
            (r.captures && r.captures.length > 0) ||
            r.status !== 'unreviewed'
        );
      }
      if (ep.commented_count > 0 || ep.needs_fix_count > 0 || ep.ok_count > 0) {
        return true;
      }
      const candidateSheet = ep.local_sheet ?? loadLocalSheetDraft(key);
      if (!candidateSheet) return false;
      return candidateSheet.rows.some(
        (r) =>
          r.direction_comment.trim().length > 0 ||
          r.tags.length > 0 ||
          (r.annotations && r.annotations.length > 0) ||
          (r.captures && r.captures.length > 0) ||
          r.status !== 'unreviewed'
      );
    },
    [selectedEpKey, sheet, saveState]
  );

  // Section 5.2: Keyboard-first shortcuts with strict text-input & IME guard
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;

      if (e.key === 'Escape') {
        if (showSheetReloadConfirm) {
          setShowSheetReloadConfirm(false);
          return;
        }
        if (previewCapture) {
          setPreviewCapture(null);
          return;
        }
        if (promptPreviewText) {
          setPromptPreviewText(null);
          return;
        }
        if (isLocalImportOpen) {
          setIsLocalImportOpen(false);
          return;
        }
        if (isBulkClearOpen) {
          setIsBulkClearOpen(false);
          return;
        }
        if (isShortcutHelpOpen) {
          setIsShortcutHelpOpen(false);
          return;
        }
      }

      if (
        isEpisodePickerOpen ||
        showSheetReloadConfirm ||
        isLocalImportOpen ||
        isBulkClearOpen ||
        isShortcutHelpOpen ||
        promptPreviewText ||
        previewCapture
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isTextInput =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (isTextInput) {
        // Inside inputs, only Cmd/Ctrl+Enter and Esc are handled locally by the textarea
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'd') {
        const sel = selectedLiveBlockRef.current;
        if (stageModeRef.current === 'live' && sel) {
          e.preventDefault();
          handleDuplicateStageItemRef.current(sel.beatId, sel.itemIndex);
          return;
        }
      }

      if (e.key === 'Backspace' || e.key === 'Delete') {
        const sel = selectedLiveBlockRef.current;
        if (stageModeRef.current === 'live' && liveSelectModeRef.current && sel) {
          e.preventDefault();
          handleDeleteStageItemRef.current(sel.beatId, sel.itemIndex);
          return;
        }
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's') {
        if (stageModeRef.current === 'live' && dirtyLiveBeatIdsRef.current.length > 0) {
          e.preventDefault();
          void handleSaveLiveEditsRef.current();
          return;
        }
      }

      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        ((e.shiftKey && e.key.toLowerCase() === 'z') || (!e.shiftKey && e.key.toLowerCase() === 'y'))
      ) {
        if (stageModeRef.current === 'live' && liveRedoStackRef.current.length > 0) {
          e.preventDefault();
          handleRedoLiveEditRef.current();
          return;
        }
      }

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        if (
          stageModeRef.current === 'live' &&
          !pickModeEnabledRef.current &&
          liveUndoStackRef.current.length > 0
        ) {
          e.preventDefault();
          handleUndoLiveEditRef.current();
          return;
        }
        if (annotationUndoStackRef.current.length > 0) {
          e.preventDefault();
          handleUndoAnnotation();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        handleToggleBeatLoop();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        handlePauseAndFocusComment();
      } else if (e.key === 'v' || e.key === 'V') {
        if (stageModeRef.current === 'live') {
          e.preventDefault();
          handleToggleLiveSelectMode();
        }
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        handleTogglePickMode();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSkip(e.shiftKey ? -5 : -1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSkip(e.shiftKey ? 5 : 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleJumpStep(-1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleJumpStep(1);
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        handleMarkOkAndNext();
      } else if (e.key === 'g' || e.key === 'G') {
        if (effectiveOrientation === 'portrait') {
          e.preventDefault();
          setShowShortsGuide((s) => !s);
        }
      } else if (e.key === '?') {
        e.preventDefault();
        setIsShortcutHelpOpen(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isEpisodePickerOpen,
    showSheetReloadConfirm,
    isLocalImportOpen,
    isBulkClearOpen,
    isShortcutHelpOpen,
    promptPreviewText,
    previewCapture,
    effectiveOrientation,
    handleTogglePlay,
    handleToggleBeatLoop,
    handlePauseAndFocusComment,
    handleTogglePickMode,
    handleUndoAnnotation,
    handleSkip,
    handleJumpStep,
    handleMarkOkAndNext,
  ]);

  const rows = sheet?.rows ?? [];
  const activeRow = activeRowIndex >= 0 && activeRowIndex < rows.length ? rows[activeRowIndex] : null;
  const actionableCount = useMemo(
    () => rows.filter(isActionableDirectionRow).length,
    [rows]
  );

  const hasActiveLocalHandle = Boolean(
    selectedEpisode &&
      selectedEpisode.source === 'local' &&
      localHandleKeys.has(episodeKey(selectedEpisode))
  );
  const canReloadVideoInPlace = Boolean(
    (selectedEpisode?.source === 'server' && selectedEpisode.has_video) || hasActiveLocalHandle
  );
  const hasAnyLocalEpisodeLoaded = useMemo(
    () => episodes.some((ep) => ep.source === 'local'),
    [episodes]
  );
  const showResumeLastFolderInHeader = Boolean(lastSavedFolder && !hasAnyLocalEpisodeLoaded);
  const lastFolderDisplayLabel = lastSavedFolder
    ? lastSavedFolder.episodeId || lastSavedFolder.folderName
    : '';
  const sheetHasLocalEdits = useMemo(() => {
    if (!sheet) return false;
    if (saveState === 'dirty') return true;
    return sheet.rows.some(
      (r) =>
        r.direction_comment.trim().length > 0 ||
        r.tags.length > 0 ||
        (r.annotations && r.annotations.length > 0) ||
        (r.captures && r.captures.length > 0) ||
        r.status !== 'unreviewed'
    );
  }, [sheet, saveState]);

  const handleRequestReloadLocalSheet = useCallback(() => {
    if (sheetHasLocalEdits) {
      setShowSheetReloadConfirm(true);
    } else {
      executeReloadLocalSheetFromDisk();
    }
  }, [sheetHasLocalEdits, executeReloadLocalSheetFromDisk]);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#0B0D11] text-[#E6EAF2]">
      {/* Strict 1-Row, 3-Zone Top Navigation Bar */}
      <header className="h-13 shrink-0 px-5 border-b border-[#222733] bg-[#0F1218] flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <div
          className="text-[15px] font-semibold tracking-tight text-[#F8FAFC] whitespace-nowrap shrink-0"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          CutCue Studio
        </div>

        {/* Zone 2: Episode Switcher & Clean Workspace Actions */}
        <nav className="flex items-center gap-5 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <EpisodePickerPopover
              episodes={visibleEpisodes}
              hiddenServerEpisodes={hiddenServerEpisodes}
              selectedEpisode={selectedEpisode}
              selectedEpKey={selectedEpKey}
              isLoadingEpisodes={isLoadingEpisodes}
              getEpisodeKey={episodeKey}
              getThumbnailUrl={getEpisodeThumbnailUrl}
              episodeHasLocalEdits={episodeHasLocalEdits}
              onSelectEpisodeKey={handleSelectEpisodeKey}
              onDeleteLocalEpisode={handleDeleteLocalEpisode}
              onHideServerEpisode={handleHideServerEpisode}
              onRestoreAllHiddenServerEpisodes={handleRestoreAllHiddenServerEpisodes}
              onOpenChange={setIsEpisodePickerOpen}
            />

            <button
              type="button"
              onClick={() => loadEpisodesList(true)}
              title="ローカルディレクトリと表示中シートを再読み込み"
              className="h-8 w-8 rounded-md text-[#8B94A6] hover:text-white hover:bg-[#1A1F2B] flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingEpisodes ? 'animate-spin' : ''}`} />
            </button>

            {activeRenderMeta?.render_profile === 'draft' && (
              <span
                title="ドラフト（検収用）動画です。YouTube 納品前に --final で 1080p / 60fps 本番書き出しを行ってください（座標は 1080p 基準に正規化されます）"
                className="h-6 px-2 rounded-full bg-amber-500/18 border border-amber-400/55 text-amber-200 text-[11px] font-semibold font-mono inline-flex items-center whitespace-nowrap shrink-0"
              >
                DRAFT {activeRenderMeta.height || 720}p / {activeRenderMeta.fps || 30}fps（検収用）
              </span>
            )}
            {activeRenderMeta?.render_profile === 'final' && (
              <span
                title="本番フルレンダー済み動画（YouTube 納品可）"
                className="h-6 px-2 rounded-full bg-emerald-500/18 border border-emerald-400/55 text-emerald-200 text-[11px] font-semibold font-mono inline-flex items-center whitespace-nowrap shrink-0"
              >
                FINAL {activeRenderMeta.height || 1080}p / {activeRenderMeta.fps || 60}fps（納品可）
              </span>
            )}

            {canReloadVideoInPlace && (
              <button
                type="button"
                onClick={handleReloadVideoInPlace}
                disabled={isReloadingVideo}
                title={
                  hasActiveLocalHandle
                    ? '現在の再生位置と編集中コメントを保ったまま、記憶済みフォルダから final.mp4 / render_meta.json / 字幕を再読込'
                    : '現在の再生位置を保ったまま final.mp4 と render_meta.json を再読込'
                }
                className="h-7 px-2.5 rounded-md bg-[#161A23] hover:bg-[#1E2432] border border-[#2A3140] text-[11px] font-medium text-[#CBD5E1] hover:text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45"
              >
                <RefreshCw className={`w-3 h-3 ${isReloadingVideo ? 'animate-spin' : ''}`} />
                <span>動画を再読込</span>
              </button>
            )}

            {hasActiveLocalHandle && (
              <button
                type="button"
                onClick={handleRequestReloadLocalSheet}
                disabled={isReloadingSheet}
                title="ディスク上の direction_sheet.json を再読込（編集中の内容がある場合は確認ダイアログを表示）"
                className="h-7 px-2.5 rounded-md bg-[#161A23] hover:bg-[#1E2432] border border-[#2A3140] text-[11px] font-medium text-[#94A3B8] hover:text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45"
              >
                <FileSpreadsheet className={`w-3 h-3 ${isReloadingSheet ? 'animate-pulse' : ''}`} />
                <span>シートも再読込</span>
              </button>
            )}

            {showResumeLastFolderInHeader && (
              <button
                type="button"
                onClick={handleResumeLastFolder}
                disabled={isResumingLastFolder}
                title={`前回開いたローカルフォルダ（${lastFolderDisplayLabel}）を1クリックで再読込`}
                className="h-7 px-2.5 rounded-md bg-blue-600/18 hover:bg-blue-600/28 border border-blue-500/45 text-[11px] font-medium text-blue-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <FolderSync className={`w-3.5 h-3.5 text-blue-300 shrink-0 ${isResumingLastFolder ? 'animate-spin' : ''}`} />
                <span className="max-w-[240px] truncate">
                  前回フォルダ（{lastFolderDisplayLabel}）を再読込
                </span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsLocalImportOpen(true)}
            className="text-xs font-medium text-[#A3AEBF] hover:text-white transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>ローカル読込</span>
          </button>

          <button
            type="button"
            onClick={() => setIsShortcutHelpOpen(true)}
            className="hidden sm:inline-flex text-xs font-medium text-[#A3AEBF] hover:text-white transition-colors items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>ショートカット</span>
          </button>
        </nav>

        {/* Zone 3: Single Primary Action CTA (F-08) */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={handleCopyAiPrompt}
            disabled={!sheet}
            className="h-8 px-3.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ClipboardCopy className="w-3.5 h-3.5" />
            <span>
              AI指示文コピー
              {actionableCount > 0 ? ` (${actionableCount})` : ''}
            </span>
          </button>
        </div>
      </header>

      {/* Main 2-Pane Studio Workspace */}
      {visibleEpisodes.length === 0 && !isLoadingEpisodes ? (
        <main className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <p className={`text-sm font-medium ${loadError ? 'text-amber-300' : 'text-[#E6EAF2]'}`}>
            {loadError ??
              (hiddenServerEpisodes.length > 0
                ? '表示中のエピソードはありません（すべて非表示になっています）'
                : 'エピソードがまだ読み込まれていません')}
          </p>
          <p className="text-xs text-[#8B94A6] mt-1">
            ローカルの output フォルダを読み込んで、ブラウザ内だけで動画検収とディレクションを開始できます。
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            {hiddenServerEpisodes.length > 0 && (
              <button
                type="button"
                onClick={handleRestoreAllHiddenServerEpisodes}
                className="h-9 px-4 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>非表示のエピソードを復元 ({hiddenServerEpisodes.length}件)</span>
              </button>
            )}
            {lastSavedFolder && (
              <button
                type="button"
                onClick={handleResumeLastFolder}
                disabled={isResumingLastFolder}
                className={`h-9 px-4 rounded-md disabled:opacity-50 text-xs font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                  hiddenServerEpisodes.length > 0
                    ? 'bg-[#1B202C] hover:bg-[#252C3C] border border-[#2E3647] text-white'
                    : 'bg-blue-600 hover:bg-blue-500 text-white'
                }`}
              >
                <FolderSync className={`w-4 h-4 ${isResumingLastFolder ? 'animate-spin' : ''}`} />
                <span>前回フォルダ（{lastFolderDisplayLabel}）を再読込</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsLocalImportOpen(true)}
              className={`h-9 px-4 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                lastSavedFolder || hiddenServerEpisodes.length > 0
                  ? 'bg-[#1B202C] hover:bg-[#252C3C] border border-[#2E3647] text-white'
                  : 'bg-blue-600 hover:bg-blue-500 text-white'
              }`}
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>ローカルファイルを読み込む</span>
            </button>
            <button
              type="button"
              onClick={() => loadEpisodesList(true)}
              className="h-9 px-3.5 rounded-md bg-[#1B202C] hover:bg-[#252C3C] border border-[#2E3647] text-xs text-[#CBD5E1] hover:text-white cursor-pointer whitespace-nowrap"
            >
              再読み込み
            </button>
          </div>
        </main>
      ) : (
        (() => {
          const quickCommentSection = isLoadingSheet ? (
            <div className="flex-1 p-4 space-y-3 bg-[#0F1218]">
              <div className="h-6 w-1/3 rounded bg-[#181C26] animate-pulse" />
              <div className="h-14 w-full rounded bg-[#181C26] animate-pulse" />
              <div className="h-24 w-full rounded bg-[#181C26] animate-pulse" />
            </div>
          ) : (
            <QuickCommentDock
              row={activeRow}
              rowIndex={activeRowIndex}
              totalRows={rows.length}
              commentInputRef={commentInputRef}
              showSrtComparison={showSrtOverlay}
              srtEntries={srtEntries}
              onUpdateRow={handleUpdateRow}
              onMarkOkAndNext={handleMarkOkAndNext}
              onJumpStep={handleJumpStep}
              onCaptureFrame={handleCaptureFrame}
              onRemoveCapture={handleRemoveCapture}
              onCopyCapture={handleCopyCapture}
              onDownloadCapture={(cap) => downloadDataUrl(cap.label || 'frame.png', cap.data_url)}
              onPreviewCapture={setPreviewCapture}
              onCommitComment={handleCommitComment}
              onCommentCursorChange={(start, end) => {
                if (activeRow) {
                  commentCursorRef.current = { rowId: activeRow.id, start, end };
                }
              }}
              selectedAnnotationId={selectedAnnotationId}
              onSelectAnnotation={setSelectedAnnotationId}
              onUpdateAnnotation={handleUpdateAnnotation}
              onSyncAnnotationToComment={handleSyncAnnotationToComment}
              onSeekToAnnotationTime={handleSeek}
              onCopyAnnotationToken={handleCopyAnnotationToken}
              onDeleteAnnotation={handleDeleteAnnotation}
            />
          );

          return (
            <main
              ref={workspaceRef}
              style={{ '--left-pane-width': `${leftPanePct}%` } as React.CSSProperties}
              className={`flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden ${
                isResizingPane ? 'select-none cursor-col-resize' : ''
              }`}
            >
              {/* Left Pane (Adjustable Width): Video Player + Timeline (+ Quick Comment Dock in Landscape) */}
              <div
                className={`lg:w-[var(--left-pane-width)] lg:shrink-0 flex flex-col min-h-0 border-b lg:border-b-0 border-[#222733] ${
                  isPortrait ? 'lg:min-w-[340px] bg-[#0B0D11]' : ''
                }`}
              >
                <VideoStage
                  stageMode={stageMode}
                  canUseLive={Boolean(
                    selectedEpisode?.source === 'server' && selectedEpisode?.has_remotion_props
                  )}
                  liveStageRef={liveStageRef}
                  liveManifest={liveManifest}
                  liveComposition={liveComposition}
                  liveLoading={liveLoading}
                  liveError={liveError}
                  liveInitialTimeSec={liveInitialTimeSec}
                  liveBeatSoloEnabled={liveBeatSoloEnabled}
                  liveLoopRange={liveLoopRange}
                  liveQaDebug={liveQaDebug}
                  liveSelectMode={liveSelectMode}
                  selectedLiveBlockId={selectedLiveBlock?.blockId ?? null}
                  liveCanUndo={liveUndoStack.length > 0}
                  liveCanRedo={liveRedoStack.length > 0}
                  liveDirtyBeatCount={dirtyLiveBeatIds.length}
                  liveIsSavingScript={isSavingLiveScript}
                  onChangeStageMode={handleChangeStageMode}
                  onToggleLiveBeatSolo={() => setLiveBeatSoloEnabled((v) => !v)}
                  onToggleLiveQaDebug={() => setLiveQaDebug((v) => !v)}
                  onToggleLiveSelectMode={handleToggleLiveSelectMode}
                  onSelectLiveBlock={handleSelectLiveBlock}
                  onCommitStageItemPatch={handleCommitStageItemPatch}
                  onUndoLiveEdit={handleUndoLiveEdit}
                  onRedoLiveEdit={handleRedoLiveEdit}
                  onSaveLiveEdits={() => void handleSaveLiveEdits()}
                  onReloadLiveProps={handleReloadLiveProps}
                  onLiveManifestReady={(dur, vw, vh) => {
                    if (dur > 0) setDuration(dur);
                    if (vw > 0 && vh > 0) setDetectedOrientation(detectVideoOrientation(vw, vh));
                  }}
                  videoRef={videoRef}
                  compareVideoRef={compareVideoRef}
                  videoUrl={activeVideoUrl}
                  episodeLabel={selectedEpisode?.episode_id ?? ''}
                  rows={rows}
                  activeRowIndex={activeRowIndex}
                  currentTime={currentTime}
                  duration={duration}
                  isPlaying={isPlaying}
                  isBeatLoopEnabled={isBeatLoopEnabled}
                  playbackRate={playbackRate}
                  volume={volume}
                  isMuted={isMuted}
                  showSrtOverlay={showSrtOverlay}
                  srtEntries={srtEntries}
                  compareMode={compareMode}
                  compareEpisode={compareEpisode}
                  compareVideoUrl={compareVideoUrl}
                  compareCandidates={compareCandidates}
                  abShowingCompare={abShowingCompare}
                  orientation={effectiveOrientation}
                  orientationOverride={orientationOverride}
                  showShortsGuide={showShortsGuide}
                  videoHeightVh={videoHeightVh}
                  minVideoHeightVh={activeBounds.minVideoHeightVh}
                  maxVideoHeightVh={activeBounds.maxVideoHeightVh}
                  isExpanded={isVideoExpanded}
                  pickModeEnabled={pickModeEnabled}
                  pickTool={pickTool}
                  coordBaseMode={coordBaseMode}
                  showAnnotations={showAnnotations}
                  canUndoAnnotation={annotationUndoStack.length > 0}
                  selectedAnnotationId={selectedAnnotationId}
                  onSelectAnnotation={setSelectedAnnotationId}
                  onTogglePickMode={handleTogglePickMode}
                  onChangePickTool={setPickTool}
                  onToggleCoordBaseMode={() =>
                    setCoordBaseMode((m) => (m === '1080p' ? 'native' : '1080p'))
                  }
                  onToggleShowAnnotations={() => setShowAnnotations((s) => !s)}
                  onToggleOrientation={handleToggleOrientation}
                  onToggleShortsGuide={handleToggleShortsGuide}
                  onEnsurePausedForPick={handleEnsurePausedForPick}
                  onAddAnnotation={handleAddAnnotation}
                  onUpdateAnnotation={handleUpdateAnnotation}
                  onDeleteAnnotation={handleDeleteAnnotation}
                  onUndoAnnotation={handleUndoAnnotation}
                  onChangeVideoHeightVh={handleChangeVideoHeightVh}
                  onResetVideoHeight={handleResetVideoHeight}
                  onToggleExpandVideo={handleToggleExpandVideo}
                  onTogglePlay={handleTogglePlay}
                  onToggleBeatLoop={handleToggleBeatLoop}
                  onSeek={handleSeek}
                  onSkip={handleSkip}
                  onChangePlaybackRate={setPlaybackRate}
                  onChangeVolume={(v) => {
                    setVolume(v);
                    if (v > 0 && isMuted) setIsMuted(false);
                  }}
                  onToggleMute={() => setIsMuted((m) => !m)}
                  onToggleSrtOverlay={() => setShowSrtOverlay((s) => !s)}
                  onChangeCompareMode={(mode) => {
                    setCompareMode(mode);
                    if (mode === 'off') setAbShowingCompare(false);
                  }}
                  onSelectCompareEpisode={(ep) => {
                    setCustomCompareUrl(null);
                    setCompareEpisode(ep);
                  }}
                  onToggleAbView={() => setAbShowingCompare((b) => !b)}
                  onCaptureFrame={handleCaptureFrame}
                  onVideoLoadedMetadata={(dur, vw, vh) => {
                    if (dur > 0) setDuration(dur);
                    if (vw > 0 && vh > 0) {
                      lastLoadedVideoUrlRef.current = activeVideoUrl;
                      setDetectedOrientation(detectVideoOrientation(vw, vh));
                    }
                    const restore = pendingSeekRestoreRef.current;
                    if (restore && videoRef.current) {
                      pendingSeekRestoreRef.current = null;
                      const clamped = dur > 0 ? Math.min(Math.max(0, restore.time), Math.max(0, dur - 0.05)) : Math.max(0, restore.time);
                      videoRef.current.currentTime = clamped;
                      setCurrentTime(clamped);
                      if (restore.wasPlaying) {
                        videoRef.current.play().catch(() => {});
                      }
                    }
                  }}
                  onVideoTimeUpdate={(t) => {
                    if (!isPlaying) {
                      setCurrentTime(t);
                      if (rows.length > 0) {
                        const idx = findActiveCueIndex(rows, t);
                        if (idx >= 0) setActiveRowIndex(idx);
                      }
                    }
                  }}
                  onVideoPlayStateChange={setIsPlaying}
                  onJumpToRow={handleSelectRow}
                />

                {!isPortrait && quickCommentSection}
              </div>

              {/* Horizontal Split Resize Handle (Desktop) */}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="動画ペインとシートペインの幅を調節（ドラッグまたは左右キー、ダブルクリックでリセット）"
                aria-valuemin={activeBounds.minLeftPanePct}
                aria-valuemax={activeBounds.maxLeftPanePct}
                aria-valuenow={Math.round(leftPanePct)}
                tabIndex={0}
                title="ドラッグで動画ペインとシートペインの横幅を調節（ダブルクリックで標準比率へ戻す）"
                onPointerDown={handlePaneResizePointerDown}
                onPointerMove={handlePaneResizePointerMove}
                onPointerUp={handlePaneResizePointerUp}
                onDoubleClick={() => {
                  updateActiveLayout((prev, bounds) => ({
                    ...prev,
                    leftPanePct: bounds.defaultLeftPanePct,
                  }));
                  setIsVideoExpanded(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    updateActiveLayout((prev) => ({ ...prev, leftPanePct: prev.leftPanePct - 2 }));
                    setIsVideoExpanded(false);
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    updateActiveLayout((prev) => ({ ...prev, leftPanePct: prev.leftPanePct + 2 }));
                    setIsVideoExpanded(false);
                  }
                }}
                className={`hidden lg:flex w-2 shrink-0 items-center justify-center border-x border-[#1E232E] cursor-col-resize select-none transition-colors group focus-visible:outline-none focus-visible:bg-blue-500/20 ${
                  isResizingPane ? 'bg-blue-500/25' : 'bg-[#0D1016] hover:bg-blue-500/15'
                }`}
              >
                <div
                  className={`w-1 h-10 rounded-full transition-colors ${
                    isResizingPane ? 'bg-blue-400' : 'bg-[#2C3344] group-hover:bg-blue-400/80'
                  }`}
                />
              </div>

              {/* Right Pane (Flexible Remaining Width): Synchronized Direction Cue Sheet / Inspector / Palette */}
              <div className="flex-1 min-w-0 min-h-0 flex flex-col">
                {stageMode === 'live' && (
                  <div
                    role="tablist"
                    aria-label="右ペイン切替"
                    className="h-9 px-2 bg-[#0F1219] border-b border-[#222733] flex items-center gap-1 shrink-0"
                  >
                    {(
                      [
                        ['cuesheet', 'キューシート'],
                        ['inspector', 'インスペクタ'],
                        ['palette', '＋追加'],
                      ] as const
                    ).map(([tabId, label]) => (
                      <button
                        key={tabId}
                        type="button"
                        role="tab"
                        aria-selected={rightPaneTab === tabId}
                        data-testid={`right-tab-${tabId}`}
                        onClick={() => setRightPaneTab(tabId)}
                        className={`h-7 px-2.5 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          rightPaneTab === tabId
                            ? 'bg-[#232B3A] text-white border border-sky-400/45'
                            : 'text-[#8B94A6] hover:text-[#E6EAF2] border border-transparent'
                        }`}
                      >
                        {label}
                        {tabId === 'inspector' && selectedLiveBlock && (
                          <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-sky-400 align-middle" />
                        )}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex-1 min-h-0 flex flex-col">
                  {stageMode === 'live' && rightPaneTab === 'inspector' ? (
                    (() => {
                      const fps = Math.max(1, Number(liveManifest?.fps) || 30);
                      const curF = Math.round(Math.max(0, currentTime) * fps);
                      const activeBeat = findActiveBeatAtFrame(liveManifest, curF);
                      const beatIdForInspector = selectedLiveBlock?.beatId || activeBeat?.beatId || '';
                      const targetBeat =
                        liveManifest?.beats.find((b) => b.beatId === beatIdForInspector) ?? activeBeat;
                      const composed = targetBeat?.payload?.composed;
                      const items = Array.isArray(composed?.stage_items) ? composed.stage_items : [];
                      const selIdx =
                        selectedLiveBlock &&
                        selectedLiveBlock.beatId === targetBeat?.beatId &&
                        selectedLiveBlock.itemIndex >= 0 &&
                        selectedLiveBlock.itemIndex < items.length
                          ? selectedLiveBlock.itemIndex
                          : null;
                      return (
                        <BlockInspectorPane
                          channel={selectedEpisode?.channel ?? ''}
                          episodeId={selectedEpisode?.episode_id ?? ''}
                          beatId={targetBeat?.beatId ?? ''}
                          isFreeStage={composed?.grid === 'free_stage'}
                          selectedItem={selIdx !== null ? items[selIdx] : null}
                          selectedItemIndex={selIdx}
                          totalItemsCount={items.length}
                          onUpdateItem={handleUpdateStageItem}
                          onDuplicateItem={handleDuplicateStageItem}
                          onDeleteItem={handleDeleteStageItem}
                        />
                      );
                    })()
                  ) : stageMode === 'live' && rightPaneTab === 'palette' ? (
                    (() => {
                      const fps = Math.max(1, Number(liveManifest?.fps) || 30);
                      const curF = Math.round(Math.max(0, currentTime) * fps);
                      const activeBeat = findActiveBeatAtFrame(liveManifest, curF);
                      const composed = activeBeat?.payload?.composed;
                      const items = Array.isArray(composed?.stage_items) ? composed.stage_items : [];
                      return (
                        <BlockPalettePane
                          activeBeatId={activeBeat?.beatId ?? ''}
                          isFreeStage={composed?.grid === 'free_stage'}
                          existingItemsCount={items.length}
                          onAddBlockPreset={handleAddBlockPreset}
                        />
                      );
                    })()
                  ) : isLoadingSheet ? (
                    <div className="p-4 space-y-3 bg-[#11141B] h-full">
                      {Array.from({ length: 6 }).map((_, i) => (
                        <div key={i} className="h-20 rounded bg-[#171B24] animate-pulse" />
                      ))}
                    </div>
                  ) : (
                    <CueSheetPane
                      rows={rows}
                      activeRowIndex={activeRowIndex}
                      isPlaying={isPlaying}
                      filterMode={filterMode}
                      selectedTagFilter={selectedTagFilter}
                      searchQuery={searchQuery}
                      saveState={saveState}
                      lastSavedAt={lastSavedAt}
                      includeExtraCsvColumns={includeExtraCsvColumns}
                      isLocalMode={selectedEpisode?.source === 'local'}
                      onChangeFilterMode={setFilterMode}
                      onChangeTagFilter={setSelectedTagFilter}
                      onChangeSearchQuery={setSearchQuery}
                      onSelectRow={handleSelectRow}
                      onQuickMarkOk={(rowId) => handleUpdateRow(rowId, { status: 'ok' })}
                      onRetrySave={() => {
                        if (latestSheetRef.current && selectedEpisode) {
                          persistSheetNow(latestSheetRef.current, selectedEpisode);
                        }
                      }}
                      onToggleExtraCsvColumns={() => setIncludeExtraCsvColumns((v) => !v)}
                      onOpenBulkClear={() => setIsBulkClearOpen(true)}
                      onExportCsv={handleExportCsv}
                      onDownloadJson={handleDownloadJson}
                    />
                  )}
                </div>

                {isPortrait && (
                  <div className="h-[40%] min-h-[250px] max-h-[460px] shrink-0 border-t border-[#222733] flex flex-col min-w-0">
                    {quickCommentSection}
                  </div>
                )}
              </div>
            </main>
          );
        })()
      )}

      {/* Local Import Modal */}
      <LocalImportModal
        isOpen={isLocalImportOpen}
        onClose={() => setIsLocalImportOpen(false)}
        onImportEpisode={handleImportEpisode}
      />

      {/* Bulk Clear Direction Entries Modal */}
      <BulkClearModal
        isOpen={isBulkClearOpen}
        rows={rows}
        currentFilterMode={filterMode}
        currentTagFilter={selectedTagFilter}
        currentSearchQuery={searchQuery}
        onClose={() => setIsBulkClearOpen(false)}
        onConfirmClear={handleBulkClear}
      />

      {/* Keyboard Shortcuts Modal */}
      <ShortcutHelpModal
        isOpen={isShortcutHelpOpen}
        onClose={() => setIsShortcutHelpOpen(false)}
      />

      {/* AI Prompt Markdown Preview Modal */}
      {promptPreviewText !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setPromptPreviewText(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[82vh] rounded-lg bg-[#13161C] border border-[#2A3140] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#222733] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#F1F5F9]">AI修正指示プロンプト（Markdown）</h2>
              <button
                type="button"
                onClick={() => setPromptPreviewText(null)}
                aria-label="閉じる"
                className="h-7 w-7 rounded text-[#8B94A6] hover:text-white hover:bg-[#1E2430] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {promptPreviewSkippedCount > 0 && (
              <div className="px-5 py-2 bg-amber-500/10 border-b border-amber-500/25 text-[11px] text-amber-200">
                ※ コメント・座標未記入の「要修正」行が {promptPreviewSkippedCount} 件除外されています
              </div>
            )}
            <pre className="flex-1 overflow-auto p-5 text-xs font-mono leading-relaxed text-[#E2E8F0] bg-[#0B0D11] whitespace-pre-wrap">
              {promptPreviewText}
            </pre>
            <div className="px-5 py-3 border-t border-[#222733] bg-[#0F1218] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPromptPreviewText(null)}
                className="h-8 px-3 rounded-md text-xs text-[#94A3B8] hover:text-white cursor-pointer"
              >
                閉じる
              </button>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(promptPreviewText).catch(() => {});
                  showToast('Markdownをコピーしました', 'success');
                }}
                className="h-8 px-3.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>もう一度コピー</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Frame Capture Lightbox Modal */}
      {previewCapture && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-6"
          onClick={() => setPreviewCapture(null)}
        >
          <div
            className="max-w-4xl w-full rounded-lg bg-[#13161C] border border-[#2A3140] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-[#222733] flex items-center justify-between">
              <span className="text-xs font-mono tabular-nums text-[#E2E8F0]">
                {previewCapture.label} · {formatTimecode(previewCapture.timestamp_sec, true)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyCapture(previewCapture)}
                  className="h-7 px-2.5 rounded bg-[#1D2330] hover:bg-[#272F40] text-xs text-[#E2E8F0] inline-flex items-center gap-1 cursor-pointer"
                >
                  <ClipboardCopy className="w-3.5 h-3.5" />
                  <span>PNGコピー</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadDataUrl(previewCapture.label || 'frame.png', previewCapture.data_url)
                  }
                  className="h-7 px-2.5 rounded bg-blue-600 hover:bg-blue-500 text-xs text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>ダウンロード</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewCapture(null)}
                  aria-label="閉じる"
                  className="h-7 w-7 rounded text-[#8B94A6] hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="bg-[#06080C] p-3 flex items-center justify-center">
              <img
                src={previewCapture.data_url}
                alt="フレーム静止画プレビュー"
                className="max-h-[72vh] w-auto object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}

      {/* Confirm Overwrite Dialog for Explicit Local Sheet Reload */}
      {showSheetReloadConfirm && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setShowSheetReloadConfirm(false)}
        >
          <div
            className="w-full max-w-md rounded-lg bg-[#13161C] border border-[#2A3140] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#222733] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <h2 className="text-sm font-semibold text-[#F1F5F9]">
                  ディスクのシートで上書き再読込しますか？
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowSheetReloadConfirm(false)}
                aria-label="閉じる"
                className="h-7 w-7 rounded text-[#8B94A6] hover:text-white hover:bg-[#1E2430] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-2 text-xs text-[#CBD5E1] leading-relaxed">
              <p>
                現在 CutCue 上に入力・編集されているコメント、タグ、注釈、ステータスは、
                フォルダ内の <span className="font-mono text-white">direction_sheet.json</span> の内容で上書きされます。
              </p>
              <p className="text-[#8B94A6]">
                動画だけ最新化したい場合は、ヘッダーの「動画を再読込」を使うと編集中のコメントを保持したまま動画・字幕・render_meta を更新できます。
              </p>
            </div>
            <div className="px-5 py-3 border-t border-[#222733] bg-[#0F1218] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSheetReloadConfirm(false)}
                className="h-8 px-3 rounded-md text-xs text-[#94A3B8] hover:text-white hover:bg-[#1C2230] cursor-pointer whitespace-nowrap"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={executeReloadLocalSheetFromDisk}
                className="h-8 px-3.5 rounded-md bg-amber-600 hover:bg-amber-500 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
              >
                シートを上書き再読込
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-intrusive Studio Toast */}
      {toast && (
        <div
          key={toast.id}
          role="status"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-md bg-[#181D28] border border-[#323B4E] shadow-xl flex items-center gap-3 text-xs text-[#F1F5F9]"
        >
          <span
            className={
              toast.tone === 'warning'
                ? 'text-amber-300'
                : toast.tone === 'success'
                  ? 'text-emerald-300'
                  : 'text-[#E6EAF2]'
            }
          >
            {toast.message}
          </span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              onClick={() => {
                toast.onAction?.();
                setToast(null);
              }}
              className="text-blue-300 hover:text-blue-200 underline underline-offset-2 cursor-pointer whitespace-nowrap"
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

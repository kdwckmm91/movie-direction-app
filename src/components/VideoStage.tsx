import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Camera,
  Captions,
  Circle,
  Columns2,
  Crosshair,
  Eye,
  EyeOff,
  Grid2x2,
  LayoutTemplate,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointer2,
  MousePointerClick,
  Pause,
  Play,
  Radio,
  Redo2,
  RefreshCw,
  Repeat,
  RotateCcw,
  RotateCw,
  Save,
  SlidersHorizontal,
  Smartphone,
  Square,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AnnotationType,
  CompareLayoutMode,
  CoordBaseMode,
  DirectionAnnotation,
  DirectionRow,
  EpisodeSummary,
  OrientationOverride,
  SrtEntry,
  StageMode,
  VideoOrientation,
} from '../types/direction';
import type { EpisodeManifest } from '@remotion-studio/types';
import {
  LiveRemotionStage,
  type LiveBeatRange,
  type LiveRemotionStageHandle,
  type LiveStageDragPatch,
  type LiveStageItemPatch,
} from './LiveRemotionStage';
import { DirectManipOverlay } from './DirectManipOverlay';
import { PLAYBACK_RATES, STATUS_META } from '../types/direction';
import {
  clientToVideoCoords,
  detectVideoOrientation,
  findSrtsAtTime,
  formatSrtTimecode,
  formatTimecode,
  getRenderedVideoRect,
  getStandard1080pResolution,
  resolveCoordBaseResolution,
  type RenderedVideoRect,
} from '../utils/directionUtils';
import { VideoAnnotationOverlay } from './VideoAnnotationOverlay';

interface VideoStageProps {
  stageMode: StageMode;
  canUseLive: boolean;
  liveStageRef: React.RefObject<LiveRemotionStageHandle | null>;
  liveManifest: EpisodeManifest | null;
  liveComposition: string;
  liveLoading: boolean;
  liveError: string | null;
  liveInitialTimeSec: number;
  liveBeatSoloEnabled: boolean;
  liveLoopRange: LiveBeatRange | null;
  liveQaDebug: boolean;
  liveSelectMode: boolean;
  selectedLiveBlockId: string | null;
  liveCanUndo: boolean;
  liveCanRedo: boolean;
  liveDirtyBeatCount: number;
  liveIsSavingScript: boolean;
  onChangeStageMode: (mode: StageMode) => void;
  onToggleLiveBeatSolo: () => void;
  onToggleLiveQaDebug: () => void;
  onToggleLiveSelectMode: () => void;
  onSelectLiveBlock: (blockId: string | null, itemIndex: number | null, beatId: string) => void;
  onCommitStageItemPatch: (beatId: string, itemIndex: number, patch: LiveStageItemPatch) => void;
  onUndoLiveEdit: () => void;
  onRedoLiveEdit: () => void;
  onSaveLiveEdits: () => void;
  onReloadLiveProps: () => void;
  onLiveManifestReady: (durationSec: number, width: number, height: number) => void;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  compareVideoRef: React.RefObject<HTMLVideoElement | null>;
  videoUrl: string;
  episodeLabel: string;
  rows: DirectionRow[];
  activeRowIndex: number;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isBeatLoopEnabled: boolean;
  playbackRate: number;
  volume: number;
  isMuted: boolean;
  showSrtOverlay: boolean;
  srtEntries: SrtEntry[];
  compareMode: CompareLayoutMode;
  compareEpisode: EpisodeSummary | null;
  compareVideoUrl: string | null;
  compareCandidates: EpisodeSummary[];
  abShowingCompare: boolean;
  orientation: VideoOrientation;
  orientationOverride: OrientationOverride;
  showShortsGuide: boolean;
  videoHeightVh: number;
  minVideoHeightVh: number;
  maxVideoHeightVh: number;
  isExpanded: boolean;
  pickModeEnabled: boolean;
  pickTool: AnnotationType;
  coordBaseMode: CoordBaseMode;
  showAnnotations: boolean;
  canUndoAnnotation: boolean;
  selectedAnnotationId: string | null;
  onSelectAnnotation: (annotationId: string | null) => void;
  onToggleOrientation: () => void;
  onToggleShortsGuide: () => void;
  onTogglePickMode: () => void;
  onChangePickTool: (tool: AnnotationType) => void;
  onToggleCoordBaseMode: () => void;
  onToggleShowAnnotations: () => void;
  onEnsurePausedForPick: () => number;
  onAddAnnotation: (ann: Omit<DirectionAnnotation, 'id' | 'inserted_text'>) => void;
  onUpdateAnnotation: (updated: DirectionAnnotation) => void;
  onDeleteAnnotation: (annotationId: string) => void;
  onUndoAnnotation: () => void;
  onChangeVideoHeightVh: (nextVh: number) => void;
  onResetVideoHeight: () => void;
  onToggleExpandVideo: () => void;
  onTogglePlay: () => void;
  onToggleBeatLoop: () => void;
  onSeek: (timeSec: number) => void;
  onSkip: (deltaSec: number) => void;
  onChangePlaybackRate: (rate: number) => void;
  onChangeVolume: (vol: number) => void;
  onToggleMute: () => void;
  onToggleSrtOverlay: () => void;
  onChangeCompareMode: (mode: CompareLayoutMode) => void;
  onSelectCompareEpisode: (ep: EpisodeSummary | null) => void;
  onToggleAbView: () => void;
  onCaptureFrame: () => void;
  onVideoLoadedMetadata: (durationSec: number, videoWidth: number, videoHeight: number) => void;
  onVideoTimeUpdate: (timeSec: number) => void;
  onVideoPlayStateChange: (playing: boolean) => void;
  onJumpToRow: (index: number) => void;
}

export const VideoStage: React.FC<VideoStageProps> = ({
  stageMode,
  canUseLive,
  liveStageRef,
  liveManifest,
  liveComposition,
  liveLoading,
  liveError,
  liveInitialTimeSec,
  liveBeatSoloEnabled,
  liveLoopRange,
  liveQaDebug,
  liveSelectMode,
  selectedLiveBlockId,
  liveCanUndo,
  liveCanRedo,
  liveDirtyBeatCount,
  liveIsSavingScript,
  onChangeStageMode,
  onToggleLiveBeatSolo,
  onToggleLiveQaDebug,
  onToggleLiveSelectMode,
  onSelectLiveBlock,
  onCommitStageItemPatch,
  onUndoLiveEdit,
  onRedoLiveEdit,
  onSaveLiveEdits,
  onReloadLiveProps,
  onLiveManifestReady,
  videoRef,
  compareVideoRef,
  videoUrl,
  episodeLabel,
  rows,
  activeRowIndex,
  currentTime,
  duration,
  isPlaying,
  isBeatLoopEnabled,
  playbackRate,
  volume,
  isMuted,
  showSrtOverlay,
  srtEntries,
  compareMode,
  compareEpisode,
  compareVideoUrl,
  compareCandidates,
  abShowingCompare,
  orientation,
  orientationOverride,
  showShortsGuide,
  videoHeightVh,
  minVideoHeightVh,
  maxVideoHeightVh,
  isExpanded,
  pickModeEnabled,
  pickTool,
  coordBaseMode,
  showAnnotations,
  canUndoAnnotation,
  selectedAnnotationId,
  onSelectAnnotation,
  onToggleOrientation,
  onToggleShortsGuide,
  onTogglePickMode,
  onChangePickTool,
  onToggleCoordBaseMode,
  onToggleShowAnnotations,
  onEnsurePausedForPick,
  onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onUndoAnnotation,
  onChangeVideoHeightVh,
  onResetVideoHeight,
  onToggleExpandVideo,
  onTogglePlay,
  onToggleBeatLoop,
  onSeek,
  onSkip,
  onChangePlaybackRate,
  onChangeVolume,
  onToggleMute,
  onToggleSrtOverlay,
  onChangeCompareMode,
  onSelectCompareEpisode,
  onToggleAbView,
  onCaptureFrame,
  onVideoLoadedMetadata,
  onVideoTimeUpdate,
  onVideoPlayStateChange,
  onJumpToRow,
}) => {
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const liveContainerRef = useRef<HTMLDivElement | null>(null);
  const isLiveMode = stageMode === 'live';
  const [liveHmrBadgeVisible, setLiveHmrBadgeVisible] = useState(false);
  const liveHmrTimerRef = useRef<number | null>(null);
  const handleLiveHmrUpdated = useCallback(() => {
    setLiveHmrBadgeVisible(true);
    if (liveHmrTimerRef.current) window.clearTimeout(liveHmrTimerRef.current);
    liveHmrTimerRef.current = window.setTimeout(() => setLiveHmrBadgeVisible(false), 2200);
  }, []);
  useEffect(() => {
    return () => {
      if (liveHmrTimerRef.current) window.clearTimeout(liveHmrTimerRef.current);
    };
  }, []);
  const liveFps = Math.max(1, Number(liveManifest?.fps) || 30);
  const liveResolution = useMemo(
    () =>
      isLiveMode && liveManifest
        ? liveComposition === 'Ch5Shorts' || String(liveManifest.mode ?? '') === 'youtube_shorts'
          ? { width: 1080, height: 1920 }
          : { width: 1920, height: 1080 }
        : null,
    [isLiveMode, liveManifest, liveComposition]
  );
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{
    xPercent: number;
    timeSec: number;
    row: DirectionRow | null;
  } | null>(null);
  const [splitPercent, setSplitPercent] = useState(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [isResizingHeight, setIsResizingHeight] = useState(false);
  const heightDragStartRef = useRef<{ startY: number; startVh: number } | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [nativeRes, setNativeRes] = useState<{ width: number; height: number }>({
    width: 1920,
    height: 1080,
  });
  const [primaryVideoRect, setPrimaryVideoRect] = useState<RenderedVideoRect | null>(null);
  const [splitContainerWidth, setSplitContainerWidth] = useState<number>(0);
  const [liveDragPatch, setLiveDragPatch] = useState<LiveStageDragPatch | null>(null);

  const measurePrimaryVideo = useCallback(() => {
    const vid = videoRef.current;
    if (vid) {
      const rect = getRenderedVideoRect(vid);
      setPrimaryVideoRect(rect);
    } else {
      setPrimaryVideoRect(null);
    }
    if (splitContainerRef.current) {
      setSplitContainerWidth(splitContainerRef.current.getBoundingClientRect().width);
    }
  }, [videoRef]);

  useEffect(() => {
    setVideoError(null);
  }, [videoUrl]);

  useEffect(() => {
    const vid = videoRef.current;
    measurePrimaryVideo();
    const rafId = requestAnimationFrame(() => measurePrimaryVideo());
    const ro = new ResizeObserver(() => measurePrimaryVideo());
    if (vid) ro.observe(vid);
    if (vid?.parentElement) ro.observe(vid.parentElement);
    if (splitContainerRef.current) ro.observe(splitContainerRef.current);

    vid?.addEventListener('loadedmetadata', measurePrimaryVideo);
    vid?.addEventListener('resize', measurePrimaryVideo);
    window.addEventListener('resize', measurePrimaryVideo);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      vid?.removeEventListener('loadedmetadata', measurePrimaryVideo);
      vid?.removeEventListener('resize', measurePrimaryVideo);
      window.removeEventListener('resize', measurePrimaryVideo);
    };
  }, [videoRef, videoUrl, videoHeightVh, orientation, compareMode, measurePrimaryVideo]);

  // Keep compare video strictly synchronized in time, rate, and play/pause state
  useEffect(() => {
    const cmp = compareVideoRef.current;
    const primary = videoRef.current;
    if (!cmp || !primary || compareMode === 'off' || !compareVideoUrl) return;

    cmp.muted = true;
    cmp.playbackRate = playbackRate;

    if (Math.abs(cmp.currentTime - primary.currentTime) > 0.12) {
      cmp.currentTime = primary.currentTime;
    }

    if (isPlaying && cmp.paused) {
      cmp.play().catch(() => {});
    } else if (!isPlaying && !cmp.paused) {
      cmp.pause();
    }
  }, [compareMode, compareVideoUrl, isPlaying, playbackRate, currentTime, compareVideoRef, videoRef]);

  const activeRow = activeRowIndex >= 0 ? rows[activeRowIndex] : null;
  const activeSrts = showSrtOverlay ? findSrtsAtTime(srtEntries, currentTime) : [];
  const effectiveDuration = duration > 0 ? duration : rows.reduce((m, r) => Math.max(m, r.end_sec), 60);
  const progressPercent = effectiveDuration > 0 ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100)) : 0;

  const computeTimeFromPointer = (clientX: number): { percent: number; timeSec: number } => {
    const el = timelineRef.current;
    if (!el || effectiveDuration <= 0) return { percent: 0, timeSec: 0 };
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return { percent: ratio * 100, timeSec: ratio * effectiveDuration };
  };

  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    const { timeSec } = computeTimeFromPointer(e.clientX);
    onSeek(timeSec);
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { percent, timeSec } = computeTimeFromPointer(e.clientX);
    const matchedRow =
      rows.find((r) => timeSec >= r.start_sec && timeSec < r.end_sec) ??
      (timeSec >= (rows[rows.length - 1]?.start_sec ?? 0) ? rows[rows.length - 1] ?? null : null);
    setHoverInfo({ xPercent: percent, timeSec, row: matchedRow });
    if (isScrubbing) {
      onSeek(timeSec);
    }
  };

  const handleTimelinePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isScrubbing) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      setIsScrubbing(false);
    }
  };

  const handleSplitPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit || !splitContainerRef.current) return;
    const vid = videoRef.current;
    const freshVideoRect = vid ? getRenderedVideoRect(vid) : primaryVideoRect;
    if (freshVideoRect && freshVideoRect.width > 20) {
      const pct = Math.min(
        95,
        Math.max(5, ((e.clientX - freshVideoRect.left) / freshVideoRect.width) * 100)
      );
      setSplitPercent(pct);
      return;
    }
    const rect = splitContainerRef.current.getBoundingClientRect();
    const pct = Math.min(95, Math.max(5, ((e.clientX - rect.left) / rect.width) * 100));
    setSplitPercent(pct);
  };

  const handleHeightResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsResizingHeight(true);
    heightDragStartRef.current = { startY: e.clientY, startVh: videoHeightVh };
  };

  const handleHeightResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isResizingHeight || !heightDragStartRef.current) return;
    const deltaY = e.clientY - heightDragStartRef.current.startY;
    const vhDelta = (deltaY / Math.max(window.innerHeight, 480)) * 100;
    const nextVh = Math.min(
      maxVideoHeightVh,
      Math.max(minVideoHeightVh, heightDragStartRef.current.startVh + vhDelta)
    );
    onChangeVideoHeightVh(Math.round(nextVh * 2) / 2);
  };

  const handleHeightResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isResizingHeight) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      setIsResizingHeight(false);
      heightDragStartRef.current = null;
    }
  };

  const isComparing = compareMode !== 'off' && Boolean(compareVideoUrl);
  const isPortrait = orientation === 'portrait';

  // Compute exact pixel split boundary aligned to actual rendered video width (excluding black pillarbox bars)
  const splitDividerLeftPx =
    primaryVideoRect && primaryVideoRect.width > 20
      ? primaryVideoRect.offsetX + (primaryVideoRect.width * splitPercent) / 100
      : null;
  const splitClipRightPx =
    splitDividerLeftPx !== null && splitContainerWidth > 0
      ? Math.max(0, splitContainerWidth - splitDividerLeftPx)
      : null;

  const heightPresets: ReadonlyArray<readonly [string, number]> = isPortrait
    ? [
        ['小', 60],
        ['標準', 76],
        ['大', 84],
      ]
    : [
        ['小', 28],
        ['標準', 44],
        ['大', 62],
      ];

  return (
    <section
      className={`flex flex-col border-b border-[#252A36] bg-[#0B0D11] ${
        isPortrait ? 'flex-1 min-h-0 overflow-y-auto' : 'shrink-0'
      }`}
    >
      {/* Adjustable Studio Viewport (16:9 Landscape / 9:16 Portrait) */}
      <div className="relative w-full bg-[#06080C] shrink-0">
        <div
          ref={splitContainerRef}
          onPointerMove={handleSplitPointerMove}
          onPointerUp={() => setIsDraggingSplit(false)}
          style={{ height: `${videoHeightVh}vh` }}
          className={`relative w-full min-h-[168px] overflow-hidden select-none ${
            compareMode === 'side_by_side' && isComparing ? 'grid grid-cols-2 gap-px bg-[#252A36]' : 'mx-auto'
          }`}
        >
          {/* Primary Video / Live Remotion Player Container */}
          <div className="relative bg-[#06080C] w-full h-full">
            {isLiveMode ? (
              <LiveRemotionStage
                ref={liveStageRef}
                episodeKey={episodeLabel}
                composition={liveComposition}
                manifest={liveManifest}
                loading={liveLoading}
                error={liveError}
                initialTimeSec={liveInitialTimeSec}
                playbackRate={playbackRate}
                volume={volume}
                isMuted={isMuted}
                loopRange={liveLoopRange}
                isLoopEnabled={isBeatLoopEnabled}
                beatSoloEnabled={liveBeatSoloEnabled}
                qaDebug={liveQaDebug}
                dragPatch={liveDragPatch}
                containerRef={liveContainerRef}
                onTimeUpdate={onVideoTimeUpdate}
                onPlayStateChange={onVideoPlayStateChange}
                onManifestReady={onLiveManifestReady}
                onHmrUpdated={handleLiveHmrUpdated}
                onReloadProps={onReloadLiveProps}
                onSwitchToMp4={() => onChangeStageMode('mp4')}
                onClickStage={() => {
                  if (!pickModeEnabled && !liveSelectMode) onTogglePlay();
                }}
              />
            ) : videoUrl ? (
              <video
                ref={videoRef}
                src={videoUrl}
                crossOrigin="anonymous"
                playsInline
                preload="metadata"
                onClick={(e) => {
                  // Shift+Click: instant single-point coordinate pick without toggling playback
                  if (e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    const vid = e.currentTarget;
                    const vRect = getRenderedVideoRect(vid);
                    if (!vRect) return;
                    const baseRes = resolveCoordBaseResolution(
                      vRect.nativeWidth,
                      vRect.nativeHeight,
                      coordBaseMode,
                      orientation
                    );
                    const pt = clientToVideoCoords(e.clientX, e.clientY, vRect, baseRes, false);
                    if (!pt) return;
                    const ts = onEnsurePausedForPick();
                    onAddAnnotation({
                      type: 'point',
                      time_sec: ts,
                      point: pt,
                      base_resolution: baseRes,
                    });
                    return;
                  }
                  if (pickModeEnabled) return;
                  onTogglePlay();
                }}
                onLoadedMetadata={(e) => {
                  const vid = e.currentTarget;
                  if (vid.videoWidth > 0 && vid.videoHeight > 0) {
                    setNativeRes({ width: vid.videoWidth, height: vid.videoHeight });
                  }
                  measurePrimaryVideo();
                  onVideoLoadedMetadata(
                    Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0,
                    vid.videoWidth,
                    vid.videoHeight
                  );
                }}
                onTimeUpdate={(e) => onVideoTimeUpdate(e.currentTarget.currentTime)}
                onPlay={() => onVideoPlayStateChange(true)}
                onPause={() => onVideoPlayStateChange(false)}
                onEnded={() => onVideoPlayStateChange(false)}
                onError={() =>
                  setVideoError('動画ファイルを読み込めませんでした。ファイル形式（MP4/H.264）を確認してください。')
                }
                className={`w-full h-full object-contain transition-opacity duration-150 ${
                  pickModeEnabled ? 'cursor-crosshair' : 'cursor-pointer'
                } ${
                  compareMode === 'ab' && isComparing && abShowingCompare ? 'opacity-0' : 'opacity-100'
                }`}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center text-center px-6">
                <p className="text-sm font-medium text-[#CBD5E1]">動画が選択されていません</p>
                <p className="text-xs text-[#64748B] mt-1">
                  上部からエピソードを選択するか、ローカルの final.mp4 を読み込んでください。
                </p>
              </div>
            )}

            {/* FR-04: YouTube Shorts Safe Area Guide (Portrait mode only, pointer-events-none) */}
            {videoUrl && isPortrait && showShortsGuide && primaryVideoRect && primaryVideoRect.width > 20 && (
              <div
                aria-hidden="true"
                style={{
                  left: `${primaryVideoRect.offsetX}px`,
                  top: `${primaryVideoRect.offsetY}px`,
                  width: `${primaryVideoRect.width}px`,
                  height: `${primaryVideoRect.height}px`,
                }}
                className="pointer-events-none absolute z-10 overflow-hidden"
              >
                {/* Top 10%: Status bar & search/menu UI danger zone */}
                <div className="absolute top-0 inset-x-0 h-[10%] bg-rose-500/18 border-b border-dashed border-rose-400/70 flex items-center justify-between px-2">
                  <span className="text-[9px] font-mono text-rose-200/95 bg-black/55 px-1 rounded">
                    上部UI 10%
                  </span>
                </div>

                {/* Right 15% (middle to bottom): Like / Comment / Share / Remix rail */}
                <div className="absolute right-0 top-[40%] bottom-[20%] w-[15%] bg-amber-500/16 border-l border-t border-dashed border-amber-400/70 flex flex-col items-center justify-evenly py-1.5">
                  {[0, 1, 2, 3].map((dot) => (
                    <div
                      key={dot}
                      className="w-5 h-5 rounded-full border border-amber-300/55 bg-black/30"
                    />
                  ))}
                  <span className="text-[8px] font-mono text-amber-200/95 bg-black/55 px-0.5 rounded">
                    15%
                  </span>
                </div>

                {/* Bottom 20%: Channel / Title / Audio / Seekbar danger zone */}
                <div className="absolute bottom-0 inset-x-0 h-[20%] bg-rose-500/20 border-t border-dashed border-rose-400/75 flex flex-col justify-between p-2">
                  <span className="self-start text-[9px] font-mono text-rose-200/95 bg-black/55 px-1 rounded">
                    下部タイトル・シーク帯 20%
                  </span>
                  <div className="space-y-1 opacity-55 pr-[18%]">
                    <div className="h-1.5 w-2/5 rounded bg-white/45" />
                    <div className="h-1.5 w-3/4 rounded bg-white/30" />
                  </div>
                </div>

                {/* Subtle unobstructed Safe Zone inner frame */}
                <div className="absolute top-[10%] bottom-[20%] left-[3%] right-[15%] border border-dashed border-emerald-400/40">
                  <span className="absolute top-1 left-1 text-[8px] font-mono text-emerald-300/90 bg-black/50 px-1 rounded">
                    SAFE
                  </span>
                </div>
              </div>
            )}

            {/* Phase 2A: Direct Manipulation Overlay (Live Select & Edit Mode) */}
            {isLiveMode && (
              <DirectManipOverlay
                enabled={liveSelectMode && !pickModeEnabled}
                liveContainerRef={liveContainerRef}
                manifest={liveManifest}
                currentTimeSec={currentTime}
                compWidth={liveResolution?.width ?? 1920}
                compHeight={liveResolution?.height ?? 1080}
                videoHeightVh={videoHeightVh}
                selectedBlockId={selectedLiveBlockId}
                onSelectBlock={onSelectLiveBlock}
                onEnsurePausedForEdit={() => {
                  if (isPlaying) onTogglePlay();
                }}
                onDragPreview={setLiveDragPatch}
                onCommitStageItemPatch={onCommitStageItemPatch}
              />
            )}

            {/* SVG Coordinate Picker & Annotation Marker Overlay */}
            {(videoUrl || isLiveMode) && (
              <VideoAnnotationOverlay
                videoRef={videoRef}
                videoUrl={videoUrl}
                liveContainerRef={isLiveMode ? liveContainerRef : undefined}
                liveResolution={liveResolution}
                videoHeightVh={videoHeightVh}
                orientation={orientation}
                compareMode={compareMode}
                pickModeEnabled={pickModeEnabled}
                pickTool={pickTool}
                coordBaseMode={coordBaseMode}
                showAnnotations={showAnnotations}
                annotations={activeRow?.annotations ?? []}
                selectedAnnotationId={selectedAnnotationId}
                onSelectAnnotation={onSelectAnnotation}
                onEnsurePausedForPick={onEnsurePausedForPick}
                onAddAnnotation={onAddAnnotation}
                onUpdateAnnotation={onUpdateAnnotation}
                onDeleteAnnotation={onDeleteAnnotation}
                onNativeResolutionChange={setNativeRes}
              />
            )}

            {/* Version label when comparing */}
            {isComparing && (
              <div className="pointer-events-none absolute top-2.5 left-3 px-2 py-0.5 rounded bg-black/75 border border-white/15 text-[11px] font-mono text-[#E2E8F0]">
                {compareMode === 'ab' && abShowingCompare
                  ? `比較: ${compareEpisode?.episode_id ?? 'v1'}`
                  : `現行: ${episodeLabel}`}
              </div>
            )}

            {/* FR-05: SRT Overlay constrained strictly to rendered video width */}
            {showSrtOverlay && activeSrts.length > 0 && (
              <div
                style={
                  primaryVideoRect && primaryVideoRect.width > 20
                    ? {
                        left: `${primaryVideoRect.offsetX}px`,
                        top: `${primaryVideoRect.offsetY}px`,
                        width: `${primaryVideoRect.width}px`,
                        height: `${primaryVideoRect.height}px`,
                      }
                    : undefined
                }
                className={`pointer-events-none absolute z-10 flex flex-col items-center justify-end gap-1.5 px-2.5 pb-3 ${
                  primaryVideoRect && primaryVideoRect.width > 20 ? '' : 'inset-0'
                }`}
              >
                {activeSrts.map((activeSrt) => (
                  <div
                    key={`${activeSrt.index}_${activeSrt.start_sec}`}
                    className="max-w-[92%] rounded-md bg-black/82 border border-blue-400/40 px-3 py-1.5 text-center shadow-lg"
                  >
                    <div className="text-[10px] font-mono text-blue-300 mb-0.5 tabular-nums">
                      SRT #{activeSrt.index} · {formatSrtTimecode(activeSrt.start_sec)} –{' '}
                      {formatSrtTimecode(activeSrt.end_sec)}
                    </div>
                    <p
                      className={`leading-snug text-white whitespace-pre-line font-medium break-words ${
                        isPortrait ? 'text-xs' : 'text-sm'
                      }`}
                    >
                      {activeSrt.text}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Compare Video Layer (AB / Split / Side-by-Side) */}
          {isComparing && compareVideoUrl && (
            <div
              className={
                compareMode === 'side_by_side'
                  ? 'relative w-full h-full bg-[#06080C]'
                  : 'absolute inset-0 pointer-events-none'
              }
              style={
                compareMode === 'split'
                  ? {
                      clipPath:
                        splitClipRightPx !== null
                          ? `inset(0 ${splitClipRightPx}px 0 0)`
                          : `inset(0 ${100 - splitPercent}% 0 0)`,
                    }
                  : compareMode === 'ab'
                    ? { opacity: abShowingCompare ? 1 : 0 }
                    : undefined
              }
            >
              <video
                ref={compareVideoRef}
                src={compareVideoUrl}
                crossOrigin="anonymous"
                playsInline
                muted
                preload="metadata"
                className="w-full h-full object-contain bg-[#06080C]"
              />
              {compareMode !== 'ab' && (
                <div className="pointer-events-none absolute top-2.5 right-3 px-2 py-0.5 rounded bg-black/75 border border-amber-400/35 text-[11px] font-mono text-amber-300">
                  比較: {compareEpisode?.episode_id ?? '別バージョン'}
                </div>
              )}
            </div>
          )}

          {/* Split wipe interactive divider (bounded to actual video width) */}
          {compareMode === 'split' && isComparing && (
            <div
              role="slider"
              aria-label="バージョン比較スプリット位置"
              aria-valuemin={5}
              aria-valuemax={95}
              aria-valuenow={Math.round(splitPercent)}
              tabIndex={0}
              onPointerDown={(e) => {
                e.stopPropagation();
                setIsDraggingSplit(true);
              }}
              style={{
                left: splitDividerLeftPx !== null ? `${splitDividerLeftPx}px` : `${splitPercent}%`,
              }}
              className="absolute top-0 bottom-0 w-0.5 bg-blue-400 cursor-ew-resize z-20"
            >
              <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-6 h-10 rounded bg-[#13161C]/95 border border-blue-400/80 flex items-center justify-center shadow">
                <SlidersHorizontal className="w-3.5 h-3.5 text-blue-300" />
              </div>
            </div>
          )}

          {/* Video Load Error Banner */}
          {videoError && (
            <div className="absolute inset-0 bg-[#0B0D11]/90 flex items-center justify-center p-6 z-30">
              <div className="max-w-md text-center">
                <p className="text-sm text-amber-300 font-medium">{videoError}</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Vertical Video Height Resize Handle */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="動画表示エリアの高さを調節（ドラッグまたは上下キー、ダブルクリックでリセット）"
        aria-valuemin={minVideoHeightVh}
        aria-valuemax={maxVideoHeightVh}
        aria-valuenow={Math.round(videoHeightVh)}
        tabIndex={0}
        title="ドラッグで動画の高さを調節（ダブルクリックで標準サイズへ戻す）"
        onPointerDown={handleHeightResizePointerDown}
        onPointerMove={handleHeightResizePointerMove}
        onPointerUp={handleHeightResizePointerUp}
        onDoubleClick={onResetVideoHeight}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            onChangeVideoHeightVh(Math.max(minVideoHeightVh, videoHeightVh - 3));
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            onChangeVideoHeightVh(Math.min(maxVideoHeightVh, videoHeightVh + 3));
          }
        }}
        className={`h-2.5 w-full flex items-center justify-center border-y border-[#1E232E] cursor-row-resize select-none transition-colors group focus-visible:outline-none focus-visible:bg-blue-500/20 ${
          isResizingHeight ? 'bg-blue-500/25' : 'bg-[#0D1016] hover:bg-blue-500/15'
        }`}
      >
        <div
          className={`w-10 h-1 rounded-full transition-colors ${
            isResizingHeight ? 'bg-blue-400' : 'bg-[#2C3344] group-hover:bg-blue-400/80'
          }`}
        />
      </div>

      {/* F-06: Marker-Enabled Scrubbable Timeline Bar */}
      <div className="px-4 pt-3 pb-2 bg-[#101319]">
        <div
          ref={timelineRef}
          onPointerDown={handleTimelinePointerDown}
          onPointerMove={handleTimelinePointerMove}
          onPointerUp={handleTimelinePointerUp}
          onPointerLeave={() => {
            if (!isScrubbing) setHoverInfo(null);
          }}
          className="relative h-9 flex items-center cursor-pointer select-none group"
        >
          {/* Hover Preview Tooltip */}
          {hoverInfo && (
            <div
              style={{
                left: `${Math.min(86, Math.max(14, hoverInfo.xPercent))}%`,
              }}
              className="pointer-events-none absolute -top-12 -translate-x-1/2 z-30 px-2.5 py-1.5 rounded-md bg-[#1B202B] border border-[#323949] shadow-lg whitespace-nowrap"
            >
              <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-[#E6EAF2]">
                <span>{formatTimecode(hoverInfo.timeSec, true)}</span>
                {hoverInfo.row && (
                  <>
                    <span className="text-[#4B5563]">·</span>
                    <span className="text-blue-300">{hoverInfo.row.beat_id}</span>
                    <span className="text-[#4B5563]">·</span>
                    <span className={STATUS_META[hoverInfo.row.status].textClass}>
                      {STATUS_META[hoverInfo.row.status].label}
                    </span>
                  </>
                )}
              </div>
              {hoverInfo.row?.direction_comment && (
                <p className="text-[11px] text-[#CBD5E1] max-w-[260px] truncate mt-0.5">
                  {hoverInfo.row.direction_comment}
                </p>
              )}
            </div>
          )}

          {/* Track Background */}
          <div className="relative w-full h-2 rounded-sm bg-[#1E2430] overflow-visible">
            {/* Cue segment dividers & status bands */}
            {rows.map((row, idx) => {
              const leftPct = (row.start_sec / effectiveDuration) * 100;
              const widthPct = Math.max(0.5, ((row.end_sec - row.start_sec) / effectiveDuration) * 100);
              const isCurrent = idx === activeRowIndex;
              const hasComment = row.direction_comment.trim().length > 0;
              const isNeedsFix = row.status === 'needs_fix';

              return (
                <React.Fragment key={row.id}>
                  {/* Subtle segment fill for active cue or needs_fix */}
                  <div
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    className={`absolute top-0 bottom-0 border-r border-[#0B0D11]/80 ${
                      isCurrent
                        ? 'bg-blue-500/25'
                        : isNeedsFix
                          ? 'bg-amber-500/22'
                          : row.status === 'ok'
                            ? 'bg-emerald-500/12'
                            : 'bg-transparent'
                    }`}
                  />

                  {/* Clickable Marker pin above track for needs_fix / commented / resolved cues */}
                  {(isNeedsFix || hasComment || row.status === 'resolved') && (
                    <button
                      type="button"
                      title={`${row.beat_id} (${row.time_label}) — ${
                        row.direction_comment || STATUS_META[row.status].label
                      }`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onJumpToRow(idx);
                      }}
                      style={{ left: `${leftPct + Math.min(widthPct / 2, 1.2)}%` }}
                      className={`absolute -top-2.5 -translate-x-1/2 w-2.5 h-2.5 rounded-[2px] border border-[#0B0D11] transition-transform duration-150 hover:scale-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                        isNeedsFix
                          ? 'bg-amber-400'
                          : row.status === 'resolved'
                            ? 'bg-sky-400'
                            : 'bg-blue-400'
                      }`}
                    />
                  )}
                </React.Fragment>
              );
            })}

            {/* Played Progress Bar */}
            <div
              style={{ width: `${progressPercent}%` }}
              className="absolute top-0 bottom-0 left-0 bg-blue-500 rounded-l-sm pointer-events-none"
            />

            {/* Active Beat A-B Loop Range Highlight */}
            {isBeatLoopEnabled && activeRow && activeRow.end_sec > activeRow.start_sec && (
              <div
                style={{
                  left: `${(activeRow.start_sec / effectiveDuration) * 100}%`,
                  width: `${Math.max(0.6, ((activeRow.end_sec - activeRow.start_sec) / effectiveDuration) * 100)}%`,
                }}
                title={`ループ範囲: ${activeRow.beat_id}#${activeRow.cue_index} (${activeRow.time_label})`}
                className="absolute -top-0.5 -bottom-0.5 rounded-[2px] border-x-2 border-y border-emerald-400 bg-emerald-400/20 pointer-events-none z-10"
              />
            )}

            {/* Playhead Handle */}
            <div
              style={{ left: `${progressPercent}%` }}
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-4 rounded-[2px] bg-[#F8FAFC] border border-blue-500 shadow pointer-events-none"
            />
          </div>
        </div>

        {/* F-02 + Phase 2 Studio Transport Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {/* Left: Mode Toggle + Transport + Timecode + Current Beat */}
          <div className="flex items-center gap-1.5">
            {/* MP4 / Live Mode Segmented Toggle */}
            <div
              role="group"
              aria-label="プレビューモード切替"
              className="flex items-center bg-[#171B24] border border-[#252A36] rounded-md p-0.5 shrink-0"
            >
              <button
                type="button"
                data-testid="stage-mode-mp4"
                onClick={() => onChangeStageMode('mp4')}
                title="書き出し済み final.mp4 を再生"
                className={`h-7 px-2 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  !isLiveMode
                    ? 'bg-[#283142] text-white font-semibold'
                    : 'text-[#8B94A6] hover:text-[#E6EAF2]'
                }`}
              >
                MP4
              </button>
              <button
                type="button"
                data-testid="stage-mode-live"
                onClick={() => onChangeStageMode('live')}
                disabled={!canUseLive}
                title={
                  canUseLive
                    ? '@remotion/player でリアルタイム描画（TSX HMR 即時反映）'
                    : 'このエピソードには remotion_props.json がないため Live モードは利用できません'
                }
                className={`h-7 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-35 disabled:cursor-not-allowed ${
                  isLiveMode
                    ? 'bg-emerald-500/25 text-emerald-200 font-semibold'
                    : 'text-[#8B94A6] hover:text-[#E6EAF2]'
                }`}
              >
                <Radio className="w-3 h-3" />
                <span>Live</span>
              </button>
            </div>

            {isLiveMode && (
              <>
                <button
                  type="button"
                  data-testid="live-select-mode-btn"
                  onClick={onToggleLiveSelectMode}
                  title="選択・編集モード ON/OFF (V) — free_stage 要素をドラッグ移動・8点リサイズ"
                  className={`h-8 px-2 rounded-md text-xs font-medium border inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    liveSelectMode
                      ? 'bg-sky-500/22 border-sky-400/65 text-sky-200'
                      : 'bg-[#171B24] border-[#252A36] text-[#94A3B8] hover:text-[#E6EAF2]'
                  }`}
                >
                  <MousePointer2 className="w-3.5 h-3.5" />
                  <span>編集</span>
                </button>
                <button
                  type="button"
                  data-testid="live-qa-debug-btn"
                  onClick={onToggleLiveQaDebug}
                  title="QAデバッグ枠（セーフゾーン・スロット寸法）表示 ON/OFF"
                  className={`h-8 px-2 rounded-md text-xs font-medium border inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    liveQaDebug
                      ? 'bg-emerald-500/22 border-emerald-400/60 text-emerald-200'
                      : 'bg-[#171B24] border-[#252A36] text-[#94A3B8] hover:text-[#E6EAF2]'
                  }`}
                >
                  <Grid2x2 className="w-3.5 h-3.5" />
                  <span>QA枠</span>
                </button>
                <div className="flex items-center bg-[#171B24] border border-[#252A36] rounded-md p-0.5 shrink-0">
                  <button
                    type="button"
                    data-testid="live-undo-btn"
                    onClick={onUndoLiveEdit}
                    disabled={!liveCanUndo}
                    title="配置変更を元に戻す (Cmd+Z)"
                    className="h-7 w-7 rounded flex items-center justify-center text-[#94A3B8] hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="live-redo-btn"
                    onClick={onRedoLiveEdit}
                    disabled={!liveCanRedo}
                    title="配置変更をやり直す (Cmd+Shift+Z)"
                    className="h-7 w-7 rounded flex items-center justify-center text-[#94A3B8] hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  data-testid="live-save-script-btn"
                  onClick={onSaveLiveEdits}
                  disabled={liveDirtyBeatCount === 0 || liveIsSavingScript}
                  title="変更したビートの配置を script.json と remotion_props.json に保存 (Cmd+S)"
                  className={`h-8 px-2.5 rounded-md text-xs font-medium border inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                    liveDirtyBeatCount > 0
                      ? 'bg-amber-500/22 border-amber-400/65 text-amber-200 hover:bg-amber-500/30'
                      : 'bg-[#171B24] border-[#252A36] text-[#94A3B8]'
                  }`}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{liveIsSavingScript ? '保存中...' : 'script保存'}</span>
                  {liveDirtyBeatCount > 0 && (
                    <span
                      data-testid="live-dirty-count"
                      className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-[#0B0D11] text-[10px] font-bold"
                    >
                      {liveDirtyBeatCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  data-testid="live-beat-solo-btn"
                  onClick={onToggleLiveBeatSolo}
                  disabled={!activeRow}
                  title="現在ビートのみに描画範囲を限定（長尺回の高速確認用）"
                  className={`h-8 px-2 rounded-md text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 ${
                    liveBeatSoloEnabled
                      ? 'bg-sky-500/20 border-sky-400/55 text-sky-200'
                      : 'bg-[#171B24] border-[#252A36] text-[#94A3B8] hover:text-[#E6EAF2]'
                  }`}
                >
                  Solo
                </button>
                <button
                  type="button"
                  data-testid="live-reload-props-btn"
                  onClick={onReloadLiveProps}
                  title="prepare_remotion.py 実行後の最新 remotion_props.json を再読込（フレーム維持）"
                  className="h-8 px-2 rounded-md text-xs font-medium bg-[#171B24] border border-[#252A36] text-[#94A3B8] hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${liveLoading ? 'animate-spin text-blue-400' : ''}`} />
                  <span className="hidden xl:inline">Props再読込</span>
                </button>
                <span
                  data-testid="live-status-badge"
                  className="h-7 px-2 rounded bg-emerald-500/18 border border-emerald-400/45 text-[10px] font-mono font-semibold text-emerald-200 inline-flex items-center whitespace-nowrap shrink-0"
                >
                  LIVE · {liveFps}fps{liveBeatSoloEnabled ? ' · SOLO' : ''}
                </span>
                {liveHmrBadgeVisible && (
                  <span
                    data-testid="hmr-updated-badge"
                    className="h-7 px-2 rounded bg-sky-500/22 border border-sky-400/55 text-[10px] font-mono font-semibold text-sky-200 inline-flex items-center whitespace-nowrap shrink-0"
                  >
                    HMR 更新済
                  </span>
                )}
              </>
            )}

            <button
              type="button"
              onClick={onTogglePlay}
              title="再生 / 一時停止 (Space)"
              className="h-8 w-9 rounded-md bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>

            <button
              type="button"
              onClick={() => onSkip(-5)}
              title="5秒戻る (Shift+←)"
              className="h-8 px-2 rounded-md text-xs font-mono tabular-nums text-[#CBD5E1] hover:text-white hover:bg-[#1E2430] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              -5s
            </button>
            <button
              type="button"
              onClick={() => onSkip(-1)}
              title="1秒戻る (←)"
              className="h-8 px-1.5 rounded-md text-xs font-mono text-[#CBD5E1] hover:text-white hover:bg-[#1E2430] flex items-center gap-0.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>1</span>
            </button>
            <button
              type="button"
              onClick={() => onSkip(1)}
              title="1秒進む (→)"
              className="h-8 px-1.5 rounded-md text-xs font-mono text-[#CBD5E1] hover:text-white hover:bg-[#1E2430] flex items-center gap-0.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>1</span>
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onSkip(5)}
              title="5秒進む (Shift+→)"
              className="h-8 px-2 rounded-md text-xs font-mono tabular-nums text-[#CBD5E1] hover:text-white hover:bg-[#1E2430] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              +5s
            </button>

            <button
              type="button"
              onClick={onToggleBeatLoop}
              disabled={!activeRow}
              title={
                activeRow
                  ? `現在ビート（${activeRow.beat_id}#${activeRow.cue_index}）の単体ループ再生 ON/OFF (L)`
                  : '現在ビートの単体ループ再生 ON/OFF (L)'
              }
              className={`h-8 px-2 rounded-md text-xs font-medium flex items-center gap-1 border transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                isBeatLoopEnabled
                  ? 'bg-emerald-500/18 border-emerald-400/55 text-emerald-300'
                  : 'bg-[#171B24] border-[#252A36] text-[#94A3B8] hover:text-[#E6EAF2]'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>ループ</span>
            </button>

            <div className="h-4 w-px bg-[#252A36] mx-1" />

            <div className="text-xs font-mono tabular-nums text-[#E6EAF2] whitespace-nowrap shrink-0">
              <span>{formatTimecode(currentTime, true)}</span>
              <span className="text-[#596275] mx-1">/</span>
              <span className="text-[#8B94A6]">{formatTimecode(effectiveDuration, true)}</span>
            </div>

            {activeRow && (
              <>
                <span className="text-[#3C4456] text-xs select-none">·</span>
                <span className="text-xs font-mono text-blue-300 whitespace-nowrap shrink-0">
                  {activeRow.beat_id}
                  <span className="text-[#64748B]">#{activeRow.cue_index}</span>
                </span>
              </>
            )}
          </div>

            {/* Right: Speed, Volume, Phase 2 & Portrait Review Tools */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Playback Speed */}
            <div className="flex items-center bg-[#171B24] border border-[#252A36] rounded-md p-0.5">
              {PLAYBACK_RATES.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => onChangePlaybackRate(rate)}
                  className={`px-1.5 py-0.5 text-[11px] font-mono tabular-nums rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    playbackRate === rate
                      ? 'bg-[#283142] text-white font-medium'
                      : 'text-[#8B94A6] hover:text-[#E6EAF2]'
                  }`}
                >
                  {rate === 1 ? '1x' : `${rate}x`}
                </button>
              ))}
            </div>

            {/* Volume */}
            <div className="hidden sm:flex items-center gap-1">
              <button
                type="button"
                onClick={onToggleMute}
                title={isMuted ? 'ミュート解除' : 'ミュート'}
                className="h-7 w-7 rounded text-[#94A3B8] hover:text-white hover:bg-[#1E2430] flex items-center justify-center cursor-pointer"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                aria-label="音量"
                value={isMuted ? 0 : volume}
                onChange={(e) => onChangeVolume(Number(e.target.value))}
                className="w-12 accent-blue-500 cursor-pointer"
              />
            </div>

            <div className="h-4 w-px bg-[#252A36]" />

            {/* FR-01: Manual Layout Orientation Override Toggle */}
            <button
              type="button"
              onClick={onToggleOrientation}
              title={`表示レイアウト切替（現在: ${isPortrait ? '縦型 9:16' : '横型 16:9'}${
                orientationOverride === 'auto' ? '・自動判定' : '・手動固定'
              }）`}
              className={`h-7 px-2 rounded-md text-xs font-medium flex items-center gap-1 border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                orientationOverride !== 'auto'
                  ? 'bg-violet-500/15 border-violet-400/45 text-violet-200'
                  : 'bg-[#171B24] border-[#252A36] text-[#94A3B8] hover:text-[#E6EAF2]'
              }`}
            >
              {isPortrait ? (
                <Smartphone className="w-3.5 h-3.5" />
              ) : (
                <Monitor className="w-3.5 h-3.5" />
              )}
              <span>{isPortrait ? '縦型' : '横型'}</span>
            </button>

            {/* FR-04: YouTube Shorts Safe Area Guide (Portrait mode only) */}
            {isPortrait && (
              <button
                type="button"
                onClick={onToggleShortsGuide}
                title="YouTube Shorts セーフエリアガイド表示 ON/OFF (G)"
                className={`h-7 px-2 rounded-md text-xs font-medium flex items-center gap-1 border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  showShortsGuide
                    ? 'bg-rose-500/18 border-rose-400/55 text-rose-200'
                    : 'bg-[#171B24] border-[#252A36] text-[#94A3B8] hover:text-[#E6EAF2]'
                }`}
              >
                <LayoutTemplate className="w-3.5 h-3.5" />
                <span>Shortsガイド</span>
              </button>
            )}

            {/* Coordinate Pick Mode Toggle (P / Shift+Click) */}
            <button
              type="button"
              onClick={onTogglePickMode}
              title="座標取得モード ON/OFF (P) — 通常モードでも Shift+クリックで単点取得可能"
              className={`h-7 px-2 rounded-md text-xs font-medium flex items-center gap-1 border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                pickModeEnabled
                  ? 'bg-sky-500/18 border-sky-400/55 text-sky-300'
                  : 'bg-[#171B24] border-[#252A36] text-[#94A3B8] hover:text-[#E6EAF2]'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>座標</span>
            </button>

            {/* F-10: SRT Overlay Toggle */}
            <button
              type="button"
              onClick={onToggleSrtOverlay}
              title="subtitles.srt 字幕オーバーレイと照合表示"
              className={`h-7 px-2 rounded-md text-xs font-medium flex items-center gap-1 border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showSrtOverlay
                  ? 'bg-blue-500/15 border-blue-500/45 text-blue-300'
                  : 'bg-[#171B24] border-[#252A36] text-[#94A3B8] hover:text-[#E6EAF2]'
              }`}
            >
              <Captions className="w-3.5 h-3.5" />
              <span>SRT</span>
            </button>

            {/* F-11 + FR-05: Compare Mode (defaults to side_by_side in portrait) */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  if (compareMode === 'off') {
                    if (!compareEpisode && compareCandidates.length > 0) {
                      onSelectCompareEpisode(compareCandidates[0]);
                    }
                    onChangeCompareMode(isPortrait ? 'side_by_side' : 'ab');
                  } else {
                    onChangeCompareMode('off');
                  }
                }}
                disabled={isLiveMode || (compareCandidates.length === 0 && !compareVideoUrl)}
                title={
                  isLiveMode
                    ? '比較モードは MP4 モードで利用可'
                    : '別バージョン同期比較（縦型時は並列比較がデフォルト）'
                }
                className={`h-7 px-2 rounded-md text-xs font-medium flex items-center gap-1 border transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                  compareMode !== 'off'
                    ? 'bg-amber-500/15 border-amber-500/45 text-amber-300'
                    : 'bg-[#171B24] border-[#252A36] text-[#94A3B8] hover:text-[#E6EAF2]'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>比較</span>
              </button>

              {compareMode !== 'off' && (
                <div className="flex items-center gap-1 bg-[#171B24] border border-[#252A36] rounded-md p-0.5">
                  {(
                    [
                      ['ab', 'A/B'],
                      ['split', '分割'],
                      ['side_by_side', '並列'],
                    ] as const
                  ).map(([mode, lbl]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onChangeCompareMode(mode)}
                      className={`px-1.5 py-0.5 text-[11px] rounded cursor-pointer whitespace-nowrap shrink-0 ${
                        compareMode === mode
                          ? 'bg-amber-500/25 text-amber-200 font-medium'
                          : 'text-[#8B94A6] hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                  {compareMode === 'ab' && (
                    <button
                      type="button"
                      onClick={onToggleAbView}
                      className="px-2 py-0.5 text-[11px] font-mono rounded bg-[#242B3A] text-white hover:bg-[#313A4E] cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {abShowingCompare ? '現在へ' : '比較へ'}
                    </button>
                  )}
                  {compareCandidates.length > 1 && (
                    <select
                      aria-label="比較対象バージョン"
                      value={compareEpisode?.episode_id ?? ''}
                      onChange={(e) => {
                        const found = compareCandidates.find((c) => c.episode_id === e.target.value) ?? null;
                        onSelectCompareEpisode(found);
                      }}
                      className="bg-transparent text-[11px] font-mono text-[#CBD5E1] px-1 outline-none max-w-[130px]"
                    >
                      {compareCandidates.map((c) => (
                        <option key={c.episode_id} value={c.episode_id} className="bg-[#13161C]">
                          {c.episode_id}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>

            {/* F-12: Frame Still Capture */}
            <button
              type="button"
              onClick={onCaptureFrame}
              disabled={isLiveMode}
              title={
                isLiveMode
                  ? '静止画キャプチャは MP4 モードで利用可'
                  : '現在のフレームをPNG静止画としてクリップボードコピー＆現在Cueへ添付'
              }
              className="h-7 px-2 rounded-md text-xs font-medium flex items-center gap-1 bg-[#171B24] border border-[#252A36] text-[#CBD5E1] hover:text-white hover:border-[#3A4357] transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>静止画</span>
            </button>

            <div className="h-4 w-px bg-[#252A36]" />

            {/* Video Size Presets & Theater Expand Toggle */}
            <div className="flex items-center gap-1">
              <div
                role="group"
                aria-label="動画表示サイズプリセット"
                className="hidden sm:flex items-center bg-[#171B24] border border-[#252A36] rounded-md p-0.5"
              >
                {heightPresets.map(([lbl, presetVh]) => {
                  const isNear = Math.abs(videoHeightVh - presetVh) <= 4;
                  return (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => onChangeVideoHeightVh(presetVh)}
                      title={`動画エリアを「${lbl}」サイズ（${presetVh}vh）に変更`}
                      className={`px-1.5 py-0.5 text-[11px] rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        isNear
                          ? 'bg-[#283142] text-white font-medium'
                          : 'text-[#8B94A6] hover:text-[#E6EAF2]'
                      }`}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={onToggleExpandVideo}
                title={isExpanded ? '動画エリアを元のサイズに戻す' : '動画エリアを大きく表示する'}
                className={`h-7 px-2 rounded-md text-xs font-medium flex items-center gap-1 border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isExpanded
                    ? 'bg-blue-500/15 border-blue-500/45 text-blue-300'
                    : 'bg-[#171B24] border-[#252A36] text-[#94A3B8] hover:text-white hover:border-[#3A4357]'
                }`}
              >
                {isExpanded ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
                <span className="hidden md:inline">{isExpanded ? '戻す' : '拡大'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Contextual Pick Mode Sub-Bar (visible when Pick Mode is active or Cue has annotations) */}
        {(pickModeEnabled || (activeRow?.annotations && activeRow.annotations.length > 0)) && (
          <div className="mt-2 pt-2 border-t border-[#1D222D] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-sky-300 font-medium whitespace-nowrap">
                座標・図形
              </span>
              <div
                role="group"
                aria-label="座標・図形ツール"
                className="flex items-center bg-[#0B0D11] border border-[#242936] rounded-md p-0.5"
              >
                {(
                  [
                    ['point', '単点', MousePointerClick],
                    ['arrow', '矢印', ArrowUpRight],
                    ['rect', '長方形', Square],
                    ['circle', '円', Circle],
                  ] as const
                ).map(([tool, lbl, Icon]) => {
                  const active = pickModeEnabled && pickTool === tool;
                  return (
                    <button
                      key={tool}
                      type="button"
                      onClick={() => {
                        onChangePickTool(tool);
                        if (!pickModeEnabled) onTogglePickMode();
                      }}
                      className={`px-2 py-0.5 text-[11px] rounded inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-sky-500/22 text-sky-200 font-medium'
                          : 'text-[#8B94A6] hover:text-[#E6EAF2]'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{lbl}</span>
                    </button>
                  );
                })}
              </div>

              {/* FR-02: Orientation-Aware 1080p vs Native Resolution Toggle */}
              {(() => {
                const nativeOrientation = detectVideoOrientation(nativeRes.width, nativeRes.height);
                const standard1080 = getStandard1080pResolution(nativeOrientation);
                const activeBase = resolveCoordBaseResolution(
                  nativeRes.width,
                  nativeRes.height,
                  coordBaseMode,
                  orientation
                );
                const differsFrom1080 =
                  nativeRes.width !== standard1080.width || nativeRes.height !== standard1080.height;
                return (
                  <button
                    type="button"
                    onClick={onToggleCoordBaseMode}
                    title={
                      differsFrom1080
                        ? `クリックで Remotion 標準 ${standard1080.width}×${standard1080.height} 正規化と動画実解像度 (${nativeRes.width}×${nativeRes.height}) を切替`
                        : `現在の基準解像度: ${standard1080.width}×${standard1080.height}`
                    }
                    className="h-6 px-2 rounded bg-[#161A23] border border-[#252A36] hover:border-[#3A4357] text-[11px] font-mono tabular-nums text-[#CBD5E1] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    基準: {activeBase.width}×{activeBase.height}
                    {differsFrom1080 && coordBaseMode === '1080p' ? ' (正規化)' : ''}
                  </button>
                );
              })()}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleShowAnnotations}
                title={showAnnotations ? 'プレビュー上のマーカーを一時非表示' : 'プレビュー上のマーカーを表示'}
                className="h-6 px-2 rounded bg-[#161A23] border border-[#252A36] text-[11px] text-[#94A3B8] hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                {showAnnotations ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                <span>マーカー{showAnnotations ? '表示中' : '非表示'}</span>
              </button>

              <button
                type="button"
                onClick={onUndoAnnotation}
                disabled={!canUndoAnnotation}
                title="直前の座標挿入・マーカー変更を取り消す (Cmd/Ctrl+Z)"
                className="h-6 px-2 rounded bg-[#161A23] border border-[#252A36] hover:border-[#3A4357] disabled:opacity-35 text-[11px] text-[#CBD5E1] hover:text-white inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                <Undo2 className="w-3 h-3" />
                <span>取り消す</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

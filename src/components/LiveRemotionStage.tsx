import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import { ExplainerVideo } from '@remotion-studio/ExplainerVideo';
import { Ch5ShortsVideo } from '@remotion-studio/Ch5ShortsVideo';
import type { EpisodeManifest } from '@remotion-studio/types';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export interface LiveRemotionStageHandle {
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  seekToSec: (sec: number) => void;
  seekToFrame: (frame: number) => void;
  getCurrentTime: () => number;
  getCurrentFrame: () => number;
  isPlaying: () => boolean;
}

export interface LiveBeatRange {
  startFrame: number;
  endFrame: number;
}

interface LiveRemotionStageProps {
  episodeKey: string;
  composition: string;
  manifest: EpisodeManifest | null;
  loading: boolean;
  error: string | null;
  initialTimeSec: number;
  playbackRate: number;
  volume: number;
  isMuted: boolean;
  loopRange: LiveBeatRange | null;
  isLoopEnabled: boolean;
  beatSoloEnabled: boolean;
  containerRef?: React.RefObject<HTMLDivElement | null>;
  onTimeUpdate: (timeSec: number) => void;
  onPlayStateChange: (playing: boolean) => void;
  onManifestReady?: (durationSec: number, width: number, height: number) => void;
  onHmrUpdated?: () => void;
  onReloadProps: () => void;
  onSwitchToMp4: () => void;
  onClickStage?: (e: React.MouseEvent<HTMLDivElement>) => void;
}

interface LiveHmrState {
  episodeKey: string;
  frame: number;
  ts: number;
}

declare global {
  interface Window {
    __CUTCUE_LIVE_HMR_STATE__?: LiveHmrState;
  }
}

interface ErrorBoundaryProps {
  resetToken: string | number;
  children: React.ReactNode;
  onRetry: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class LivePlayerErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetToken !== this.props.resetToken) {
      this.setState({ error: null });
    }
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div
          data-testid="live-error-boundary"
          className="w-full h-full flex flex-col items-center justify-center bg-[#0B0D11] text-center p-6"
        >
          <AlertTriangle className="w-8 h-8 text-amber-400 mb-3" />
          <p className="text-sm font-semibold text-amber-200 mb-1">
            Live プレビュー描画エラー（ErrorBoundary で保護中）
          </p>
          <p className="text-xs font-mono text-rose-300/90 max-w-xl break-words bg-black/50 border border-rose-500/30 rounded px-3 py-2 mb-3">
            {this.state.error.message || String(this.state.error)}
          </p>
          <p className="text-[11px] text-[#94A3B8] mb-3">
            TSX を修正して保存すると HMR で自動復帰します。
          </p>
          <button
            type="button"
            onClick={() => {
              this.setState({ error: null });
              this.props.onRetry();
            }}
            className="h-8 px-3 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>再試行</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export const LiveRemotionStage = forwardRef<LiveRemotionStageHandle, LiveRemotionStageProps>(
  function LiveRemotionStage(
    {
      episodeKey,
      composition,
      manifest,
      loading,
      error,
      initialTimeSec,
      playbackRate,
      volume,
      isMuted,
      loopRange,
      isLoopEnabled,
      beatSoloEnabled,
      containerRef,
      onTimeUpdate,
      onPlayStateChange,
      onManifestReady,
      onHmrUpdated,
      onReloadProps,
      onSwitchToMp4,
      onClickStage,
    },
    ref
  ) {
    const playerRef = useRef<PlayerRef>(null);
    const fps = Math.max(1, Number(manifest?.fps) || 30);
    const totalFrames = Math.max(1, Number(manifest?.totalFrames) || 300);
    const isShorts = composition === 'Ch5Shorts' || String(manifest?.mode ?? '') === 'youtube_shorts';
    const compWidth = isShorts ? 1080 : 1920;
    const compHeight = isShorts ? 1920 : 1080;

    // Preserve frame across Vite HMR updates in remotion-studio/src
    const hmrSaved =
      typeof window !== 'undefined' &&
      window.__CUTCUE_LIVE_HMR_STATE__ &&
      window.__CUTCUE_LIVE_HMR_STATE__.episodeKey === episodeKey
        ? window.__CUTCUE_LIVE_HMR_STATE__.frame
        : null;

    const initialFrame = useMemo(() => {
      const target =
        hmrSaved !== null && Number.isFinite(hmrSaved)
          ? hmrSaved
          : Math.round(Math.max(0, initialTimeSec) * fps);
      return Math.min(totalFrames - 1, Math.max(0, target));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [episodeKey, manifest?.episodeId]);

    const currentFrameRef = useRef<number>(initialFrame);
    const playingRef = useRef<boolean>(false);
    const [hmrRevision, setHmrRevision] = useState(0);

    // Keep callback refs stable to avoid effect re-trigger loops when parent re-renders
    const onTimeUpdateRef = useRef(onTimeUpdate);
    onTimeUpdateRef.current = onTimeUpdate;
    const onPlayStateChangeRef = useRef(onPlayStateChange);
    onPlayStateChangeRef.current = onPlayStateChange;
    const onManifestReadyRef = useRef(onManifestReady);
    onManifestReadyRef.current = onManifestReady;
    const onHmrUpdatedRef = useRef(onHmrUpdated);
    onHmrUpdatedRef.current = onHmrUpdated;

    // Track HMR updates from Vite (when remotion-studio/src TSX is edited)
    useEffect(() => {
      if (!import.meta.hot) return;
      const handleBeforeUpdate = () => {
        const curF = playerRef.current?.getCurrentFrame() ?? currentFrameRef.current;
        currentFrameRef.current = curF;
        window.__CUTCUE_LIVE_HMR_STATE__ = {
          episodeKey,
          frame: curF,
          ts: Date.now(),
        };
      };
      const handleAfterUpdate = () => {
        setHmrRevision((r) => r + 1);
        onHmrUpdatedRef.current?.();
        const saved = window.__CUTCUE_LIVE_HMR_STATE__;
        if (saved && saved.episodeKey === episodeKey) {
          requestAnimationFrame(() => {
            const clamped = Math.min(totalFrames - 1, Math.max(0, saved.frame));
            playerRef.current?.seekTo(clamped);
            currentFrameRef.current = clamped;
            onTimeUpdateRef.current(clamped / fps);
          });
        }
      };
      import.meta.hot.on('vite:beforeUpdate', handleBeforeUpdate);
      import.meta.hot.on('vite:afterUpdate', handleAfterUpdate);
      return () => {
        import.meta.hot?.off('vite:beforeUpdate', handleBeforeUpdate);
        import.meta.hot?.off('vite:afterUpdate', handleAfterUpdate);
      };
    }, [episodeKey, fps, totalFrames]);

    // Notify parent of duration & native resolution once manifest loads
    useEffect(() => {
      if (!manifest) return;
      const durSec = totalFrames / fps;
      onManifestReadyRef.current?.(durSec, compWidth, compHeight);
    }, [manifest, totalFrames, fps, compWidth, compHeight]);

    // Restore initial frame when Player mounts / manifest loads / HMR updates
    const prevManifestRef = useRef<EpisodeManifest | null>(null);
    useEffect(() => {
      if (!manifest) return;
      if (prevManifestRef.current !== manifest) {
        prevManifestRef.current = manifest;
        const target =
          hmrSaved !== null && Number.isFinite(hmrSaved)
            ? hmrSaved
            : Math.round(Math.max(0, initialTimeSec) * fps);
        currentFrameRef.current = Math.min(totalFrames - 1, Math.max(0, target));
      }
      const clamped = Math.min(totalFrames - 1, Math.max(0, currentFrameRef.current));
      const raf = requestAnimationFrame(() => {
        playerRef.current?.seekTo(clamped);
      });
      return () => cancelAnimationFrame(raf);
    }, [manifest, totalFrames, fps, initialTimeSec, hmrSaved, hmrRevision]);

    // Sync volume / mute to Player
    useEffect(() => {
      const p = playerRef.current;
      if (!p) return;
      if (isMuted) {
        p.mute();
      } else {
        p.unmute();
        p.setVolume(Math.min(1, Math.max(0, volume)));
      }
    }, [volume, isMuted, manifest]);

    // Subscribe to Player frame/play/pause/ended events
    useEffect(() => {
      const p = playerRef.current;
      if (!p) return;

      const handleFrameUpdate = (e: { detail: { frame: number } }) => {
        const f = e.detail.frame;
        currentFrameRef.current = f;
        window.__CUTCUE_LIVE_HMR_STATE__ = { episodeKey, frame: f, ts: Date.now() };
        onTimeUpdateRef.current(f / fps);
      };
      const handlePlay = () => {
        playingRef.current = true;
        onPlayStateChangeRef.current(true);
      };
      const handlePause = () => {
        playingRef.current = false;
        onPlayStateChangeRef.current(false);
      };
      const handleEnded = () => {
        playingRef.current = false;
        onPlayStateChangeRef.current(false);
      };

      p.addEventListener('frameupdate', handleFrameUpdate);
      p.addEventListener('play', handlePlay);
      p.addEventListener('pause', handlePause);
      p.addEventListener('ended', handleEnded);
      return () => {
        p.removeEventListener('frameupdate', handleFrameUpdate);
        p.removeEventListener('play', handlePlay);
        p.removeEventListener('pause', handlePause);
        p.removeEventListener('ended', handleEnded);
      };
    }, [episodeKey, fps, manifest]);

    const seekToFrame = useCallback(
      (frame: number) => {
        const clamped = Math.min(totalFrames - 1, Math.max(0, Math.round(frame)));
        currentFrameRef.current = clamped;
        window.__CUTCUE_LIVE_HMR_STATE__ = { episodeKey, frame: clamped, ts: Date.now() };
        playerRef.current?.seekTo(clamped);
        onTimeUpdate(clamped / fps);
      },
      [episodeKey, fps, totalFrames, onTimeUpdate]
    );

    const seekToSec = useCallback(
      (sec: number) => {
        seekToFrame(sec * fps);
      },
      [fps, seekToFrame]
    );

    useImperativeHandle(
      ref,
      () => ({
        play: () => {
          playerRef.current?.play();
        },
        pause: () => {
          playerRef.current?.pause();
        },
        togglePlay: () => {
          const p = playerRef.current;
          if (!p) return;
          if (p.isPlaying()) p.pause();
          else p.play();
        },
        seekToSec,
        seekToFrame,
        getCurrentTime: () => (playerRef.current?.getCurrentFrame() ?? currentFrameRef.current) / fps,
        getCurrentFrame: () => playerRef.current?.getCurrentFrame() ?? currentFrameRef.current,
        isPlaying: () => playerRef.current?.isPlaying() ?? playingRef.current,
      }),
      [fps, seekToFrame, seekToSec]
    );

    // Compute inFrame / outFrame for Beat Solo or Beat Loop
    const activeBounds = useMemo(() => {
      if ((!beatSoloEnabled && !isLoopEnabled) || !loopRange) return null;
      const s = Math.min(totalFrames - 1, Math.max(0, Math.round(loopRange.startFrame)));
      const e = Math.min(totalFrames - 1, Math.max(s + 1, Math.round(loopRange.endFrame)));
      return { inFrame: s, outFrame: e };
    }, [beatSoloEnabled, isLoopEnabled, loopRange, totalFrames]);

    const inputProps = useMemo(
      () => (manifest ? { manifest } : null),
      [manifest]
    );

    if (loading) {
      return (
        <div className="w-full h-full flex flex-col items-center justify-center bg-[#06080C] text-[#94A3B8] text-xs font-mono gap-2">
          <RefreshCw className="w-5 h-5 animate-spin text-blue-400" />
          <span>remotion_props を読み込み中...</span>
        </div>
      );
    }

    if (error || !manifest || !inputProps) {
      return (
        <div className="w-full h-full flex flex-col items-center justify-center bg-[#06080C] text-center px-6 gap-3">
          <AlertTriangle className="w-6 h-6 text-amber-400" />
          <p className="text-sm font-medium text-amber-200">
            {error || 'Live プレビュー用の remotion_props.json が見つかりません。'}
          </p>
          <p className="text-xs text-[#94A3B8]">
            `prepare_remotion.py &lt;script.json&gt;` を実行後、「Props再読込」を押してください。
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onReloadProps}
              className="h-8 px-3 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Props再読込</span>
            </button>
            <button
              type="button"
              onClick={onSwitchToMp4}
              className="h-8 px-3 rounded-md bg-[#1B202C] border border-[#2F3748] text-[#CBD5E1] hover:text-white text-xs font-medium cursor-pointer"
            >
              MP4 モードへ戻る
            </button>
          </div>
        </div>
      );
    }

    const CompositionComponent = isShorts ? Ch5ShortsVideo : ExplainerVideo;

    return (
      <div
        ref={containerRef}
        onClick={onClickStage}
        className="relative w-full h-full bg-[#06080C] flex items-center justify-center overflow-hidden"
      >
        <LivePlayerErrorBoundary
          resetToken={`${episodeKey}_${hmrRevision}_${manifest.totalFrames}`}
          onRetry={onReloadProps}
        >
          <div
            className="remotion-player-sandbox"
            style={{
              position: 'relative',
              zIndex: 1,
              isolation: 'isolate',
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Player
              ref={playerRef}
              component={CompositionComponent}
              inputProps={inputProps}
              durationInFrames={totalFrames}
              fps={fps}
              compositionWidth={compWidth}
              compositionHeight={compHeight}
              initialFrame={initialFrame}
              inFrame={activeBounds?.inFrame}
              outFrame={activeBounds?.outFrame}
              loop={Boolean(isLoopEnabled || beatSoloEnabled)}
              playbackRate={playbackRate}
              controls={false}
              clickToPlay={false}
              style={{
                maxWidth: '100%',
                maxHeight: '100%',
                aspectRatio: `${compWidth} / ${compHeight}`,
              }}
              acknowledgeRemotionLicense
            />
          </div>
        </LivePlayerErrorBoundary>
      </div>
    );
  }
);

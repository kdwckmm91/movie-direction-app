import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  EyeOff,
  Film,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { EpisodeSummary } from '../types/direction';
import { formatTimecode } from '../utils/directionUtils';

interface EpisodePickerPopoverProps {
  episodes: EpisodeSummary[];
  hiddenServerEpisodes: EpisodeSummary[];
  selectedEpisode: EpisodeSummary | null;
  selectedEpKey: string;
  isLoadingEpisodes: boolean;
  getEpisodeKey: (ep: EpisodeSummary) => string;
  getThumbnailUrl: (ep: EpisodeSummary) => string | undefined;
  episodeHasLocalEdits: (ep: EpisodeSummary) => boolean;
  onSelectEpisodeKey: (key: string) => void;
  onDeleteLocalEpisode: (ep: EpisodeSummary) => void;
  onHideServerEpisode: (ep: EpisodeSummary) => void;
  onRestoreAllHiddenServerEpisodes: () => void;
  onOpenChange?: (isOpen: boolean) => void;
}

type PickerFilter = 'all' | 'local' | `channel:${string}`;

interface EpisodeThumbnailProps {
  src?: string;
  alt: string;
  size: 'mini' | 'card';
}

const EpisodeThumbnail: React.FC<EpisodeThumbnailProps> = ({ src, alt, size }) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = Boolean(src && failedSrc !== src);

  if (size === 'mini') {
    return (
      <span className="w-11 h-6 rounded-sm bg-[#080A0F] border border-[#2A3140] overflow-hidden shrink-0 inline-flex items-center justify-center">
        {showImage ? (
          <img
            src={src}
            alt={alt}
            referrerPolicy="no-referrer"
            onError={() => setFailedSrc(src ?? null)}
            className="w-full h-full object-contain"
          />
        ) : (
          <Film className="w-3.5 h-3.5 text-[#64748B]" />
        )}
      </span>
    );
  }

  return (
    <div className="w-full h-full flex items-center justify-center bg-[#080A0F]">
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src ?? null)}
          className="w-full h-full object-contain"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-1 text-[#5B6478]">
          <Film className="w-6 h-6" />
          <span className="text-[10px] font-mono">NO THUMB</span>
        </div>
      )}
    </div>
  );
};

export const EpisodePickerPopover: React.FC<EpisodePickerPopoverProps> = ({
  episodes,
  hiddenServerEpisodes,
  selectedEpisode,
  selectedEpKey,
  isLoadingEpisodes,
  getEpisodeKey,
  getThumbnailUrl,
  episodeHasLocalEdits,
  onSelectEpisodeKey,
  onDeleteLocalEpisode,
  onHideServerEpisode,
  onRestoreAllHiddenServerEpisodes,
  onOpenChange,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<PickerFilter>('all');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const setOpenState = (next: boolean) => {
    setIsOpen(next);
    if (!next) {
      setConfirmDeleteKey(null);
    }
    onOpenChange?.(next);
  };

  // Focus search input when opening
  useEffect(() => {
    if (!isOpen) return;
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [isOpen]);

  // Close on outside click or Escape key
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenState(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (confirmDeleteKey) {
          setConfirmDeleteKey(null);
        } else {
          setOpenState(false);
        }
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, confirmDeleteKey]);

  const localCount = useMemo(
    () => episodes.filter((ep) => ep.source === 'local').length,
    [episodes]
  );

  const serverChannels = useMemo(() => {
    const set = new Set<string>();
    for (const ep of episodes) {
      if (ep.source === 'server' && ep.channel) {
        set.add(ep.channel);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [episodes]);

  // Reset active channel/local filter if it no longer matches any episode
  useEffect(() => {
    if (activeFilter === 'local' && localCount === 0) {
      setActiveFilter('all');
    } else if (
      activeFilter.startsWith('channel:') &&
      !serverChannels.includes(activeFilter.slice('channel:'.length))
    ) {
      setActiveFilter('all');
    }
  }, [activeFilter, localCount, serverChannels]);

  const filteredEpisodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return episodes.filter((ep) => {
      if (activeFilter === 'local' && ep.source !== 'local') return false;
      if (activeFilter.startsWith('channel:')) {
        const ch = activeFilter.slice('channel:'.length);
        if (ep.source !== 'server' || ep.channel !== ch) return false;
      }
      if (!q) return true;
      const haystack = `${ep.episode_id} ${ep.channel} ${ep.source === 'local' ? 'ローカル local' : 'サーバー server'}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [episodes, activeFilter, searchQuery]);

  const selectedThumbUrl = selectedEpisode ? getThumbnailUrl(selectedEpisode) : undefined;
  const triggerDisabled =
    isLoadingEpisodes && episodes.length === 0 && hiddenServerEpisodes.length === 0;

  const triggerLabel = selectedEpisode
    ? `${selectedEpisode.source === 'local' ? '[ローカル] ' : `${selectedEpisode.channel} / `}${selectedEpisode.episode_id}`
    : hiddenServerEpisodes.length > 0
      ? `エピソードなし（非表示 ${hiddenServerEpisodes.length}件）`
      : 'エピソードなし';

  const handleRequestRemove = (e: React.MouseEvent, ep: EpisodeSummary) => {
    e.stopPropagation();
    const key = getEpisodeKey(ep);
    if (ep.source === 'server') {
      onHideServerEpisode(ep);
      return;
    }
    if (episodeHasLocalEdits(ep)) {
      setConfirmDeleteKey(key);
    } else {
      onDeleteLocalEpisode(ep);
    }
  };

  return (
    <div ref={containerRef} className="relative min-w-0">
      {/* Closed Trigger Button (strict single-row header height) */}
      <button
        type="button"
        disabled={triggerDisabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label="エピソード選択"
        onClick={() => setOpenState(!isOpen)}
        className={`h-8 max-w-[340px] pl-1.5 pr-2.5 rounded-md border text-xs font-mono text-[#E6EAF2] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
          isOpen
            ? 'bg-[#1B2130] border-blue-500/70'
            : 'bg-[#161A23] border-[#2A3140] hover:border-[#3A4357] hover:bg-[#1B202C]'
        }`}
      >
        <EpisodeThumbnail
          src={selectedThumbUrl}
          alt={selectedEpisode?.episode_id ?? ''}
          size="mini"
        />
        <span className="truncate min-w-0 text-left">{triggerLabel}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#8B94A6] shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-[#E2E8F0]' : ''
          }`}
        />
      </button>

      {/* Open Thumbnail Card Picker Popover */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="エピソード一覧ピッカー"
          className="absolute left-0 top-[calc(100%+6px)] z-50 w-[min(92vw,760px)] rounded-lg bg-[#12161E] border border-[#2A3140] shadow-2xl overflow-hidden flex flex-col"
        >
          {/* Search + Filter Controls */}
          <div className="p-3 border-b border-[#222733] bg-[#0F1218] space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#7C8598] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="エピソード名・チャンネル名で検索..."
                className="w-full h-8 pl-8 pr-8 rounded-md bg-[#0B0D11] border border-[#262D3B] focus:border-blue-500 outline-none text-xs text-[#E6EAF2] placeholder:text-[#64748B]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="検索をクリア"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 h-6 w-6 rounded text-[#7C8598] hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setActiveFilter('all')}
                className={`h-7 px-2.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeFilter === 'all'
                    ? 'bg-blue-600/25 text-blue-100 border border-blue-500/50'
                    : 'bg-[#171C26] text-[#94A3B8] hover:text-white border border-transparent'
                }`}
              >
                すべて ({episodes.length})
              </button>
              {localCount > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveFilter('local')}
                  className={`h-7 px-2.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeFilter === 'local'
                      ? 'bg-blue-600/25 text-blue-100 border border-blue-500/50'
                      : 'bg-[#171C26] text-[#94A3B8] hover:text-white border border-transparent'
                  }`}
                >
                  ローカル ({localCount})
                </button>
              )}
              {serverChannels.map((ch) => {
                const filterKey: PickerFilter = `channel:${ch}`;
                const count = episodes.filter((e) => e.source === 'server' && e.channel === ch).length;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setActiveFilter(filterKey)}
                    className={`h-7 px-2.5 rounded text-[11px] font-mono transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeFilter === filterKey
                        ? 'bg-blue-600/25 text-blue-100 border border-blue-500/50'
                        : 'bg-[#171C26] text-[#94A3B8] hover:text-white border border-transparent'
                    }`}
                  >
                    {ch} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          {/* Thumbnail Cards Grid */}
          <div className="p-3.5 max-h-[60vh] overflow-y-auto">
            {filteredEpisodes.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <p className="text-xs text-[#94A3B8]">
                  {episodes.length === 0
                    ? '表示可能なエピソードがありません。'
                    : '条件に一致するエピソードがありません。'}
                </p>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setActiveFilter('all');
                    }}
                    className="h-7 px-3 rounded bg-[#1B2130] hover:bg-[#242C3E] text-[11px] text-[#E2E8F0] cursor-pointer"
                  >
                    検索条件をリセット
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {filteredEpisodes.map((ep) => {
                  const key = getEpisodeKey(ep);
                  const isSelected = key === selectedEpKey;
                  const thumbUrl = getThumbnailUrl(ep);
                  const isConfirming = confirmDeleteKey === key;
                  const profile = ep.render_meta?.render_profile;

                  return (
                    <div
                      key={key}
                      className={`group relative rounded-md border overflow-hidden transition-colors flex flex-col ${
                        isSelected
                          ? 'border-blue-500/80 bg-[#171F2E] ring-1 ring-blue-500/35'
                          : 'border-[#232938] bg-[#141821] hover:border-[#39445C] hover:bg-[#191E2A]'
                      }`}
                    >
                      {/* Top-right Delete / Hide Action (sibling to selection button, stops propagation) */}
                      {!isConfirming && (
                        <button
                          type="button"
                          onClick={(e) => handleRequestRemove(e, ep)}
                          title={ep.source === 'local' ? '読み込み済みから削除' : '一覧から非表示'}
                          aria-label={
                            ep.source === 'local'
                              ? `${ep.episode_id} を読み込み済みから削除`
                              : `${ep.episode_id} を一覧から非表示`
                          }
                          className="absolute top-1.5 right-1.5 z-10 h-6 w-6 rounded bg-black/70 hover:bg-black/90 border border-white/15 text-[#CBD5E1] hover:text-rose-300 inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                          {ep.source === 'local' ? (
                            <Trash2 className="w-3 h-3" />
                          ) : (
                            <EyeOff className="w-3 h-3" />
                          )}
                        </button>
                      )}

                      {/* Selectable Card Surface */}
                      <button
                        type="button"
                        onClick={() => {
                          onSelectEpisodeKey(key);
                          setOpenState(false);
                        }}
                        className="w-full text-left flex flex-col flex-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        {/* Thumbnail Frame (16:9 letterbox/pillarbox friendly for both 16:9 and 9:16) */}
                        <div className="relative w-full aspect-video bg-[#080A0F] border-b border-[#202634] overflow-hidden">
                          <EpisodeThumbnail src={thumbUrl} alt={ep.episode_id} size="card" />

                          {/* Top-left Profile Indicator (DRAFT / FINAL) */}
                          {(profile === 'draft' || profile === 'final') && (
                            <span
                              className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-sm text-[10px] font-mono font-semibold leading-none backdrop-blur-xs ${
                                profile === 'draft'
                                  ? 'bg-amber-950/85 border border-amber-400/50 text-amber-200'
                                  : 'bg-emerald-950/85 border border-emerald-400/50 text-emerald-200'
                              }`}
                            >
                              {profile === 'draft'
                                ? `DRAFT ${ep.render_meta?.height || 720}p`
                                : `FINAL ${ep.render_meta?.height || 1080}p`}
                            </span>
                          )}

                          {/* Bottom-right Duration Overlay */}
                          {ep.duration_sec > 0 && (
                            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-sm bg-black/80 text-[#F8FAFC] font-mono tabular-nums text-[10px] leading-none">
                              {formatTimecode(ep.duration_sec)}
                            </span>
                          )}
                        </div>

                        {/* Metadata & Episode Title */}
                        <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] min-w-0">
                            <span
                              className={`truncate ${
                                ep.source === 'local' ? 'text-blue-300 font-medium' : 'text-[#8B94A6]'
                              }`}
                            >
                              {ep.source === 'local' ? 'ローカル' : ep.channel}
                            </span>
                            {ep.needs_fix_count > 0 ? (
                              <>
                                <span className="text-[#475569]" aria-hidden="true">
                                  ·
                                </span>
                                <span className="text-amber-300 font-medium tabular-nums whitespace-nowrap shrink-0">
                                  要修正 {ep.needs_fix_count}件
                                </span>
                              </>
                            ) : ep.row_count > 0 ? (
                              <>
                                <span className="text-[#475569]" aria-hidden="true">
                                  ·
                                </span>
                                <span className="text-[#7C8598] tabular-nums whitespace-nowrap shrink-0">
                                  OK {ep.ok_count}/{ep.row_count}
                                </span>
                              </>
                            ) : null}
                          </div>

                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <span
                              title={ep.episode_id}
                              className="font-mono text-xs font-medium text-[#F1F5F9] truncate"
                            >
                              {ep.episode_id}
                            </span>
                            {isSelected && (
                              <span className="text-[10px] font-medium text-blue-300 whitespace-nowrap shrink-0">
                                選択中
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      {/* Inline Confirmation Overlay for Deleting Edited Local Episodes */}
                      {isConfirming && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute inset-0 z-20 bg-[#0E1118]/96 p-3 flex flex-col justify-between gap-2"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 text-amber-300 text-[11px] font-medium">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>入力済みデータがあります</span>
                            </div>
                            <p className="text-[11px] text-[#CBD5E1] leading-snug">
                              コメント・注釈・下書きを含めて一覧から削除しますか？
                            </p>
                          </div>
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteKey(null);
                              }}
                              className="h-7 px-2.5 rounded bg-[#1C2230] hover:bg-[#252D3F] text-[11px] text-[#CBD5E1] cursor-pointer whitespace-nowrap"
                            >
                              キャンセル
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteKey(null);
                                onDeleteLocalEpisode(ep);
                              }}
                              className="h-7 px-2.5 rounded bg-rose-600 hover:bg-rose-500 text-[11px] font-medium text-white cursor-pointer whitespace-nowrap"
                            >
                              削除する
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Popover Footer: Count + Restore Hidden Server Episodes */}
          <div className="px-3.5 py-2.5 border-t border-[#222733] bg-[#0F1218] flex items-center justify-between gap-3">
            <span className="text-[11px] font-mono tabular-nums text-[#7C8598]">
              表示中 {filteredEpisodes.length} / {episodes.length}件
            </span>

            {hiddenServerEpisodes.length > 0 && (
              <button
                type="button"
                onClick={onRestoreAllHiddenServerEpisodes}
                className="h-7 px-2.5 rounded bg-[#181E2B] hover:bg-[#222A3C] border border-[#2D364A] text-[11px] font-medium text-blue-200 hover:text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>非表示のエピソードを復元 ({hiddenServerEpisodes.length}件)</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

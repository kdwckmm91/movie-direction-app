import React, { useEffect, useMemo, useRef } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  Crosshair,
  Download,
  Eraser,
  FileSpreadsheet,
  Play,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { DirectionRow, FilterMode, SaveState } from '../types/direction';
import { CORRECTION_TAGS, STATUS_META } from '../types/direction';

interface CueSheetPaneProps {
  rows: DirectionRow[];
  activeRowIndex: number;
  isPlaying: boolean;
  filterMode: FilterMode;
  selectedTagFilter: string;
  searchQuery: string;
  saveState: SaveState;
  lastSavedAt: string | null;
  includeExtraCsvColumns: boolean;
  isLocalMode: boolean;
  onChangeFilterMode: (mode: FilterMode) => void;
  onChangeTagFilter: (tag: string) => void;
  onChangeSearchQuery: (q: string) => void;
  onSelectRow: (originalIndex: number) => void;
  onQuickMarkOk: (rowId: string) => void;
  onRetrySave: () => void;
  onToggleExtraCsvColumns: () => void;
  onOpenBulkClear: () => void;
  onExportCsv: () => void;
  onDownloadJson: () => void;
}

export const CueSheetPane: React.FC<CueSheetPaneProps> = ({
  rows,
  activeRowIndex,
  isPlaying,
  filterMode,
  selectedTagFilter,
  searchQuery,
  saveState,
  lastSavedAt,
  includeExtraCsvColumns,
  isLocalMode,
  onChangeFilterMode,
  onChangeTagFilter,
  onChangeSearchQuery,
  onSelectRow,
  onQuickMarkOk,
  onRetrySave,
  onToggleExtraCsvColumns,
  onOpenBulkClear,
  onExportCsv,
  onDownloadJson,
}) => {
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const lastManualScrollAtRef = useRef<number>(0);

  const counts = useMemo(() => {
    let needsFix = 0;
    let commented = 0;
    let unreviewed = 0;
    let ok = 0;
    for (const r of rows) {
      if (r.status === 'needs_fix') needsFix++;
      if (r.status === 'unreviewed') unreviewed++;
      if (r.status === 'ok') ok++;
      if (r.direction_comment.trim().length > 0) commented++;
    }
    return { total: rows.length, needsFix, commented, unreviewed, ok };
  }, [rows]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows
      .map((row, originalIndex) => ({ row, originalIndex }))
      .filter(({ row }) => {
        if (filterMode === 'needs_fix' && row.status !== 'needs_fix') return false;
        if (filterMode === 'commented' && row.direction_comment.trim().length === 0) return false;
        if (filterMode === 'unreviewed' && row.status !== 'unreviewed') return false;
        if (selectedTagFilter && !row.tags.includes(selectedTagFilter)) return false;
        if (q) {
          const hay = `${row.beat_id} ${row.time_label} ${row.narration} ${row.current_direction} ${row.direction_comment} ${row.tags.join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [rows, filterMode, selectedTagFilter, searchQuery]);

  // Auto-scroll active playing cue gently into view unless user manually scrolled in the last 2.5s
  useEffect(() => {
    if (activeRowIndex < 0 || activeRowIndex >= rows.length) return;
    if (Date.now() - lastManualScrollAtRef.current < 2500 && !isPlaying) return;
    const activeRow = rows[activeRowIndex];
    const el = rowRefs.current.get(activeRow.id);
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeRowIndex, rows, isPlaying]);

  const hasActiveFilters = filterMode !== 'all' || selectedTagFilter !== '' || searchQuery.trim() !== '';

  return (
    <aside className="flex flex-col h-full min-h-0 bg-[#11141B]">
      {/* Sheet Header & Save/Export Bar */}
      <div className="px-4 py-2.5 border-b border-[#222733] bg-[#13161C] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium text-[#E6EAF2]">ディレクションシート</span>
          <span className="text-[#4B5563]">·</span>
          <span className="font-mono tabular-nums text-[#8B94A6]">
            完了 {counts.ok}/{counts.total}
          </span>
          {counts.needsFix > 0 && (
            <>
              <span className="text-[#4B5563]">·</span>
              <span className="font-mono tabular-nums text-amber-400">要修正 {counts.needsFix}</span>
            </>
          )}
        </div>

        {/* Save Indicator + CSV/JSON Export Actions */}
        <div className="flex items-center gap-2">
          <div className="text-[11px] font-mono tabular-nums">
            {saveState === 'saving' && <span className="text-blue-300">保存中...</span>}
            {saveState === 'dirty' && <span className="text-amber-300">未保存</span>}
            {saveState === 'saved' && (
              <span className="text-[#7C8598]" title={lastSavedAt ?? ''}>
                {isLocalMode ? 'ブラウザ自動保存済' : 'JSON保存済'}
              </span>
            )}
            {saveState === 'error' && (
              <button
                type="button"
                onClick={onRetrySave}
                className="text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 cursor-pointer"
              >
                <AlertCircle className="w-3 h-3" />
                <span>保存失敗・再試行</span>
              </button>
            )}
          </div>

          <div className="h-3.5 w-px bg-[#252A36]" />

          <button
            type="button"
            onClick={onOpenBulkClear}
            disabled={rows.length === 0}
            title="条件を指定して過去のディレクション記載を一括クリア"
            className="h-7 px-2.5 rounded-md bg-[#1A1F2B] hover:bg-rose-500/15 hover:border-rose-500/40 hover:text-rose-200 disabled:opacity-40 disabled:cursor-not-allowed border border-[#2B3242] text-xs font-medium text-[#CBD5E1] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Eraser className="w-3.5 h-3.5 text-rose-400" />
            <span>一括クリア</span>
          </button>

          <button
            type="button"
            onClick={onExportCsv}
            title="UTF-8 BOM 形式の direction_sheet.csv を書き出し"
            className="h-7 px-2.5 rounded-md bg-[#1A1F2B] hover:bg-[#232938] border border-[#2B3242] text-xs font-medium text-[#E2E8F0] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
            <span>CSV書き出し</span>
          </button>

          <button
            type="button"
            onClick={onDownloadJson}
            title="direction_sheet.json をダウンロード"
            className="h-7 w-7 rounded-md bg-[#1A1F2B] hover:bg-[#232938] border border-[#2B3242] text-[#94A3B8] hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* F-09: Filter Segmented Controls + Tag Filter + Search */}
      <div className="px-4 py-2.5 border-b border-[#222733] bg-[#10131A] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Cue フィルタ"
            className="flex items-center bg-[#0B0D11] border border-[#242936] rounded-md p-0.5"
          >
            {(
              [
                ['all', `すべて`, counts.total],
                ['needs_fix', `要修正`, counts.needsFix],
                ['commented', `コメント`, counts.commented],
                ['unreviewed', `未確認`, counts.unreviewed],
              ] as const
            ).map(([mode, label, count]) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={filterMode === mode}
                onClick={() => onChangeFilterMode(mode)}
                className={`px-2 py-1 text-[11px] rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                  filterMode === mode
                    ? 'bg-[#222938] text-white font-medium'
                    : 'text-[#848E9F] hover:text-[#E2E8F0]'
                }`}
              >
                {label} <span className="font-mono text-[#6B7487] ml-0.5">{count}</span>
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#848E9F] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeExtraCsvColumns}
              onChange={onToggleExtraCsvColumns}
              className="rounded border-[#343C4F] bg-[#0B0D11] accent-blue-500 cursor-pointer"
            />
            <span>CSVにステータス/タグ列を含める</span>
          </label>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              placeholder="Beat ID・ナレーション・コメントを検索..."
              className="w-full h-7 pl-8 pr-7 rounded-md bg-[#0B0D11] border border-[#242936] focus:border-blue-500 outline-none text-xs text-[#E6EAF2] placeholder:text-[#5B6478]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onChangeSearchQuery('')}
                aria-label="検索をクリア"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="修正タグで絞り込み"
            value={selectedTagFilter}
            onChange={(e) => onChangeTagFilter(e.target.value)}
            className="h-7 px-2 rounded-md bg-[#0B0D11] border border-[#242936] focus:border-blue-500 outline-none text-xs text-[#CBD5E1] cursor-pointer"
          >
            <option value="">全タグ</option>
            {CORRECTION_TAGS.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Synchronized Cue List */}
      <div
        ref={listContainerRef}
        onWheel={() => {
          lastManualScrollAtRef.current = Date.now();
        }}
        className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#1D222D]"
      >
        {filteredItems.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center">
            <p className="text-sm text-[#CBD5E1] font-medium">
              {rows.length === 0
                ? 'ディレクションシートに行がありません'
                : '条件に一致する Cue が見つかりませんでした'}
            </p>
            <p className="text-xs text-[#6E778B] mt-1">
              {hasActiveFilters
                ? 'フィルタや検索キーワードを解除すると全件表示されます。'
                : '別のエピソードを選択するか、ローカルの JSON を読み込んでください。'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  onChangeFilterMode('all');
                  onChangeTagFilter('');
                  onChangeSearchQuery('');
                }}
                className="mt-3 h-8 px-3 rounded-md bg-[#1C2230] hover:bg-[#252D3F] border border-[#323A4D] text-xs text-[#E6EAF2] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>フィルタをリセット</span>
              </button>
            )}
          </div>
        ) : (
          filteredItems.map(({ row, originalIndex }) => {
            const isActive = originalIndex === activeRowIndex;
            const statusMeta = STATUS_META[row.status];
            const hasComment = row.direction_comment.trim().length > 0;
            const captureCount = row.captures?.length ?? 0;
            const annotationCount = row.annotations?.length ?? 0;

            return (
              <div
                key={row.id}
                ref={(el) => {
                  if (el) rowRefs.current.set(row.id, el);
                  else rowRefs.current.delete(row.id);
                }}
                onClick={() => onSelectRow(originalIndex)}
                className={`group px-4 py-3 cursor-pointer transition-colors duration-150 ${
                  isActive
                    ? 'bg-[#171F30] ring-1 ring-inset ring-blue-500/45'
                    : 'bg-transparent hover:bg-[#161A24]'
                }`}
              >
                {/* Row 1: Clean unboxed metadata (Time · Beat ID · Status) */}
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2 text-xs font-mono tabular-nums min-w-0">
                    {isActive && (
                      <Play className="w-3 h-3 text-blue-400 fill-blue-400 shrink-0" />
                    )}
                    <span className={isActive ? 'text-blue-300 font-semibold' : 'text-[#94A3B8]'}>
                      {row.time_label}
                    </span>
                    <span className="text-[#3E4657]">·</span>
                    <span className="text-[#CBD5E1] truncate">
                      {row.beat_id}
                      <span className="text-[#64748B]">#{row.cue_index}</span>
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {row.status !== 'ok' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onQuickMarkOk(row.id);
                        }}
                        title="この Cue を OK にする"
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 h-5 px-1.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[10px] inline-flex items-center gap-0.5 transition-opacity cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        <span>OK</span>
                      </button>
                    )}
                    <span className={`text-[11px] font-medium ${statusMeta.textClass}`}>
                      {statusMeta.label}
                    </span>
                  </div>
                </div>

                {/* Row 2: Narration prose */}
                <p className="text-[13px] leading-snug text-[#E6EAF2] line-clamp-2">
                  {row.narration}
                </p>

                {/* Row 3: Current direction (quiet secondary line) */}
                {row.current_direction && (
                  <p className="mt-1 text-[11px] font-mono text-[#7C8598] truncate">
                    {row.current_direction}
                  </p>
                )}

                {/* Row 4: Direction comment, tags, annotations & capture summary */}
                {(hasComment || row.tags.length > 0 || captureCount > 0 || annotationCount > 0) && (
                  <div className="mt-2 rounded bg-[#0D1017] border border-[#232937] px-2.5 py-1.5 space-y-1">
                    {(row.tags.length > 0 || captureCount > 0 || annotationCount > 0) && (
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-blue-300/90 truncate">
                          {row.tags.join(' / ')}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          {annotationCount > 0 && (
                            <span
                              title={`座標アノテーション ${annotationCount}件`}
                              className="inline-flex items-center gap-1 text-sky-300 font-mono tabular-nums"
                            >
                              <Crosshair className="w-3 h-3" />
                              <span>{annotationCount}</span>
                            </span>
                          )}
                          {captureCount > 0 && (
                            <span
                              title={`添付フレーム静止画 ${captureCount}枚`}
                              className="inline-flex items-center gap-1 text-[#8B94A6] font-mono tabular-nums"
                            >
                              <Camera className="w-3 h-3" />
                              <span>{captureCount}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                    {hasComment && (
                      <p className="text-xs leading-relaxed text-[#FDE68A]/95 whitespace-pre-wrap">
                        {row.direction_comment}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};

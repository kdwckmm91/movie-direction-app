import React, { useEffect, useMemo, useState } from 'react';
import { Eraser, X } from 'lucide-react';
import type { CueStatus, DirectionRow, FilterMode } from '../types/direction';
import { CORRECTION_TAGS, STATUS_META } from '../types/direction';

export type BulkStatusAction = 'keep' | 'unreviewed' | 'ok';

export interface BulkClearPayload {
  targetRowIds: string[];
  clearComment: boolean;
  clearTags: boolean;
  clearAnnotations: boolean;
  clearCaptures: boolean;
  statusAction: BulkStatusAction;
}

interface BulkClearModalProps {
  isOpen: boolean;
  rows: DirectionRow[];
  currentFilterMode: FilterMode;
  currentTagFilter: string;
  currentSearchQuery: string;
  onClose: () => void;
  onConfirmClear: (payload: BulkClearPayload) => void;
}

const ALL_STATUSES: CueStatus[] = ['resolved', 'ok', 'needs_fix', 'unreviewed'];

type PresetId = 'resolved_only' | 'resolved_and_ok' | 'all' | 'current_view' | 'custom';

function rowHasDirectionData(row: DirectionRow): boolean {
  return (
    row.direction_comment.trim().length > 0 ||
    row.tags.length > 0 ||
    (row.annotations?.length ?? 0) > 0 ||
    (row.captures?.length ?? 0) > 0
  );
}

export const BulkClearModal: React.FC<BulkClearModalProps> = ({
  isOpen,
  rows,
  currentFilterMode,
  currentTagFilter,
  currentSearchQuery,
  onClose,
  onConfirmClear,
}) => {
  const [preset, setPreset] = useState<PresetId>('resolved_only');
  const [selectedStatuses, setSelectedStatuses] = useState<CueStatus[]>(['resolved']);
  const [tagCondition, setTagCondition] = useState<string>('');
  const [keywordCondition, setKeywordCondition] = useState<string>('');
  const [onlyWithEntries, setOnlyWithEntries] = useState<boolean>(false);
  const [matchCurrentViewOnly, setMatchCurrentViewOnly] = useState<boolean>(false);

  const [clearComment, setClearComment] = useState<boolean>(true);
  const [clearTags, setClearTags] = useState<boolean>(true);
  const [clearAnnotations, setClearAnnotations] = useState<boolean>(true);
  const [clearCaptures, setClearCaptures] = useState<boolean>(true);
  const [statusAction, setStatusAction] = useState<BulkStatusAction>('keep');

  const hasCurrentViewFilter =
    currentFilterMode !== 'all' ||
    currentTagFilter.trim() !== '' ||
    currentSearchQuery.trim() !== '';

  // Initialize sensible default preset whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    const resolvedCount = rows.filter((r) => r.status === 'resolved').length;
    if (resolvedCount > 0) {
      setPreset('resolved_only');
      setSelectedStatuses(['resolved']);
    } else {
      setPreset('all');
      setSelectedStatuses([...ALL_STATUSES]);
    }
    setTagCondition('');
    setKeywordCondition('');
    setOnlyWithEntries(false);
    setMatchCurrentViewOnly(false);
    setClearComment(true);
    setClearTags(true);
    setClearAnnotations(true);
    setClearCaptures(true);
    setStatusAction('keep');
  }, [isOpen, rows]);

  const statusCounts = useMemo(() => {
    const map: Record<CueStatus, number> = {
      resolved: 0,
      ok: 0,
      needs_fix: 0,
      unreviewed: 0,
    };
    for (const r of rows) {
      map[r.status] = (map[r.status] ?? 0) + 1;
    }
    return map;
  }, [rows]);

  const currentViewRowIds = useMemo(() => {
    const q = currentSearchQuery.trim().toLowerCase();
    return new Set(
      rows
        .filter((row) => {
          if (currentFilterMode === 'needs_fix' && row.status !== 'needs_fix') return false;
          if (currentFilterMode === 'commented' && row.direction_comment.trim().length === 0)
            return false;
          if (currentFilterMode === 'unreviewed' && row.status !== 'unreviewed') return false;
          if (currentTagFilter && !row.tags.includes(currentTagFilter)) return false;
          if (q) {
            const hay = `${row.beat_id} ${row.time_label} ${row.narration} ${row.current_direction} ${row.direction_comment} ${row.tags.join(' ')}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .map((r) => r.id)
    );
  }, [rows, currentFilterMode, currentTagFilter, currentSearchQuery]);

  const matchedRows = useMemo(() => {
    const statusSet = new Set(selectedStatuses);
    const kw = keywordCondition.trim().toLowerCase();
    return rows.filter((row) => {
      if (matchCurrentViewOnly && !currentViewRowIds.has(row.id)) return false;
      if (!matchCurrentViewOnly && !statusSet.has(row.status)) return false;
      if (tagCondition && !row.tags.includes(tagCondition)) return false;
      if (onlyWithEntries && !rowHasDirectionData(row)) return false;
      if (kw) {
        const hay = `${row.beat_id} ${row.direction_comment} ${row.narration} ${row.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [
    rows,
    selectedStatuses,
    tagCondition,
    keywordCondition,
    onlyWithEntries,
    matchCurrentViewOnly,
    currentViewRowIds,
  ]);

  const hasAnyClearAction =
    clearComment || clearTags || clearAnnotations || clearCaptures || statusAction !== 'keep';

  const affectedWithChangesCount = useMemo(() => {
    return matchedRows.filter((row) => {
      if (clearComment && row.direction_comment.trim().length > 0) return true;
      if (clearTags && row.tags.length > 0) return true;
      if (clearAnnotations && (row.annotations?.length ?? 0) > 0) return true;
      if (clearCaptures && (row.captures?.length ?? 0) > 0) return true;
      if (statusAction !== 'keep' && row.status !== statusAction) return true;
      return false;
    }).length;
  }, [matchedRows, clearComment, clearTags, clearAnnotations, clearCaptures, statusAction]);

  if (!isOpen) return null;

  const applyPreset = (nextPreset: PresetId) => {
    setPreset(nextPreset);
    setMatchCurrentViewOnly(nextPreset === 'current_view');
    if (nextPreset === 'resolved_only') {
      setSelectedStatuses(['resolved']);
    } else if (nextPreset === 'resolved_and_ok') {
      setSelectedStatuses(['resolved', 'ok']);
    } else if (nextPreset === 'all') {
      setSelectedStatuses([...ALL_STATUSES]);
    } else if (nextPreset === 'current_view') {
      setSelectedStatuses([...ALL_STATUSES]);
    }
  };

  const toggleStatus = (status: CueStatus) => {
    setMatchCurrentViewOnly(false);
    setPreset('custom');
    setSelectedStatuses((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status]
    );
  };

  const handleConfirm = () => {
    if (matchedRows.length === 0 || !hasAnyClearAction) return;
    onConfirmClear({
      targetRowIds: matchedRows.map((r) => r.id),
      clearComment,
      clearTags,
      clearAnnotations,
      clearCaptures,
      statusAction,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[88vh] rounded-lg bg-[#13161C] border border-[#2A3140] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#222733] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-[#F1F5F9]">ディレクション記載の一括クリア</h2>
            <p className="text-xs text-[#7C8598] mt-0.5">
              条件を指定して過去のコメント・タグ・アノテーション等をまとめて消去できます（実行後に「元に戻す」可）
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="h-7 w-7 rounded text-[#8B94A6] hover:text-white hover:bg-[#1E2430] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 overflow-y-auto flex-1 min-h-0">
          {/* Step 1: Target Condition */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#CBD5E1]">1. 対象 Cue の条件</h3>
              <span className="text-[11px] font-mono tabular-nums text-[#8B94A6]">
                全 {rows.length} 件中
              </span>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['resolved_only', `修正済のみ (${statusCounts.resolved})`],
                  ['resolved_and_ok', `OK・修正済 (${statusCounts.resolved + statusCounts.ok})`],
                  ['all', `すべて (${rows.length})`],
                  ...(hasCurrentViewFilter
                    ? ([['current_view', `現在のフィルタ表示 (${currentViewRowIds.size})`]] as const)
                    : []),
                ] as Array<[PresetId, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => applyPreset(id)}
                  className={`h-7 px-2.5 rounded-md text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums border ${
                    preset === id
                      ? 'bg-blue-500/20 border-blue-500/60 text-blue-200 font-medium'
                      : 'bg-[#0D1016] border-[#252B38] text-[#94A3B8] hover:text-white hover:border-[#384155]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Status Checkboxes */}
            <div
              className={`grid grid-cols-2 sm:grid-cols-4 gap-2 pt-0.5 ${
                matchCurrentViewOnly ? 'opacity-45 pointer-events-none' : ''
              }`}
            >
              {ALL_STATUSES.map((st) => {
                const checked = selectedStatuses.includes(st);
                const meta = STATUS_META[st];
                return (
                  <label
                    key={st}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border text-xs cursor-pointer select-none transition-colors ${
                      checked
                        ? 'bg-[#181E2B] border-[#39445C] text-[#F1F5F9]'
                        : 'bg-[#0D1016] border-[#222733] text-[#7C8598] hover:border-[#323A4C]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleStatus(st)}
                        className="rounded border-[#343C4F] bg-[#0B0D11] accent-blue-500 cursor-pointer"
                      />
                      <span className={checked ? meta.textClass : 'text-[#7C8598]'}>
                        {meta.label}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#6B7487]">
                      {statusCounts[st]}
                    </span>
                  </label>
                );
              })}
            </div>

            {/* Additional Narrowing Filters (Tag + Keyword + Only-with-entries) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#8B94A6] mb-1">修正タグで絞り込み（任意）</label>
                <select
                  value={tagCondition}
                  onChange={(e) => setTagCondition(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-md bg-[#0B0D11] border border-[#252A36] focus:border-blue-500 outline-none text-xs text-[#E2E8F0] cursor-pointer"
                >
                  <option value="">すべてのタグ（指定なし）</option>
                  {CORRECTION_TAGS.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#8B94A6] mb-1">
                  キーワード一致で絞り込み（任意）
                </label>
                <input
                  type="text"
                  value={keywordCondition}
                  onChange={(e) => setKeywordCondition(e.target.value)}
                  placeholder="例: v1 / 済 / sec_02"
                  className="w-full h-8 px-2.5 rounded-md bg-[#0B0D11] border border-[#252A36] focus:border-blue-500 outline-none text-xs text-[#E6EAF2] placeholder:text-[#5B6478]"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyWithEntries}
                onChange={(e) => setOnlyWithEntries(e.target.checked)}
                className="rounded border-[#343C4F] bg-[#0B0D11] accent-blue-500 cursor-pointer"
              />
              <span>コメント・タグ・アノテーション等の記載がある Cue のみを対象にする</span>
            </label>
          </section>

          <div className="h-px bg-[#222733]" />

          {/* Step 2: Fields to Clear & Status Action */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-[#CBD5E1]">2. 消去する項目とステータス処理</h3>

            <div className="grid grid-cols-2 gap-2 text-xs">
              {(
                [
                  [clearComment, setClearComment, 'ディレクションコメント'],
                  [clearTags, setClearTags, '修正タグ'],
                  [clearAnnotations, setClearAnnotations, '座標・図形アノテーション'],
                  [clearCaptures, setClearCaptures, '添付フレーム静止画'],
                ] as const
              ).map(([checked, setter, label]) => (
                <label
                  key={label}
                  className={`flex items-center gap-2 px-3 py-2 rounded-md border cursor-pointer select-none transition-colors ${
                    checked
                      ? 'bg-[#181D29] border-[#333D52] text-[#E6EAF2]'
                      : 'bg-[#0D1016] border-[#222733] text-[#7C8598]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setter(e.target.checked)}
                    className="rounded border-[#343C4F] bg-[#0B0D11] accent-blue-500 cursor-pointer"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs text-[#8B94A6] mr-1">対象 Cue のステータス:</span>
              {(
                [
                  ['keep', 'そのまま維持'],
                  ['unreviewed', '「未確認」に戻す'],
                  ['ok', '「OK」にする'],
                ] as Array<[BulkStatusAction, string]>
              ).map(([action, label]) => (
                <button
                  key={action}
                  type="button"
                  onClick={() => setStatusAction(action)}
                  className={`h-7 px-2.5 rounded-md text-xs transition-colors cursor-pointer whitespace-nowrap border ${
                    statusAction === action
                      ? 'bg-[#222A3B] border-blue-500/60 text-white font-medium'
                      : 'bg-[#0D1016] border-[#242936] text-[#8B94A6] hover:text-[#E2E8F0]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>

          <div className="h-px bg-[#222733]" />

          {/* Step 3: Live Impact Preview */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#CBD5E1]">3. 消去対象のプレビュー</span>
              <span className="font-mono tabular-nums text-[#94A3B8]">
                条件一致 <strong className="text-[#F8FAFC]">{matchedRows.length}</strong> 件
                <span className="text-[#4B5563] mx-1.5">·</span>
                変更あり <strong className="text-rose-300">{affectedWithChangesCount}</strong> 件
              </span>
            </div>

            {matchedRows.length === 0 ? (
              <div className="rounded-md border border-[#222733] bg-[#0D1016] px-3 py-4 text-center text-xs text-[#6E778B]">
                現在の条件に一致する Cue はありません。
              </div>
            ) : (
              <div className="rounded-md border border-[#222733] bg-[#0B0D11] divide-y divide-[#1A1F2B] max-h-36 overflow-y-auto">
                {matchedRows.slice(0, 12).map((row) => (
                  <div
                    key={row.id}
                    className="px-3 py-1.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono tabular-nums text-[#7C8598] shrink-0">
                        {row.time_label}
                      </span>
                      <span className="font-mono text-[#CBD5E1] shrink-0">
                        {row.beat_id}#{row.cue_index}
                      </span>
                      <span className="text-[#8B94A6] truncate">
                        {row.direction_comment.trim() ||
                          (row.tags.length > 0 ? row.tags.join(' / ') : '（コメントなし）')}
                      </span>
                    </div>
                    <span
                      className={`text-[11px] shrink-0 ${STATUS_META[row.status]?.textClass ?? 'text-[#94A3B8]'}`}
                    >
                      {STATUS_META[row.status]?.label ?? row.status}
                    </span>
                  </div>
                ))}
                {matchedRows.length > 12 && (
                  <div className="px-3 py-1.5 text-[11px] text-[#7C8598] text-center font-mono tabular-nums">
                    ほか {matchedRows.length - 12} 件
                  </div>
                )}
              </div>
            )}

            {!hasAnyClearAction && (
              <p className="text-xs text-amber-300">
                消去する項目またはステータス変更を少なくとも1つ選択してください。
              </p>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#222733] bg-[#0F1218] flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-[#7C8598]">
            ※ ナレーション・時間・現状の演出列は消去されません
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-md text-xs text-[#94A3B8] hover:text-white hover:bg-[#1C2230] cursor-pointer whitespace-nowrap"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={affectedWithChangesCount === 0 || !hasAnyClearAction}
              className="h-8 px-4 rounded-md bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap tabular-nums"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>対象 {affectedWithChangesCount} 件を一括クリア</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

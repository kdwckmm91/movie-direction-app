import React, { useEffect, useMemo, useState } from 'react';
import type { StageItem, StageMotionTarget } from '@remotion-studio/types';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  resolveRemotionSource,
  runBeatLayoutAudit,
  type LayoutAuditReport,
  type RemotionSourceResolveResponse,
} from '../services/directionApi';

interface BlockInspectorPaneProps {
  channel: string;
  episodeId: string;
  beatId: string;
  isFreeStage: boolean;
  selectedItem: StageItem | null;
  selectedItemIndex: number | null;
  totalItemsCount: number;
  onUpdateItem: (beatId: string, itemIndex: number, updater: (prev: StageItem) => StageItem) => void;
  onDuplicateItem: (beatId: string, itemIndex: number) => void;
  onDeleteItem: (beatId: string, itemIndex: number) => void;
}

const COMMON_TEXT_FIELDS: Array<{ key: string; label: string; multiline?: boolean }> = [
  { key: 'title', label: 'タイトル (title)' },
  { key: 'subtitle', label: 'サブタイトル (subtitle)' },
  { key: 'label', label: 'ラベル (label)' },
  { key: 'text', label: '本文 (text)', multiline: true },
  { key: 'quote', label: '引用文 (quote)', multiline: true },
  { key: 'sub', label: '補足 (sub)' },
  { key: 'source', label: '出典 (source)' },
  { key: 'caption', label: 'キャプション (caption)' },
  { key: 'prefix', label: '接頭辞 (prefix)' },
  { key: 'unit', label: '単位 (unit)' },
];

const TONE_OPTIONS = ['accent', 'danger', 'amber', 'success', 'muted'] as const;

function parseNumOrFallback(raw: string, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : fallback;
}

export const BlockInspectorPane: React.FC<BlockInspectorPaneProps> = ({
  channel,
  episodeId,
  beatId,
  isFreeStage,
  selectedItem,
  selectedItemIndex,
  totalItemsCount,
  onUpdateItem,
  onDuplicateItem,
  onDeleteItem,
}) => {
  const [sourceInfo, setSourceInfo] = useState<RemotionSourceResolveResponse | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);

  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditReport, setAuditReport] = useState<LayoutAuditReport | null>(null);
  const [auditBeatId, setAuditBeatId] = useState<string>('');

  const [jsonText, setJsonText] = useState<string>('{}');
  const [jsonError, setJsonError] = useState<string | null>(null);

  const blockType = selectedItem?.type ?? '';

  // Resolve TSX source file & line whenever selected blockType changes
  useEffect(() => {
    if (!blockType) {
      setSourceInfo(null);
      return;
    }
    let cancelled = false;
    setSourceLoading(true);
    resolveRemotionSource(blockType)
      .then((res) => {
        if (!cancelled) setSourceInfo(res);
      })
      .catch(() => {
        if (!cancelled) setSourceInfo(null);
      })
      .finally(() => {
        if (!cancelled) setSourceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [blockType]);

  // Sync JSON editor text when selection or props change externally
  const propsJsonSnapshot = useMemo(
    () => JSON.stringify(selectedItem?.props ?? {}, null, 2),
    [selectedItem?.props]
  );
  useEffect(() => {
    setJsonText(propsJsonSnapshot);
    setJsonError(null);
  }, [propsJsonSnapshot, selectedItemIndex, beatId]);

  // Reset audit display when switching beats
  useEffect(() => {
    if (auditBeatId && auditBeatId !== beatId) {
      setAuditReport(null);
      setAuditError(null);
    }
  }, [beatId, auditBeatId]);

  const handleRunAudit = async () => {
    if (!channel || !episodeId || !beatId || auditLoading) return;
    setAuditLoading(true);
    setAuditError(null);
    setAuditBeatId(beatId);
    try {
      const res = await runBeatLayoutAudit(channel, episodeId, beatId);
      setAuditReport(res.report);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'DOM 監査の実行に失敗しました');
      setAuditReport(null);
    } finally {
      setAuditLoading(false);
    }
  };

  const handleApplyJson = () => {
    if (selectedItemIndex === null) return;
    try {
      const parsed = JSON.parse(jsonText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setJsonError('props は JSON オブジェクト（{ ... }）である必要があります');
        return;
      }
      setJsonError(null);
      onUpdateItem(beatId, selectedItemIndex, (prev) => ({
        ...prev,
        props: parsed as Record<string, unknown>,
      }));
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'JSON 構文エラー');
    }
  };

  const renderAuditSection = () => (
    <div className="rounded-lg bg-[#151923] border border-[#252C3B] p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[#CBD5E1] flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>ビート DOM レイアウト監査</span>
        </span>
        <button
          type="button"
          data-testid="inspector-run-audit-btn"
          disabled={!beatId || auditLoading}
          onClick={() => void handleRunAudit()}
          className="h-7 px-2.5 rounded bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-400/50 text-emerald-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
        >
          <RefreshCw className={`w-3 h-3 ${auditLoading ? 'animate-spin' : ''}`} />
          <span>{auditLoading ? '監査中...' : 'このビートを DOM 監査'}</span>
        </button>
      </div>

      {auditError && (
        <div
          data-testid="inspector-audit-error"
          className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded px-2 py-1.5"
        >
          {auditError}
        </div>
      )}

      {auditReport && (() => {
        const errCount = auditReport.summary?.error_count ?? auditReport.error_count ?? 0;
        const warnCount = auditReport.summary?.warn_count ?? auditReport.warn_count ?? 0;
        return (
        <div data-testid="inspector-audit-result" className="space-y-1.5">
          <div className="flex items-center gap-2 text-[11px] font-mono">
            {errCount === 0 ? (
              <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                ERROR 0
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-rose-300 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5" />
                ERROR {errCount}
              </span>
            )}
            <span className="text-amber-300">WARN {warnCount}</span>
            {typeof auditReport.elapsed_sec === 'number' && (
              <span className="text-[#64748B]">({auditReport.elapsed_sec.toFixed(1)}s)</span>
            )}
          </div>
          {auditReport.issues.length > 0 && (
            <ul className="max-h-32 overflow-y-auto space-y-1 text-[11px]">
              {auditReport.issues.map((iss, idx) => (
                <li
                  key={`${iss.code ?? iss.rule ?? 'issue'}_${idx}`}
                  className={`rounded px-2 py-1 border ${
                    iss.severity === 'ERROR'
                      ? 'bg-rose-500/10 border-rose-500/35 text-rose-200'
                      : 'bg-amber-500/10 border-amber-500/35 text-amber-200'
                  }`}
                >
                  <span className="font-mono font-semibold mr-1.5">[{iss.code ?? iss.rule ?? iss.severity}]</span>
                  <span>{iss.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        );
      })()}
    </div>
  );

  if (!selectedItem || selectedItemIndex === null) {
    return (
      <div
        data-testid="block-inspector-pane"
        className="flex-1 min-h-0 overflow-y-auto bg-[#11141B] p-3.5 space-y-3"
      >
        <div className="rounded-lg bg-[#161A23] border border-[#252C3B] p-4 text-center space-y-1.5">
          <p className="text-xs font-medium text-[#CBD5E1]">ブロックが選択されていません</p>
          <p className="text-[11px] text-[#8B94A6] leading-relaxed">
            {isFreeStage
              ? 'ツールバーの「編集 (V)」を ON にして、キャンバス上の要素をクリックすると座標・文言・JSON props を編集できます。'
              : '現在のビートは free_stage ではないため、要素選択は対象外です。'}
          </p>
        </div>
        {renderAuditSection()}
      </div>
    );
  }

  const itemProps = (selectedItem.props ?? {}) as Record<string, unknown>;
  const presentTextFields = COMMON_TEXT_FIELDS.filter((f) => typeof itemProps[f.key] === 'string');
  const hasNumericValue = typeof itemProps.value === 'number';
  const hasTone = typeof itemProps.tone === 'string' || 'tone' in itemProps;

  const moveToList: StageMotionTarget[] = selectedItem.move_to
    ? Array.isArray(selectedItem.move_to)
      ? selectedItem.move_to
      : [selectedItem.move_to]
    : [];

  const updateMoveTo = (mvIdx: number, field: keyof StageMotionTarget, rawVal: string) => {
    const nextList = moveToList.map((mv, i) => {
      if (i !== mvIdx) return mv;
      if (rawVal.trim() === '') {
        const copy = { ...mv };
        if (field !== 'at_cue') delete copy[field];
        return copy;
      }
      const n = Number(rawVal);
      if (!Number.isFinite(n)) return mv;
      return { ...mv, [field]: field === 'at_cue' ? Math.max(0, Math.round(n)) : Math.round(n * 10) / 10 };
    });
    onUpdateItem(beatId, selectedItemIndex, (prev) => ({
      ...prev,
      move_to: Array.isArray(prev.move_to) ? nextList : nextList[0],
    }));
  };

  return (
    <div
      data-testid="block-inspector-pane"
      className="flex-1 min-h-0 overflow-y-auto bg-[#11141B] p-3.5 space-y-3.5"
    >
      {/* Header: Block Identity + VS Code Jump + Duplicate/Delete */}
      <div className="rounded-lg bg-[#161A23] border border-[#252C3B] p-2.5 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-mono font-semibold text-sky-300 truncate">
              {selectedItem.id || `stage_${selectedItemIndex}`}
            </div>
            <div className="text-[11px] font-mono text-[#8B94A6] truncate">
              type: {selectedItem.type} · {beatId}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="inspector-duplicate-btn"
              onClick={() => onDuplicateItem(beatId, selectedItemIndex)}
              title="この要素を複製 (Cmd+D)"
              className="h-7 px-2 rounded bg-[#1D2330] hover:bg-[#273042] border border-[#2F3748] text-[#CBD5E1] text-[11px] inline-flex items-center gap-1 cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              <span>複製</span>
            </button>
            <button
              type="button"
              data-testid="inspector-delete-btn"
              onClick={() => onDeleteItem(beatId, selectedItemIndex)}
              title="この要素を削除 (Backspace)"
              className="h-7 px-2 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-200 text-[11px] inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>削除</span>
            </button>
          </div>
        </div>

        {/* VS Code jump link + LEAF/COMMON cacheScope badge */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-[#222733]">
          <div className="flex items-center gap-1.5 min-w-0">
            {sourceInfo && (
              <span
                data-testid="inspector-cache-scope-badge"
                title={sourceInfo.cacheNote}
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold shrink-0 ${
                  sourceInfo.cacheScope === 'leaf'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                }`}
              >
                {sourceInfo.cacheScope === 'leaf' ? 'LEAF' : 'COMMON'}
              </span>
            )}
            <span className="text-[10px] font-mono text-[#94A3B8] truncate">
              {sourceLoading
                ? 'ソース解決中...'
                : sourceInfo
                  ? `${sourceInfo.relativePath}:${sourceInfo.line}`
                  : 'ソース未解決'}
            </span>
          </div>
          {sourceInfo && (
            <a
              data-testid="inspector-vscode-link"
              href={sourceInfo.vscodeUrl}
              title={sourceInfo.cacheNote}
              className="h-6 px-2 rounded bg-blue-600/20 hover:bg-blue-600/35 border border-blue-400/50 text-blue-200 text-[10px] font-medium inline-flex items-center gap-1 shrink-0"
            >
              <Code2 className="w-3 h-3" />
              <span>VS Code で開く</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          )}
        </div>
      </div>

      {/* DOM Audit Section */}
      {renderAuditSection()}

      {/* Section 1: Geometry & Layer */}
      <div className="rounded-lg bg-[#151923] border border-[#252C3B] p-2.5 space-y-2.5">
        <h4 className="text-[11px] font-semibold text-[#CBD5E1]">配置・レイヤー</h4>
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] font-mono text-[#8B94A6]">X (%)</span>
            <input
              type="number"
              step="0.5"
              data-testid="inspector-input-x"
              value={selectedItem.x}
              onChange={(e) =>
                onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                  ...prev,
                  x: parseNumOrFallback(e.target.value, prev.x),
                }))
              }
              className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs font-mono text-[#E6EAF2]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] font-mono text-[#8B94A6]">Y (%)</span>
            <input
              type="number"
              step="0.5"
              data-testid="inspector-input-y"
              value={selectedItem.y}
              onChange={(e) =>
                onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                  ...prev,
                  y: parseNumOrFallback(e.target.value, prev.y),
                }))
              }
              className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs font-mono text-[#E6EAF2]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] font-mono text-[#8B94A6]">幅 W (%)</span>
            <input
              type="number"
              step="0.5"
              min="8"
              max="100"
              data-testid="inspector-input-w"
              value={selectedItem.w}
              onChange={(e) =>
                onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                  ...prev,
                  w: Math.max(8, parseNumOrFallback(e.target.value, prev.w)),
                }))
              }
              className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs font-mono text-[#E6EAF2]"
            />
          </label>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono text-[#8B94A6]">高さ H (%)</span>
              <label className="inline-flex items-center gap-1 text-[10px] text-[#94A3B8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedItem.h === undefined}
                  onChange={(e) =>
                    onUpdateItem(beatId, selectedItemIndex, (prev) => {
                      const next = { ...prev };
                      if (e.target.checked) delete next.h;
                      else next.h = 40;
                      return next;
                    })
                  }
                />
                <span>自動</span>
              </label>
            </div>
            <input
              type="number"
              step="0.5"
              min="6"
              max="100"
              disabled={selectedItem.h === undefined}
              value={selectedItem.h ?? ''}
              placeholder="auto"
              onChange={(e) =>
                onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                  ...prev,
                  h: Math.max(6, parseNumOrFallback(e.target.value, prev.h ?? 40)),
                }))
              }
              className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs font-mono text-[#E6EAF2] disabled:opacity-40"
            />
          </div>
        </div>

        {/* Z-index & Anchor */}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <span className="text-[10px] font-mono text-[#8B94A6]">重なり順 (z)</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                value={selectedItem.z ?? selectedItemIndex + 1}
                onChange={(e) =>
                  onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                    ...prev,
                    z: Math.round(parseNumOrFallback(e.target.value, prev.z ?? selectedItemIndex + 1)),
                  }))
                }
                className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs font-mono text-[#E6EAF2]"
              />
              <button
                type="button"
                title="前面へ (+1)"
                onClick={() =>
                  onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                    ...prev,
                    z: (prev.z ?? selectedItemIndex + 1) + 1,
                  }))
                }
                className="h-7 w-7 rounded bg-[#1D2330] hover:bg-[#283142] border border-[#2B3344] flex items-center justify-center text-[#CBD5E1] cursor-pointer shrink-0"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="背面へ (-1)"
                onClick={() =>
                  onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                    ...prev,
                    z: Math.max(0, (prev.z ?? selectedItemIndex + 1) - 1),
                  }))
                }
                className="h-7 w-7 rounded bg-[#1D2330] hover:bg-[#283142] border border-[#2B3344] flex items-center justify-center text-[#CBD5E1] cursor-pointer shrink-0"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <label className="space-y-1">
            <span className="text-[10px] font-mono text-[#8B94A6]">アンカー (anchor)</span>
            <select
              value={selectedItem.anchor ?? 'top_left'}
              onChange={(e) =>
                onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                  ...prev,
                  anchor: e.target.value === 'center' ? 'center' : 'top_left',
                }))
              }
              className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs font-mono text-[#E6EAF2]"
            >
              <option value="top_left">top_left (左上)</option>
              <option value="center">center (中央)</option>
            </select>
          </label>
        </div>

        {/* enter_cue / exit_cue & toggles */}
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] font-mono text-[#8B94A6]">enter_cue</span>
            <input
              type="number"
              min="0"
              value={selectedItem.enter_cue ?? ''}
              placeholder="0"
              onChange={(e) =>
                onUpdateItem(beatId, selectedItemIndex, (prev) => {
                  const next = { ...prev };
                  if (e.target.value.trim() === '') delete next.enter_cue;
                  else next.enter_cue = Math.max(0, Math.round(Number(e.target.value) || 0));
                  return next;
                })
              }
              className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs font-mono text-[#E6EAF2]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] font-mono text-[#8B94A6]">exit_cue</span>
            <input
              type="number"
              min="0"
              value={selectedItem.exit_cue ?? ''}
              placeholder="なし"
              onChange={(e) =>
                onUpdateItem(beatId, selectedItemIndex, (prev) => {
                  const next = { ...prev };
                  if (e.target.value.trim() === '') delete next.exit_cue;
                  else next.exit_cue = Math.max(0, Math.round(Number(e.target.value) || 0));
                  return next;
                })
              }
              className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs font-mono text-[#E6EAF2]"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#CBD5E1] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(selectedItem.frameless)}
              onChange={(e) =>
                onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                  ...prev,
                  frameless: e.target.checked,
                }))
              }
            />
            <span>frameless（枠なし）</span>
          </label>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#CBD5E1] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(selectedItem.allow_avatar_overlap)}
              onChange={(e) =>
                onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                  ...prev,
                  allow_avatar_overlap: e.target.checked,
                }))
              }
            />
            <span>アバター被り許容</span>
          </label>
        </div>

        {/* move_to numeric editor when present */}
        {moveToList.length > 0 && (
          <div className="pt-2 border-t border-[#222733] space-y-2">
            <div className="text-[11px] font-semibold text-amber-300">
              move_to キーフレーム ({moveToList.length})
            </div>
            {moveToList.map((mv, idx) => (
              <div
                key={idx}
                className="grid grid-cols-5 gap-1.5 rounded bg-[#0E1118] border border-amber-500/25 p-2"
              >
                {(['at_cue', 'x', 'y', 'w', 'h'] as const).map((fld) => (
                  <label key={fld} className="space-y-0.5">
                    <span className="text-[9px] font-mono text-[#8B94A6]">{fld}</span>
                    <input
                      type="number"
                      step={fld === 'at_cue' ? '1' : '0.5'}
                      value={mv[fld] ?? ''}
                      onChange={(e) => updateMoveTo(idx, fld, e.target.value)}
                      className="w-full h-6 px-1.5 rounded bg-[#151923] border border-[#2B3344] text-[11px] font-mono text-[#E6EAF2]"
                    />
                  </label>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 2: Quick Content Props */}
      {(presentTextFields.length > 0 || hasNumericValue || hasTone) && (
        <div className="rounded-lg bg-[#151923] border border-[#252C3B] p-2.5 space-y-2">
          <h4 className="text-[11px] font-semibold text-[#CBD5E1]">コンテンツ簡易編集</h4>
          {presentTextFields.map((field) => (
            <label key={field.key} className="block space-y-1">
              <span className="text-[10px] font-mono text-[#8B94A6]">{field.label}</span>
              {field.multiline ? (
                <textarea
                  rows={2}
                  data-testid={`inspector-prop-${field.key}`}
                  value={String(itemProps[field.key] ?? '')}
                  onChange={(e) =>
                    onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                      ...prev,
                      props: { ...(prev.props ?? {}), [field.key]: e.target.value },
                    }))
                  }
                  className="w-full px-2 py-1.5 rounded bg-[#0E1118] border border-[#2B3344] text-xs text-[#E6EAF2] resize-y"
                />
              ) : (
                <input
                  type="text"
                  data-testid={`inspector-prop-${field.key}`}
                  value={String(itemProps[field.key] ?? '')}
                  onChange={(e) =>
                    onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                      ...prev,
                      props: { ...(prev.props ?? {}), [field.key]: e.target.value },
                    }))
                  }
                  className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs text-[#E6EAF2]"
                />
              )}
            </label>
          ))}

          {hasNumericValue && (
            <label className="block space-y-1">
              <span className="text-[10px] font-mono text-[#8B94A6]">数値 (value)</span>
              <input
                type="number"
                data-testid="inspector-prop-value"
                value={Number(itemProps.value ?? 0)}
                onChange={(e) =>
                  onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                    ...prev,
                    props: { ...(prev.props ?? {}), value: Number(e.target.value) || 0 },
                  }))
                }
                className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs font-mono text-[#E6EAF2]"
              />
            </label>
          )}

          {hasTone && (
            <label className="block space-y-1">
              <span className="text-[10px] font-mono text-[#8B94A6]">トーン (tone)</span>
              <select
                value={String(itemProps.tone ?? 'accent')}
                onChange={(e) =>
                  onUpdateItem(beatId, selectedItemIndex, (prev) => ({
                    ...prev,
                    props: { ...(prev.props ?? {}), tone: e.target.value },
                  }))
                }
                className="w-full h-7 px-2 rounded bg-[#0E1118] border border-[#2B3344] text-xs font-mono text-[#E6EAF2]"
              >
                {TONE_OPTIONS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {/* Section 3: Full Props JSON Editor */}
      <div className="rounded-lg bg-[#151923] border border-[#252C3B] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[11px] font-semibold text-[#CBD5E1]">詳細 Props (JSON)</h4>
          <button
            type="button"
            data-testid="inspector-apply-json-btn"
            onClick={handleApplyJson}
            className="h-6 px-2.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-medium cursor-pointer"
          >
            JSON を適用
          </button>
        </div>
        <textarea
          rows={8}
          spellCheck={false}
          data-testid="inspector-json-textarea"
          value={jsonText}
          onChange={(e) => {
            setJsonText(e.target.value);
            try {
              const p = JSON.parse(e.target.value);
              if (!p || typeof p !== 'object' || Array.isArray(p)) {
                setJsonError('JSON オブジェクト形式で入力してください');
              } else {
                setJsonError(null);
              }
            } catch (err) {
              setJsonError(err instanceof Error ? err.message : 'JSON 構文エラー');
            }
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              handleApplyJson();
            }
          }}
          className="w-full p-2 rounded bg-[#0B0E14] border border-[#2B3344] text-[11px] font-mono text-[#E2E8F0] leading-relaxed resize-y"
        />
        {jsonError && (
          <p data-testid="inspector-json-error" className="text-[11px] text-rose-300 font-mono">
            {jsonError}
          </p>
        )}
        <p className="text-[10px] text-[#64748B]">
          要素 {selectedItemIndex + 1} / {totalItemsCount} · Cmd+Enter で適用
        </p>
      </div>
    </div>
  );
};

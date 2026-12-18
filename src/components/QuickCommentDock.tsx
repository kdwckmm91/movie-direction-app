import React from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  Download,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CueStatus,
  DirectionAnnotation,
  DirectionRow,
  FrameCapture,
  SrtEntry,
} from '../types/direction';
import { CORRECTION_TAGS, STATUS_META, SYMPTOM_TAG_GROUPS } from '../types/direction';
import {
  findOverlappingSrts,
  formatAnnotationToken,
  formatSrtTimecode,
  formatTimecode,
  normalizeAngleDeg,
  roundCoord,
} from '../utils/directionUtils';

interface QuickCommentDockProps {
  row: DirectionRow | null;
  rowIndex: number;
  totalRows: number;
  commentInputRef: React.RefObject<HTMLTextAreaElement | null>;
  showSrtComparison: boolean;
  srtEntries: SrtEntry[];
  onUpdateRow: (rowId: string, patch: Partial<DirectionRow>) => void;
  onMarkOkAndNext: () => void;
  onJumpStep: (delta: number) => void;
  onCaptureFrame: () => void;
  onRemoveCapture: (rowId: string, captureId: string) => void;
  onCopyCapture: (capture: FrameCapture) => void;
  onDownloadCapture: (capture: FrameCapture) => void;
  onPreviewCapture: (capture: FrameCapture) => void;
  onCommitComment: (resumePlay: boolean) => void;
  onCommentCursorChange: (start: number | null, end: number | null) => void;
  selectedAnnotationId: string | null;
  onSelectAnnotation: (annotationId: string | null) => void;
  onUpdateAnnotation: (updated: DirectionAnnotation) => void;
  onSyncAnnotationToComment: (ann: DirectionAnnotation) => void;
  onSeekToAnnotationTime: (timeSec: number) => void;
  onCopyAnnotationToken: (ann: DirectionAnnotation) => void;
  onDeleteAnnotation: (annotationId: string) => void;
}

const STATUS_OPTIONS: CueStatus[] = ['unreviewed', 'ok', 'needs_fix', 'resolved'];

export const QuickCommentDock: React.FC<QuickCommentDockProps> = ({
  row,
  rowIndex,
  totalRows,
  commentInputRef,
  showSrtComparison,
  srtEntries,
  onUpdateRow,
  onMarkOkAndNext,
  onJumpStep,
  onCaptureFrame,
  onRemoveCapture,
  onCopyCapture,
  onDownloadCapture,
  onPreviewCapture,
  onCommitComment,
  onCommentCursorChange,
  selectedAnnotationId,
  onSelectAnnotation,
  onUpdateAnnotation,
  onSyncAnnotationToComment,
  onSeekToAnnotationTime,
  onCopyAnnotationToken,
  onDeleteAnnotation,
}) => {
  if (!row) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-[#0F1218] text-sm text-[#64748B]">
        右側のディレクションシートから Cue を選択すると、ここで修正指示を編集できます。
      </div>
    );
  }

  const overlappingSrts = showSrtComparison
    ? findOverlappingSrts(srtEntries, row.start_sec, row.end_sec)
    : [];

  const toggleTag = (tag: string) => {
    const exists = row.tags.includes(tag);
    const nextTags = exists ? row.tags.filter((t) => t !== tag) : [...row.tags, tag];
    const patch: Partial<DirectionRow> = { tags: nextTags };
    if (!exists && row.status !== 'needs_fix') {
      patch.status = 'needs_fix';
    }
    onUpdateRow(row.id, patch);
  };

  const handleCommentChange = (value: string) => {
    const patch: Partial<DirectionRow> = { direction_comment: value };
    // Automatically switch status to needs_fix whenever direction comment is newly written or edited
    if (value !== row.direction_comment && value.trim().length > 0 && row.status !== 'needs_fix') {
      patch.status = 'needs_fix';
    }
    onUpdateRow(row.id, patch);
  };

  return (
    <section className="flex-1 min-h-0 flex flex-col bg-[#0F1218] overflow-y-auto">
      {/* Cue Context Header */}
      <div className="px-4 py-2.5 border-b border-[#1E232E] flex flex-wrap items-center justify-between gap-2 bg-[#13161C]">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onJumpStep(-1)}
              disabled={rowIndex <= 0}
              title="前の Cue (↑)"
              className="h-6 w-6 rounded border border-[#252A36] bg-[#181C25] text-[#CBD5E1] hover:text-white hover:border-[#3A4357] disabled:opacity-35 flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onJumpStep(1)}
              disabled={rowIndex >= totalRows - 1}
              title="次の Cue (↓)"
              className="h-6 w-6 rounded border border-[#252A36] bg-[#181C25] text-[#CBD5E1] hover:text-white hover:border-[#3A4357] disabled:opacity-35 flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono tabular-nums truncate">
            <span className="text-[#E6EAF2] font-semibold">{row.beat_id}</span>
            <span className="text-[#4B5563]">·</span>
            <span className="text-[#94A3B8]">Cue #{row.cue_index}</span>
            <span className="text-[#4B5563]">·</span>
            <span className="text-blue-300">{row.time_label}</span>
            <span className="text-[#4B5563]">·</span>
            <span className="text-[#64748B]">
              {rowIndex + 1}/{totalRows}
            </span>
          </div>
        </div>

        {/* Status Segmented Selector + Quick OK & Next */}
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Cue ステータス"
            className="flex items-center bg-[#0B0D11] border border-[#252A36] rounded-md p-0.5"
          >
            {STATUS_OPTIONS.map((st) => {
              const meta = STATUS_META[st];
              const active = row.status === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => onUpdateRow(row.id, { status: st })}
                  className={`px-2 py-0.5 text-[11px] rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? `${meta.bgClass} ${meta.textClass} font-medium`
                      : 'text-[#7C8598] hover:text-[#CBD5E1]'
                  }`}
                >
                  {meta.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onMarkOkAndNext}
            title="現在CueをOKにして次へ進む (O)"
            className="h-7 px-2.5 rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Check className="w-3.5 h-3.5" />
            <span>OKで次へ</span>
          </button>
        </div>
      </div>

      {/* Main Dock Body */}
      <div className="p-4 flex flex-col gap-3">
        {/* Narration & Current Direction Reference */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
          <div className="md:col-span-7">
            <div className="text-[11px] text-[#7C8598] mb-1">ナレーション内容</div>
            <p className="text-[13px] leading-relaxed text-[#E6EAF2]">{row.narration || '（ナレーションなし）'}</p>
          </div>
          <div className="md:col-span-5">
            <div className="text-[11px] text-[#7C8598] mb-1">現状の演出・動きの狙い</div>
            <p className="text-xs leading-relaxed text-[#A3AEBF] font-mono">
              {row.current_direction || '（記載なし）'}
            </p>
          </div>
        </div>

        {/* F-10: SRT Diff Comparison Box */}
        {showSrtComparison && (
          <div className="rounded-md bg-[#121722] border border-blue-500/30 px-3 py-2">
            <div className="flex items-center justify-between text-[11px] text-blue-300 mb-1">
              <span className="font-medium">subtitles.srt 照合（該当時間帯）</span>
              <span className="font-mono tabular-nums text-[#8B94A6]">
                {overlappingSrts.length}件ヒット
              </span>
            </div>
            {overlappingSrts.length === 0 ? (
              <p className="text-xs text-[#7C8598]">
                この Cue の時間帯に一致する SRT 字幕が見つかりません（subtitles.srt 未読込または無字幕区間）。
              </p>
            ) : (
              <div className="space-y-1.5">
                {overlappingSrts.map((s) => (
                  <div
                    key={s.index}
                    className="flex items-baseline gap-2.5 text-xs border-t border-[#1E2738] first:border-t-0 pt-1.5 first:pt-0"
                  >
                    <span className="font-mono tabular-nums text-[11px] text-blue-300 shrink-0">
                      #{s.index} {formatSrtTimecode(s.start_sec)} – {formatSrtTimecode(s.end_sec)}
                    </span>
                    <span className="text-[#E2E8F0] whitespace-pre-line">{s.text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Correction Tags Toggle Rows (2-Tier: Layer 6 + Specific Symptoms 11) */}
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#7C8598] mr-1 shrink-0">修正先</span>
            {CORRECTION_TAGS.map((tag) => {
              const active = row.tags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTag(tag)}
                  className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                    active
                      ? 'bg-blue-500/18 border-blue-400/55 text-blue-200 font-medium'
                      : 'bg-[#151922] border-[#252A36] text-[#94A3B8] hover:text-[#E6EAF2] hover:border-[#343C4F]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#7C8598] mr-1 shrink-0">具体症状</span>
            {SYMPTOM_TAG_GROUPS.map((group) => (
              <React.Fragment key={group.id}>
                {group.tags.map((tag) => {
                  const active = row.tags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      title={`${group.label}：${tag}`}
                      onClick={() => toggleTag(tag)}
                      className={`px-2 py-0.5 rounded text-[11px] transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                        active
                          ? 'bg-amber-500/18 border-amber-400/55 text-amber-200 font-medium'
                          : 'bg-[#121620] border-[#232938] text-[#8B94A6] hover:text-[#E6EAF2] hover:border-[#343C4F]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </React.Fragment>
            ))}
          </div>
        </div>

        {/* Stop & Comment Textarea */}
        <div className="flex flex-col gap-1.5">
          <textarea
            ref={commentInputRef}
            rows={3}
            value={row.direction_comment}
            onChange={(e) => {
              handleCommentChange(e.target.value);
              onCommentCursorChange(e.target.selectionStart, e.target.selectionEnd);
            }}
            onSelect={(e) =>
              onCommentCursorChange(e.currentTarget.selectionStart, e.currentTarget.selectionEnd)
            }
            onClick={(e) =>
              onCommentCursorChange(e.currentTarget.selectionStart, e.currentTarget.selectionEnd)
            }
            onKeyUp={(e) =>
              onCommentCursorChange(e.currentTarget.selectionStart, e.currentTarget.selectionEnd)
            }
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                onCommitComment(e.shiftKey);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            placeholder="修正指示を入力…（例：図版を上に24pxシフト、Pキーでプレビュー座標を自動挿入）"
            className="w-full rounded-md bg-[#131720] border border-[#2A3140] focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 outline-none px-3 py-2 text-[13px] leading-relaxed text-[#F1F5F9] placeholder:text-[#5B6478] resize-none transition-colors"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E778B]">
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span>C: 停止して入力</span>
              <span>P: 座標取得</span>
              <span>Cmd/Ctrl+Enter: 確定</span>
              <span>Esc: 解除</span>
            </div>
            <button
              type="button"
              onClick={onCaptureFrame}
              className="text-xs text-[#94A3B8] hover:text-blue-300 flex items-center gap-1 cursor-pointer transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>現在フレームを静止画添付</span>
            </button>
          </div>
        </div>

        {/* Structured Coordinate & Shape Annotations Strip + Numeric Inspector */}
        {row.annotations && row.annotations.length > 0 && (() => {
          const selectedAnn =
            row.annotations.find((a) => a.id === selectedAnnotationId) ?? null;

          const parseNum = (raw: string): number | null => {
            if (raw.trim() === '' || raw === '-') return null;
            const n = Number(raw);
            return Number.isFinite(n) ? n : null;
          };

          const updateSelectedRect = (
            patch: Partial<{ cx: number; cy: number; width: number; height: number; angle_deg: number }>
          ) => {
            if (!selectedAnn || selectedAnn.type !== 'rect' || !selectedAnn.center) return;
            const maxW = selectedAnn.base_resolution.width * 2;
            const maxH = selectedAnn.base_resolution.height * 2;
            onUpdateAnnotation({
              ...selectedAnn,
              center: {
                x: patch.cx !== undefined ? roundCoord(patch.cx) : selectedAnn.center.x,
                y: patch.cy !== undefined ? roundCoord(patch.cy) : selectedAnn.center.y,
              },
              width:
                patch.width !== undefined
                  ? roundCoord(Math.min(maxW, Math.max(1, patch.width)))
                  : selectedAnn.width,
              height:
                patch.height !== undefined
                  ? roundCoord(Math.min(maxH, Math.max(1, patch.height)))
                  : selectedAnn.height,
              angle_deg:
                patch.angle_deg !== undefined
                  ? normalizeAngleDeg(patch.angle_deg)
                  : selectedAnn.angle_deg ?? 0,
            });
          };

          const updateSelectedCircle = (
            patch: Partial<{ cx: number; cy: number; radius: number }>
          ) => {
            if (!selectedAnn || selectedAnn.type !== 'circle' || !selectedAnn.center) return;
            const maxR = Math.max(
              selectedAnn.base_resolution.width,
              selectedAnn.base_resolution.height
            );
            onUpdateAnnotation({
              ...selectedAnn,
              center: {
                x: patch.cx !== undefined ? roundCoord(patch.cx) : selectedAnn.center.x,
                y: patch.cy !== undefined ? roundCoord(patch.cy) : selectedAnn.center.y,
              },
              radius:
                patch.radius !== undefined
                  ? roundCoord(Math.min(maxR, Math.max(1, patch.radius)))
                  : selectedAnn.radius,
            });
          };

          return (
            <div className="pt-2 border-t border-[#1E232E]">
              <div className="flex items-center justify-between text-[11px] text-[#7C8598] mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-sky-300 font-medium">
                  <Crosshair className="w-3 h-3" />
                  <span>座標・図形アノテーション（{row.annotations.length}件）</span>
                </span>
                <span className="font-mono tabular-nums text-[#64748B]">
                  基準 {row.annotations[0].base_resolution.width}×{row.annotations[0].base_resolution.height}
                </span>
              </div>

              <div className="divide-y divide-[#1C212C] rounded-md border border-[#232937] bg-[#0C0F15]">
                {row.annotations.map((ann, idx) => {
                  const token = formatAnnotationToken(ann);
                  const isSelected = selectedAnn?.id === ann.id;
                  const tokenInComment =
                    Boolean(ann.inserted_text && row.direction_comment.includes(ann.inserted_text)) ||
                    (Boolean(token) && row.direction_comment.includes(token));

                  return (
                    <div
                      key={ann.id}
                      onClick={() => onSelectAnnotation(isSelected ? null : ann.id)}
                      className={`px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-amber-500/10 text-[#F8FAFC]'
                          : 'hover:bg-[#131823]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 font-mono tabular-nums">
                        <span
                          className={`shrink-0 ${
                            isSelected ? 'text-amber-300 font-semibold' : 'text-sky-300'
                          }`}
                        >
                          #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSeekToAnnotationTime(ann.time_sec);
                          }}
                          title="このアノテーションを取得したタイムスタンプへシーク"
                          className="text-[#94A3B8] hover:text-blue-300 underline-offset-2 hover:underline cursor-pointer shrink-0"
                        >
                          {formatTimecode(ann.time_sec, true)}
                        </button>
                        <span className="text-[#3C4456]">·</span>
                        <span className="text-[#E6EAF2] truncate">{token}</span>
                      </div>
                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => onSyncAnnotationToComment(ann)}
                          title={
                            tokenInComment
                              ? 'コメント内の数値を最新値へ再同期'
                              : 'この図形・座標テキストをコメント欄へ挿入'
                          }
                          className={`px-1.5 py-0.5 rounded text-[10px] inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                            tokenInComment
                              ? 'text-[#8B94A6] hover:text-sky-300 hover:bg-[#1B2130]'
                              : 'text-amber-300 bg-amber-500/12 hover:bg-amber-500/20'
                          }`}
                        >
                          <RefreshCw className="w-2.5 h-2.5" />
                          <span>{tokenInComment ? '再同期' : 'コメント挿入'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCopyAnnotationToken(ann)}
                          title="座標・図形テキストをコピー"
                          className="p-1 rounded text-[#8B94A6] hover:text-white hover:bg-[#1B2130] cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteAnnotation(ann.id)}
                          title="このマーカーを削除"
                          className="p-1 rounded text-[#8B94A6] hover:text-rose-400 hover:bg-[#1B2130] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Numeric Inspector for Selected Annotation */}
              {selectedAnn && (
                <div className="mt-2 rounded-md border border-amber-500/35 bg-[#121620] px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2 text-[11px] font-mono">
                      <span className="text-amber-300 font-medium">
                        数値微調整 · {selectedAnn.id}
                      </span>
                      <span className="text-[#4B5563]">·</span>
                      <span className="text-[#94A3B8]">
                        {selectedAnn.type === 'rect'
                          ? '長方形 (中心基準)'
                          : selectedAnn.type === 'circle'
                            ? '円 (中心基準)'
                            : selectedAnn.type === 'arrow'
                              ? '矢印'
                              : selectedAnn.type === 'point'
                                ? '単点'
                                : '範囲'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {selectedAnn.type === 'rect' && (
                        <button
                          type="button"
                          onClick={() => updateSelectedRect({ angle_deg: 0 })}
                          title="角度を 0.0° にリセット"
                          className="h-6 px-2 rounded bg-[#181D29] border border-[#283042] hover:border-[#3D475E] text-[11px] text-[#CBD5E1] hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>0°に戻す</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onSyncAnnotationToComment(selectedAnn)}
                        className="h-6 px-2 rounded bg-sky-500/18 border border-sky-400/45 hover:bg-sky-500/28 text-[11px] text-sky-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>コメントへ反映</span>
                      </button>
                    </div>
                  </div>

                  {selectedAnn.type === 'rect' &&
                    selectedAnn.center &&
                    typeof selectedAnn.width === 'number' &&
                    typeof selectedAnn.height === 'number' && (
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-[10px] text-[#8B94A6]">中心 X (px)</span>
                          <input
                            type="number"
                            step={1}
                            value={selectedAnn.center.x}
                            onChange={(e) => {
                              const v = parseNum(e.target.value);
                              if (v !== null) updateSelectedRect({ cx: v });
                            }}
                            className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[10px] text-[#8B94A6]">中心 Y (px)</span>
                          <input
                            type="number"
                            step={1}
                            value={selectedAnn.center.y}
                            onChange={(e) => {
                              const v = parseNum(e.target.value);
                              if (v !== null) updateSelectedRect({ cy: v });
                            }}
                            className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[10px] text-[#8B94A6]">幅 W (px)</span>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={selectedAnn.width}
                            onChange={(e) => {
                              const v = parseNum(e.target.value);
                              if (v !== null) updateSelectedRect({ width: v });
                            }}
                            className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[10px] text-[#8B94A6]">高さ H (px)</span>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={selectedAnn.height}
                            onChange={(e) => {
                              const v = parseNum(e.target.value);
                              if (v !== null) updateSelectedRect({ height: v });
                            }}
                            className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[10px] text-[#8B94A6]">角度 (°)</span>
                          <input
                            type="number"
                            min={-180}
                            max={180}
                            step={0.5}
                            value={selectedAnn.angle_deg ?? 0}
                            onChange={(e) => {
                              const v = parseNum(e.target.value);
                              if (v !== null) updateSelectedRect({ angle_deg: v });
                            }}
                            className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                          />
                        </label>
                      </div>
                    )}

                  {selectedAnn.type === 'circle' &&
                    selectedAnn.center &&
                    typeof selectedAnn.radius === 'number' && (
                      <div className="grid grid-cols-3 gap-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-[10px] text-[#8B94A6]">中心 X (px)</span>
                          <input
                            type="number"
                            step={1}
                            value={selectedAnn.center.x}
                            onChange={(e) => {
                              const v = parseNum(e.target.value);
                              if (v !== null) updateSelectedCircle({ cx: v });
                            }}
                            className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[10px] text-[#8B94A6]">中心 Y (px)</span>
                          <input
                            type="number"
                            step={1}
                            value={selectedAnn.center.y}
                            onChange={(e) => {
                              const v = parseNum(e.target.value);
                              if (v !== null) updateSelectedCircle({ cy: v });
                            }}
                            className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[10px] text-[#8B94A6]">半径 R (px)</span>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={selectedAnn.radius}
                            onChange={(e) => {
                              const v = parseNum(e.target.value);
                              if (v !== null) updateSelectedCircle({ radius: v });
                            }}
                            className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                          />
                        </label>
                      </div>
                    )}

                  {selectedAnn.type === 'point' && selectedAnn.point && (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[#8B94A6]">X (px)</span>
                        <input
                          type="number"
                          step={1}
                          value={selectedAnn.point.x}
                          onChange={(e) => {
                            const v = parseNum(e.target.value);
                            if (v !== null && selectedAnn.point) {
                              onUpdateAnnotation({
                                ...selectedAnn,
                                point: { ...selectedAnn.point, x: roundCoord(v) },
                              });
                            }
                          }}
                          className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[#8B94A6]">Y (px)</span>
                        <input
                          type="number"
                          step={1}
                          value={selectedAnn.point.y}
                          onChange={(e) => {
                            const v = parseNum(e.target.value);
                            if (v !== null && selectedAnn.point) {
                              onUpdateAnnotation({
                                ...selectedAnn,
                                point: { ...selectedAnn.point, y: roundCoord(v) },
                              });
                            }
                          }}
                          className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                        />
                      </label>
                    </div>
                  )}

                  {selectedAnn.type === 'arrow' && selectedAnn.from && selectedAnn.to && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[#8B94A6]">始点 X</span>
                        <input
                          type="number"
                          step={1}
                          value={selectedAnn.from.x}
                          onChange={(e) => {
                            const v = parseNum(e.target.value);
                            if (v !== null && selectedAnn.from) {
                              onUpdateAnnotation({
                                ...selectedAnn,
                                from: { ...selectedAnn.from, x: roundCoord(v) },
                              });
                            }
                          }}
                          className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[#8B94A6]">始点 Y</span>
                        <input
                          type="number"
                          step={1}
                          value={selectedAnn.from.y}
                          onChange={(e) => {
                            const v = parseNum(e.target.value);
                            if (v !== null && selectedAnn.from) {
                              onUpdateAnnotation({
                                ...selectedAnn,
                                from: { ...selectedAnn.from, y: roundCoord(v) },
                              });
                            }
                          }}
                          className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[#8B94A6]">終点 X</span>
                        <input
                          type="number"
                          step={1}
                          value={selectedAnn.to.x}
                          onChange={(e) => {
                            const v = parseNum(e.target.value);
                            if (v !== null && selectedAnn.to) {
                              onUpdateAnnotation({
                                ...selectedAnn,
                                to: { ...selectedAnn.to, x: roundCoord(v) },
                              });
                            }
                          }}
                          className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[#8B94A6]">終点 Y</span>
                        <input
                          type="number"
                          step={1}
                          value={selectedAnn.to.y}
                          onChange={(e) => {
                            const v = parseNum(e.target.value);
                            if (v !== null && selectedAnn.to) {
                              onUpdateAnnotation({
                                ...selectedAnn,
                                to: { ...selectedAnn.to, y: roundCoord(v) },
                              });
                            }
                          }}
                          className="h-7 px-2 rounded bg-[#0B0E14] border border-[#262E3F] focus:border-amber-400 outline-none text-xs font-mono tabular-nums text-[#F1F5F9]"
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* F-12: Attached Frame Stills Strip */}
        {row.captures && row.captures.length > 0 && (
          <div className="pt-1 border-t border-[#1E232E]">
            <div className="text-[11px] text-[#7C8598] mb-2">
              添付フレーム静止画（{row.captures.length}枚）
            </div>
            <div className="flex flex-wrap gap-2.5">
              {row.captures.map((cap) => (
                <div
                  key={cap.id}
                  className="group relative w-36 rounded-md overflow-hidden border border-[#283040] bg-[#0B0D11]"
                >
                  <button
                    type="button"
                    onClick={() => onPreviewCapture(cap)}
                    className="block w-full aspect-video overflow-hidden cursor-pointer"
                  >
                    <img
                      src={cap.data_url}
                      alt={`フレーム静止画 ${formatTimecode(cap.timestamp_sec, true)}`}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-150"
                    />
                  </button>
                  <div className="px-2 py-1 flex items-center justify-between bg-[#131720] border-t border-[#1E2430]">
                    <span className="text-[10px] font-mono tabular-nums text-[#CBD5E1]">
                      {formatTimecode(cap.timestamp_sec, true)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onCopyCapture(cap)}
                        title="PNGをクリップボードにコピー"
                        className="p-0.5 text-[#8B94A6] hover:text-white cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDownloadCapture(cap)}
                        title="PNGをダウンロード"
                        className="p-0.5 text-[#8B94A6] hover:text-white cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveCapture(row.id, cap.id)}
                        title="添付を削除"
                        className="p-0.5 text-[#8B94A6] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

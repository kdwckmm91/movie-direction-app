import React from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Trash2,
} from 'lucide-react';
import type { CueStatus, DirectionRow, FrameCapture, SrtEntry } from '../types/direction';
import { CORRECTION_TAGS, STATUS_META } from '../types/direction';
import { findOverlappingSrts, formatTimecode } from '../utils/directionUtils';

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
    onUpdateRow(row.id, { tags: nextTags });
  };

  const handleCommentChange = (value: string) => {
    const patch: Partial<DirectionRow> = { direction_comment: value };
    // Automatically flag unreviewed rows as needs_fix once user writes a comment
    if (value.trim().length > 0 && row.status === 'unreviewed') {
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
                      #{s.index} {formatTimecode(s.start_sec, true)}–{formatTimecode(s.end_sec, true)}
                    </span>
                    <span className="text-[#E2E8F0] whitespace-pre-line">{s.text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Correction Tags Toggle Row */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[#7C8598] mr-1">修正タグ</span>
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

        {/* Stop & Comment Textarea */}
        <div className="flex flex-col gap-1.5">
          <textarea
            ref={commentInputRef}
            rows={3}
            value={row.direction_comment}
            onChange={(e) => handleCommentChange(e.target.value)}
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
            placeholder="修正指示を入力…（例：図版を上に24pxシフト、矢印の出現を0.5秒遅らせる）"
            className="w-full rounded-md bg-[#131720] border border-[#2A3140] focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 outline-none px-3 py-2 text-[13px] leading-relaxed text-[#F1F5F9] placeholder:text-[#5B6478] resize-none transition-colors"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E778B]">
            <div className="flex items-center gap-3 font-mono">
              <span>C: 停止して入力</span>
              <span>Cmd/Ctrl+Enter: 確定</span>
              <span>Esc: フォーカス解除</span>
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

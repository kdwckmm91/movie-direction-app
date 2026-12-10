import React, { useEffect, useRef, useState } from 'react';
import { FileVideo, FolderOpen, Upload, X } from 'lucide-react';
import type { DirectionSheet, EpisodeSummary } from '../types/direction';
import { formatTimecode, normalizeUploadedSheet } from '../utils/directionUtils';

interface LocalImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportEpisode: (episode: EpisodeSummary, compareVideoUrl?: string | null) => void;
}

export const LocalImportModal: React.FC<LocalImportModalProps> = ({
  isOpen,
  onClose,
  onImportEpisode,
}) => {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [sheetFile, setSheetFile] = useState<File | null>(null);
  const [srtFile, setSrtFile] = useState<File | null>(null);
  const [compareFile, setCompareFile] = useState<File | null>(null);
  const [episodeName, setEpisodeName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setVideoFile(null);
      setSheetFile(null);
      setSrtFile(null);
      setCompareFile(null);
      setEpisodeName('');
      setError(null);
      setIsDragging(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const ingestFileList = (files: FileList | File[]) => {
    setError(null);
    const arr = Array.from(files);
    for (const file of arr) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.mp4') || lower.endsWith('.webm') || lower.endsWith('.mov')) {
        if (!videoFile || lower.includes('final')) {
          setVideoFile(file);
          if (!episodeName) {
            const base = file.name.replace(/\.[^.]+$/, '');
            setEpisodeName(base === 'final' ? 'local_episode' : base);
          }
        } else {
          setCompareFile(file);
        }
      } else if (lower.endsWith('.json')) {
        setSheetFile(file);
      } else if (lower.endsWith('.srt')) {
        setSrtFile(file);
      }
    }
  };

  const handleLoad = async () => {
    setError(null);
    if (!videoFile && !sheetFile) {
      setError('少なくとも動画ファイル（.mp4）または direction_sheet.json を選択してください。');
      return;
    }

    try {
      const safeName =
        episodeName.trim().replace(/[^a-zA-Z0-9_-]/g, '_') ||
        `local_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;

      let sheet: DirectionSheet;
      if (sheetFile) {
        const text = await sheetFile.text();
        sheet = normalizeUploadedSheet(JSON.parse(text), safeName);
      } else {
        // Generate starter 10-second Cue rows if user loads only a video file
        sheet = {
          episode_id: safeName,
          channel: 'local_browser',
          fps: 60,
          duration_sec: 60,
          updated_at: new Date().toISOString(),
          rows: Array.from({ length: 6 }, (_, i) => {
            const start = i * 10;
            const end = (i + 1) * 10;
            return {
              id: `sec_01_b${i + 1}__0`,
              beat_id: `sec_01_b${i + 1}`,
              cue_index: 0,
              time_label: `${formatTimecode(start)} - ${formatTimecode(end)}`,
              start_sec: start,
              end_sec: end,
              narration: `セクション ${i + 1}（JSON未指定のため自動分割）`,
              current_direction: '',
              direction_comment: '',
              tags: [],
              status: 'unreviewed',
            };
          }),
        };
      }

      const srtContent = srtFile ? await srtFile.text() : '';
      const localVideoUrl = videoFile ? URL.createObjectURL(videoFile) : undefined;
      const compareVideoUrl = compareFile ? URL.createObjectURL(compareFile) : null;

      const summary: EpisodeSummary = {
        channel: sheet.channel || 'local_browser',
        episode_id: sheet.episode_id || safeName,
        source: 'local',
        has_video: Boolean(localVideoUrl),
        has_sheet: true,
        has_srt: Boolean(srtContent),
        video_size_bytes: videoFile?.size ?? 0,
        duration_sec: sheet.duration_sec,
        updated_at: sheet.updated_at,
        row_count: sheet.rows.length,
        needs_fix_count: sheet.rows.filter((r) => r.status === 'needs_fix').length,
        ok_count: sheet.rows.filter((r) => r.status === 'ok').length,
        commented_count: sheet.rows.filter((r) => r.direction_comment.trim()).length,
        local_video_url: localVideoUrl,
        local_sheet: sheet,
        local_srt_content: srtContent,
      };

      onImportEpisode(summary, compareVideoUrl);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ファイルの読み込みに失敗しました。');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-lg bg-[#13161C] border border-[#2A3140] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[#222733] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#F1F5F9]">ローカルファイルを直接読み込み</h2>
            <p className="text-xs text-[#7C8598] mt-0.5">
              動画やシートは外部サーバーへ送信されず、ブラウザ内だけで再生・編集されます。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="h-7 w-7 rounded text-[#8B94A6] hover:text-white hover:bg-[#1E2430] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                ingestFileList(e.dataTransfer.files);
              }
            }}
            className={`rounded-md border border-dashed p-5 text-center transition-colors ${
              isDragging
                ? 'border-blue-400 bg-blue-500/10'
                : 'border-[#323A4C] bg-[#0D1016] hover:border-[#44506A]'
            }`}
          >
            <Upload className="w-5 h-5 text-blue-400 mx-auto mb-2" />
            <p className="text-xs text-[#E2E8F0] font-medium">
              final.mp4・direction_sheet.json・subtitles.srt をここにドロップ
            </p>
            <p className="text-[11px] text-[#7C8598] mt-1">
              または output フォルダごと一括選択できます
            </p>
            <div className="mt-3 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="h-8 px-3 rounded-md bg-[#1C2230] hover:bg-[#252D3F] border border-[#323A4D] text-xs text-[#E6EAF2] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-blue-300" />
                <span>outputフォルダを選択</span>
              </button>
              <input
                ref={folderInputRef}
                type="file"
                multiple
                webkitdirectory=""
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) ingestFileList(e.target.files);
                  e.currentTarget.value = '';
                }}
              />
            </div>
          </div>

          {/* Individual File Slots */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="block rounded-md border border-[#242936] bg-[#0F1218] p-3 cursor-pointer hover:border-[#364055]">
              <span className="text-[#8B94A6] block mb-1">動画ファイル (final.mp4)</span>
              <span className="font-mono text-[#E6EAF2] truncate block">
                {videoFile ? videoFile.name : '未選択（クリックして選択）'}
              </span>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setVideoFile(f);
                  e.currentTarget.value = '';
                }}
              />
            </label>

            <label className="block rounded-md border border-[#242936] bg-[#0F1218] p-3 cursor-pointer hover:border-[#364055]">
              <span className="text-[#8B94A6] block mb-1">シート (direction_sheet.json)</span>
              <span className="font-mono text-[#E6EAF2] truncate block">
                {sheetFile ? sheetFile.name : '未選択（任意）'}
              </span>
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setSheetFile(f);
                  e.currentTarget.value = '';
                }}
              />
            </label>

            <label className="block rounded-md border border-[#242936] bg-[#0F1218] p-3 cursor-pointer hover:border-[#364055]">
              <span className="text-[#8B94A6] block mb-1">字幕ファイル (subtitles.srt)</span>
              <span className="font-mono text-[#E6EAF2] truncate block">
                {srtFile ? srtFile.name : '未選択（任意）'}
              </span>
              <input
                type="file"
                accept=".srt,text/plain"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setSrtFile(f);
                  e.currentTarget.value = '';
                }}
              />
            </label>

            <label className="block rounded-md border border-[#242936] bg-[#0F1218] p-3 cursor-pointer hover:border-[#364055]">
              <span className="text-[#8B94A6] block mb-1">比較用別バージョン動画 (v1等)</span>
              <span className="font-mono text-[#E6EAF2] truncate block">
                {compareFile ? compareFile.name : '未選択（任意）'}
              </span>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setCompareFile(f);
                  e.currentTarget.value = '';
                }}
              />
            </label>
          </div>

          <div>
            <label className="block text-xs text-[#8B94A6] mb-1">エピソード識別名</label>
            <input
              type="text"
              value={episodeName}
              onChange={(e) => setEpisodeName(e.target.value)}
              placeholder="例: 20261210_new_episode_v2"
              className="w-full h-8 px-3 rounded-md bg-[#0B0D11] border border-[#252A36] focus:border-blue-500 outline-none text-xs font-mono text-[#E6EAF2]"
            />
          </div>

          {error && <p className="text-xs text-amber-300">{error}</p>}
        </div>

        <div className="px-5 py-3 border-t border-[#222733] bg-[#0F1218] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-md text-xs text-[#94A3B8] hover:text-white hover:bg-[#1C2230] cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleLoad}
            className="h-8 px-4 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileVideo className="w-3.5 h-3.5" />
            <span>ワークスペースに読み込む</span>
          </button>
        </div>
      </div>
    </div>
  );
};

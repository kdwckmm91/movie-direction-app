import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, FileVideo, FolderOpen, Loader2, Upload, X } from 'lucide-react';
import type { DirectionSheet, EpisodeSummary } from '../types/direction';
import {
  decodeSubtitleBytes,
  formatTimecode,
  normalizeUploadedSheet,
} from '../utils/directionUtils';

interface LocalImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportEpisode: (episode: EpisodeSummary, compareVideoUrl?: string | null) => void;
}

interface DiscoveredFile {
  file: File;
  relativePath: string;
}

// Minimal extended DataTransferItem typing for folder drag-and-drop
interface WebKitFileSystemEntry {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  readonly fullPath: string;
}

interface WebKitFileSystemFileEntry extends WebKitFileSystemEntry {
  file: (
    successCallback: (file: File) => void,
    errorCallback?: (err: DOMException) => void
  ) => void;
}

interface WebKitFileSystemDirectoryReader {
  readEntries: (
    successCallback: (entries: WebKitFileSystemEntry[]) => void,
    errorCallback?: (err: DOMException) => void
  ) => void;
}

interface WebKitFileSystemDirectoryEntry extends WebKitFileSystemEntry {
  createReader: () => WebKitFileSystemDirectoryReader;
}

type DataTransferItemWithEntry = DataTransferItem & {
  getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
};

const SKIPPED_DIR_NAMES = new Set(['node_modules', '.git', '__MACOSX', '.DS_Store']);
const MAX_TRAVERSE_DEPTH = 6;
const MAX_TRAVERSE_FILES = 500;

function readAllDirectoryEntries(
  reader: WebKitFileSystemDirectoryReader
): Promise<WebKitFileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const collected: WebKitFileSystemEntry[] = [];
    const readBatch = () => {
      reader.readEntries(
        (entries) => {
          if (entries.length === 0) {
            resolve(collected);
          } else {
            collected.push(...entries);
            readBatch();
          }
        },
        (err) => reject(err)
      );
    };
    readBatch();
  });
}

function readFileFromEntry(entry: WebKitFileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => {
    entry.file(
      (file) => resolve(file),
      () => resolve(null)
    );
  });
}

async function traverseWebKitEntry(
  entry: WebKitFileSystemEntry,
  parentPath: string,
  depth: number,
  out: DiscoveredFile[]
): Promise<void> {
  if (depth > MAX_TRAVERSE_DEPTH || out.length >= MAX_TRAVERSE_FILES) return;
  if (entry.name.startsWith('.') || SKIPPED_DIR_NAMES.has(entry.name)) return;

  const currentPath = parentPath ? `${parentPath}/${entry.name}` : entry.name;

  if (entry.isFile) {
    const file = await readFileFromEntry(entry as WebKitFileSystemFileEntry);
    if (file) {
      out.push({ file, relativePath: currentPath });
    }
    return;
  }

  if (entry.isDirectory) {
    try {
      const reader = (entry as WebKitFileSystemDirectoryEntry).createReader();
      const children = await readAllDirectoryEntries(reader);
      for (const child of children) {
        if (out.length >= MAX_TRAVERSE_FILES) break;
        await traverseWebKitEntry(child, currentPath, depth + 1, out);
      }
    } catch {
      // Ignore unreadable subdirectories
    }
  }
}

async function traverseFileSystemHandle(
  handle: FileSystemHandle,
  parentPath: string,
  depth: number,
  out: DiscoveredFile[]
): Promise<void> {
  if (depth > MAX_TRAVERSE_DEPTH || out.length >= MAX_TRAVERSE_FILES) return;
  if (handle.name.startsWith('.') || SKIPPED_DIR_NAMES.has(handle.name)) return;

  const currentPath = parentPath ? `${parentPath}/${handle.name}` : handle.name;

  if (handle.kind === 'file') {
    try {
      const file = await (handle as FileSystemFileHandle).getFile();
      out.push({ file, relativePath: currentPath });
    } catch {
      // Ignore unreadable file
    }
    return;
  }

  if (handle.kind === 'directory') {
    try {
      const dirHandle = handle as FileSystemDirectoryHandle & {
        values?: () => AsyncIterableIterator<FileSystemHandle>;
      };
      if (typeof dirHandle.values === 'function') {
        for await (const child of dirHandle.values()) {
          if (out.length >= MAX_TRAVERSE_FILES) break;
          await traverseFileSystemHandle(child, currentPath, depth + 1, out);
        }
      }
    } catch {
      // Ignore unreadable directory
    }
  }
}

function isVideoFilename(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.mp4') || lower.endsWith('.webm') || lower.endsWith('.mov');
}

function pathInOutputDir(relPath: string): boolean {
  const parts = relPath.toLowerCase().split('/');
  return parts.some((seg) => seg === 'output');
}

function pathDepth(relPath: string): number {
  return relPath.split('/').filter(Boolean).length;
}

function scoreVideoCandidate(item: DiscoveredFile): number {
  const lower = item.file.name.toLowerCase();
  let score = 0;
  if (lower === 'final.mp4') score += 1000;
  else if (lower.startsWith('final.')) score += 900;
  else if (lower.includes('final')) score += 700;
  else if (lower.includes('v2') || lower.includes('latest')) score += 300;
  if (pathInOutputDir(item.relativePath)) score += 200;
  score -= pathDepth(item.relativePath) * 10;
  return score;
}

function scoreSheetCandidate(item: DiscoveredFile): number {
  const lower = item.file.name.toLowerCase();
  let score = 0;
  if (lower === 'direction_sheet.json') score += 1000;
  else if (lower.includes('direction_sheet')) score += 850;
  else if (lower.includes('direction') || lower.includes('sheet')) score += 500;
  else if (
    lower === 'package.json' ||
    lower === 'tsconfig.json' ||
    lower === 'manifest.json' ||
    lower === 'metadata.json'
  ) {
    score -= 500;
  }
  if (pathInOutputDir(item.relativePath)) score += 200;
  score -= pathDepth(item.relativePath) * 10;
  return score;
}

function scoreSrtCandidate(item: DiscoveredFile): number {
  const lower = item.file.name.toLowerCase();
  let score = 0;
  if (lower === 'subtitles.srt') score += 1000;
  else if (lower.endsWith('.srt') && (lower.includes('subtitle') || lower.includes('sub'))) score += 800;
  else if (lower.endsWith('.srt')) score += 650;
  else if (lower.endsWith('.vtt')) score += 500;
  if (pathInOutputDir(item.relativePath)) score += 200;
  score -= pathDepth(item.relativePath) * 10;
  return score;
}

function inferEpisodeNameFromPaths(items: DiscoveredFile[], fallbackVideo: File | null): string {
  const genericNames = new Set(['output', 'outputs', 'dist', 'build', 'episodes', 'channels']);

  for (const item of items) {
    const parts = item.relativePath.split('/').filter(Boolean);
    if (parts.length >= 2) {
      // Check parent directory segments from innermost (excluding filename) outward
      for (let i = parts.length - 2; i >= 0; i--) {
        const seg = parts[i].trim();
        if (seg && !genericNames.has(seg.toLowerCase())) {
          return seg;
        }
      }
    }
  }

  if (fallbackVideo) {
    const base = fallbackVideo.name.replace(/\.[^.]+$/, '');
    if (base && base.toLowerCase() !== 'final') {
      return base;
    }
  }
  return '';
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
  const [scanSummary, setScanSummary] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isScanning, setIsScanning] = useState(false);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    if (isOpen) {
      setVideoFile(null);
      setSheetFile(null);
      setSrtFile(null);
      setCompareFile(null);
      setEpisodeName('');
      setError(null);
      setScanSummary(null);
      setIsDragging(false);
      setIsScanning(false);
      dragDepthRef.current = 0;
    }
  }, [isOpen]);

  // Prevent browser from navigating away if user misses the dashed dropbox inside the modal
  useEffect(() => {
    if (!isOpen) return;
    const preventWindowDrop = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('dragover', preventWindowDrop);
    window.addEventListener('drop', preventWindowDrop);
    return () => {
      window.removeEventListener('dragover', preventWindowDrop);
      window.removeEventListener('drop', preventWindowDrop);
    };
  }, [isOpen]);

  const peekEpisodeIdFromSheet = useCallback(async (file: File): Promise<string | null> => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (typeof parsed.episode_id === 'string' && parsed.episode_id.trim()) {
        return parsed.episode_id.trim();
      }
    } catch {
      // Ignore parse error during name peek; handleLoad will report detailed error
    }
    return null;
  }, []);

  const ingestDiscoveredFiles = useCallback(
    async (items: DiscoveredFile[], sourceLabel?: string) => {
      setError(null);
      setScanSummary(null);

      // Filter out 0-byte directory placeholder files that browsers sometimes include
      const realFiles = items.filter(
        ({ file }) => !(file.size === 0 && file.type === '' && !file.name.includes('.'))
      );

      const videos = realFiles
        .filter(({ file }) => isVideoFilename(file.name))
        .sort((a, b) => scoreVideoCandidate(b) - scoreVideoCandidate(a) || b.file.size - a.file.size);

      const jsons = realFiles
        .filter(({ file }) => file.name.toLowerCase().endsWith('.json'))
        .sort((a, b) => scoreSheetCandidate(b) - scoreSheetCandidate(a));

      const srts = realFiles
        .filter(({ file }) => {
          const lower = file.name.toLowerCase();
          return lower.endsWith('.srt') || lower.endsWith('.vtt');
        })
        .sort((a, b) => scoreSrtCandidate(b) - scoreSrtCandidate(a));

      let pickedVideo = videoFile;
      let pickedCompare = compareFile;
      let pickedSheet = sheetFile;
      let pickedSrt = srtFile;

      if (videos.length > 0) {
        const primary = videos[0].file;
        if (!pickedVideo || scoreVideoCandidate(videos[0]) >= 700 || videos.length > 1) {
          pickedVideo = primary;
          if (videos.length > 1) {
            pickedCompare = videos[1].file;
          }
        } else if (primary.name !== pickedVideo.name) {
          pickedCompare = primary;
        }
      }

      if (jsons.length > 0 && scoreSheetCandidate(jsons[0]) > -200) {
        pickedSheet = jsons[0].file;
      }

      if (srts.length > 0) {
        pickedSrt = srts[0].file;
      }

      const detectedCount =
        (videos.length > 0 ? 1 : 0) +
        (videos.length > 1 ? 1 : 0) +
        (jsons.length > 0 && scoreSheetCandidate(jsons[0]) > -200 ? 1 : 0) +
        (srts.length > 0 ? 1 : 0);

      if (detectedCount === 0) {
        setError(
          '対応ファイル（.mp4 / direction_sheet.json / .srt）が見つかりませんでした。output フォルダまたはエピソードフォルダをドロップしてください。'
        );
        return;
      }

      setVideoFile(pickedVideo);
      setCompareFile(pickedCompare);
      setSheetFile(pickedSheet);
      setSrtFile(pickedSrt);

      const detectedNames: string[] = [];
      if (videos.length > 0) detectedNames.push(videos[0].file.name);
      if (jsons.length > 0 && scoreSheetCandidate(jsons[0]) > -200) detectedNames.push(jsons[0].file.name);
      if (srts.length > 0) detectedNames.push(srts[0].file.name);
      if (videos.length > 1) detectedNames.push(`比較: ${videos[1].file.name}`);

      setScanSummary(
        `${sourceLabel ? `${sourceLabel} から ` : ''}${detectedNames.length}件を検出: ${detectedNames.join(' / ')}`
      );

      // Auto-populate episode name from direction_sheet.json episode_id or folder name
      if (!episodeName.trim()) {
        let inferred = '';
        if (pickedSheet) {
          inferred = (await peekEpisodeIdFromSheet(pickedSheet)) ?? '';
        }
        if (!inferred) {
          inferred = inferEpisodeNameFromPaths(realFiles, pickedVideo);
        }
        if (inferred) {
          setEpisodeName(inferred);
        }
      }
    },
    [videoFile, compareFile, sheetFile, srtFile, episodeName, peekEpisodeIdFromSheet]
  );

  const handleFolderInputFiles = useCallback(
    async (fileList: FileList) => {
      const arr = Array.from(fileList);
      const discovered: DiscoveredFile[] = arr.map((file) => ({
        file,
        relativePath:
          (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
      }));
      const rootFolder = discovered[0]?.relativePath.includes('/')
        ? discovered[0].relativePath.split('/')[0]
        : undefined;
      await ingestDiscoveredFiles(discovered, rootFolder ? `「${rootFolder}」フォルダ` : undefined);
    },
    [ingestDiscoveredFiles]
  );

  const handleDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setIsDragging(false);
      setError(null);

      // CRITICAL: Extract DataTransferItem entries SYNCHRONOUSLY before any await,
      // because browsers clear dataTransfer.items after the event dispatch tick.
      const dtItems = Array.from(e.dataTransfer.items ?? []) as DataTransferItemWithEntry[];
      const fallbackFiles = Array.from(e.dataTransfer.files ?? []);

      const entries: WebKitFileSystemEntry[] = [];
      const handlePromises: Array<Promise<FileSystemHandle | null>> = [];
      let topFolderName: string | undefined;

      for (const item of dtItems) {
        if (item.kind !== 'file') continue;
        if (typeof item.webkitGetAsEntry === 'function') {
          const entry = item.webkitGetAsEntry() as unknown as WebKitFileSystemEntry | null;
          if (entry) {
            entries.push(entry);
            if (entry.isDirectory && !topFolderName) {
              topFolderName = entry.name;
            }
            continue;
          }
        }
        if (typeof item.getAsFileSystemHandle === 'function') {
          handlePromises.push(item.getAsFileSystemHandle().catch(() => null));
        }
      }

      setIsScanning(true);
      try {
        const discovered: DiscoveredFile[] = [];

        if (entries.length > 0) {
          for (const entry of entries) {
            await traverseWebKitEntry(entry, '', 0, discovered);
          }
        }

        if (discovered.length === 0 && handlePromises.length > 0) {
          const handles = await Promise.all(handlePromises);
          for (const handle of handles) {
            if (!handle) continue;
            if (handle.kind === 'directory' && !topFolderName) {
              topFolderName = handle.name;
            }
            await traverseFileSystemHandle(handle, '', 0, discovered);
          }
        }

        if (discovered.length === 0 && fallbackFiles.length > 0) {
          for (const file of fallbackFiles) {
            discovered.push({
              file,
              relativePath:
                (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
            });
          }
        }

        await ingestDiscoveredFiles(
          discovered,
          topFolderName ? `「${topFolderName}」フォルダ` : undefined
        );
      } finally {
        setIsScanning(false);
      }
    },
    [ingestDiscoveredFiles]
  );

  if (!isOpen) return null;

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

      const srtContent = srtFile ? decodeSubtitleBytes(await srtFile.arrayBuffer()) : '';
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
          {/* Dropzone (supports dragging output/ folder, episode folder, or individual files) */}
          <div
            onDragEnter={(e) => {
              e.preventDefault();
              e.stopPropagation();
              dragDepthRef.current += 1;
              setIsDragging(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (e.dataTransfer) {
                e.dataTransfer.dropEffect = 'copy';
              }
              if (!isDragging) setIsDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
              if (dragDepthRef.current === 0) {
                setIsDragging(false);
              }
            }}
            onDrop={handleDrop}
            className={`rounded-md border border-dashed p-5 text-center transition-colors ${
              isDragging
                ? 'border-blue-400 bg-blue-500/10'
                : 'border-[#323A4C] bg-[#0D1016] hover:border-[#44506A]'
            }`}
          >
            {isScanning ? (
              <Loader2 className="w-5 h-5 text-blue-400 mx-auto mb-2 animate-spin" />
            ) : (
              <Upload className="w-5 h-5 text-blue-400 mx-auto mb-2" />
            )}
            <p className="text-xs text-[#E2E8F0] font-medium">
              {isScanning
                ? 'フォルダ内のファイルをスキャン中...'
                : 'output フォルダごと、または final.mp4 / direction_sheet.json / subtitles.srt をここにドロップ'}
            </p>
            <p className="text-[11px] text-[#7C8598] mt-1">
              エピソードフォルダごとドロップしても output 内の対象ファイルを自動検出します
            </p>
            <div className="mt-3 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="h-8 px-3 rounded-md bg-[#1C2230] hover:bg-[#252D3F] border border-[#323A4D] text-xs text-[#E6EAF2] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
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
                  if (e.target.files?.length) {
                    handleFolderInputFiles(e.target.files);
                  }
                  e.currentTarget.value = '';
                }}
              />
            </div>
          </div>

          {scanSummary && (
            <div className="flex items-start gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span className="leading-snug">{scanSummary}</span>
            </div>
          )}

          {/* Individual File Slots */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="relative rounded-md border border-[#242936] bg-[#0F1218] hover:border-[#364055]">
              <label className="block p-3 pr-8 cursor-pointer">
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
              {videoFile && (
                <button
                  type="button"
                  onClick={() => setVideoFile(null)}
                  aria-label="動画ファイルを解除"
                  className="absolute right-2 top-2 h-6 w-6 rounded text-[#7C8598] hover:text-white hover:bg-[#1E2430] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="relative rounded-md border border-[#242936] bg-[#0F1218] hover:border-[#364055]">
              <label className="block p-3 pr-8 cursor-pointer">
                <span className="text-[#8B94A6] block mb-1">シート (direction_sheet.json)</span>
                <span className="font-mono text-[#E6EAF2] truncate block">
                  {sheetFile ? sheetFile.name : '未選択（任意）'}
                </span>
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setSheetFile(f);
                      if (!episodeName.trim()) {
                        const epId = await peekEpisodeIdFromSheet(f);
                        if (epId) setEpisodeName(epId);
                      }
                    }
                    e.currentTarget.value = '';
                  }}
                />
              </label>
              {sheetFile && (
                <button
                  type="button"
                  onClick={() => setSheetFile(null)}
                  aria-label="シートファイルを解除"
                  className="absolute right-2 top-2 h-6 w-6 rounded text-[#7C8598] hover:text-white hover:bg-[#1E2430] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="relative rounded-md border border-[#242936] bg-[#0F1218] hover:border-[#364055]">
              <label className="block p-3 pr-8 cursor-pointer">
                <span className="text-[#8B94A6] block mb-1">字幕ファイル (subtitles.srt)</span>
                <span className="font-mono text-[#E6EAF2] truncate block">
                  {srtFile ? srtFile.name : '未選択（任意）'}
                </span>
                <input
                  type="file"
                  accept=".srt,.vtt,text/plain,text/vtt"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setSrtFile(f);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
              {srtFile && (
                <button
                  type="button"
                  onClick={() => setSrtFile(null)}
                  aria-label="字幕ファイルを解除"
                  className="absolute right-2 top-2 h-6 w-6 rounded text-[#7C8598] hover:text-white hover:bg-[#1E2430] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="relative rounded-md border border-[#242936] bg-[#0F1218] hover:border-[#364055]">
              <label className="block p-3 pr-8 cursor-pointer">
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
              {compareFile && (
                <button
                  type="button"
                  onClick={() => setCompareFile(null)}
                  aria-label="比較用動画を解除"
                  className="absolute right-2 top-2 h-6 w-6 rounded text-[#7C8598] hover:text-white hover:bg-[#1E2430] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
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
            className="h-8 px-3 rounded-md text-xs text-[#94A3B8] hover:text-white hover:bg-[#1C2230] cursor-pointer whitespace-nowrap"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleLoad}
            disabled={isScanning}
            className="h-8 px-4 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <FileVideo className="w-3.5 h-3.5" />
            <span>ワークスペースに読み込む</span>
          </button>
        </div>
      </div>
    </div>
  );
};

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileVideo,
  FolderOpen,
  FolderSync,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import type { EpisodeSummary, RenderMeta } from '../types/direction';
import {
  MAX_TRAVERSE_DEPTH,
  MAX_TRAVERSE_FILES,
  SKIPPED_DIR_NAMES,
  buildLocalEpisodeFromFiles,
  inferEpisodeNameFromPaths,
  isDirectoryPickerSupported,
  isVideoFilename,
  peekEpisodeIdFromSheetFile,
  pickLocalDirectory,
  readRenderMetaFile,
  scanDirectoryHandle,
  scoreRenderMetaCandidate,
  scoreSheetCandidate,
  scoreSrtCandidate,
  scoreVideoCandidate,
  traverseFileSystemHandle,
  type DiscoveredFile,
} from '../utils/localFolderStore';

interface LocalImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportEpisode: (
    episode: EpisodeSummary,
    compareVideoUrl?: string | null,
    dirHandle?: FileSystemDirectoryHandle | null,
    renderMeta?: RenderMeta | null
  ) => void;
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

export const LocalImportModal: React.FC<LocalImportModalProps> = ({
  isOpen,
  onClose,
  onImportEpisode,
}) => {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [sheetFile, setSheetFile] = useState<File | null>(null);
  const [srtFile, setSrtFile] = useState<File | null>(null);
  const [compareFile, setCompareFile] = useState<File | null>(null);
  const [renderMetaFile, setRenderMetaFile] = useState<File | null>(null);
  const [previewRenderMeta, setPreviewRenderMeta] = useState<RenderMeta | null>(null);
  const [dirHandle, setDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [episodeName, setEpisodeName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [scanSummary, setScanSummary] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const supportsDirectoryPicker = isDirectoryPickerSupported();

  useEffect(() => {
    if (isOpen) {
      setVideoFile(null);
      setSheetFile(null);
      setSrtFile(null);
      setCompareFile(null);
      setRenderMetaFile(null);
      setPreviewRenderMeta(null);
      setDirHandle(null);
      setEpisodeName('');
      setError(null);
      setScanSummary(null);
      setIsDragging(false);
      setIsScanning(false);
      setIsImporting(false);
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

  const ingestDiscoveredFiles = useCallback(
    async (
      items: DiscoveredFile[],
      options?: {
        sourceLabel?: string;
        replaceExisting?: boolean;
        boundHandle?: FileSystemDirectoryHandle | null;
      }
    ) => {
      setError(null);
      setScanSummary(null);

      // Filter out 0-byte directory placeholder files that browsers sometimes include
      const realFiles = items.filter(
        ({ file }) => !(file.size === 0 && file.type === '' && !file.name.includes('.'))
      );

      const videos = realFiles
        .filter(({ file }) => isVideoFilename(file.name))
        .sort((a, b) => scoreVideoCandidate(b) - scoreVideoCandidate(a) || b.file.size - a.file.size);

      const jsonFiles = realFiles.filter(({ file }) => file.name.toLowerCase().endsWith('.json'));

      const sheets = jsonFiles
        .filter((item) => scoreSheetCandidate(item) > -200)
        .sort((a, b) => scoreSheetCandidate(b) - scoreSheetCandidate(a));

      const renderMetas = jsonFiles
        .filter((item) => scoreRenderMetaCandidate(item) > 0)
        .sort((a, b) => scoreRenderMetaCandidate(b) - scoreRenderMetaCandidate(a));

      const srts = realFiles
        .filter(({ file }) => {
          const lower = file.name.toLowerCase();
          return lower.endsWith('.srt') || lower.endsWith('.vtt');
        })
        .sort((a, b) => scoreSrtCandidate(b) - scoreSrtCandidate(a));

      const replaceExisting = Boolean(options?.replaceExisting);

      let pickedVideo = replaceExisting ? null : videoFile;
      let pickedCompare = replaceExisting ? null : compareFile;
      let pickedSheet = replaceExisting ? null : sheetFile;
      let pickedSrt = replaceExisting ? null : srtFile;
      let pickedRenderMeta = replaceExisting ? null : renderMetaFile;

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

      if (sheets.length > 0) {
        pickedSheet = sheets[0].file;
      }

      if (renderMetas.length > 0) {
        pickedRenderMeta = renderMetas[0].file;
      }

      if (srts.length > 0) {
        pickedSrt = srts[0].file;
      }

      const detectedCount =
        (videos.length > 0 ? 1 : 0) +
        (videos.length > 1 ? 1 : 0) +
        (sheets.length > 0 ? 1 : 0) +
        (renderMetas.length > 0 ? 1 : 0) +
        (srts.length > 0 ? 1 : 0);

      if (detectedCount === 0) {
        setError(
          '対応ファイル（.mp4 / direction_sheet.json / .srt / render_meta.json）が見つかりませんでした。output フォルダまたはエピソードフォルダを選択してください。'
        );
        return;
      }

      setVideoFile(pickedVideo);
      setCompareFile(pickedCompare);
      setSheetFile(pickedSheet);
      setSrtFile(pickedSrt);
      setRenderMetaFile(pickedRenderMeta);
      if (options && 'boundHandle' in options) {
        setDirHandle(options.boundHandle ?? null);
      }

      const parsedMeta = await readRenderMetaFile(pickedRenderMeta);
      setPreviewRenderMeta(parsedMeta);

      const detectedNames: string[] = [];
      if (videos.length > 0) detectedNames.push(videos[0].file.name);
      if (sheets.length > 0) detectedNames.push(sheets[0].file.name);
      if (srts.length > 0) detectedNames.push(srts[0].file.name);
      if (renderMetas.length > 0) detectedNames.push(renderMetas[0].file.name);
      if (videos.length > 1) detectedNames.push(`比較: ${videos[1].file.name}`);

      const sourceLabel = options?.sourceLabel;
      setScanSummary(
        `${sourceLabel ? `${sourceLabel} から ` : ''}${detectedNames.length}件を検出: ${detectedNames.join(' / ')}`
      );

      // Auto-populate episode name from direction_sheet.json episode_id or folder name
      if (replaceExisting || !episodeName.trim()) {
        let inferred = '';
        if (pickedSheet) {
          inferred = (await peekEpisodeIdFromSheetFile(pickedSheet)) ?? '';
        }
        if (!inferred) {
          inferred = inferEpisodeNameFromPaths(realFiles, pickedVideo);
        }
        if (inferred) {
          setEpisodeName(inferred);
        }
      }
    },
    [videoFile, compareFile, sheetFile, srtFile, renderMetaFile, episodeName]
  );

  const handlePickReloadableDirectory = useCallback(async () => {
    setError(null);
    setIsScanning(true);
    try {
      const handle = await pickLocalDirectory();
      if (!handle) return;

      const scan = await scanDirectoryHandle(handle);
      await ingestDiscoveredFiles(scan.discoveredFiles, {
        sourceLabel: `「${handle.name}」フォルダ（再読込対応）`,
        replaceExisting: true,
        boundHandle: handle,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'SecurityError') {
        setError(
          'この環境ではフォルダ記憶ピッカーが制限されているため、通常のフォルダ選択へ切り替えます。'
        );
        folderInputRef.current?.click();
      } else {
        setError(err instanceof Error ? err.message : 'フォルダの読み込みに失敗しました。');
      }
    } finally {
      setIsScanning(false);
    }
  }, [ingestDiscoveredFiles]);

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
      await ingestDiscoveredFiles(discovered, {
        sourceLabel: rootFolder ? `「${rootFolder}」フォルダ` : undefined,
        replaceExisting: true,
        boundHandle: null,
      });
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

        await ingestDiscoveredFiles(discovered, {
          sourceLabel: topFolderName ? `「${topFolderName}」フォルダ` : undefined,
          boundHandle: topFolderName ? null : dirHandle,
        });
      } finally {
        setIsScanning(false);
      }
    },
    [ingestDiscoveredFiles, dirHandle]
  );

  if (!isOpen) return null;

  const handleLoad = async () => {
    if (isImporting) return;
    setError(null);
    if (!videoFile && !sheetFile) {
      setError('少なくとも動画ファイル（.mp4）または direction_sheet.json を選択してください。');
      return;
    }

    setIsImporting(true);
    try {
      const { summary, compareVideoUrl, renderMeta } = await buildLocalEpisodeFromFiles({
        videoFile,
        compareFile,
        sheetFile,
        srtFile,
        renderMetaFile,
        episodeName,
        fallbackName: dirHandle?.name,
      });

      onImportEpisode(summary, compareVideoUrl, dirHandle, renderMeta);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ファイルの読み込みに失敗しました。');
    } finally {
      setIsImporting(false);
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
              {supportsDirectoryPicker
                ? '「フォルダを選択（再読込対応）」を使うと、再レンダリング後に 1 クリックで最新動画へ差し替えできます'
                : 'エピソードフォルダごとドロップしても output 内の対象ファイルを自動検出します'}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {supportsDirectoryPicker ? (
                <>
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={handlePickReloadableDirectory}
                    className="h-8 px-3.5 rounded-md bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/50 text-xs font-medium text-blue-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <FolderSync className="w-3.5 h-3.5 text-blue-300" />
                    <span>フォルダを選択（再読込対応）</span>
                  </button>
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => folderInputRef.current?.click()}
                    className="h-8 px-3 rounded-md bg-[#1C2230] hover:bg-[#252D3F] border border-[#323A4D] text-xs text-[#CBD5E1] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#8B94A6]" />
                    <span>従来方式で選択</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => folderInputRef.current?.click()}
                  className="h-8 px-3 rounded-md bg-[#1C2230] hover:bg-[#252D3F] border border-[#323A4D] text-xs text-[#E6EAF2] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-blue-300" />
                  <span>outputフォルダを選択</span>
                </button>
              )}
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
            <div className="flex items-start justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              <div className="flex items-start gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <span className="leading-snug block">{scanSummary}</span>
                  {dirHandle && (
                    <span className="text-[11px] text-blue-200/90 block">
                      1クリック再読込が有効になります（読み込み専用権限で記憶）
                    </span>
                  )}
                </div>
              </div>
              {previewRenderMeta?.render_profile === 'draft' && (
                <span className="h-5 px-2 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[10px] font-semibold font-mono inline-flex items-center whitespace-nowrap shrink-0">
                  DRAFT {previewRenderMeta.height || 720}p / {previewRenderMeta.fps || 30}fps
                </span>
              )}
              {previewRenderMeta?.render_profile === 'final' && (
                <span className="h-5 px-2 rounded bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-[10px] font-semibold font-mono inline-flex items-center whitespace-nowrap shrink-0">
                  FINAL {previewRenderMeta.height || 1080}p / {previewRenderMeta.fps || 60}fps
                </span>
              )}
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
                        const epId = await peekEpisodeIdFromSheetFile(f);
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
            disabled={isScanning || isImporting}
            className="h-8 px-4 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            {isImporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileVideo className="w-3.5 h-3.5" />
            )}
            <span>{isImporting ? 'サムネイル生成・読込中...' : 'ワークスペースに読み込む'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

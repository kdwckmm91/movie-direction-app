import React from 'react';
import { X } from 'lucide-react';

interface ShortcutHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<[string, string]> = [
  ['Space', '再生 / 一時停止（停止時に現在 Cue を選択）'],
  ['L', '現在ビートの単体ループ再生（A-B ループ）ON / OFF 切替'],
  ['C', '再生を一時停止し、現在 Cue のコメント欄へフォーカス'],
  ['P', '座標・図形取得モード（Pick Mode）ON / OFF 切替'],
  ['G', 'YouTube Shorts セーフエリアガイド表示切替（縦型モード時）'],
  ['Shift + クリック', 'プレビュー上の単点座標を即時取得してコメント欄へ挿入'],
  ['Shift + ドラッグ（長方形）', '長方形の正方形固定 / 回転ハンドルの 15° 刻みスナップ'],
  ['Cmd / Ctrl + Z', '直前の座標・図形操作を取り消す'],
  ['← / →', '1秒戻す / 1秒進める'],
  ['Shift + ← / →', '5秒戻す / 5秒進める'],
  ['↑ / ↓', '前の Cue / 次の Cue へジャンプ'],
  ['O', '現在の Cue を OK にして次の Cue へ進む'],
  ['Cmd / Ctrl + Enter', 'コメントを確定・保存してフォーカス解除（Shift併用で再生再開）'],
  ['Esc', 'コメント入力欄のフォーカス解除 / 作成中の図形解除 / モーダルを閉じる'],
];

export const ShortcutHelpModal: React.FC<ShortcutHelpModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-lg bg-[#13161C] border border-[#2A3140] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[#222733] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#F1F5F9]">キーボードショートカット</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="h-7 w-7 rounded text-[#8B94A6] hover:text-white hover:bg-[#1E2430] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 divide-y divide-[#1E232E]">
          {SHORTCUTS.map(([keys, desc]) => (
            <div key={keys} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4">
              <span className="text-xs text-[#CBD5E1]">{desc}</span>
              <kbd className="px-2 py-0.5 rounded bg-[#0B0D11] border border-[#2B3242] font-mono text-[11px] text-blue-300 whitespace-nowrap shrink-0">
                {keys}
              </kbd>
            </div>
          ))}
        </div>

        <div className="px-5 py-3 border-t border-[#222733] bg-[#0F1218] text-[11px] text-[#7C8598]">
          ※ コメント入力欄にフォーカス中（および日本語IME変換中）は、Cmd/Ctrl + Enter と Esc のみ有効になります。
        </div>
      </div>
    </div>
  );
};

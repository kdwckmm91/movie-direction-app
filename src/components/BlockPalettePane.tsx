import React from 'react';
import type { StageItem } from '@remotion-studio/types';
import {
  BarChart3,
  CheckSquare,
  Hash,
  Image as ImageIcon,
  ListChecks,
  PieChart,
  Plus,
  Quote,
  Table2,
} from 'lucide-react';

export interface BlockPresetDef {
  type: string;
  label: string;
  category: string;
  description: string;
  defaultW: number;
  defaultH?: number;
  icon: React.ReactNode;
  createProps: () => Record<string, unknown>;
}

export const BLOCK_PALETTE_PRESETS: BlockPresetDef[] = [
  {
    type: 'big_counter',
    label: '強調数値 (big_counter)',
    category: 'テキスト・指標',
    description: '大きな数値と単位・補足でインパクトを出す KPI カード',
    defaultW: 42,
    defaultH: 42,
    icon: <Hash className="w-4 h-4 text-sky-400" />,
    createProps: () => ({
      label: '重要指標',
      value: 120,
      unit: '件',
      sub: '前年比 +20%',
      tone: 'accent',
    }),
  },
  {
    type: 'evidence_quote',
    label: '引用・根拠 (evidence_quote)',
    category: 'テキスト・指標',
    description: '公式発表・一次情報の抜粋と出典を示す引用カード',
    defaultW: 48,
    icon: <Quote className="w-4 h-4 text-indigo-400" />,
    createProps: () => ({
      title: '公式発表・根拠',
      quote: '重要な一次情報のポイントをここに記載します。',
      source: '公式レポート',
      tone: 'accent',
    }),
  },
  {
    type: 'bullet_callout',
    label: '箇条書き (bullet_callout)',
    category: 'テキスト・指標',
    description: '要点 3〜4 項目を整理して見せるコールアウトカード',
    defaultW: 46,
    icon: <ListChecks className="w-4 h-4 text-emerald-400" />,
    createProps: () => ({
      title: '押さえるべきポイント',
      items: ['要点1：原因の特定', '要点2：影響範囲の確認', '要点3：今すぐできる対策'],
      tone: 'accent',
    }),
  },
  {
    type: 'media_frame',
    label: '画像・資料枠 (media_frame)',
    category: 'メディア・手順',
    description: '写真・図版・スクショをキャプション付きで配置',
    defaultW: 44,
    defaultH: 52,
    icon: <ImageIcon className="w-4 h-4 text-amber-400" />,
    createProps: () => ({
      title: '参考資料',
      caption: '画像ファイル名をインスペクタで指定',
      src: '',
      tone: 'accent',
    }),
  },
  {
    type: 'step_stack',
    label: 'ステップ手順 (step_stack)',
    category: 'メディア・手順',
    description: '縦積みステップで流れや対処手順を段階提示',
    defaultW: 46,
    icon: <CheckSquare className="w-4 h-4 text-cyan-400" />,
    createProps: () => ({
      title: '対処ステップ',
      steps: [
        { label: 'STEP 1', text: '状況と影響範囲を確認する' },
        { label: 'STEP 2', text: '該当の設定を見直す' },
        { label: 'STEP 3', text: '再発防止策を適用する' },
      ],
      tone: 'accent',
    }),
  },
  {
    type: 'comparison_bars',
    label: '棒グラフ比較 (comparison_bars)',
    category: 'データ・比較',
    description: '複数項目の数値を横棒グラフで直感比較',
    defaultW: 48,
    defaultH: 48,
    icon: <BarChart3 className="w-4 h-4 text-blue-400" />,
    createProps: () => ({
      title: '比較データ',
      items: [
        { label: '従来', value: 40, unit: '%', tone: 'muted' },
        { label: '対策後', value: 92, unit: '%', tone: 'success' },
      ],
    }),
  },
  {
    type: 'donut_chart',
    label: 'ドーナツ割合 (donut_chart)',
    category: 'データ・比較',
    description: '構成比や発生率をリンググラフで強調表示',
    defaultW: 38,
    defaultH: 48,
    icon: <PieChart className="w-4 h-4 text-rose-400" />,
    createProps: () => ({
      title: '該当割合',
      value: 72,
      unit: '%',
      label: '全体比',
      tone: 'danger',
    }),
  },
  {
    type: 'versus_matrix_reveal',
    label: '○△×比較表 (versus_matrix_reveal)',
    category: 'データ・比較',
    description: '2 案の違いを ○ / △ / × マトリクスで明快に対比',
    defaultW: 52,
    icon: <Table2 className="w-4 h-4 text-violet-400" />,
    createProps: () => ({
      title: '方式比較',
      left_title: '従来方式',
      right_title: '推奨方式',
      rows: [
        { label: '安全性', left: '×', right: '○' },
        { label: '運用コスト', left: '△', right: '○' },
      ],
    }),
  },
];

interface BlockPalettePaneProps {
  activeBeatId: string;
  isFreeStage: boolean;
  existingItemsCount: number;
  onAddBlockPreset: (preset: BlockPresetDef) => void;
}

export function buildStageItemFromPreset(
  preset: BlockPresetDef,
  existingItems: StageItem[]
): StageItem {
  // Shift default position by +3% if another item sits at the same origin
  let x = 28;
  let y = 20;
  for (let attempt = 0; attempt < 8; attempt++) {
    const collided = existingItems.some(
      (it) => Math.abs((it.x ?? 0) - x) < 2.5 && Math.abs((it.y ?? 0) - y) < 2.5
    );
    if (!collided) break;
    x = Math.min(54, x + 3);
    y = Math.min(50, y + 3);
  }
  const existingIds = new Set(existingItems.map((it) => it.id).filter(Boolean));
  let suffix = existingItems.length + 1;
  let id = `fs_${preset.type}_${suffix}`;
  while (existingIds.has(id)) {
    suffix += 1;
    id = `fs_${preset.type}_${suffix}`;
  }
  const maxZ = existingItems.reduce((m, it, i) => Math.max(m, it.z ?? i + 1), 0);

  return {
    id,
    type: preset.type,
    x,
    y,
    w: preset.defaultW,
    ...(preset.defaultH !== undefined ? { h: preset.defaultH } : {}),
    z: maxZ + 1,
    anchor: 'top_left',
    props: preset.createProps(),
  };
}

export const BlockPalettePane: React.FC<BlockPalettePaneProps> = ({
  activeBeatId,
  isFreeStage,
  existingItemsCount,
  onAddBlockPreset,
}) => {
  const categories = Array.from(new Set(BLOCK_PALETTE_PRESETS.map((p) => p.category)));

  return (
    <div
      data-testid="block-palette-pane"
      className="flex-1 min-h-0 overflow-y-auto bg-[#11141B] p-3.5 space-y-4"
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#222733]">
        <div>
          <h3 className="text-xs font-semibold text-[#E6EAF2]">新規ブロック配置パレット</h3>
          <p className="text-[11px] text-[#8B94A6] mt-0.5 font-mono">
            対象ビート: {activeBeatId || '(未選択)'} · 現在 {existingItemsCount} 要素
          </p>
        </div>
      </div>

      {!isFreeStage && (
        <div
          data-testid="palette-non-freestage-notice"
          className="rounded-md bg-amber-500/12 border border-amber-400/40 px-3 py-2.5 text-xs text-amber-200 leading-relaxed"
        >
          現在のビートは <span className="font-mono font-semibold">free_stage</span> ではありません。
          <br />
          新規オブジェクトの追加配置は <span className="font-mono">free_stage</span> ビートで利用可能です。
        </div>
      )}

      {categories.map((cat) => (
        <div key={cat} className="space-y-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
            {cat}
          </h4>
          <div className="grid grid-cols-1 gap-2">
            {BLOCK_PALETTE_PRESETS.filter((p) => p.category === cat).map((preset) => (
              <button
                key={preset.type}
                type="button"
                data-testid={`palette-add-${preset.type}`}
                disabled={!isFreeStage}
                onClick={() => onAddBlockPreset(preset)}
                className="group w-full text-left rounded-lg bg-[#161A23] hover:bg-[#1C2230] border border-[#252C3B] hover:border-sky-400/50 p-2.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-7 h-7 rounded-md bg-[#0F131B] border border-[#252C3B] flex items-center justify-center shrink-0">
                      {preset.icon}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#E6EAF2] truncate">
                        {preset.label}
                      </div>
                      <div className="text-[11px] text-[#8B94A6] truncate">
                        {preset.description}
                      </div>
                    </div>
                  </div>
                  <span className="h-6 px-2 rounded bg-sky-500/15 text-sky-300 group-hover:bg-sky-500/25 text-[11px] font-medium inline-flex items-center gap-1 shrink-0">
                    <Plus className="w-3 h-3" />
                    <span>追加</span>
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

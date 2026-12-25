import type { Locale } from './schemas/locale.ts';
import type { CodexFieldDef } from './schemas/codex.ts';
import type { MapTemplate } from './schemas/map.ts';

/**
 * Text the app creates for the user (PRD I18N-06), in the interface language of that moment.
 * It is stored as ordinary book data and never rewritten when the language changes. Field keys
 * are language-neutral: only labels and names differ.
 */

type FieldKind = CodexFieldDef['type'];
type Text = Record<Locale, string>;

interface FieldSeed {
  key: string;
  type: FieldKind;
  label: Text;
}

/** One string per interface language; the arguments follow the order of `LOCALES`. */
const text = (
  en: string,
  fr: string,
  ja: string,
  ko: string,
  zhCN: string,
  zhTW: string,
): Text => ({
  en,
  fr,
  ja,
  ko,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
});

const field = (key: string, type: FieldKind, label: Text): FieldSeed => ({ key, type, label });

const NOTES = text('Notes', 'Notes', 'メモ', '메모', '备注', '備註');

const CHARACTER_FIELD_SEEDS: readonly FieldSeed[] = [
  field('name', 'text', text('Name', 'Nom', '名前', '이름', '姓名', '姓名')),
  field('aliases', 'text', text('Aliases', 'Surnoms', '別名', '별칭', '别名', '別名')),
  field('role', 'text', text('Role', 'Rôle', '役割', '역할', '身份', '身分')),
  field('age', 'text', text('Age', 'Âge', '年齢', '나이', '年龄', '年齡')),
  field('appearance', 'longtext', text('Appearance', 'Apparence', '外見', '외모', '外貌', '外貌')),
  field('background', 'longtext', text('Background', 'Passé', '経歴', '배경', '背景', '背景')),
  field(
    'personality',
    'longtext',
    text('Personality', 'Personnalité', '性格', '성격', '性格', '性格'),
  ),
  field(
    'goals',
    'longtext',
    text(
      'Goals & Motivation',
      'Objectifs et motivations',
      '目標と動機',
      '목표와 동기',
      '目标与动机',
      '目標與動機',
    ),
  ),
  field(
    'relationships',
    'longtext',
    text('Relationships', 'Relations', '人間関係', '인물 관계', '人物关系', '人物關係'),
  ),
  field(
    'arc_notes',
    'longtext',
    text('Arc notes', 'Évolution du personnage', '人物の変化', '인물 변화', '人物弧光', '人物弧光'),
  ),
  field('notes', 'longtext', NOTES),
];

const GENERIC_FIELD_SEEDS: readonly FieldSeed[] = [
  field(
    'description',
    'longtext',
    text('Description', 'Description', '説明', '설명', '描述', '描述'),
  ),
  field('notes', 'longtext', NOTES),
];

const generic = (name: Text) => ({ name, fields: GENERIC_FIELD_SEEDS });

const CATEGORY_SEEDS: readonly { name: Text; fields: readonly FieldSeed[] }[] = [
  {
    name: text('Characters', 'Personnages', '登場人物', '인물', '人物', '人物'),
    fields: CHARACTER_FIELD_SEEDS,
  },
  generic(text('Locations', 'Lieux', '場所', '장소', '地点', '地點')),
  generic(
    text(
      'Era & Timeline',
      'Époque et chronologie',
      '時代と年表',
      '시대와 연표',
      '时代与年表',
      '時代與年表',
    ),
  ),
  generic(
    text(
      'Culture & Traditions',
      'Culture et traditions',
      '文化と風習',
      '문화와 풍습',
      '文化与习俗',
      '文化與習俗',
    ),
  ),
  generic(
    text('Organizations', 'Organisations', '組織と勢力', '조직과 세력', '组织与势力', '組織與勢力'),
  ),
  generic(
    text(
      'Creatures & Species',
      'Créatures et espèces',
      '生き物と種族',
      '생물과 종족',
      '生物与种族',
      '生物與種族',
    ),
  ),
  generic(
    text(
      'Rules & Concepts',
      'Règles et concepts',
      '規則と概念',
      '규칙과 개념',
      '规则与概念',
      '規則與概念',
    ),
  ),
  generic(text('Other', 'Divers', 'その他', '기타', '其他', '其他')),
];

const toDefs = (seeds: readonly FieldSeed[], locale: Locale): CodexFieldDef[] =>
  seeds.map((f) => ({ key: f.key, label: f.label[locale], type: f.type }));

/** CDX-01: the default categories for a new book, in order. */
export function defaultCategories(
  locale: Locale,
): { name: string; fieldTemplate: CodexFieldDef[] }[] {
  return CATEGORY_SEEDS.map((c) => ({
    name: c.name[locale],
    fieldTemplate: toDefs(c.fields, locale),
  }));
}

/** Field keys per default category, for tests: the keys must be identical in every language. */
export function defaultCategoryFieldKeys(): string[][] {
  return CATEGORY_SEEDS.map((c) => c.fields.map((f) => f.key));
}

interface MapNodeSeed {
  title: Text;
  description?: Text;
}

const mapNode = (title: Text, description?: Text): MapNodeSeed => ({ title, description });

/** Node titles and descriptions of each map template, by the template's node key. */
const MAP_NODE_SEEDS: Record<Exclude<MapTemplate, 'blank'>, Record<string, MapNodeSeed>> = {
  timeline: {
    a: mapNode(text('Opening', 'Ouverture', '発端', '발단', '开端', '開端')),
    b: mapNode(text('Development', 'Développement', '展開', '전개', '发展', '發展')),
    c: mapNode(text('Turning point', 'Tournant', '転換点', '전환점', '转折点', '轉折點')),
    d: mapNode(text('Ending', 'Fin', '結末', '결말', '结局', '結局')),
  },
  'plot-tree': {
    premise: mapNode(text('Premise', 'Prémisse', '前提', '전제', '前提', '前提')),
    setup: mapNode(text('Setup', 'Exposition', 'お膳立て', '도입', '铺垫', '鋪陳')),
    incident: mapNode(
      text(
        'Inciting incident',
        'Élément déclencheur',
        'きっかけの事件',
        '촉발 사건',
        '触发事件',
        '觸發事件',
      ),
    ),
    confrontation: mapNode(text('Confrontation', 'Confrontation', '対立', '대결', '对抗', '對抗')),
    midpoint: mapNode(text('Midpoint', 'Point médian', '中間点', '중간점', '中点', '中點')),
    crisis: mapNode(text('Crisis', 'Crise', '危機', '위기', '危机', '危機')),
    resolution: mapNode(text('Resolution', 'Dénouement', '解決', '해결', '收尾', '收尾')),
    climax: mapNode(text('Climax', 'Apogée', 'クライマックス', '절정', '高潮', '高潮')),
  },
  'character-arc': {
    start: mapNode(
      text('Start state', 'État initial', '最初の状態', '시작 상태', '起始状态', '起始狀態'),
      text(
        'Who they are at the beginning.',
        'Le personnage au début.',
        '物語の始まりでの姿。',
        '이야기가 시작될 때의 모습.',
        '故事开始时的样子。',
        '故事開始時的樣子。',
      ),
    ),
    first: mapNode(
      text(
        'First change',
        'Premier changement',
        '最初の変化',
        '첫 번째 변화',
        '第一次转变',
        '第一次轉變',
      ),
    ),
    second: mapNode(
      text(
        'Second change',
        'Deuxième changement',
        '二度目の変化',
        '두 번째 변화',
        '第二次转变',
        '第二次轉變',
      ),
    ),
    end: mapNode(
      text('End state', 'État final', '最後の状態', '최종 상태', '最终状态', '最終狀態'),
      text(
        'Who they have become.',
        'Ce que le personnage est devenu.',
        'たどり着いた姿。',
        '마침내 되어 있는 모습.',
        '最终成为的样子。',
        '最終成為的樣子。',
      ),
    ),
  },
};

export function mapNodeText(
  template: Exclude<MapTemplate, 'blank'>,
  key: string,
  locale: Locale,
): { title: string; description: string } {
  const seed = MAP_NODE_SEEDS[template][key];
  return { title: seed?.title[locale] ?? key, description: seed?.description?.[locale] ?? '' };
}

export function mapNodeKeys(template: Exclude<MapTemplate, 'blank'>): string[] {
  return Object.keys(MAP_NODE_SEEDS[template]);
}

const MAP_TITLES: Record<MapTemplate, Text> = {
  blank: text(
    'Untitled map',
    'Carte sans titre',
    '無題のマップ',
    '제목 없는 맵',
    '未命名故事图',
    '未命名故事圖',
  ),
  timeline: text('Timeline', 'Chronologie', '時系列', '타임라인', '时间线', '時間軸'),
  'plot-tree': text(
    'Plot tree',
    'Arbre d’intrigue',
    'プロットツリー',
    '플롯 트리',
    '情节树',
    '情節樹',
  ),
  'character-arc': text(
    'Character arc',
    'Arc de personnage',
    'キャラクターアーク',
    '캐릭터 아크',
    '人物弧光',
    '人物弧光',
  ),
};

/** The title of a new map when the user does not type one. */
export function defaultMapTitle(template: MapTemplate, locale: Locale): string {
  return MAP_TITLES[template][locale];
}

const COPY_SUFFIX = text(' (copy)', ' (copie)', '（コピー）', ' (사본)', '（副本）', '（副本）');

/** The title of a duplicated section or map; the caller cuts it to the field's length limit. */
export function copyTitle(title: string, locale: Locale): string {
  return `${title}${COPY_SUFFIX[locale]}`;
}

const FRONT_MATTER = text('Front matter', 'Pages liminaires', '前付け', '머리말', '前言', '前言');

export function frontMatterTitle(locale: Locale): string {
  return FRONT_MATTER[locale];
}

/** `{date}` is replaced by `YYYY-MM-DD`. */
const RESTORED_SUFFIX = text(
  ' (restored {date})',
  ' (restauré le {date})',
  '（{date}に復元）',
  ' ({date} 복원)',
  '（恢复于 {date}）',
  '（還原於 {date}）',
);

/** Appended to the title of a restored book whose title is already taken; `date` is `YYYY-MM-DD`. */
export function restoredSuffix(date: string, locale: Locale): string {
  return RESTORED_SUFFIX[locale].replace('{date}', date);
}

const UNTITLED = text(
  '(untitled)',
  '(sans titre)',
  '（無題）',
  '(제목 없음)',
  '（无标题）',
  '（無標題）',
);

/** The placeholder for a section without a title, in exports. The interface has its own message. */
export function untitledLabel(locale: Locale): string {
  return UNTITLED[locale];
}

const IMAGE_LABEL = text('Image', 'Illustration', '挿絵', '삽화', '插图', '插圖');
/** French puts a no-break space before the colon; Chinese and Japanese use a full-width one. */
const IMAGE_COLON = text(': ', '\u00a0: ', '：', ': ', '：', '：');

/** The line an image becomes in a text export (IMG-11): `[Image: caption]`, or `[Image]` without one. */
export function imagePlaceholder(caption: string, locale: Locale): string {
  const label = IMAGE_LABEL[locale];
  const body = caption.replace(/\s+/g, ' ').trim();
  return body === '' ? `[${label}]` : `[${label}${IMAGE_COLON[locale]}${body}]`;
}

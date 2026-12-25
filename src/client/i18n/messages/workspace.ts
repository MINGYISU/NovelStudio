export const en = {
  // WorkspacePage
  'workspace.topbar.library': 'Library',
  'workspace.bookOpenFailed': 'This book could not be opened.',
  'workspace.bookTrashed': 'This book is in the trash. Restore it from the library to open it.',
  'workspace.focus.exit': 'Exit focus mode',
  'workspace.focus.enter': 'Focus mode',
  'workspace.topbar.views': 'Views',
  'workspace.topbar.manuscript': 'Manuscript',
  'workspace.topbar.maps': 'Story Maps',
  'workspace.topbar.foreshadow': 'Foreshadowing',
  'workspace.topbar.codex': 'Codex',
  'workspace.topbar.structure': 'Structure',
  'workspace.topbar.bookMenu': 'Book menu',
  'workspace.menu.findReplace': 'Find and replace in book…',
  'workspace.menu.exportMarkdown': 'Export Markdown',
  'workspace.menu.exportText': 'Export plain text',
  'workspace.menu.exportColdBackup': 'Export cold backup…',
  'workspace.menu.settings': 'Settings',
  'workspace.manuscriptLoadFailed': 'The manuscript could not be loaded.',
  'workspace.selectSection': 'Select a section to start writing.',

  // Sidebar
  'manuscript.sidebar.title': 'Manuscript',
  'manuscript.sidebar.addSection': 'Add section',
  'manuscript.sidebar.newKind': 'New {kind}',
  'manuscript.sidebar.empty': 'No sections yet. Use + to add the first one.',
  'manuscript.sidebar.trash': 'Trash',
  'manuscript.sidebar.trashWithCount': 'Trash ({count})',

  // TreeRow
  'manuscript.tree.collapse': 'Collapse',
  'manuscript.tree.expand': 'Expand',
  'manuscript.tree.status': 'Status: {status}',
  'manuscript.tree.warnings.one': '{count} foreshadowing warning',
  'manuscript.tree.warnings.other': '{count} foreshadowing warnings',
  'manuscript.tree.words': '{count} w',
  'manuscript.tree.addAfter': 'Add {kind} after',
  'manuscript.tree.addInside': 'Add {kind} inside',
  'manuscript.tree.newAfter': 'New {kind} after',
  'manuscript.tree.newInside': 'New {kind} inside',
  'manuscript.tree.child': 'child',
  'manuscript.tree.unnumber': 'Unnumber',
  'manuscript.tree.number': 'Number',
  'manuscript.tree.moveToTrash': 'Move to trash',
  'manuscript.tree.sectionTitle': 'Section title',

  // DetailsPanel
  'manuscript.details.label': 'Section details',
  'manuscript.details.empty': 'Select a section to see its details.',
  'manuscript.details.title': 'Title',
  'manuscript.details.status': 'Status',
  'manuscript.details.numbered': 'Numbered',
  'manuscript.details.synopsis': 'Synopsis',
  'manuscript.details.saveFailed': 'The change was not saved.',

  // StructureDialog
  'manuscript.structure.title': 'Structure settings',
  'manuscript.structure.description':
    'Labels and number formats for this book. Use {n}, {n:roman}, {n:roman-lower}, {n:cn} or {n:alpha}.',
  'manuscript.structure.preset': 'Preset:',
  'manuscript.structure.presetEnglish': 'English',
  'manuscript.structure.presetChinese': 'Chinese (中文)',
  'manuscript.structure.label': 'Label',
  'manuscript.structure.format': 'Format',
  'manuscript.structure.separator': 'Separator',
  'manuscript.structure.restartWithin': 'Restart within',
  'manuscript.structure.scopeBook': 'book',
  'manuscript.structure.numberedByDefault': 'Numbered by default',
  'manuscript.structure.preview': 'Preview: {text}',
  'manuscript.structure.sampleTitle': 'Title',
  'manuscript.structure.invalid': 'These settings are not valid.',

  // TrashDialog
  'manuscript.trash.title': 'Trash',
  'manuscript.trash.description':
    'A restored section goes back to the end of its original parent, or to the end of the book if that parent is gone or itself in the trash.',
  'manuscript.trash.empty': 'The trash is empty.',
  'manuscript.trash.list': 'Trashed sections',
  'manuscript.trash.deleted': 'Deleted {date}',
  'manuscript.trash.sections.one': '{count} section',
  'manuscript.trash.sections.other': '{count} sections',

  // NoticeBar, Resizer
  'manuscript.notice.dismiss': 'Dismiss',
  'manuscript.resizer.label': 'Resize sidebar',

  // useTreeActions
  'manuscript.action.moveFailed': 'The move was not saved and has been reverted.',
  'manuscript.action.undoFailed': 'Could not undo the move.',
  'manuscript.action.createFailed': 'Could not create the section.',
  'manuscript.action.duplicateFailed': 'Could not duplicate the section.',
  'manuscript.action.renameFailed':
    'The new title was not saved. What you typed is kept: rename the section again to retry.',
  'manuscript.action.numberingFailed': 'Could not change numbering.',
  'manuscript.action.trashUnsaved':
    'Could not save the latest text, so the section was not moved to the trash.',
  'manuscript.action.trashFailed': 'Could not move the section to the trash.',
  'manuscript.action.trashed': 'Moved “{title}” to the trash.',
  'manuscript.action.untitledSection': 'untitled section',
  'manuscript.action.restoreFailed': 'Could not restore the section.',

  // FindReplaceDialog
  'search.findReplace.title': 'Find and replace in book',
  'search.findReplace.description':
    'Matches are found inside one stretch of formatting, so a phrase that is partly bold is not matched. A snapshot of every changed section is saved first.',
  'search.findReplace.find': 'Find',
  'search.findReplace.replaceWith': 'Replace with',
  'search.findReplace.matchCase': 'Match case',
  'search.findReplace.searching': 'Searching…',
  'search.findReplace.findAll': 'Find all',
  'search.findReplace.noMatches': 'No matches for “{query}”.',
  'search.findReplace.matches.one': '{count} match',
  'search.findReplace.matches.other': '{count} matches',
  'search.findReplace.sections.one': '{count} section',
  'search.findReplace.sections.other': '{count} sections',
  'search.findReplace.summary': '{matches} in {sections}',
  'search.findReplace.resultsLabel': 'Matches by section',
  'search.findReplace.replaceIn': 'Replace in {title}',
  'search.findReplace.sectionFallback': 'section',
  'search.findReplace.skipped.one': '{count} section has unreadable text and was not searched.',
  'search.findReplace.skipped.other':
    '{count} sections have unreadable text and were not searched.',
  'search.findReplace.replaced':
    'Replaced {matches} in {sections}. Earlier versions are in each section’s snapshots.',
  'search.findReplace.replacing': 'Replacing…',
  'search.findReplace.replaceMatches': '{count}',
  'search.findReplace.replaceButton': 'Replace {matches} in {sections}',
  'search.findReplace.unsaved': 'Some text is not saved yet: {message}',
  'search.findReplace.stale': 'A section was changed elsewhere. Reload it before replacing.',
} as const;

export const zh: Record<keyof typeof en, string> = {
  // WorkspacePage
  'workspace.topbar.library': '书库',
  'workspace.bookOpenFailed': '无法打开这部作品。',
  'workspace.bookTrashed': '这部作品在回收站中。请先在书库中恢复，再打开。',
  'workspace.focus.exit': '退出专注模式',
  'workspace.focus.enter': '专注模式',
  'workspace.topbar.views': '视图',
  'workspace.topbar.manuscript': '正文',
  'workspace.topbar.maps': '故事图',
  'workspace.topbar.foreshadow': '伏笔',
  'workspace.topbar.codex': '设定集',
  'workspace.topbar.structure': '结构',
  'workspace.topbar.bookMenu': '作品菜单',
  'workspace.menu.findReplace': '在作品中查找和替换…',
  'workspace.menu.exportMarkdown': '导出 Markdown',
  'workspace.menu.exportText': '导出纯文本',
  'workspace.menu.exportColdBackup': '导出冷备份…',
  'workspace.menu.settings': '设置',
  'workspace.manuscriptLoadFailed': '无法加载正文。',
  'workspace.selectSection': '选择一个章节，开始写作。',

  // Sidebar
  'manuscript.sidebar.title': '正文',
  'manuscript.sidebar.addSection': '添加章节',
  'manuscript.sidebar.newKind': '新建{kind}',
  'manuscript.sidebar.empty': '还没有章节。点击 + 添加第一个。',
  'manuscript.sidebar.trash': '回收站',
  'manuscript.sidebar.trashWithCount': '回收站（{count}）',

  // TreeRow
  'manuscript.tree.collapse': '折叠',
  'manuscript.tree.expand': '展开',
  'manuscript.tree.status': '状态：{status}',
  'manuscript.tree.warnings.one': '{count} 条伏笔提醒',
  'manuscript.tree.warnings.other': '{count} 条伏笔提醒',
  'manuscript.tree.words': '{count} 字',
  'manuscript.tree.addAfter': '在后面添加{kind}',
  'manuscript.tree.addInside': '在内部添加{kind}',
  'manuscript.tree.newAfter': '在后面新建{kind}',
  'manuscript.tree.newInside': '在内部新建{kind}',
  'manuscript.tree.child': '子项',
  'manuscript.tree.unnumber': '取消编号',
  'manuscript.tree.number': '编号',
  'manuscript.tree.moveToTrash': '移到回收站',
  'manuscript.tree.sectionTitle': '章节标题',

  // DetailsPanel
  'manuscript.details.label': '章节详情',
  'manuscript.details.empty': '选择一个章节，查看详情。',
  'manuscript.details.title': '标题',
  'manuscript.details.status': '状态',
  'manuscript.details.numbered': '编号',
  'manuscript.details.synopsis': '梗概',
  'manuscript.details.saveFailed': '更改未能保存。',

  // StructureDialog
  'manuscript.structure.title': '结构设置',
  'manuscript.structure.description':
    '本作品的标签与编号格式。可使用 {n}、{n:roman}、{n:roman-lower}、{n:cn} 或 {n:alpha}。',
  'manuscript.structure.preset': '预设：',
  'manuscript.structure.presetEnglish': 'English（英文）',
  'manuscript.structure.presetChinese': '中文',
  'manuscript.structure.label': '标签',
  'manuscript.structure.format': '格式',
  'manuscript.structure.separator': '分隔符',
  'manuscript.structure.restartWithin': '重新计数范围',
  'manuscript.structure.scopeBook': '作品',
  'manuscript.structure.numberedByDefault': '默认编号',
  'manuscript.structure.preview': '预览：{text}',
  'manuscript.structure.sampleTitle': '标题',
  'manuscript.structure.invalid': '这些设置无效。',

  // TrashDialog
  'manuscript.trash.title': '回收站',
  'manuscript.trash.description':
    '恢复后的章节会回到原来所属章节的末尾；如果原所属章节已不存在或也在回收站中，则回到作品末尾。',
  'manuscript.trash.empty': '回收站是空的。',
  'manuscript.trash.list': '回收站中的章节',
  'manuscript.trash.deleted': '删除于 {date}',
  'manuscript.trash.sections.one': '{count} 个章节',
  'manuscript.trash.sections.other': '{count} 个章节',

  // NoticeBar, Resizer
  'manuscript.notice.dismiss': '关闭',
  'manuscript.resizer.label': '调整侧栏宽度',

  // useTreeActions
  'manuscript.action.moveFailed': '移动未能保存，已还原。',
  'manuscript.action.undoFailed': '无法撤销移动。',
  'manuscript.action.createFailed': '无法创建章节。',
  'manuscript.action.duplicateFailed': '无法复制章节。',
  'manuscript.action.renameFailed': '新标题未能保存。已保留你输入的内容，重新命名即可重试。',
  'manuscript.action.numberingFailed': '无法更改编号。',
  'manuscript.action.trashUnsaved': '无法保存最新文本，因此该章节没有移到回收站。',
  'manuscript.action.trashFailed': '无法将章节移到回收站。',
  'manuscript.action.trashed': '已将“{title}”移到回收站。',
  'manuscript.action.untitledSection': '无标题章节',
  'manuscript.action.restoreFailed': '无法恢复章节。',

  // FindReplaceDialog
  'search.findReplace.title': '在作品中查找和替换',
  'search.findReplace.description':
    '匹配只在同一段格式范围内进行，因此部分加粗的短语不会被匹配。替换前会为每个被修改的章节保存快照。',
  'search.findReplace.find': '查找',
  'search.findReplace.replaceWith': '替换为',
  'search.findReplace.matchCase': '区分大小写',
  'search.findReplace.searching': '正在搜索…',
  'search.findReplace.findAll': '查找全部',
  'search.findReplace.noMatches': '没有找到“{query}”。',
  'search.findReplace.matches.one': '{count} 处匹配',
  'search.findReplace.matches.other': '{count} 处匹配',
  'search.findReplace.sections.one': '{count} 个章节',
  'search.findReplace.sections.other': '{count} 个章节',
  'search.findReplace.summary': '{sections}中共有{matches}',
  'search.findReplace.resultsLabel': '按章节列出的匹配',
  'search.findReplace.replaceIn': '替换“{title}”中的匹配',
  'search.findReplace.sectionFallback': '章节',
  'search.findReplace.skipped.one': '有 {count} 个章节的文本无法读取，未被搜索。',
  'search.findReplace.skipped.other': '有 {count} 个章节的文本无法读取，未被搜索。',
  'search.findReplace.replaced': '已替换{sections}中的{matches}。更早的版本保存在各章节的快照中。',
  'search.findReplace.replacing': '正在替换…',
  'search.findReplace.replaceMatches': '{count} 处匹配',
  'search.findReplace.replaceButton': '替换{sections}中的{matches}',
  'search.findReplace.unsaved': '部分文本尚未保存：{message}',
  'search.findReplace.stale': '有章节已在别处被修改。请先重新加载，再进行替换。',
};

export const fr: Record<keyof typeof en, string> = {
  // WorkspacePage
  'workspace.topbar.library': 'Bibliothèque',
  'workspace.bookOpenFailed': 'Ce livre n’a pas pu être ouvert.',
  'workspace.bookTrashed':
    'Ce livre est dans la corbeille. Restaurez-le depuis la bibliothèque pour l’ouvrir.',
  'workspace.focus.exit': 'Quitter le mode concentration',
  'workspace.focus.enter': 'Mode concentration',
  'workspace.topbar.views': 'Vues',
  'workspace.topbar.manuscript': 'Manuscrit',
  'workspace.topbar.maps': 'Cartes',
  'workspace.topbar.foreshadow': 'Amorces',
  'workspace.topbar.codex': 'Codex',
  'workspace.topbar.structure': 'Structure',
  'workspace.topbar.bookMenu': 'Menu du livre',
  'workspace.menu.findReplace': 'Rechercher et remplacer dans le livre…',
  'workspace.menu.exportMarkdown': 'Exporter en Markdown',
  'workspace.menu.exportText': 'Exporter en texte brut',
  'workspace.menu.exportColdBackup': 'Exporter une sauvegarde à froid…',
  'workspace.menu.settings': 'Réglages',
  'workspace.manuscriptLoadFailed': 'Le manuscrit n’a pas pu être chargé.',
  'workspace.selectSection': 'Sélectionnez une section pour commencer à écrire.',

  // Sidebar
  'manuscript.sidebar.title': 'Manuscrit',
  'manuscript.sidebar.addSection': 'Ajouter une section',
  'manuscript.sidebar.newKind': 'Créer\u00a0: {kind}',
  'manuscript.sidebar.empty': 'Aucune section pour l’instant. Utilisez + pour ajouter la première.',
  'manuscript.sidebar.trash': 'Corbeille',
  'manuscript.sidebar.trashWithCount': 'Corbeille ({count})',

  // TreeRow
  'manuscript.tree.collapse': 'Replier',
  'manuscript.tree.expand': 'Déplier',
  'manuscript.tree.status': 'État\u00a0: {status}',
  'manuscript.tree.warnings.one': '{count} alerte d’amorce',
  'manuscript.tree.warnings.other': '{count} alertes d’amorce',
  'manuscript.tree.words': '{count} m',
  'manuscript.tree.addAfter': 'Ajouter après\u00a0: {kind}',
  'manuscript.tree.addInside': 'Ajouter à l’intérieur\u00a0: {kind}',
  'manuscript.tree.newAfter': 'Créer après\u00a0: {kind}',
  'manuscript.tree.newInside': 'Créer à l’intérieur\u00a0: {kind}',
  'manuscript.tree.child': 'sous-section',
  'manuscript.tree.unnumber': 'Retirer le numéro',
  'manuscript.tree.number': 'Numéroter',
  'manuscript.tree.moveToTrash': 'Placer dans la corbeille',
  'manuscript.tree.sectionTitle': 'Titre de la section',

  // DetailsPanel
  'manuscript.details.label': 'Détails de la section',
  'manuscript.details.empty': 'Sélectionnez une section pour voir ses détails.',
  'manuscript.details.title': 'Titre',
  'manuscript.details.status': 'État',
  'manuscript.details.numbered': 'Numérotée',
  'manuscript.details.synopsis': 'Synopsis',
  'manuscript.details.saveFailed': 'La modification n’a pas été enregistrée.',

  // StructureDialog
  'manuscript.structure.title': 'Réglages de structure',
  'manuscript.structure.description':
    'Libellés et formats de numérotation de ce livre. Utilisez {n}, {n:roman}, {n:roman-lower}, {n:cn} ou {n:alpha}.',
  'manuscript.structure.preset': 'Préréglage\u00a0:',
  'manuscript.structure.presetEnglish': 'Anglais',
  'manuscript.structure.presetChinese': 'Chinois (中文)',
  'manuscript.structure.label': 'Libellé',
  'manuscript.structure.format': 'Format',
  'manuscript.structure.separator': 'Séparateur',
  'manuscript.structure.restartWithin': 'Recommencer à chaque',
  'manuscript.structure.scopeBook': 'livre',
  'manuscript.structure.numberedByDefault': 'Numérotée par défaut',
  'manuscript.structure.preview': 'Aperçu\u00a0: {text}',
  'manuscript.structure.sampleTitle': 'Titre',
  'manuscript.structure.invalid': 'Ces réglages ne sont pas valides.',

  // TrashDialog
  'manuscript.trash.title': 'Corbeille',
  'manuscript.trash.description':
    'Une section restaurée revient à la fin de son parent d’origine, ou à la fin du livre si ce parent n’existe plus ou est lui-même dans la corbeille.',
  'manuscript.trash.empty': 'La corbeille est vide.',
  'manuscript.trash.list': 'Sections dans la corbeille',
  'manuscript.trash.deleted': 'Supprimée le {date}',
  'manuscript.trash.sections.one': '{count} section',
  'manuscript.trash.sections.other': '{count} sections',

  // NoticeBar, Resizer
  'manuscript.notice.dismiss': 'Ignorer',
  'manuscript.resizer.label': 'Redimensionner la barre latérale',

  // useTreeActions
  'manuscript.action.moveFailed': 'Le déplacement n’a pas été enregistré et a été annulé.',
  'manuscript.action.undoFailed': 'Impossible d’annuler le déplacement.',
  'manuscript.action.createFailed': 'Impossible de créer la section.',
  'manuscript.action.duplicateFailed': 'Impossible de dupliquer la section.',
  'manuscript.action.renameFailed':
    'Le nouveau titre n’a pas été enregistré. Votre saisie est conservée\u00a0: renommez à nouveau la section pour réessayer.',
  'manuscript.action.numberingFailed': 'Impossible de modifier la numérotation.',
  'manuscript.action.trashUnsaved':
    'Le dernier texte n’a pas pu être enregistré\u00a0: la section n’a donc pas été placée dans la corbeille.',
  'manuscript.action.trashFailed': 'Impossible de placer la section dans la corbeille.',
  'manuscript.action.trashed': '«\u00a0{title}\u00a0» a été placée dans la corbeille.',
  'manuscript.action.untitledSection': 'section sans titre',
  'manuscript.action.restoreFailed': 'Impossible de restaurer la section.',

  // FindReplaceDialog
  'search.findReplace.title': 'Rechercher et remplacer dans le livre',
  'search.findReplace.description':
    'La recherche porte sur chaque passage de mise en forme uniforme\u00a0: une expression en partie en gras n’est pas trouvée. Un instantané de chaque section modifiée est d’abord enregistré.',
  'search.findReplace.find': 'Rechercher',
  'search.findReplace.replaceWith': 'Remplacer par',
  'search.findReplace.matchCase': 'Respecter la casse',
  'search.findReplace.searching': 'Recherche…',
  'search.findReplace.findAll': 'Tout rechercher',
  'search.findReplace.noMatches': 'Aucun résultat pour «\u00a0{query}\u00a0».',
  'search.findReplace.matches.one': '{count} occurrence',
  'search.findReplace.matches.other': '{count} occurrences',
  'search.findReplace.sections.one': '{count} section',
  'search.findReplace.sections.other': '{count} sections',
  'search.findReplace.summary': '{matches} dans {sections}',
  'search.findReplace.resultsLabel': 'Résultats par section',
  'search.findReplace.replaceIn': 'Remplacer dans {title}',
  'search.findReplace.sectionFallback': 'section',
  'search.findReplace.skipped.one': '{count} section au texte illisible n’a pas été examinée.',
  'search.findReplace.skipped.other':
    '{count} sections au texte illisible n’ont pas été examinées.',
  'search.findReplace.replaced':
    'Remplacement terminé\u00a0: {matches} dans {sections}. Les versions précédentes sont dans les instantanés de chaque section.',
  'search.findReplace.replacing': 'Remplacement…',
  'search.findReplace.replaceMatches': '{count}',
  'search.findReplace.replaceButton': 'Remplacer {matches} dans {sections}',
  'search.findReplace.unsaved': 'Du texte n’est pas encore enregistré\u00a0: {message}',
  'search.findReplace.stale':
    'Une section a été modifiée ailleurs. Rechargez-la avant de remplacer.',
};

export const ja: Record<keyof typeof en, string> = {
  // WorkspacePage
  'workspace.topbar.library': 'ライブラリ',
  'workspace.bookOpenFailed': 'この作品を開けませんでした。',
  'workspace.bookTrashed': 'この作品はゴミ箱にあります。開くにはライブラリから復元してください。',
  'workspace.focus.exit': '集中モードを終了',
  'workspace.focus.enter': '集中モード',
  'workspace.topbar.views': '表示の切り替え',
  'workspace.topbar.manuscript': '本文',
  'workspace.topbar.maps': 'ストーリーマップ',
  'workspace.topbar.foreshadow': '伏線',
  'workspace.topbar.codex': '設定集',
  'workspace.topbar.structure': '構成',
  'workspace.topbar.bookMenu': '作品メニュー',
  'workspace.menu.findReplace': '作品内を検索・置換…',
  'workspace.menu.exportMarkdown': 'Markdown でエクスポート',
  'workspace.menu.exportText': 'プレーンテキストでエクスポート',
  'workspace.menu.exportColdBackup': 'コールドバックアップをエクスポート…',
  'workspace.menu.settings': '設定',
  'workspace.manuscriptLoadFailed': '本文を読み込めませんでした。',
  'workspace.selectSection': 'セクションを選んで書き始めましょう。',

  // Sidebar
  'manuscript.sidebar.title': '本文',
  'manuscript.sidebar.addSection': 'セクションを追加',
  'manuscript.sidebar.newKind': '{kind}を新規作成',
  'manuscript.sidebar.empty':
    'まだセクションがありません。+ で最初のセクションを追加してください。',
  'manuscript.sidebar.trash': 'ゴミ箱',
  'manuscript.sidebar.trashWithCount': 'ゴミ箱（{count}）',

  // TreeRow
  'manuscript.tree.collapse': '折りたたむ',
  'manuscript.tree.expand': '展開',
  'manuscript.tree.status': '状態：{status}',
  'manuscript.tree.warnings.one': '伏線の警告 {count} 件',
  'manuscript.tree.warnings.other': '伏線の警告 {count} 件',
  'manuscript.tree.words': '{count}字',
  'manuscript.tree.addAfter': '後に{kind}を追加',
  'manuscript.tree.addInside': '中に{kind}を追加',
  'manuscript.tree.newAfter': '後に{kind}を新規作成',
  'manuscript.tree.newInside': '中に{kind}を新規作成',
  'manuscript.tree.child': '子セクション',
  'manuscript.tree.unnumber': '番号を外す',
  'manuscript.tree.number': '番号を付ける',
  'manuscript.tree.moveToTrash': 'ゴミ箱に移動',
  'manuscript.tree.sectionTitle': 'セクションのタイトル',

  // DetailsPanel
  'manuscript.details.label': 'セクションの詳細',
  'manuscript.details.empty': 'セクションを選ぶと詳細が表示されます。',
  'manuscript.details.title': 'タイトル',
  'manuscript.details.status': '状態',
  'manuscript.details.numbered': '番号を付ける',
  'manuscript.details.synopsis': 'あらすじ',
  'manuscript.details.saveFailed': '変更は保存されませんでした。',

  // StructureDialog
  'manuscript.structure.title': '構成の設定',
  'manuscript.structure.description':
    'この作品の呼び名と番号の形式です。{n}、{n:roman}、{n:roman-lower}、{n:cn}、{n:alpha} が使えます。',
  'manuscript.structure.preset': 'プリセット：',
  'manuscript.structure.presetEnglish': '英語',
  'manuscript.structure.presetChinese': '中国語（中文）',
  'manuscript.structure.label': '呼び名',
  'manuscript.structure.format': '形式',
  'manuscript.structure.separator': '区切り',
  'manuscript.structure.restartWithin': '番号を振り直す単位',
  'manuscript.structure.scopeBook': '作品',
  'manuscript.structure.numberedByDefault': '初期状態で番号を付ける',
  'manuscript.structure.preview': 'プレビュー：{text}',
  'manuscript.structure.sampleTitle': 'タイトル',
  'manuscript.structure.invalid': 'この設定は正しくありません。',

  // TrashDialog
  'manuscript.trash.title': 'ゴミ箱',
  'manuscript.trash.description':
    '復元したセクションは元の親の末尾に戻ります。親がないか、親もゴミ箱にある場合は、作品の末尾に戻ります。',
  'manuscript.trash.empty': 'ゴミ箱は空です。',
  'manuscript.trash.list': 'ゴミ箱内のセクション',
  'manuscript.trash.deleted': '削除日：{date}',
  'manuscript.trash.sections.one': '{count} セクション',
  'manuscript.trash.sections.other': '{count} セクション',

  // NoticeBar, Resizer
  'manuscript.notice.dismiss': '閉じる',
  'manuscript.resizer.label': 'サイドバーの幅を調整',

  // useTreeActions
  'manuscript.action.moveFailed': '移動を保存できなかったため、元に戻しました。',
  'manuscript.action.undoFailed': '移動を取り消せませんでした。',
  'manuscript.action.createFailed': 'セクションを作成できませんでした。',
  'manuscript.action.duplicateFailed': 'セクションを複製できませんでした。',
  'manuscript.action.renameFailed':
    '新しいタイトルは保存されませんでした。入力内容は残っているので、もう一度名前を変更して再試行してください。',
  'manuscript.action.numberingFailed': '番号を変更できませんでした。',
  'manuscript.action.trashUnsaved':
    '最新の本文を保存できなかったため、セクションはゴミ箱に移動しませんでした。',
  'manuscript.action.trashFailed': 'セクションをゴミ箱に移動できませんでした。',
  'manuscript.action.trashed': '「{title}」をゴミ箱に移動しました。',
  'manuscript.action.untitledSection': '無題のセクション',
  'manuscript.action.restoreFailed': 'セクションを復元できませんでした。',

  // FindReplaceDialog
  'search.findReplace.title': '作品内を検索・置換',
  'search.findReplace.description':
    '検索は同じ書式が続く範囲ごとに行うため、一部だけ太字の語句は一致しません。変更する各セクションのスナップショットを先に保存します。',
  'search.findReplace.find': '検索',
  'search.findReplace.replaceWith': '置換後の文字列',
  'search.findReplace.matchCase': '大文字と小文字を区別',
  'search.findReplace.searching': '検索中…',
  'search.findReplace.findAll': 'すべて検索',
  'search.findReplace.noMatches': '「{query}」は見つかりません。',
  'search.findReplace.matches.one': '{count} 件の一致',
  'search.findReplace.matches.other': '{count} 件の一致',
  'search.findReplace.sections.one': '{count} セクション',
  'search.findReplace.sections.other': '{count} セクション',
  'search.findReplace.summary': '{sections}に{matches}',
  'search.findReplace.resultsLabel': 'セクションごとの一致',
  'search.findReplace.replaceIn': '「{title}」内を置換',
  'search.findReplace.sectionFallback': 'セクション',
  'search.findReplace.skipped.one':
    '{count} セクションは本文を読み取れないため、検索していません。',
  'search.findReplace.skipped.other':
    '{count} セクションは本文を読み取れないため、検索していません。',
  'search.findReplace.replaced':
    '{sections}で{matches}を置換しました。以前の版は各セクションのスナップショットにあります。',
  'search.findReplace.replacing': '置換中…',
  'search.findReplace.replaceMatches': '{count} 件',
  'search.findReplace.replaceButton': '{sections}の{matches}を置換',
  'search.findReplace.unsaved': '未保存の本文があります：{message}',
  'search.findReplace.stale':
    '別の場所で変更されたセクションがあります。再読み込みしてから置換してください。',
};

export const ko: Record<keyof typeof en, string> = {
  // WorkspacePage
  'workspace.topbar.library': '서재',
  'workspace.bookOpenFailed': '이 작품을 열 수 없습니다.',
  'workspace.bookTrashed': '이 작품은 휴지통에 있습니다. 열려면 서재에서 복원하세요.',
  'workspace.focus.exit': '집중 모드 끝내기',
  'workspace.focus.enter': '집중 모드',
  'workspace.topbar.views': '보기',
  'workspace.topbar.manuscript': '원고',
  'workspace.topbar.maps': '스토리 맵',
  'workspace.topbar.foreshadow': '복선',
  'workspace.topbar.codex': '설정집',
  'workspace.topbar.structure': '구조',
  'workspace.topbar.bookMenu': '작품 메뉴',
  'workspace.menu.findReplace': '작품에서 찾아 바꾸기…',
  'workspace.menu.exportMarkdown': 'Markdown으로 내보내기',
  'workspace.menu.exportText': '일반 텍스트로 내보내기',
  'workspace.menu.exportColdBackup': '콜드 백업 내보내기…',
  'workspace.menu.settings': '설정',
  'workspace.manuscriptLoadFailed': '원고를 불러올 수 없습니다.',
  'workspace.selectSection': '섹션을 선택해 글쓰기를 시작하세요.',

  // Sidebar
  'manuscript.sidebar.title': '원고',
  'manuscript.sidebar.addSection': '섹션 추가',
  'manuscript.sidebar.newKind': '새 {kind}',
  'manuscript.sidebar.empty': '아직 섹션이 없습니다. + 버튼으로 첫 섹션을 추가하세요.',
  'manuscript.sidebar.trash': '휴지통',
  'manuscript.sidebar.trashWithCount': '휴지통({count})',

  // TreeRow
  'manuscript.tree.collapse': '접기',
  'manuscript.tree.expand': '펼치기',
  'manuscript.tree.status': '상태: {status}',
  'manuscript.tree.warnings.one': '복선 경고 {count}개',
  'manuscript.tree.warnings.other': '복선 경고 {count}개',
  'manuscript.tree.words': '{count}자',
  'manuscript.tree.addAfter': '뒤에 {kind} 추가',
  'manuscript.tree.addInside': '안에 {kind} 추가',
  'manuscript.tree.newAfter': '뒤에 새 {kind}',
  'manuscript.tree.newInside': '안에 새 {kind}',
  'manuscript.tree.child': '하위 섹션',
  'manuscript.tree.unnumber': '번호 빼기',
  'manuscript.tree.number': '번호 매기기',
  'manuscript.tree.moveToTrash': '휴지통으로 이동',
  'manuscript.tree.sectionTitle': '섹션 제목',

  // DetailsPanel
  'manuscript.details.label': '섹션 정보',
  'manuscript.details.empty': '섹션을 선택하면 정보가 표시됩니다.',
  'manuscript.details.title': '제목',
  'manuscript.details.status': '상태',
  'manuscript.details.numbered': '번호 매기기',
  'manuscript.details.synopsis': '시놉시스',
  'manuscript.details.saveFailed': '변경 사항이 저장되지 않았습니다.',

  // StructureDialog
  'manuscript.structure.title': '구조 설정',
  'manuscript.structure.description':
    '이 작품의 이름표와 번호 형식입니다. {n}, {n:roman}, {n:roman-lower}, {n:cn}, {n:alpha}를 쓸 수 있습니다.',
  'manuscript.structure.preset': '프리셋:',
  'manuscript.structure.presetEnglish': '영어',
  'manuscript.structure.presetChinese': '중국어(中文)',
  'manuscript.structure.label': '이름',
  'manuscript.structure.format': '형식',
  'manuscript.structure.separator': '구분 기호',
  'manuscript.structure.restartWithin': '번호를 다시 시작하는 단위',
  'manuscript.structure.scopeBook': '작품',
  'manuscript.structure.numberedByDefault': '기본으로 번호 매기기',
  'manuscript.structure.preview': '미리 보기: {text}',
  'manuscript.structure.sampleTitle': '제목',
  'manuscript.structure.invalid': '올바르지 않은 설정입니다.',

  // TrashDialog
  'manuscript.trash.title': '휴지통',
  'manuscript.trash.description':
    '복원한 섹션은 원래 상위 항목의 끝으로 돌아갑니다. 상위 항목이 없거나 휴지통에 있으면 작품의 끝으로 돌아갑니다.',
  'manuscript.trash.empty': '휴지통이 비어 있습니다.',
  'manuscript.trash.list': '휴지통의 섹션',
  'manuscript.trash.deleted': '{date} 삭제',
  'manuscript.trash.sections.one': '섹션 {count}개',
  'manuscript.trash.sections.other': '섹션 {count}개',

  // NoticeBar, Resizer
  'manuscript.notice.dismiss': '닫기',
  'manuscript.resizer.label': '사이드바 너비 조절',

  // useTreeActions
  'manuscript.action.moveFailed': '이동이 저장되지 않아 되돌렸습니다.',
  'manuscript.action.undoFailed': '이동을 실행 취소할 수 없습니다.',
  'manuscript.action.createFailed': '섹션을 만들 수 없습니다.',
  'manuscript.action.duplicateFailed': '섹션을 복제할 수 없습니다.',
  'manuscript.action.renameFailed':
    '새 제목이 저장되지 않았습니다. 입력한 내용은 남아 있으니 이름을 다시 바꿔 재시도하세요.',
  'manuscript.action.numberingFailed': '번호 설정을 바꿀 수 없습니다.',
  'manuscript.action.trashUnsaved':
    '최신 본문을 저장할 수 없어 섹션을 휴지통으로 옮기지 않았습니다.',
  'manuscript.action.trashFailed': '섹션을 휴지통으로 옮길 수 없습니다.',
  'manuscript.action.trashed': '‘{title}’을(를) 휴지통으로 옮겼습니다.',
  'manuscript.action.untitledSection': '제목 없는 섹션',
  'manuscript.action.restoreFailed': '섹션을 복원할 수 없습니다.',

  // FindReplaceDialog
  'search.findReplace.title': '작품에서 찾아 바꾸기',
  'search.findReplace.description':
    '서식이 같은 구간 안에서만 찾으므로 일부만 굵게 된 어구는 찾지 못합니다. 바뀌는 섹션은 먼저 스냅샷을 저장합니다.',
  'search.findReplace.find': '찾기',
  'search.findReplace.replaceWith': '바꿀 내용',
  'search.findReplace.matchCase': '대소문자 구분',
  'search.findReplace.searching': '검색 중…',
  'search.findReplace.findAll': '모두 찾기',
  'search.findReplace.noMatches': '‘{query}’ 검색 결과가 없습니다.',
  'search.findReplace.matches.one': '일치 {count}건',
  'search.findReplace.matches.other': '일치 {count}건',
  'search.findReplace.sections.one': '섹션 {count}개',
  'search.findReplace.sections.other': '섹션 {count}개',
  'search.findReplace.summary': '{sections}에서 {matches}',
  'search.findReplace.resultsLabel': '섹션별 검색 결과',
  'search.findReplace.replaceIn': '‘{title}’에서 바꾸기',
  'search.findReplace.sectionFallback': '섹션',
  'search.findReplace.skipped.one': '본문을 읽을 수 없는 섹션 {count}개는 검색하지 않았습니다.',
  'search.findReplace.skipped.other': '본문을 읽을 수 없는 섹션 {count}개는 검색하지 않았습니다.',
  'search.findReplace.replaced':
    '{sections}에서 {matches}을 바꿨습니다. 이전 버전은 각 섹션의 스냅샷에 있습니다.',
  'search.findReplace.replacing': '바꾸는 중…',
  'search.findReplace.replaceMatches': '{count}건',
  'search.findReplace.replaceButton': '{sections}의 {matches} 바꾸기',
  'search.findReplace.unsaved': '아직 저장되지 않은 글이 있습니다: {message}',
  'search.findReplace.stale': '다른 곳에서 변경된 섹션이 있습니다. 새로 고친 뒤 바꾸세요.',
};

export const zhTW: Record<keyof typeof en, string> = {
  // WorkspacePage
  'workspace.topbar.library': '書庫',
  'workspace.bookOpenFailed': '無法開啟這部作品。',
  'workspace.bookTrashed': '這部作品在垃圾桶中。請先在書庫中還原，再開啟。',
  'workspace.focus.exit': '離開專注模式',
  'workspace.focus.enter': '專注模式',
  'workspace.topbar.views': '檢視',
  'workspace.topbar.manuscript': '正文',
  'workspace.topbar.maps': '故事圖',
  'workspace.topbar.foreshadow': '伏筆',
  'workspace.topbar.codex': '設定集',
  'workspace.topbar.structure': '結構',
  'workspace.topbar.bookMenu': '作品選單',
  'workspace.menu.findReplace': '在作品中尋找和取代…',
  'workspace.menu.exportMarkdown': '匯出 Markdown',
  'workspace.menu.exportText': '匯出純文字',
  'workspace.menu.exportColdBackup': '匯出冷備份…',
  'workspace.menu.settings': '設定',
  'workspace.manuscriptLoadFailed': '無法載入正文。',
  'workspace.selectSection': '選擇一個章節，開始寫作。',

  // Sidebar
  'manuscript.sidebar.title': '正文',
  'manuscript.sidebar.addSection': '新增章節',
  'manuscript.sidebar.newKind': '新增{kind}',
  'manuscript.sidebar.empty': '還沒有章節。按 + 新增第一個。',
  'manuscript.sidebar.trash': '垃圾桶',
  'manuscript.sidebar.trashWithCount': '垃圾桶（{count}）',

  // TreeRow
  'manuscript.tree.collapse': '收合',
  'manuscript.tree.expand': '展開',
  'manuscript.tree.status': '狀態：{status}',
  'manuscript.tree.warnings.one': '{count} 則伏筆提醒',
  'manuscript.tree.warnings.other': '{count} 則伏筆提醒',
  'manuscript.tree.words': '{count} 字',
  'manuscript.tree.addAfter': '在後面新增{kind}',
  'manuscript.tree.addInside': '在內部新增{kind}',
  'manuscript.tree.newAfter': '在後面建立{kind}',
  'manuscript.tree.newInside': '在內部建立{kind}',
  'manuscript.tree.child': '子項目',
  'manuscript.tree.unnumber': '取消編號',
  'manuscript.tree.number': '加上編號',
  'manuscript.tree.moveToTrash': '移到垃圾桶',
  'manuscript.tree.sectionTitle': '章節標題',

  // DetailsPanel
  'manuscript.details.label': '章節詳細資訊',
  'manuscript.details.empty': '選擇一個章節以查看詳細資訊。',
  'manuscript.details.title': '標題',
  'manuscript.details.status': '狀態',
  'manuscript.details.numbered': '編號',
  'manuscript.details.synopsis': '梗概',
  'manuscript.details.saveFailed': '變更未儲存。',

  // StructureDialog
  'manuscript.structure.title': '結構設定',
  'manuscript.structure.description':
    '本作品的標籤與編號格式。可使用 {n}、{n:roman}、{n:roman-lower}、{n:cn} 或 {n:alpha}。',
  'manuscript.structure.preset': '預設組合：',
  'manuscript.structure.presetEnglish': 'English（英文）',
  'manuscript.structure.presetChinese': '中文',
  'manuscript.structure.label': '標籤',
  'manuscript.structure.format': '格式',
  'manuscript.structure.separator': '分隔符號',
  'manuscript.structure.restartWithin': '重新編號範圍',
  'manuscript.structure.scopeBook': '作品',
  'manuscript.structure.numberedByDefault': '預設編號',
  'manuscript.structure.preview': '預覽：{text}',
  'manuscript.structure.sampleTitle': '標題',
  'manuscript.structure.invalid': '這些設定無效。',

  // TrashDialog
  'manuscript.trash.title': '垃圾桶',
  'manuscript.trash.description':
    '還原的章節會回到原上層的末尾；若原上層已不存在或也在垃圾桶中，則回到作品末尾。',
  'manuscript.trash.empty': '垃圾桶是空的。',
  'manuscript.trash.list': '垃圾桶中的章節',
  'manuscript.trash.deleted': '刪除於 {date}',
  'manuscript.trash.sections.one': '{count} 個章節',
  'manuscript.trash.sections.other': '{count} 個章節',

  // NoticeBar, Resizer
  'manuscript.notice.dismiss': '關閉',
  'manuscript.resizer.label': '調整側邊欄寬度',

  // useTreeActions
  'manuscript.action.moveFailed': '移動未能儲存，已復原。',
  'manuscript.action.undoFailed': '無法復原移動。',
  'manuscript.action.createFailed': '無法建立章節。',
  'manuscript.action.duplicateFailed': '無法建立章節副本。',
  'manuscript.action.renameFailed': '新標題未儲存。已保留你輸入的內容，重新命名即可重試。',
  'manuscript.action.numberingFailed': '無法變更編號。',
  'manuscript.action.trashUnsaved': '無法儲存最新內文，因此該章節沒有移到垃圾桶。',
  'manuscript.action.trashFailed': '無法將章節移到垃圾桶。',
  'manuscript.action.trashed': '已將「{title}」移到垃圾桶。',
  'manuscript.action.untitledSection': '無標題章節',
  'manuscript.action.restoreFailed': '無法還原章節。',

  // FindReplaceDialog
  'search.findReplace.title': '在作品中尋找和取代',
  'search.findReplace.description':
    '只在同一段格式範圍內比對，因此部分加粗的詞句不會被找到。取代前會為每個變更的章節儲存快照。',
  'search.findReplace.find': '尋找',
  'search.findReplace.replaceWith': '取代為',
  'search.findReplace.matchCase': '區分大小寫',
  'search.findReplace.searching': '正在搜尋…',
  'search.findReplace.findAll': '全部尋找',
  'search.findReplace.noMatches': '找不到「{query}」。',
  'search.findReplace.matches.one': '{count} 處符合',
  'search.findReplace.matches.other': '{count} 處符合',
  'search.findReplace.sections.one': '{count} 個章節',
  'search.findReplace.sections.other': '{count} 個章節',
  'search.findReplace.summary': '{sections}中共有{matches}',
  'search.findReplace.resultsLabel': '依章節列出的結果',
  'search.findReplace.replaceIn': '在「{title}」中取代',
  'search.findReplace.sectionFallback': '章節',
  'search.findReplace.skipped.one': '有 {count} 個章節的內文無法讀取，未搜尋。',
  'search.findReplace.skipped.other': '有 {count} 個章節的內文無法讀取，未搜尋。',
  'search.findReplace.replaced': '已取代{sections}中的{matches}。先前的版本保存在各章節的快照中。',
  'search.findReplace.replacing': '正在取代…',
  'search.findReplace.replaceMatches': '{count} 處',
  'search.findReplace.replaceButton': '取代{sections}中的{matches}',
  'search.findReplace.unsaved': '部分文字尚未儲存：{message}',
  'search.findReplace.stale': '有章節已在別處修改。請先重新載入，再進行取代。',
};

import type { MessageKey } from './en.ts';
import { ja as automation } from './messages/automation.ts';
import { ja as codex } from './messages/codex.ts';
import { ja as common } from './messages/common.ts';
import { ja as editor } from './messages/editor.ts';
import { ja as foreshadow } from './messages/foreshadow.ts';
import { ja as images } from './messages/images.ts';
import { ja as library } from './messages/library.ts';
import { ja as maps } from './messages/maps.ts';
import { ja as notes } from './messages/notes.ts';
import { ja as settings } from './messages/settings.ts';
import { ja as workspace } from './messages/workspace.ts';

/** A missing or extra key is a compile error. */
export const ja: Record<MessageKey, string> = {
  ...automation,
  ...common,
  ...library,
  ...settings,
  ...workspace,
  ...editor,
  ...codex,
  ...maps,
  ...foreshadow,
  ...images,
  ...notes,
};

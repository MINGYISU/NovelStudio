import type { MessageKey } from './en.ts';
import { fr as automation } from './messages/automation.ts';
import { fr as codex } from './messages/codex.ts';
import { fr as common } from './messages/common.ts';
import { fr as editor } from './messages/editor.ts';
import { fr as foreshadow } from './messages/foreshadow.ts';
import { fr as images } from './messages/images.ts';
import { fr as library } from './messages/library.ts';
import { fr as maps } from './messages/maps.ts';
import { fr as notes } from './messages/notes.ts';
import { fr as settings } from './messages/settings.ts';
import { fr as workspace } from './messages/workspace.ts';

/** A missing or extra key is a compile error. */
export const fr: Record<MessageKey, string> = {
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

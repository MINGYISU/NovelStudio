import type { MessageKey } from './en.ts';
import { ko as automation } from './messages/automation.ts';
import { ko as codex } from './messages/codex.ts';
import { ko as common } from './messages/common.ts';
import { ko as editor } from './messages/editor.ts';
import { ko as foreshadow } from './messages/foreshadow.ts';
import { ko as images } from './messages/images.ts';
import { ko as library } from './messages/library.ts';
import { ko as maps } from './messages/maps.ts';
import { ko as notes } from './messages/notes.ts';
import { ko as settings } from './messages/settings.ts';
import { ko as workspace } from './messages/workspace.ts';

/** A missing or extra key is a compile error. */
export const ko: Record<MessageKey, string> = {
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

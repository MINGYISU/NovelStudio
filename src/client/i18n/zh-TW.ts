import type { MessageKey } from './en.ts';
import { zhTW as automation } from './messages/automation.ts';
import { zhTW as codex } from './messages/codex.ts';
import { zhTW as common } from './messages/common.ts';
import { zhTW as editor } from './messages/editor.ts';
import { zhTW as foreshadow } from './messages/foreshadow.ts';
import { zhTW as images } from './messages/images.ts';
import { zhTW as library } from './messages/library.ts';
import { zhTW as maps } from './messages/maps.ts';
import { zhTW as notes } from './messages/notes.ts';
import { zhTW as settings } from './messages/settings.ts';
import { zhTW as workspace } from './messages/workspace.ts';

/** A missing or extra key is a compile error. */
export const zhTW: Record<MessageKey, string> = {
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

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const eslint = new ESLint({ cwd: root });

async function literalTextErrors(body: string): Promise<number> {
  const [result] = await eslint.lintText(`export const Probe = () => ${body};\n`, {
    filePath: path.join(root, 'src/client/LintProbe.tsx'),
  });
  return result!.messages.filter((m) => m.ruleId === 'no-restricted-syntax').length;
}

describe('the hardcoded-text lint rule (I18N-09)', () => {
  it.each(['Save', 'Éé', '保存', '儲存', 'ほぞん', 'ホゾン', '저장'])(
    'rejects the literal %s in text and in a label',
    async (word) => {
      expect(await literalTextErrors(`<p>${word}</p>`)).toBe(1);
      expect(await literalTextErrors(`<button aria-label="${word}" />`)).toBe(1);
    },
  );

  it('allows symbols and translated text', async () => {
    expect(await literalTextErrors(`<p>× · — 1</p>`)).toBe(0);
  });
});

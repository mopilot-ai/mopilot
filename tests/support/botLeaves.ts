// Stands in for the Bots page's leaf parts that reach the whole app (the agent line's sign-in and usage way on): a page test that mocks the store narrowly mounts the page without them; their own tests mount them for real.
import { createElement as h } from 'react';

/** Markdown brings the app's styles, which Node cannot load: a page test reads its words plain. */
export function stubWords(mock: Mocker) {
  mock.module('../../src/components/markdown/Markdown.tsx', {
    namedExports: { Markdown: ({ text }: { text: string }) => h('div', { className: 'md' }, text) },
  });
}

type Mocker = { module: (specifier: string, options: { namedExports: Record<string, unknown> }) => unknown };

export function stubBotLeaves(mock: Mocker) {
  stubWords(mock);
  mock.module('../../src/components/bots/BotAgentLine.tsx', {
    namedExports: { BotAgentLine: () => h('span', { 'data-agent-line': true }) },
  });
  mock.module('../../src/components/bots/useBotModels.ts', { namedExports: { useBotModels: () => [{ id: 'gpt-x', label: 'GPT X' }] } });
  // the permission control is the composer's own menu: a page test sees its button, a test of its own opens it
  mock.module('../../src/components/bots/BotPermission.tsx', {
    namedExports: {
      BotPermission: ({ value, onChange }: { value: string; onChange: (mode: string) => void }) =>
        h(
          'button',
          { type: 'button', 'aria-label': 'Change permissions', onClick: () => onChange(value === 'read-only' ? 'default' : 'read-only') },
          value,
        ),
    },
  });
}

// Two controls every phone page takes from the design system, not from react-native: the text field (React Native's writes each letter back, which loses
// or moves the ones typed meanwhile) and the switch (its colours are chosen once, or its thumb disappears on a light track in the dark). And one way to put
// the keyboard away with a tap, which leaves it to a field that was tapped.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

/** Where React Native's own may stand: the control itself, and a text that is only read and selected. */
const OWN: Record<string, string[]> = {
  TextInput: ['mobile/src/ui/ds/TextInput.tsx', 'mobile/src/components/SelectText.tsx'],
  Switch: ['mobile/src/ui/ds/Switch.tsx'],
};

for (const [control, allowed] of Object.entries(OWN))
  test(`no page takes ${control} from react-native`, () => {
    const files = globSync('mobile/src/**/*.{ts,tsx}').filter((file) => !allowed.includes(file));
    assert.ok(files.length > 200, 'the phone’s sources were found');
    const wrong = files.filter((file) =>
      [...readFileSync(file, 'utf8').matchAll(/import \{([^}]*)\} from 'react-native';/g)].some((m) =>
        m[1]!.split(',').some((name) => name.trim() === control),
      ),
    );
    assert.deepEqual(wrong, [], `use ui/ds/${control}`);
  });

test('a lifted finger puts the keyboard away through chat/tapAway alone', () => {
  // a handler of its own took the keyboard from the field that finger had just opened: an agent's question could not be answered in your own words
  const wrong = globSync('mobile/src/**/*.{ts,tsx}').filter(
    (file) =>
      !file.endsWith('chat/tapAway.ts') &&
      /onTouchEnd(?:=\{|: ?)(?:[^\n]*\n){0,3}?[^\n]*Keyboard\.dismiss/.test(readFileSync(file, 'utf8')),
  );
  assert.deepEqual(wrong, [], 'use tapAway from chat/tapAway');
});

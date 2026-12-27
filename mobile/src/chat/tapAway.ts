// A tap on a chat's messages puts the keyboard away. A tap on a field among them (your own words for a question, a message being changed) has just opened it or moves the caret: it stays.
import { Keyboard } from 'react-native';
import { focusedField } from '../ui/ds/TextInput';

export function tapAway(event?: { target?: unknown }) {
  const field = focusedField();
  if (!field || field !== event?.target) Keyboard.dismiss();
}

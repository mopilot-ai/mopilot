"use strict";

// No `react-native` import here: the web build shares this file. Native color
// processing lives in `normalizeColor.ts` and is passed in by the native callers.

/**
 * Turns a user color string into the value the renderer takes (a processed
 * native color, or a CSS string on web); undefined when missing or invalid.
 */

/** Web colors are CSS strings, used as written. */
export const passthroughColor = color => color || undefined;
export function mergeSubStyle(defaultStyle, userStyle, normalizeColor) {
  if (!userStyle) return defaultStyle;
  const result = {
    ...defaultStyle,
    ...userStyle
  };
  for (const key in result) {
    const defaultValue = defaultStyle[key];
    const userValue = userStyle[key];
    if (typeof defaultValue === 'object' && defaultValue !== null && !Array.isArray(defaultValue) && typeof userValue === 'object' && userValue !== null && !Array.isArray(userValue)) {
      result[key] = {
        ...defaultValue,
        ...userValue
      };
    }
    if (key.toLowerCase().includes('color')) {
      const value = result[key];
      if (typeof value === 'string') {
        result[key] = normalizeColor(value) ?? defaultValue;
      } else if (value === undefined || value === null) {
        result[key] = defaultValue;
      }
    }
  }
  return result;
}

// Sub-styles nest (linkVariants -> variant -> pill), so compare structurally all the way down.
function isSubStyleEqual(a, b) {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    // `{ pill: undefined }` and `{ inlineIcon: {...} }` have as many keys, so check each is in both.
    if (!(key in b)) return false;
    const valueA = a[key];
    const valueB = b[key];
    if (valueA === valueB) continue;
    if (typeof valueA === 'object' && valueA !== null && typeof valueB === 'object' && valueB !== null && isSubStyleEqual(valueA, valueB)) {
      continue;
    }
    return false;
  }
  return true;
}
export function isStyleEqual(a, b, referenceKeys) {
  for (const key of referenceKeys) {
    const subA = a[key];
    const subB = b[key];
    if (subA === subB) continue;
    if (!subA || !subB) return false;
    if (!isSubStyleEqual(subA, subB)) {
      return false;
    }
  }
  return true;
}
//# sourceMappingURL=styleUtils.js.map
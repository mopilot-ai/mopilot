// Test-only SwiftUI modifiers for the web preview: each is an inert value.
export const accessibilityLabel = (label: string) => ({ accessibilityLabel: label });
export const disabled = (on = true) => ({ disabled: on });
export const frame = (box: object) => ({ type: 'frame', ...box });
export const contentShape = (shape: unknown) => ({ type: 'contentShape', shape });
export const shapes = { rectangle: () => 'rectangle' };

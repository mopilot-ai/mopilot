// expo-glass-effect in the test DOM: a glass view keeps what it was asked for as data, and a test says whether the device has the material (`__phoneLiquidGlass`, on by default).
import { StyleSheet } from 'react-native';

export const GlassView = ({ children, style, glassEffectStyle, isInteractive, tintColor }: any) => (
  <div
    data-glass="real"
    data-glass-style={glassEffectStyle}
    data-interactive={String(Boolean(isInteractive))}
    data-tint={tintColor}
    data-style={JSON.stringify(StyleSheet.flatten(style))}
  >
    {children}
  </div>
);
export const isLiquidGlassAvailable = () => (globalThis as any).__phoneLiquidGlass !== false;

// Test-only symbols for the web preview, drawn as Android draws them: the Material Symbol when the app names one, else the caller's text glyph, else an empty box of the symbol's size.
import React, { type ReactNode } from 'react';
// by path: neither package exports these files, which expo-symbols itself draws from on Android
import codes from '../../node_modules/expo-symbols/build/android/symbols.json';
import face from '../../node_modules/@expo-google-fonts/material-symbols/400Regular/MaterialSymbols_400Regular.ttf?url';
export type SFSymbol = string;
export type AndroidSymbol = string;
const FAMILY = 'PreviewMaterialSymbols';
const sheet = document.createElement('style');
sheet.textContent = `@font-face { font-family: ${FAMILY}; src: url(${face}); }`;
document.head.appendChild(sheet);
type Name = string | { ios: string; android?: string; web?: string };
export const SymbolView = ({ name, size = 16, tintColor, fallback }: { name: Name; size?: number; tintColor?: string; fallback?: ReactNode }) => {
  const code = typeof name === 'object' && name.web ? (codes as Record<string, number>)[name.web] : undefined;
  if (code)
    return (
      <span aria-hidden style={{ fontFamily: FAMILY, fontSize: size, lineHeight: `${size}px`, width: size, height: size, color: tintColor, display: 'inline-block' }}>
        {String.fromCharCode(code)}
      </span>
    );
  return fallback ? <>{fallback}</> : <span style={{ display: 'inline-block', width: size, height: size }} />;
};

// What an MCP App's page is told about the window it is drawn in: theme, the app's tokens as the protocol's style variables, width, language.
import { MAX_HEIGHT } from './mcpAppHost';

// the protocol's style variables, from the app's tokens
const STYLE_VARS: Record<string, string> = {
  '--color-background-primary': '--main',
  '--color-background-secondary': '--card-bg',
  '--color-text-primary': '--ink',
  '--color-text-secondary': '--gray-ink',
  '--color-text-danger': '--red-text',
  '--color-text-success': '--green-text',
  '--color-border-primary': '--hairline-strong',
  '--color-border-secondary': '--hairline',
  '--color-ring-primary': '--accent',
  '--font-sans': '--font-sans',
  '--font-mono': '--font-mono',
  '--font-text-sm-size': '--fs-small',
  '--font-text-md-size': '--fs-ui',
  '--border-radius-md': '--row-radius',
  '--border-radius-lg': '--card-radius',
};

export function hostContext(width: number) {
  const root = getComputedStyle(document.documentElement);
  const variables: Record<string, string> = {};
  for (const [name, token] of Object.entries(STYLE_VARS)) {
    const value = root.getPropertyValue(token).trim();
    // the ink tokens are bare "r, g, b" for the app's own rgba(): a page needs a color
    if (value) variables[name] = /^\d+, *\d+, *\d+$/.test(value) ? `rgb(${value})` : value;
  }
  return {
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    styles: { variables },
    displayMode: 'inline',
    availableDisplayModes: ['inline'],
    containerDimensions: { width, maxHeight: MAX_HEIGHT },
    locale: navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    platform: 'desktop',
  };
}

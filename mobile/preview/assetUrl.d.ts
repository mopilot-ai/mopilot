// Vite's `?url` imports in the test-only web preview: the address the dev server serves the file from.
declare module '*?url' {
  const url: string;
  export default url;
}

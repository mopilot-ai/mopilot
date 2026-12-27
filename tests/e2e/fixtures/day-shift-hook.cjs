// Lets a spec date what main records: globalThis.__dayShift is added to Date.now. Loaded before the app (test.use mainRequire), so every module that keeps a reference to Date.now keeps this one.
const real = Date.now;
globalThis.__dayShift = 0;
Date.now = () => real() + globalThis.__dayShift;

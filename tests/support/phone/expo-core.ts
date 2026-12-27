// The phone tests' stand-in for the `expo` package: no native module or view exists, as in a build without them; a test that wants the chat surface mocks this file.
export function requireNativeModule(name: string): never {
  throw new Error(`no native module ${name}`);
}
export function requireNativeView(module: string, view: string): never {
  throw new Error(`no native view ${module}.${view}`);
}

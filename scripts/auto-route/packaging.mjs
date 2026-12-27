// What scripts/package.mjs adds for Auto routing: the verified OpenSquilla weights and this build's ONNX Runtime binary.
import path from 'node:path';
import { fetchAssets } from '../fetch-auto-route-assets.mjs';

/**
 * Fetches the weights into build/vendor/auto-route (shipped as Resources/auto-route, where
 * electron/autoRoute/squilla/assets.cjs looks first) and says what of onnxruntime-node to keep and unpack.
 * onnxruntime-node carries every platform's binaries (about 300 MB); the app keeps only its own platform and arch, whole:
 * the macOS binding links the versioned dylib (libonnxruntime.1.24.3.dylib), the package's only copy. It has no macOS
 * x64 build: that package keeps none and the router reports itself unavailable there. On Linux x64 its install also
 * fetches the providers for an NVIDIA card, which stay out: the router runs on the processor (squilla/encoders.cjs), as on
 * Linux arm64, which has none, and they made the .deb 329 MB instead of 202 (0.4.132 to 0.4.176).
 * @param {{ platform: string, arch: string, fetch?: (o: { out: string }) => Promise<unknown> }} o
 */
export async function autoRoutePackaging({ platform, arch, fetch = fetchAssets }) {
  const resource = path.resolve('build', 'vendor', 'auto-route');
  await fetch({ out: path.join(resource, 'squilla') });
  return {
    resource,
    ignore: [
      // the packager tests each folder before its files: the platform folder itself must pass, or its arch never ships
      new RegExp(`^/node_modules/onnxruntime-node/bin/napi-v\\d+/(?!${platform}$|${platform}/${arch}(/|$))`),
      /^\/node_modules\/onnxruntime-node\/bin\/.*\/libonnxruntime_providers_\w+\.so$/,
    ],
    // native code cannot load from inside app.asar
    unpack: '**/node_modules/onnxruntime-node/bin/**',
  };
}

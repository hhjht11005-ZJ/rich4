#!/usr/bin/env node
/**
 * Bundle browser Firebase Auth + Firestore Web SDK into a single ESM file
 * so the static vanilla JS frontend loads without any external CDN requests.
 */
import { build } from 'esbuild';

await build({
  entryPoints: ['js/cloud/firebaseClient.js'],
  outfile: 'js/cloud/firebaseClient.bundle.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  minify: true,
  target: 'es2022',
  sourcemap: false,
  logLevel: 'info'
});

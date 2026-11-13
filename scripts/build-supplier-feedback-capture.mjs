// The supplier portal uses the same capture/privacy implementation as the internal app.
import {build} from 'esbuild';
await build({entryPoints:['app/feedback-capture.ts'],outfile:'public/supplier-portal/feedback-capture.js',bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof',banner:{js:'/* Generated from app/feedback-capture.ts; regenerate with node scripts/build-supplier-feedback-capture.mjs. */'}});

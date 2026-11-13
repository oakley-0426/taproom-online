// Compile the actual shared React feedback session/panel and its scoped CSS.
import {build} from 'esbuild';
await build({entryPoints:['app/supplier/feedback-client.tsx'],outfile:'public/supplier-portal/feedback-widget.js',bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof',define:{'process.env.NODE_ENV':'"production"'},banner:{js:'/* Generated from app/supplier/feedback-client.tsx and the shared feedback widget/panel; do not edit. */'}});

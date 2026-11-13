/** Reuse the supplied high-resolution English wordmark; never re-typeset its glyphs. */
import sharp from 'sharp';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const source='public/brand/naughty-monkey-logo.png',rect={left:3895,top:5119,width:3612,height:274};
const {data,info}=await sharp(source).extract(rect).ensureAlpha().raw().toBuffer({resolveWithObject:true});
// The original English line has two existing words. Remove its white paper;
// retain the actual source antialias coverage instead of substituting a font.
for(let i=0;i<data.length;i+=4){data[i+3]=Math.round((255-Math.min(data[i],data[i+1],data[i+2]))*data[i+3]/255);data[i]=data[i+1]=data[i+2]=0;}
const wordRects=[{left:0,top:0,width:1848,height:274},{left:1988,top:0,width:1624,height:274}];
const pieces=await Promise.all(wordRects.map(r=>sharp(data,{raw:info}).extract(r).resize({width:440}).png().toBuffer()));
const icon=await sharp({create:{width:512,height:512,channels:4,background:'#f1df00'}}).composite([{input:pieces[0],left:36,top:132},{input:pieces[1],left:36,top:290}]).png().toBuffer();
const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><title>Naughty Monkey</title><image width="512" height="512" href="data:image/png;base64,${icon.toString('base64')}"/></svg>\n`;
for(const path of ['public/favicon.svg','public/supplier-portal/assets/mark.svg','website/favicon.svg'])await writeFile(path,svg);
for(const size of [16,32,180,192,512])await sharp(icon).resize(size,size).png().toFile(`public/brand/favicon-${size}.png`);
await sharp(icon).resize(180,180).png().toFile('website/favicon-180.png');
const hash=value=>createHash('sha256').update(value).digest('hex');
await writeFile('docs/assets/poster-ui-feedback-20261106/favicon-provenance.json',JSON.stringify({source,sourceSha256:hash(await readFile(source)),sourceDimensions:{width:15117,height:14108},crop:rect,wordsWithinCrop:wordRects,process:'Original pixel glyphs, white-paper removal, proportional resize, two existing words stacked on existing brand yellow #f1df00; no typesetting or redrawing',outputSha256:hash(icon),svgSha256:hash(svg)},null,2)+'\n');
console.log('Reused original English wordmark for main, supplier and website favicons.');

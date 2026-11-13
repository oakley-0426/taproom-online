// Offline synthetic Chinese speech. No microphone, cloud TTS, credentials or network.
import assert from 'node:assert/strict';
import {promisify} from 'node:util';
import {execFile as execute} from 'node:child_process';
import {access,constants} from 'node:fs';
import {promises as fs} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {canonicalPcm16Wave,parseInstalledVoices,selectInstalledChineseVoice} from './voice-business-mac-audio.mjs';
const execFile=promisify(execute),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const options={shell:false,timeout:65000,maxBuffer:1024*1024,env:{PATH:'/usr/bin:/bin',LANG:'zh_CN.UTF-8'}};
export async function syntheticVoiceStatus(){assert.equal(process.platform,'darwin');const {stdout}=await execFile('/usr/bin/say',['-v','?'],options);return selectInstalledChineseVoice(parseInstalledVoices(stdout));}
export async function createLifecycleSpeech(text,file){
 assert.equal(typeof text,'string');assert(text.trim()&&text.length<=2000&&!/[\u0000-\u001f\u007f]/.test(text));
 const parent=path.dirname(file),allowed=path.join(root,'outputs')+path.sep;assert(path.isAbsolute(file)&&file.startsWith(allowed)&&path.extname(file)==='.wav');await fs.mkdir(parent,{recursive:true,mode:0o700});assert(!(await fs.lstat(parent)).isSymbolicLink());
 const provenanceFile=file+'.source.json',textHash=sha256(text);
 try{const provenance=JSON.parse(await fs.readFile(provenanceFile,'utf8')),bytes=await fs.readFile(file);assert(provenance.sourceType==='synthetic-speech'&&provenance.humanRecording===false&&provenance.inputTextSha256===textHash&&provenance.sha256===sha256(bytes));return {bytes,provenance};}catch(error){if(error.code!=='ENOENT')throw error;}
 await fs.access(file).then(()=>{throw Error('Existing audio is preserved.');},error=>{if(error.code!=='ENOENT')throw error;});
 const voice=await syntheticVoiceStatus(),temporary=await fs.mkdtemp(path.join(parent,'.speech-'));
 try{const aiff=path.join(temporary,'source.aiff'),wav=path.join(temporary,'source.wav');await execFile('/usr/bin/say',['-v',voice.name,'-r','180','-o',aiff,text],options);await execFile('/usr/bin/afconvert',[aiff,wav,'-f','WAVE','-d','LEI16@16000','-c','1'],options);const bytes=canonicalPcm16Wave(await fs.readFile(wav)),{validateTencentAsrWav}=await import('../lib/tap-control-tencent-asr.ts');const metadata=validateTencentAsrWav({data:bytes,mimeType:'audio/wav',durationMs:60000});const provenance={sourceType:'synthetic-speech',humanRecording:false,generator:'installed macOS say + afconvert',voice:voice.name,locale:voice.locale,inputTextSha256:textHash,sha256:sha256(bytes),bytes:bytes.length,durationMs:metadata.durationMs,createdAt:new Date().toISOString(),realAsrVerified:false};await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});await fs.writeFile(provenanceFile,JSON.stringify(provenance,null,2)+'\n',{flag:'wx',mode:0o600});return {bytes,provenance};}finally{await fs.rm(temporary,{recursive:true,force:true});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{console.log(JSON.stringify({status:'ready',sourceType:'synthetic-speech',voice:await syntheticVoiceStatus(),providerCalls:0,humanRecording:false}));}catch{console.error(JSON.stringify({status:'unavailable',providerCalls:0,humanRecording:false}));process.exitCode=1;}}

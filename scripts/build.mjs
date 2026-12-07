import {mkdir,cp,readdir,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {writeIcons} from './icons.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const out=join(root,'dist',process.env.ORGANIZER_STAGE==='1'?'extension-staging':'extension');
if(!out.startsWith(join(root,'dist')))throw Error('Unexpected build output');
await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});
await cp(join(root,'public'),out,{recursive:true});
await writeIcons(out);
const copy=async(src,dst)=>{await mkdir(dirname(join(out,dst)),{recursive:true});await cp(join(root,src),join(out,dst),{recursive:true});};
for(const name of ['core','db','models','model-client','dashboard','placement','popup','i18n','benchmark','text-embedding','archive-analysis','image-evidence','pinned-pipeline','browser-model-assets','favorites-guards'])await copy('src/'+name+'.mjs',name+'.mjs');
await build({entryPoints:[join(root,'src','archive.mjs')],outfile:join(out,'archive.mjs'),bundle:true,format:'esm',platform:'browser',target:'chrome120',minify:true,legalComments:'inline'});
await build({entryPoints:[join(root,'src','content.mjs')],outfile:join(out,'content.js'),bundle:true,format:'iife',platform:'browser',target:'chrome120',minify:false,legalComments:'inline'});
await copy('node_modules/@huggingface/transformers/dist/transformers.min.js','vendor/transformers.min.js');
for(const n of await readdir(join(root,'node_modules','onnxruntime-web','dist'))){
  if(/^ort-wasm.*\.(mjs|wasm)$/.test(n))await copy('node_modules/onnxruntime-web/dist/'+n,'vendor/ort/'+n);
}
await copy('node_modules/tesseract.js/dist/tesseract.esm.min.js','vendor/tesseract.esm.min.js');
await copy('node_modules/tesseract.js/dist/worker.min.js','vendor/ocr/worker.min.js');
for(const n of await readdir(join(root,'node_modules','tesseract.js-core'))){
  if(/^tesseract-core.*\.(js|wasm)$/.test(n))await copy('node_modules/tesseract.js-core/'+n,'vendor/ocr/core/'+n);
}
for(const lang of ['eng','nld'])await copy('node_modules/@tesseract.js-data/'+lang+'/4.0.0_best_int/'+lang+'.traineddata.gz','vendor/ocr/lang/'+lang+'.traineddata.gz');
const licenses=[
 ['@huggingface/transformers','transformers'],['onnxruntime-web','onnxruntime-web'],['tesseract.js','tesseract'],['tesseract.js-core','tesseract-core'],['@tesseract.js-data/eng','tesseract-eng'],['@tesseract.js-data/nld','tesseract-nld']
];
for(const [pkg,name] of licenses){const dir=join(root,'node_modules',pkg);const ls=await readdir(dir);for(const n of ls.filter(x=>/^(license|notice|copyright)(\.|$)/i.test(x)))await copy('node_modules/'+pkg+'/'+n,'licenses/'+name+'-'+n);}
await copy('LICENSE','licenses/project-LICENSE');
await copy('docs/MODELS.md','licenses/MODELS.md');
const manifest=JSON.parse(await readFile(join(out,'manifest.json'),'utf8'));
if(manifest.manifest_version!==3||manifest.host_permissions.some(x=>x.includes('localhost')||x.includes('127.0.0.1')))throw Error('Invalid manifest');
console.log('Extension built: '+out);


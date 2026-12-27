import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';import {dirname,resolve} from 'node:path';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const client=await build({entryPoints:[resolve(root,'worker/auth-client.js')],bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,write:false});
await build({entryPoints:[resolve(root,'worker/index.js')],outfile:resolve(root,'dist/server/index.js'),bundle:true,format:'esm',platform:'browser',conditions:['worker','browser'],target:'es2022',define:{__PASSKEY_BROWSER__:JSON.stringify(client.outputFiles[0].text)},logLevel:'info'});

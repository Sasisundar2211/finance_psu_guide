// Local static fixture only; no production/database bindings or genuine authentication claims.
import {cpSync,mkdirSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
const root=resolve(process.env.PSU_REVIEW_ROOT||'/Users/taylor/Desktop/finance-psu-handover/tools/mobile-remediation-20261108/preview');
cpSync('serverless/public',root,{recursive:true});
for(const [path,value]of Object.entries({'api/home':{announcements:[],homepage:{}},'api/blog':[],'api/catalog':[],'api/auth/get-session':null})){
 mkdirSync(dirname(resolve(root,path)),{recursive:true});writeFileSync(resolve(root,path),JSON.stringify(value));
}
console.log(root);

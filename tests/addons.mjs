// The test framework to use: from the environment, downloaded by scripts/frameworks.js, or the stand-in.
import fs from 'node:fs';
export const standIn=name=>'tests/frameworks/'+name;
export const real=name=>[process.env[name==='gut'?'GUT_DIR':'GDUNIT_DIR'],'build/frameworks/'+name].find(p=>p&&fs.existsSync(p));
export function framework(name){
  const path=real(name)??standIn(name);
  console.log('FRAMEWORK',path);
  return path;
}

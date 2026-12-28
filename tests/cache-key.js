// Проверяет или обновляет ключ кеша в sw.js. Обновить: node tests/cache-key.js --write
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const root=path.join(__dirname,'..'),file=path.join(root,'sw.js');
const expected=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'index.html'))).digest('hex').slice(0,12);
const source=fs.readFileSync(file,'utf8'),pattern=/key=prefix\+'([0-9a-f]+)'/;
const actual=source.match(pattern)[1];
if(require.main===module){
 if(process.argv.includes('--write'))fs.writeFileSync(file,source.replace(pattern,"key=prefix+'"+expected+"'"));
 else if(actual!==expected){console.error('Ключ в sw.js устарел. Запусти: node tests/cache-key.js --write');process.exit(1)}
 console.log(expected);
}
module.exports={expected,actual};

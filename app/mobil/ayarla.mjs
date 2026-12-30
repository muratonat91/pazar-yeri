// Kullanim: npm run ayarla -- https://siteniz.com "Uygulama Adi" com.firmaniz.magaza
import fs from 'node:fs';
const [url, name, id] = process.argv.slice(2);
if (!/^https:\/\/[^\s"]+$/.test(url || '') || !name || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,}$/.test(id || '')) { console.error('Kullanım: npm run ayarla -- https://siteniz.com "Uygulama Adı" com.firmaniz.magaza'); process.exit(1); }
// Uygulama siteyi acar; site guncellenince uygulama da guncel olur. Odeme ve kargo sayfalari ayni pencerede kalir.
const c = { appId: id, appName: name, webDir: 'www', server: { url: url.endsWith('/') ? url : `${url}/`, allowNavigation: ['*.iyzipay.com', '*.iyzico.com'], errorPath: 'index.html' }, android: { allowMixedContent: false } };
fs.writeFileSync('capacitor.config.json', JSON.stringify(c, null, 2) + '\n'); console.log('capacitor.config.json yazıldı');

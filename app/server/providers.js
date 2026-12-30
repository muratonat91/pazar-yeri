// Acik odeme yontemleri ve "site hala denemede mi" sorusu
import { mod } from './settings.js';
import { kurus } from './lib.js';
export const PROVIDERS = { iyzico: 'Kredi / banka kartı', deneme: 'Deneme ödemesi', havale: 'Havale / EFT', kapida: 'Kapıda ödeme' };
export const isTestProvider = (k) => k === 'deneme' || (k === 'iyzico' && /sandbox/.test(mod('iyzico').url));
export const providers = () => Object.keys(PROVIDERS).filter((k) => mod(k).on && (k !== 'iyzico' || (mod(k).anahtar && mod(k).gizli)) && (k !== 'havale' || mod(k).iban)).map((k) => ({ key: k, name: PROVIDERS[k], test: isTestProvider(k), ...(k === 'kapida' ? { fee: kurus(mod(k).ucret) || 0 } : {}) }));
// Denemede kazanilan bakiye, puan ve hediye karti gercek satista gecmez
export const siteTest = () => { const p = providers(); return p.length > 0 && p.every((x) => x.test); };

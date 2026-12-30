// e-Fatura / e-Arsiv: Uyumsoft (SOAP, UBL-TR) ve Nilvera (REST). Faturayi satici keser; her saticinin kendi hesabi olur.
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { XMLParser } from 'fast-xml-parser';
import { mod } from './settings.js';
import { Fail, unseal } from './lib.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const f2 = (k) => (k / 100).toFixed(2), day = (d) => new Date(d).toLocaleDateString('sv', { timeZone: 'Europe/Istanbul' }), clock = (d) => new Date(d).toLocaleTimeString('sv', { timeZone: 'Europe/Istanbul' });
const xml = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false, attributeNamePrefix: '@' });
export const NAMES = { uyumsoft: 'Uyumsoft', nilvera: 'Nilvera' };
export const provider = () => ['uyumsoft', 'nilvera'].find((k) => mod(k).on) || null;
export const isTestInvoice = () => { const p = provider(); return p ? /test/.test(mod(p).url) : false; };
// Saticinin kendi hesabi; deneme ortaminda yoksa sitenin deneme hesabi kullanilir
export function accountOf(store) {
  const p = provider(); if (!p) throw new Fail('e-Fatura kapalı', 403);
  const own = store.einvoice?.provider === p ? store.einvoice : null, m = mod(p);
  const a = own ? { user: own.user, pass: unseal(own.pass) } : isTestInvoice() ? { user: m.kullanici, pass: m.sifre } : null;
  if (!a?.pass) throw new Fail(`Fatura kesmek için Mağaza bilgileri sayfasından ${NAMES[p]} hesabınızı girin`);
  return { ...a, p, url: m.url, own: !!own };
}
// Fiyatlar KDV dahildir; matrah satir bazinda ayrilir
export function lines(items, shipping) {
  const rows = items.map((i) => ({ name: i.variant && i.variant !== 'Standart' ? `${i.title} (${i.variant})` : i.title, qty: i.qty, vat: i.vat ?? 20, gross: i.net }));
  if (shipping > 0) rows.push({ name: 'Kargo ve hizmet bedeli', qty: 1, vat: 20, gross: shipping });
  return rows.filter((r) => r.gross > 0).map((r) => { const base = Math.round((r.gross * 100) / (100 + r.vat)); return { ...r, base, tax: r.gross - base }; });
}
const totals = (ls) => { const by = {}; for (const l of ls) { (by[l.vat] ||= { base: 0, tax: 0 }).base += l.base; by[l.vat].tax += l.tax; } const s = (k) => ls.reduce((a, l) => a + l[k], 0); return { by, base: s('base'), tax: s('tax'), gross: s('gross') }; };

async function soap(a, op, body) {
  const env = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Header><o:Security s:mustUnderstand="1" xmlns:o="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"><o:UsernameToken><o:Username>${esc(a.user)}</o:Username><o:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordText">${esc(a.pass)}</o:Password></o:UsernameToken></o:Security></s:Header><s:Body><${op} xmlns="http://tempuri.org/">${body}</${op}></s:Body></s:Envelope>`;
  const r = await fetch(a.url, { method: 'POST', signal: AbortSignal.timeout(60000), headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"http://tempuri.org/IIntegration/${op}"` }, body: env });
  const b = xml.parse(await r.text())?.Envelope?.Body;
  if (b?.Fault) throw new Fail(`Uyumsoft: ${b.Fault.faultstring?.['#text'] || b.Fault.faultstring || 'hata'}`.slice(0, 300), 502);
  const res = b?.[`${op}Response`]?.[`${op}Result`]; if (!res) throw new Fail(`Uyumsoft yanıt vermedi (HTTP ${r.status})`, 502);
  if (res['@IsSucceded'] !== 'true') throw new Fail(`Uyumsoft: ${res['@Message'] || res.Message || 'işlem başarısız'}`.slice(0, 300), 502);
  return res.Value;
}
const party = (p) => { const co = p.no.length === 10, [last, ...first] = p.name.trim().split(/\s+/).reverse(); return `<cac:Party><cac:PartyIdentification><cbc:ID schemeID="${co ? 'VKN' : 'TCKN'}">${p.no}</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>${esc(p.name)}</cbc:Name></cac:PartyName><cac:PostalAddress><cbc:StreetName>${esc(p.address)}</cbc:StreetName><cbc:CitySubdivisionName>${esc(p.district)}</cbc:CitySubdivisionName><cbc:CityName>${esc(p.city)}</cbc:CityName><cac:Country><cbc:Name>Türkiye</cbc:Name></cac:Country></cac:PostalAddress>${p.office ? `<cac:PartyTaxScheme><cac:TaxScheme><cbc:Name>${esc(p.office)}</cbc:Name></cac:TaxScheme></cac:PartyTaxScheme>` : ''}<cac:Contact>${p.phone ? `<cbc:Telephone>0${esc(p.phone)}</cbc:Telephone>` : ''}${p.mail ? `<cbc:ElectronicMail>${esc(p.mail)}</cbc:ElectronicMail>` : ''}</cac:Contact>${co ? '' : `<cac:Person><cbc:FirstName>${esc(first.reverse().join(' ') || last)}</cbc:FirstName><cbc:FamilyName>${esc(last)}</cbc:FamilyName></cac:Person>`}</cac:Party>`; };
const taxXml = (rows, tax) => `<cac:TaxTotal><cbc:TaxAmount currencyID="TRY">${f2(tax)}</cbc:TaxAmount>${rows.map(([vat, x]) => `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">${f2(x.base)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">${f2(x.tax)}</cbc:TaxAmount><cbc:Percent>${vat}</cbc:Percent><cac:TaxCategory>${Number(vat) ? '' : '<cbc:TaxExemptionReasonCode>351</cbc:TaxExemptionReasonCode><cbc:TaxExemptionReason>İstisna olmayan diğer</cbc:TaxExemptionReason>'}<cac:TaxScheme><cbc:Name>KDV</cbc:Name><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`).join('')}</cac:TaxTotal>`;
const XSLT = readFileSync(new URL('./fatura.xslt', import.meta.url)).toString('base64'); // faturanin gorunusu
const DRV = {
  uyumsoft: {
    async who(a) { const v = await soap(a, 'WhoAmI', ''); return { no: v.Customer.VkTckNo, name: v.Customer.Name, office: v.Customer.TaxOffice }; },
    async send(a, d) {
      const t = totals(d.lines), U = 'urn:oasis:names:specification:ubl:schema:xsd:';
      const ubl = `<Invoice xmlns:cac="${U}CommonAggregateComponents-2" xmlns:cbc="${U}CommonBasicComponents-2"><cbc:UBLVersionID xmlns="${U}Invoice-2">2.1</cbc:UBLVersionID><cbc:CustomizationID>TR1.2</cbc:CustomizationID><cbc:ProfileID>TEMELFATURA</cbc:ProfileID><cbc:CopyIndicator>false</cbc:CopyIndicator><cbc:UUID>${d.uuid}</cbc:UUID><cbc:IssueDate>${day(d.date)}</cbc:IssueDate><cbc:IssueTime>${clock(d.date)}</cbc:IssueTime><cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode><cbc:Note>Sipariş no: ${esc(d.no)}</cbc:Note>${d.test ? '<cbc:Note>DENEME FATURASIDIR, MALİ DEĞERİ YOKTUR</cbc:Note>' : ''}<cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode><cbc:LineCountNumeric>${d.lines.length}</cbc:LineCountNumeric><cac:OrderReference><cbc:ID>${esc(d.no)}</cbc:ID><cbc:IssueDate>${day(d.ordered)}</cbc:IssueDate></cac:OrderReference><cac:AdditionalDocumentReference><cbc:ID>${d.uuid}</cbc:ID><cbc:IssueDate>${day(d.date)}</cbc:IssueDate><cbc:DocumentType>XSLT</cbc:DocumentType><cac:Attachment><cbc:EmbeddedDocumentBinaryObject characterSetCode="UTF-8" encodingCode="Base64" filename="fatura.xslt" mimeCode="application/xml">${XSLT}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference><cac:AccountingSupplierParty>${party(d.seller)}</cac:AccountingSupplierParty><cac:AccountingCustomerParty>${party(d.buyer)}</cac:AccountingCustomerParty>${taxXml(Object.entries(t.by), t.tax)}<cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="TRY">${f2(t.base)}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="TRY">${f2(t.base)}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="TRY">${f2(t.gross)}</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="TRY">${f2(t.gross)}</cbc:PayableAmount></cac:LegalMonetaryTotal>${d.lines.map((l, i) => `<cac:InvoiceLine><cbc:ID>${i + 1}</cbc:ID><cbc:InvoicedQuantity unitCode="C62">${l.qty}</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="TRY">${f2(l.base)}</cbc:LineExtensionAmount>${taxXml([[l.vat, l]], l.tax)}<cac:Item><cbc:Name>${esc(l.name)}</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="TRY">${(l.base / 100 / l.qty).toFixed(6)}</cbc:PriceAmount></cac:Price></cac:InvoiceLine>`).join('')}</Invoice>`;
      const v = await soap(a, 'SendInvoice', `<invoices><InvoiceInfo LocalDocumentId="${esc(d.local)}">${ubl}<TargetCustomer VknTckn="${d.buyer.no}" Alias="" Title="${esc(d.buyer.name)}"/><EArchiveInvoiceInfo DeliveryType="Electronic"><InternetSalesInfo><WebAddress>${esc(d.site)}</WebAddress><PaymentMidierName>${esc(d.payName)}</PaymentMidierName><PaymentType>${d.payType}</PaymentType><PaymentDate>${day(d.paid)}T00:00:00</PaymentDate><ShipmentInfo>${d.carrier ? `<SendDate>${day(d.shipped)}T00:00:00</SendDate><Carier SenderName="${esc(d.carrier.name)}" SenderTcknVkn="${esc(d.carrier.no)}"/>` : ''}</ShipmentInfo></InternetSalesInfo></EArchiveInvoiceInfo><Scenario>Automated</Scenario></InvoiceInfo></invoices>`);
      const r = [v].flat()[0]; return { id: r['@Id'], number: r['@Number'], kind: /arch/i.test(r['@InvoiceScenario']) ? 'e-Arşiv' : 'e-Fatura' };
    },
    async pdf(a, id) { const v = await soap(a, 'GetOutboxInvoicePdf', `<invoiceId>${esc(id)}</invoiceId>`); return Buffer.from(v.Data, 'base64'); },
    async status(a, id) { const v = await soap(a, 'QueryOutboxInvoiceStatus', `<invoiceIds><string>${esc(id)}</string></invoiceIds>`), s = [v].flat()[0]; return { status: s['@Status'], message: s['@Message'] || '' }; },
    async cancel(a, id) { await soap(a, 'CancelEArchiveInvoice', `<request InvoiceId="${esc(id)}" CancelDate="${new Date().toISOString()}"/>`); },
  },
  nilvera: {
    async call(a, path, body, method = body ? 'POST' : 'GET', raw) {
      const r = await fetch(a.url + path, { method, signal: AbortSignal.timeout(60000), headers: { Authorization: `Bearer ${a.pass}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      if (r.status === 401) throw new Fail('Nilvera: API anahtarı geçersiz', 502);
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Fail(`Nilvera: ${j.Errors?.map((e) => `${e.Description || ''} ${e.Detail || ''}`.trim()).join('; ') || j.Message || `HTTP ${r.status}`}`.slice(0, 300), 502); }
      return raw ? Buffer.from(await r.arrayBuffer()) : r.json().catch(() => ({}));
    },
    async who(a) { const c = await this.call(a, '/general/Company'); return { no: c.TaxNumber, name: c.Name, office: c.TaxOffice || c.TaxDepartment || '' }; },
    async send(a, d) {
      const t = totals(d.lines), n = (k) => k / 100, P = (p) => ({ TaxNumber: p.no, Name: p.name, TaxOffice: p.office || '', Address: p.address, District: p.district, City: p.city, Country: 'Türkiye', Phone: p.phone ? `0${p.phone}` : '', Mail: p.mail || '' }), g = (v) => n(t.by[v]?.tax || 0);
      const alias = d.buyer.no.length === 10 ? await this.call(a, `/general/GlobalCompany/Check/TaxNumber/${d.buyer.no}`).catch(() => []) : [], to = [alias].flat().map((x) => x?.Name || x?.Aliases?.[0]?.Name).find(Boolean), type = t.tax ? 'SATIS' : 'ISTISNA';
      const info = { UUID: d.uuid, InvoiceType: type, InvoiceSerieOrNumber: a.serie || '', IssueDate: new Date(d.date).toISOString(), CurrencyCode: 'TRY', OrderReference: { IssueDate: new Date(d.ordered).toISOString(), Value: d.no }, LineExtensionAmount: n(t.base), GeneralKDV1Total: g(1), GeneralKDV8Total: 0, GeneralKDV18Total: 0, GeneralKDV10Total: g(10), GeneralKDV20Total: g(20), GeneralAllowanceTotal: 0, PayableAmount: n(t.gross), KdvTotal: n(t.tax), ...(type === 'ISTISNA' ? { TaxExemptionReasonInfo: { KDVExemptionReasonCode: '351' } } : {}) };
      const body = { CompanyInfo: P(d.seller), CustomerInfo: P(d.buyer), InvoiceLines: d.lines.map((l, i) => ({ Index: String(i + 1), Name: l.name, Quantity: l.qty, UnitType: 'C62', Price: Number((n(l.base) / l.qty).toFixed(6)), AllowanceTotal: 0, KDVPercent: l.vat, KDVTotal: n(l.tax) })), Notes: [`Sipariş no: ${d.no}`] };
      const r = to ? await this.call(a, '/einvoice/Send/Model', { EInvoice: { InvoiceInfo: { ...info, InvoiceProfile: 'TEMELFATURA' }, ...body }, CustomerAlias: to })
        : await this.call(a, '/earchive/Send/Model', { ArchiveInvoice: { InvoiceInfo: { ...info, SalesPlatform: 'INTERNET', SendType: 'ELEKTRONIK', InternetInfo: { WebSite: d.site, PaymentMethod: d.payType, PaymentMethodName: d.payName, PaymentAgentName: d.payName, PaymentDate: new Date(d.paid).toISOString(), ...(d.carrier ? { TransporterName: d.carrier.name, TransporterRegisterNumber: d.carrier.no, TransportDate: new Date(d.shipped).toISOString() } : {}) } }, ...body } });
      return { id: r.UUID || d.uuid, number: r.InvoiceNumber || '', kind: to ? 'e-Fatura' : 'e-Arşiv' };
    },
    pdf(a, id, kind) { return this.call(a, kind === 'e-Fatura' ? `/einvoice/Sale/${id}/pdf` : `/earchive/Invoices/${id}/pdf`, null, 'GET', true); },
    async status(a, id) { const s = await this.call(a, `/earchive/Invoices/${id}/Status`); return { status: s.InvoiceStatus?.Code || s.StatusCode || '', message: s.InvoiceStatus?.Description || '' }; },
    async cancel(a, id) { await this.call(a, `/earchive/Invoices/${id}/Cancel`, {}, 'PUT'); },
  },
};
const whoCache = new Map();
export async function whoAmI(a) { const k = `${a.p}:${a.url}:${a.user}:${crypto.createHash('sha256').update(a.pass).digest('hex')}`; if (!whoCache.has(k)) whoCache.set(k, await DRV[a.p].who(a)); return whoCache.get(k); }
// Satici olarak hesabin kendi unvani yazilir; baskasinin adina fatura kesilemez
export async function send(store, d) { const a = accountOf(store), w = await whoAmI(a); return { provider: a.p, ...(await DRV[a.p].send(a, { ...d, seller: { ...d.seller, no: w.no, name: w.name, office: w.office || d.seller.office } })) }; }
export const pdf = (store, inv) => { const a = accountOf(store); if (a.p !== inv.provider) throw new Fail(`Bu fatura ${NAMES[inv.provider]} ile kesilmiş; o hizmet şu an kapalı`, 409); return DRV[a.p].pdf(a, inv.id, inv.kind); };
export const status = (store, inv) => { const a = accountOf(store); return DRV[a.p].status(a, inv.id); };
export const cancel = (store, inv) => { const a = accountOf(store); if (inv.kind !== 'e-Arşiv') throw new Fail('e-Fatura buradan iptal edilemez; alıcıdan iade faturası alınmalı'); return DRV[a.p].cancel(a, inv.id); };
export const testAccount = async (p, v) => { const w = await DRV[p].who({ p, ...v }); return `Bağlantı çalışıyor: ${w.name} (${w.no})`; };

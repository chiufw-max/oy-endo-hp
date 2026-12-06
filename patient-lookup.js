/**
 * 病患資料查詢與解密（瀏覽器端）。格式 "p1"，與總機 C:\OY\Patients\PatientCrypto.cs 完全一致。
 * 需要 HTTPS 或 localhost（WebCrypto 只在安全環境可用）。不依賴任何外部套件。
 *
 * 用法：
 *   OyPatient.saveKey('<PATIENT_KEY>');                 // 每台裝置第一次輸入一次，存在這個瀏覽器
 *   const res = await OyPatient.lookup({ url: GAS_URL, mrn: '12345' });   // 或 { idNo: 'A123456789' }
 *   res.result: 'ok' | 'none' | 'multiple' | 'nokey' | 'notready'
 *   res.patient (只有 ok 時): { name, idNo, birth, gender, mrn, addr, zip, tel }
 *     addr：通訊地址（字串）；zip：郵遞區號（只有數字）；tel：電話陣列（最多 2 個，手機優先，只有數字）。
 *     2026-12-06 以前上傳、還沒重推的資料沒有這三個欄位，會給 ''、''、[]。
 *   res.count   (multiple 時): 對到的人數；不會回傳任何一位的資料
 */
(function (global) {
  'use strict';
  const STORAGE_KEY = 'oy_patient_key';
  const enc = new TextEncoder();
  const subtle = (global.crypto && global.crypto.subtle) || null;

  function b64u(bytes) {
    let s = '';
    const u = new Uint8Array(bytes);
    for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromB64u(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }

  function hmacKey(raw) {
    return subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  }

  async function hmac(key, text) {
    return new Uint8Array(await subtle.sign('HMAC', key, enc.encode(text)));
  }

  function sameBytes(a, b) {
    if (a.length !== b.length) return false;
    let d = 0;
    for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
    return d === 0;
  }

  const keyCache = {};
  async function derive(masterKey) {
    if (!subtle) throw new Error('這個瀏覽器不支援加密功能（需要 HTTPS 或 localhost）');
    if (keyCache[masterKey]) return keyCache[masterKey];
    const raw = fromB64u(masterKey);
    if (raw.length !== 32) throw new Error('病患金鑰格式不對');
    const master = await hmacKey(raw);
    const idxRaw = await hmac(master, 'oy-patient-v1|idx');
    const encRaw = await hmac(master, 'oy-patient-v1|enc');
    const macRaw = await hmac(master, 'oy-patient-v1|mac');
    const keys = {
      idx: await hmacKey(idxRaw),
      mac: await hmacKey(macRaw),
      enc: await subtle.importKey('raw', encRaw, { name: 'AES-CBC' }, false, ['decrypt']),
      lookupToken: b64u(await hmac(master, 'oy-patient-v1|lookup'))
    };
    keyCache[masterKey] = keys;
    return keys;
  }

  function normMrn(s) {
    s = String(s || '').trim().toUpperCase();
    if (s && /^[0-9]+$/.test(s)) { s = s.replace(/^0+/, ''); if (!s) s = '0'; }
    return s;
  }

  function normId(s) {
    return String(s || '').trim().toUpperCase();
  }

  async function tag(keys, kind, value) {
    if (!value) return '';
    return b64u(await hmac(keys.idx, kind + '|' + value)).slice(0, 22);
  }

  /** 驗證 MAC 後解密一列 [r, m, k, d]，回傳 { n, i, b, g, p }。資料被竄改或調包會丟出錯誤。 */
  async function decryptRow(keys, r, m, k, d) {
    const p = String(d).split('.');
    if (p.length !== 4 || p[0] !== 'p1') throw new Error('密文格式不對');
    const expected = await hmac(keys.mac, 'p1|' + r + '|' + m + '|' + k + '|' + p[1] + '|' + p[2]);
    if (!sameBytes(expected, fromB64u(p[3]))) throw new Error('資料驗證失敗（可能被竄改）');
    const pt = await subtle.decrypt({ name: 'AES-CBC', iv: fromB64u(p[1]) }, keys.enc, fromB64u(p[2]));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  async function lookup(opts) {
    const masterKey = opts.masterKey || loadKey();
    if (!masterKey) return { result: 'nokey' };
    const keys = await derive(masterKey);
    const body = { action: 'lookup', token: keys.lookupToken };
    let want;
    if (opts.mrn) { want = { col: 1, tag: await tag(keys, 'mrn', normMrn(opts.mrn)) }; body.m = want.tag; }
    else if (opts.idNo) { want = { col: 2, tag: await tag(keys, 'id', normId(opts.idNo)) }; body.k = want.tag; }
    else throw new Error('請輸入病歷號或身分證字號');

    const resp = await fetch(opts.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });
    const j = await resp.json();
    if (j.status !== 'success') throw new Error(j.message || '查詢失敗');
    if (j.data.ready === false) return { result: 'notready' };
    // 只採用標籤確實相符的列，防止接收端回錯資料。
    const rows = (j.data.rows || []).filter(function (row) { return row[want.col] === want.tag; });
    if (rows.length === 0) return { result: 'none' };
    if (rows.length > 1 || (j.data.count || 0) > 1) return { result: 'multiple', count: Math.max(rows.length, j.data.count || 0) };
    const x = await decryptRow(keys, rows[0][0], rows[0][1], rows[0][2], rows[0][3]);
    return { result: 'ok', patient: toPatient(x) };
  }

  /** 解密後的內容轉成欄位名稱；舊格式（沒有 addr/zip/tel）給空字串與空陣列，不會出錯。 */
  function toPatient(x) {
    x = x || {};
    const str = function (v) { return typeof v === 'string' ? v : ''; };
    return {
      name: str(x.n), idNo: str(x.i), birth: str(x.b), gender: str(x.g), mrn: str(x.p),
      addr: str(x.addr), zip: str(x.zip),
      tel: Array.isArray(x.tel) ? x.tel.filter(function (t) { return typeof t === 'string' && t; }) : []
    };
  }

  function saveKey(k) {
    k = String(k || '').trim();
    if (fromB64u(k).length !== 32) throw new Error('病患金鑰格式不對');
    localStorage.setItem(STORAGE_KEY, k);
  }
  function loadKey() { try { return localStorage.getItem(STORAGE_KEY) || ''; } catch (e) { return ''; } }
  function clearKey() { try { localStorage.removeItem(STORAGE_KEY); } catch (e) {} }

  global.OyPatient = { lookup, saveKey, loadKey, clearKey, derive, decryptRow, toPatient, tag, normMrn, normId };
})(typeof window !== 'undefined' ? window : globalThis);

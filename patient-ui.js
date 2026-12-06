/**
 * 豐原同意書「帶入資料」：改查總機的「病患加密資料」（資料在這台平板的瀏覽器裡解密，Google 端只有密文）。
 * 需要先載入 patient-lookup.js。這個檔不含任何金鑰或病患資料。
 *
 *   const r = await OyFill.find({ mrn: '12345' });   // 或 { idNo: 'A123456789' }
 *   r.ok === true  → r.p = { name, idNo, birth, gender, mrn, addr, zip, tel: [..] }
 *   r.ok === false → r.msg 是給櫃台看的中文訊息
 *
 * 病患金鑰：由 FW 在每台平板開「頁面網址?setkey=1」輸入一次，存在那台平板的瀏覽器（localStorage）。
 */
(function (g) {
  'use strict';
  // 總機「病患資料接收端」。只收得到密文；沒有病患金鑰算不出查詢憑證，也解不開資料。
  var URL = 'https://script.google.com/macros/s/AKfycbwxOs47vUeTAS0dD74xtTp8AUej6iKkv-jG1wA1ro59gPHswUPL_gQTXDDQYjUKV5uP/exec';

  var MSG = {
    none: '查不到這個病歷號／身分證，請手動輸入',
    nokey: '這台平板還沒設定病患金鑰，請通知 FW',
    notready: '病患資料庫還沒準備好，請稍後再試，或手動輸入'
  };

  async function find(q) {
    try {
      var r = await g.OyPatient.lookup(Object.assign({ url: URL }, q));
      if (r.result === 'ok') return { ok: true, p: r.patient };
      if (r.result === 'multiple') return { ok: false, msg: '有 ' + r.count + ' 位相同身分證，請改用病歷號' };
      return { ok: false, msg: MSG[r.result] || '無法帶入，請手動輸入' };
    } catch (e) {
      // 斷線時 fetch 會丟 TypeError；伺服器回 HTML 錯誤頁時 JSON 解析會丟 SyntaxError
      if (e && e.name === 'TypeError') return { ok: false, msg: '連不上病患資料庫，請確認網路後再試，或手動輸入' };
      if (e && e.name === 'SyntaxError') return { ok: false, msg: '病患資料庫暫時沒有正常回應，請稍後再試，或手動輸入' };
      return { ok: false, msg: '帶入失敗：' + ((e && e.message) || '未知錯誤') + '，請手動輸入' };
    }
  }

  function hasKey() { return !!(g.OyPatient && g.OyPatient.loadKey()); }

  // ===== 病患金鑰設定（只有網址加 ?setkey=1 才會出現）=====
  function setupKeyPanel() {
    if (!/[?&]setkey=1(&|$)/.test(location.search)) return;
    var wrap = document.createElement('div');
    wrap.id = 'oy-key-panel';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(44,62,80,.85);z-index:10000;display:flex;align-items:center;justify-content:center;padding:20px;';
    wrap.innerHTML =
      '<div style="background:#fff;border-radius:14px;max-width:460px;width:100%;padding:24px;font-family:inherit;box-shadow:0 10px 30px rgba(0,0,0,.3);">' +
      '<h2 style="margin:0 0 6px;color:#2c3e50;font-size:22px;">🔑 病患金鑰設定</h2>' +
      '<div id="oy-key-state" style="font-size:16px;color:#555;margin-bottom:14px;"></div>' +
      '<input id="oy-key-input" type="password" autocomplete="off" spellcheck="false" placeholder="貼上病患金鑰" style="width:100%;box-sizing:border-box;padding:14px;font-size:17px;border:1px solid #ccc;border-radius:8px;">' +
      '<div id="oy-key-msg" style="min-height:22px;margin-top:8px;font-size:15px;font-weight:bold;"></div>' +
      '<button type="button" id="oy-key-save" style="width:100%;margin-top:10px;padding:15px;font-size:18px;border:0;border-radius:8px;background:#2c3e50;color:#fff;font-weight:bold;">儲存在這台平板</button>' +
      '<button type="button" id="oy-key-clear" style="width:100%;margin-top:8px;padding:13px;font-size:16px;border:1px solid #e74c3c;border-radius:8px;background:#fff;color:#e74c3c;font-weight:bold;">從這台平板移除</button>' +
      '<button type="button" id="oy-key-close" style="width:100%;margin-top:8px;padding:13px;font-size:16px;border:0;border-radius:8px;background:#95a5a6;color:#fff;font-weight:bold;">關閉</button>' +
      '</div>';
    document.body.appendChild(wrap);
    var $ = function (id) { return document.getElementById(id); };
    var paint = function () { $('oy-key-state').textContent = hasKey() ? '✅ 這台平板已設定病患金鑰' : '這台平板還沒有病患金鑰'; };
    var say = function (ok, t) { $('oy-key-msg').style.color = ok ? '#1e8449' : '#c0392b'; $('oy-key-msg').textContent = t; };
    $('oy-key-save').onclick = function () {
      try { g.OyPatient.saveKey($('oy-key-input').value); $('oy-key-input').value = ''; paint(); say(true, '已儲存'); }
      catch (e) { say(false, e.message); }
    };
    $('oy-key-clear').onclick = function () {
      if (!confirm('確定要從這台平板移除病患金鑰嗎？移除後這台就不能帶入資料。')) return;
      g.OyPatient.clearKey(); paint(); say(true, '已移除');
    };
    $('oy-key-close').onclick = function () {
      wrap.remove();
      try { history.replaceState(null, '', location.pathname); } catch (e) {} // 網址拿掉 ?setkey=1
    };
    paint();
  }

  g.OyFill = { find: find, hasKey: hasKey, setupKeyPanel: setupKeyPanel };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupKeyPanel);
  else setupKeyPanel();
})(window);

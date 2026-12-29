/* =========================================================
   الفواتير الضريبية (تبويب "الفواتير") — فاتورة ضريبية للعميل برمز QR
   مطابق لمتطلبات هيئة الزكاة والضريبة والجمارك (المرحلة الأولى: الإصدار):
   TLV مشفّر Base64 يضم: اسم البائع، الرقم الضريبي، وقت الإصدار، الإجمالي شامل الضريبة، مبلغ الضريبة.
   تُخزَّن الفاتورة ضمن حركات محاسبة المشاريع (accProjects، النوع "فاتورة ضريبية")
   فتدخل تلقائياً في إيرادات المشروع وتقرير ضريبة القيمة المضافة.
   ========================================================= */

const INVOICE_TYPE = "فاتورة ضريبية";
let INV_SEARCH = "";
let INV_PROJECT_FILTER = "";

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function isValidVatNumber(v) { return /^3\d{13}3$/.test(String(v || "").trim()); } // 15 رقماً يبدأ وينتهي بـ 3

/* ---------- رمز QR (TLV → Base64) ---------- */
function zatcaTlvBase64(f) {
  const enc = new TextEncoder();
  const parts = [f.sellerName, f.vatNumber, f.timestamp, Number(f.total).toFixed(2), Number(f.vat).toFixed(2)];
  const bytes = [];
  parts.forEach((val, i) => {
    const b = enc.encode(String(val));
    if (b.length > 255) throw new Error("قيمة طويلة جداً في رمز QR (الحقل " + (i + 1) + ")");
    bytes.push(i + 1, b.length, ...b);
  });
  let bin = "";
  bytes.forEach(x => { bin += String.fromCharCode(x); });
  return btoa(bin);
}

function invoiceQrSvg(base64) {
  const qr = qrcode(0, "M");
  qr.addData(base64, "Byte");
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

/* ---------- البيانات ---------- */
function getInvoices() {
  return dbGet("accProjects", []).filter(e => e.type === INVOICE_TYPE);
}

/* ---------- مسودات الفواتير: تُحفظ منفصلة (لا تدخل المحاسبة ولا يُحجز لها رقم) لإعادة طباعتها أو إصدارها لاحقاً ---------- */
function getInvoiceDrafts() { return dbGet("invoiceDrafts", []); }
function draftAmounts(d) {
  const entered = Number(d.amount) || 0;
  if (d.mode === "incl") { const total = round2(entered), base = round2(total / (1 + VAT_RATE)); return { base, vat: round2(total - base), total }; }
  const base = round2(entered), vat = round2(base * VAT_RATE); return { base, vat, total: round2(base + vat) };
}
// يحوّل المسودة إلى شكل فاتورة للعرض والطباعة فقط
function draftToInvoice(d) {
  const c = getCompanyProfile();
  const a = draftAmounts(d);
  const p = d.projectId ? dbGet("projects", []).find(x => x.id === d.projectId) : null;
  return {
    id: d.id, isDraft: true, projectId: d.projectId || "", projectName: p ? p.name : (d.projectName || ""),
    invoiceKind: d.vat ? "standard" : "simplified", client: d.client, taxNumber: d.vat, buyerAddress: d.addr,
    description: d.desc, notes: d.notes, amountBeforeTax: a.base, vatAmount: a.vat, amount: a.total,
    invoiceNumber: "مسودة", date: d.date || todayISO(),
    seller: { name: c.name || "", vatNumber: c.taxNumber || "", address: c.address || "", crNumber: c.crNumber || "" },
  };
}
function openInvoiceDraftView(id, onChanged) {
  const d = getInvoiceDrafts().find(x => x.id === id);
  if (!d) return;
  const inv = draftToInvoice(d);
  const canAdd = hasPermission((getCurrentUser() || {}).role, "invoices_add");
  const ov = openModalShell(`
    <div class="modal-head"><h3>مسودة فاتورة — ${escHtml(d.client || "بدون عميل")}</h3><button class="modal-close" id="mClose">×</button></div>
    <div class="hint" style="margin-bottom:8px">مسودة محفوظة ${d.savedAt ? "بتاريخ " + fmtDate(d.savedAt.slice(0, 10)) : ""}${d.savedBy ? " — " + escHtml(d.savedBy) : ""}. تُطبع بعلامة «مسودة» وبدون رقم فاتورة أو رمز QR، ولا تُعتبر فاتورة ضريبية حتى تُصدر.</div>
    <div style="background:#fff;border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:12px;max-height:60vh;overflow:auto;color:#111">${invoiceHtml(inv)}</div>
    <div class="flex gap wrap">
      <button class="btn primary" id="dvPrint">${svgIcon("printer")} طباعة المسودة</button>
      ${canAdd ? `<button class="btn" id="dvEdit">${ICON_EDIT} تعديل / إصدار</button>` : ""}
      <button class="btn" id="dvClose">إغلاق</button>
    </div>`, true);
  ov.querySelector("#mClose").onclick = closeModal;
  ov.querySelector("#dvClose").onclick = closeModal;
  ov.querySelector("#dvPrint").onclick = () => printIsolated(invoiceHtml(inv), "مسودة فاتورة" + (d.client ? " - " + d.client : ""));
  const ed = ov.querySelector("#dvEdit");
  if (ed) ed.onclick = () => { closeModal(); openInvoiceIssueModal({ draftId: d.id, onSaved: onChanged }); };
}

function nextInvoiceNumber() {
  const nums = getInvoices().map(i => parseInt(String(i.invoiceNumber || "").replace(/\D/g, ""), 10) || 0);
  return "INV-" + (Math.max(2000, ...nums) + 1);
}

// مبالغ الفاتورة مع دعم الفواتير القديمة (قبل هذه الميزة) التي لا تحمل كل الحقول
function invoiceAmounts(inv) {
  const total = Number(inv.amount) || 0;
  const vat = inv.vatAmount !== undefined && inv.vatAmount !== null ? Number(inv.vatAmount) || 0 : round2(total - total / (1 + VAT_RATE));
  const base = inv.amountBeforeTax !== undefined && inv.amountBeforeTax !== null ? Number(inv.amountBeforeTax) || 0 : round2(total - vat);
  return { base, vat, total };
}

function invoiceQrFor(inv) {
  if (inv.qr) return inv.qr;
  const seller = inv.seller || {};
  const c = getCompanyProfile();
  const a = invoiceAmounts(inv);
  return zatcaTlvBase64({
    sellerName: seller.name || c.name || "",
    vatNumber: seller.vatNumber || c.taxNumber || "",
    timestamp: inv.issuedAt || ((inv.date || todayISO()) + "T00:00:00Z"),
    total: a.total, vat: a.vat,
  });
}

function projectBillingBase(project) {
  // قيمة المشروع قبل الضريبة: العقد (أو عرض السعر المعتمد) + صافي الأعمال الإضافية
  if (!project) return null;
  let base = null;
  if (project.contractId) {
    const contract = dbGet("contracts", []).find(c => c.id === project.contractId);
    if (contract) base = contractAmounts(contract).base;
  }
  if (base === null && project.approvedQuoteId) {
    const quote = dbGet("quotes", []).find(q => q.id === project.approvedQuoteId);
    if (quote) base = quoteAmounts(quote).base;
  }
  if (base === null) return null;
  if (typeof projectExtrasTotals === "function") {
    try { base += Number(projectExtrasTotals(project).subtotal) || 0; } catch (e) { /* بلا أعمال إضافية */ }
  }
  return round2(base);
}

function projectInvoicedBase(projectId) {
  if (!projectId) return 0;
  return round2(getInvoices().filter(i => i.projectId === projectId).reduce((s, i) => s + invoiceAmounts(i).base, 0));
}

function invoiceClientRecord(name, clientId) {
  const clients = dbGet("clients", []);
  return (clientId && clients.find(c => c.id === clientId)) || clients.find(c => c.name === name) || null;
}

/* ---------- شكل الفاتورة (للمعاينة والطباعة) ---------- */
function invoiceHtml(inv) {
  const c = getCompanyProfile();
  const seller = Object.assign({ name: c.name, vatNumber: c.taxNumber, address: c.address, crNumber: c.crNumber }, inv.seller || {});
  const a = invoiceAmounts(inv);
  const simplified = inv.invoiceKind === "simplified" || (!inv.invoiceKind && !inv.taxNumber);
  const title = simplified ? "فاتورة ضريبية مبسّطة" : "فاتورة ضريبية";
  const titleEn = simplified ? "Simplified Tax Invoice" : "Tax Invoice";
  const issued = inv.issuedAt ? new Date(inv.issuedAt) : null;
  const timeTxt = issued && !isNaN(issued) ? issued.toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" }) : "";
  const qrSvg = inv.isDraft ? `<div style="width:150px;height:150px;border:1.5px dashed #aaa;display:flex;align-items:center;justify-content:center;color:#999;font-size:12px">يظهر رمز QR<br>بعد الإصدار</div>` : invoiceQrSvg(invoiceQrFor(inv));
  const cell = (v, extra) => `<td style="padding:8px 10px;border:1px solid #cfcfcf;${extra || ""}">${v}</td>`;
  const head = (v, extra) => `<th style="padding:8px 10px;border:1px solid #cfcfcf;background:#f1f1f1;font-weight:800;${extra || ""}">${v}</th>`;
  const party = (label, name, vat, addr) => `
    <div style="flex:1;border:1px solid #cfcfcf;border-radius:8px;padding:10px 14px;line-height:1.9">
      <div style="font-weight:800;margin-bottom:2px">${label}</div>
      <div><span style="color:#555">الاسم:</span> <strong>${escHtml(name || "-")}</strong></div>
      <div><span style="color:#555">الرقم الضريبي:</span> <strong dir="ltr">${escHtml(vat || "-")}</strong></div>
      <div><span style="color:#555">العنوان:</span> ${escHtml(addr || "-")}</div>
    </div>`;
  const desc = inv.description || (inv.projectName ? "أعمال مشروع " + inv.projectName : "أعمال مقاولات");
  return `
    <div class="invoice-sheet" style="font-family:inherit;color:#111;direction:rtl;position:relative">
      ${inv.isDraft ? `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:2"><div style="transform:rotate(-28deg);font-size:110px;font-weight:900;color:rgba(200,30,30,.13);border:10px solid rgba(200,30,30,.13);padding:0 40px;border-radius:24px">مسودة</div></div>
      <div style="border:1.5px solid #c62828;color:#c62828;border-radius:8px;padding:6px 12px;font-weight:800;font-size:13px;margin-bottom:8px;text-align:center">مسودة — ليست فاتورة ضريبية صادرة، ولا يُعتدّ بها حتى إصدارها</div>` : ""}
      ${companyHeaderHtml()}
      <div style="display:flex;justify-content:space-between;align-items:flex-end;margin:14px 0 10px">
        <div>
          <div style="font-size:26px;font-weight:800">${title}</div>
          <div style="font-size:13px;color:#555;letter-spacing:.4px" dir="ltr">${titleEn}</div>
        </div>
        <div style="text-align:left;line-height:1.9;font-size:14px">
          <div><strong>رقم الفاتورة:</strong> <span dir="ltr">${inv.isDraft ? "— (يُحدَّد عند الإصدار)" : escHtml(inv.invoiceNumber || "")}</span></div>
          <div><strong>تاريخ الإصدار:</strong> ${fmtDate(inv.date)}${timeTxt ? " — " + timeTxt : ""}</div>
          <div><strong>تاريخ التوريد:</strong> ${fmtDate(inv.date)}</div>
        </div>
      </div>
      <div style="display:flex;gap:12px;margin-bottom:12px;font-size:13.5px">
        ${party("البائع", seller.name, seller.vatNumber, seller.address)}
        ${party("المشتري", inv.client, inv.taxNumber, inv.buyerAddress)}
      </div>
      ${inv.projectName ? `<div style="font-size:13.5px;margin-bottom:8px"><strong>المشروع:</strong> ${escHtml(inv.projectName)}</div>` : ""}
      <table style="width:100%;border-collapse:collapse;font-size:13px;text-align:center">
        <thead><tr>
          ${head("#", "width:34px")}${head("الوصف", "text-align:right")}${head("الكمية")}${head("سعر الوحدة")}${head("الخاضع للضريبة")}${head("نسبة الضريبة")}${head("مبلغ الضريبة")}${head("الإجمالي شامل الضريبة")}
        </tr></thead>
        <tbody><tr>
          ${cell("1")}${cell(escHtml(desc), "text-align:right")}${cell("1")}${cell(fmtMoney(a.base))}${cell(fmtMoney(a.base))}${cell(Math.round(VAT_RATE * 100) + "%")}${cell(fmtMoney(a.vat))}${cell("<strong>" + fmtMoney(a.total) + "</strong>")}
        </tr></tbody>
      </table>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-top:14px">
        <div style="width:150px;text-align:center;font-size:11px;color:#444">
          <div style="width:150px;height:150px">${qrSvg}</div>
          <div>امسح الرمز للتحقق من الفاتورة</div>
        </div>
        <div style="flex:1;max-width:380px">
          <table style="width:100%;border-collapse:collapse;font-size:14px">
            <tr>${cell("الإجمالي غير شامل الضريبة", "font-weight:700;background:#f6f6f6")}${cell(fmtMoney(a.base), "text-align:left")}</tr>
            <tr>${cell("ضريبة القيمة المضافة (" + Math.round(VAT_RATE * 100) + "%)", "font-weight:700;background:#f6f6f6")}${cell(fmtMoney(a.vat), "text-align:left")}</tr>
            <tr>${cell("إجمالي المبلغ المستحق", "font-weight:800;background:#eaeaea;font-size:15px")}${cell("<strong style=\"font-size:16px\">" + fmtMoney(a.total) + "</strong>", "text-align:left;background:#eaeaea")}</tr>
          </table>
          <div style="margin-top:8px;font-size:12.5px;line-height:1.8">${escHtml(amountToArabicWords(a.total))}</div>
        </div>
      </div>
      ${inv.notes ? `<div style="margin-top:12px;font-size:13px;border-top:1px dashed #bbb;padding-top:8px"><strong>ملاحظات:</strong> ${escHtml(inv.notes)}</div>` : ""}
    </div>`;
}

function openInvoiceView(id) {
  const inv = getInvoices().find(i => i.id === id);
  if (!inv) return;
  const ov = openModalShell(`
    <div class="modal-head"><h3>فاتورة ${escHtml(inv.invoiceNumber || "")}</h3><button class="modal-close" id="mClose">×</button></div>
    <div style="background:#fff;border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:12px;max-height:62vh;overflow:auto;color:#111">${invoiceHtml(inv)}</div>
    <div class="flex gap wrap">
      <button class="btn primary" id="invPrint">${svgIcon("printer")} طباعة / حفظ PDF</button>
      <button class="btn" id="invClose">إغلاق</button>
    </div>
  `, true);
  ov.querySelector("#mClose").onclick = closeModal;
  ov.querySelector("#invClose").onclick = closeModal;
  ov.querySelector("#invPrint").onclick = () => printIsolated(invoiceHtml(inv), (inv.invoiceNumber || "فاتورة") + (inv.client ? " - " + inv.client : ""));
}

/* ---------- إصدار فاتورة ---------- */
// opts: { projectId, onSaved }
function openInvoiceIssueModal(opts) {
  opts = opts || {};
  const projects = dbGet("projects", []);
  const clients = dbGet("clients", []);
  const company = getCompanyProfile();
  const sellerOk = isValidVatNumber(company.taxNumber);
  const html = `
    <div class="modal-head"><h3>${opts.draftId ? "مسودة فاتورة — تعديل / إصدار" : "إصدار فاتورة ضريبية"}</h3><button class="modal-close" id="mClose">×</button></div>
    ${sellerOk ? "" : `<div class="hint" style="color:var(--danger);font-weight:700;margin-bottom:10px">الرقم الضريبي للمؤسسة غير مُدخَل أو غير صحيح (15 رقماً يبدأ وينتهي بـ 3). أدخله من الإعدادات ← بيانات المؤسسة قبل إصدار الفاتورة.</div>`}
    <div class="grid cols-2">
      <div class="field"><label>المشروع (اختياري)</label>
        <select id="iv_project"><option value="">— بدون ربط بمشروع —</option>${projects.map(p => `<option value="${p.id}" ${p.id === opts.projectId ? "selected" : ""}>${escHtml(p.name)}</option>`).join("")}</select>
      </div>
      <div class="field"><label>اسم العميل</label><input id="iv_client" list="iv_clientList" autocomplete="off" placeholder="اختر من العملاء أو اكتب الاسم">
        <datalist id="iv_clientList">${clients.map(c => `<option value="${escHtml(c.name)}">`).join("")}</datalist>
      </div>
      <div class="field"><label>الرقم الضريبي للعميل <span class="text-muted">(إن وُجد — يجعلها فاتورة ضريبية للشركات)</span></label><input id="iv_vat" inputmode="numeric" maxlength="15" dir="ltr" style="text-align:right"></div>
      <div class="field"><label>عنوان العميل</label><input id="iv_addr"></div>
    </div>

    <div id="iv_projBox" class="stat-card" style="display:none;margin-bottom:12px"></div>

    <div class="field"><label>المبلغ المطلوب فوترته</label>
      <div class="flex gap wrap" style="margin-bottom:6px">
        <label class="chk"><input type="radio" name="iv_scope" value="partial" checked> دفعة</label>
        <label class="chk" id="iv_fullWrap"><input type="radio" name="iv_scope" value="full"> كامل المبلغ المتبقي من المشروع</label>
      </div>
    </div>
    <div class="grid cols-3">
      <div class="field"><label>المبلغ (ر.س)</label><input type="number" min="0" step="0.01" id="iv_amount"></div>
      <div class="field" id="iv_pctWrap"><label>أو نسبة من قيمة المشروع %</label><input type="number" min="0" max="100" step="0.01" id="iv_pct"></div>
      <div class="field"><label>المبلغ المُدخل</label>
        <select id="iv_mode"><option value="excl">قبل الضريبة (تُضاف 15%)</option><option value="incl">شامل الضريبة</option></select>
      </div>
    </div>
    <div class="field"><label>وصف الفاتورة</label><input id="iv_desc" placeholder="مثال: الدفعة الأولى — أعمال التشطيبات"></div>
    <div class="grid cols-2">
      <div class="field"><label>تاريخ الفاتورة</label><input type="date" id="iv_date" value="${todayISO()}"></div>
      <div class="field"><label>ملاحظات (اختياري)</label><input id="iv_notes"></div>
    </div>
    <div class="quote-vat-box" id="iv_preview" style="margin-bottom:12px"></div>
    <div class="flex gap wrap"><button class="btn primary" id="iv_save">إصدار الفاتورة</button><button class="btn" id="iv_draft">${svgIcon("save")} حفظ كمسودة</button><button class="btn" id="iv_preview_btn">${svgIcon("file-text")} معاينة الفاتورة قبل الإصدار</button>${opts.draftId ? `<button class="btn danger" id="iv_draftDel">${ICON_DELETE} حذف المسودة</button>` : ""}<button class="btn" id="iv_cancel">إلغاء</button></div>
  `;
  const ov = openModalShell(html, true);
  const $ = (s) => ov.querySelector(s);
  ov.querySelector("#mClose").onclick = closeModal;
  $("#iv_cancel").onclick = closeModal;

  const scope = () => ov.querySelector('input[name="iv_scope"]:checked').value;
  const currentProject = () => projects.find(p => p.id === $("#iv_project").value) || null;
  let remainingBase = null, projectBase = null;

  // المبالغ المحسوبة من المُدخَل
  const compute = () => {
    const entered = Number($("#iv_amount").value) || 0;
    if ($("#iv_mode").value === "incl") {
      const total = round2(entered), base = round2(total / (1 + VAT_RATE));
      return { base, vat: round2(total - base), total };
    }
    const base = round2(entered), vat = round2(base * VAT_RATE);
    return { base, vat, total: round2(base + vat) };
  };
  const refreshPreview = () => {
    const a = compute();
    $("#iv_preview").innerHTML = `
      <div class="row"><span>المبلغ قبل الضريبة</span><strong>${fmtMoney(a.base)}</strong></div>
      <div class="row"><span>ضريبة القيمة المضافة (${Math.round(VAT_RATE * 100)}%)</span><strong>${fmtMoney(a.vat)}</strong></div>
      <div class="row"><span>إجمالي الفاتورة</span><strong>${fmtMoney(a.total)}</strong></div>`;
  };

  const applyProject = (fillClient) => {
    const p = currentProject();
    const box = $("#iv_projBox");
    projectBase = p ? projectBillingBase(p) : null;
    const invoiced = p ? projectInvoicedBase(p.id) : 0;
    remainingBase = projectBase !== null ? Math.max(0, round2(projectBase - invoiced)) : null;
    if (p && fillClient) {
      const rec = invoiceClientRecord(p.client, p.clientId);
      $("#iv_client").value = rec ? rec.name : (p.client || "");
      $("#iv_vat").value = rec ? (rec.taxNumber || "") : "";
      $("#iv_addr").value = rec ? clientAddressText(rec) : "";
    }
    if (p && projectBase !== null) {
      box.style.display = "";
      box.innerHTML = `<div class="flex between wrap" style="gap:14px;font-size:13px">
        <span>قيمة المشروع قبل الضريبة: <strong>${fmtMoney(projectBase)}</strong></span>
        <span>سبق فوترته: <strong>${fmtMoney(invoiced)}</strong></span>
        <span>المتبقي: <strong>${fmtMoney(remainingBase)}</strong></span></div>`;
    } else if (p) {
      box.style.display = "";
      box.innerHTML = `<div class="text-muted" style="font-size:12.5px">المشروع غير مرتبط بعقد أو عرض سعر معتمد — أدخل المبلغ يدوياً. سبق فوترته: <strong>${fmtMoney(invoiced)}</strong></div>`;
    } else box.style.display = "none";
    $("#iv_fullWrap").style.display = remainingBase !== null ? "" : "none";
    $("#iv_pctWrap").style.display = projectBase ? "" : "none";
    if (remainingBase === null && scope() === "full") ov.querySelector('input[name="iv_scope"][value="partial"]').checked = true;
    applyScope();
  };

  const defaultDesc = () => {
    const p = currentProject();
    const name = p ? p.name : "";
    return scope() === "full" ? (name ? "كامل قيمة أعمال مشروع " + name : "كامل قيمة الأعمال") : (name ? "دفعة من أعمال مشروع " + name : "دفعة من قيمة الأعمال");
  };
  let descTouched = false;
  const applyScope = () => {
    if (scope() === "full" && remainingBase !== null) {
      $("#iv_mode").value = "excl";
      $("#iv_amount").value = remainingBase;
      $("#iv_pct").value = projectBase ? round2(remainingBase / projectBase * 100) : "";
    }
    if (!descTouched) $("#iv_desc").value = defaultDesc();
    refreshPreview();
  };

  $("#iv_project").onchange = () => { descTouched = false; applyProject(true); };
  ov.querySelectorAll('input[name="iv_scope"]').forEach(r => r.onchange = () => { descTouched = false; applyScope(); });
  $("#iv_desc").oninput = () => { descTouched = true; };
  $("#iv_amount").oninput = () => { if (projectBase && $("#iv_mode").value === "excl") $("#iv_pct").value = round2((Number($("#iv_amount").value) || 0) / projectBase * 100) || ""; refreshPreview(); };
  $("#iv_pct").oninput = () => {
    if (!projectBase) return;
    $("#iv_mode").value = "excl";
    $("#iv_amount").value = round2(projectBase * (Number($("#iv_pct").value) || 0) / 100) || "";
    refreshPreview();
  };
  $("#iv_mode").onchange = refreshPreview;
  $("#iv_client").onchange = () => {
    const rec = invoiceClientRecord($("#iv_client").value.trim());
    if (rec) { $("#iv_vat").value = rec.taxNumber || ""; $("#iv_addr").value = clientAddressText(rec); }
  };
  const draft = opts.draftId ? getInvoiceDrafts().find(x => x.id === opts.draftId) : null;
  if (draft) {
    $("#iv_project").value = draft.projectId || "";
    applyProject(false);
    $("#iv_client").value = draft.client || "";
    $("#iv_vat").value = draft.vat || "";
    $("#iv_addr").value = draft.addr || "";
    const sc = ov.querySelector(`input[name="iv_scope"][value="${draft.scope === "full" ? "full" : "partial"}"]`);
    if (sc) sc.checked = true;
    $("#iv_mode").value = draft.mode === "incl" ? "incl" : "excl";
    $("#iv_amount").value = draft.amount || "";
    $("#iv_pct").value = draft.pct || "";
    $("#iv_desc").value = draft.desc || ""; descTouched = !!draft.desc;
    $("#iv_date").value = draft.date || todayISO();
    $("#iv_notes").value = draft.notes || "";
    refreshPreview();
  } else applyProject(!!opts.projectId);

  // حفظ النموذج كمسودة (بدون رقم فاتورة ولا قيد محاسبي)
  const saveDraft = () => {
    const client = $("#iv_client").value.trim();
    const amount = Number($("#iv_amount").value) || 0;
    if (!client && !amount) { toast("أدخل اسم العميل أو المبلغ على الأقل لحفظ المسودة"); return; }
    const p = currentProject();
    const drafts = getInvoiceDrafts();
    const d = draft ? drafts.find(x => x.id === draft.id) : null;
    const data = {
      projectId: p ? p.id : "", projectName: p ? p.name : "", client, vat: $("#iv_vat").value.trim(), addr: $("#iv_addr").value.trim(),
      scope: scope(), mode: $("#iv_mode").value, amount, pct: $("#iv_pct").value, desc: $("#iv_desc").value.trim(),
      date: $("#iv_date").value || todayISO(), notes: $("#iv_notes").value.trim(),
      savedAt: new Date().toISOString(), savedBy: (getCurrentUser() || {}).name || "",
    };
    let saved;
    if (d) { Object.assign(d, data); saved = d; }
    else { saved = Object.assign({ id: uid("invd"), createdAt: data.savedAt }, data); drafts.push(saved); }
    dbSet("invoiceDrafts", drafts);
    logActivity(`تم حفظ مسودة فاتورة للعميل "${client || "-"}" بقيمة ${fmtMoney(draftAmounts(data).total)}`);
    toast("تم حفظ المسودة — تجدها في صفحة الفواتير");
    closeModal();
    if (opts.onSaved) opts.onSaved(null);
    openInvoiceDraftView(saved.id, opts.onSaved);
  };
  $("#iv_draft").onclick = saveDraft;
  const delBtn = $("#iv_draftDel");
  if (delBtn) delBtn.onclick = () => {
    if (!confirm("حذف هذه المسودة؟")) return;
    dbSet("invoiceDrafts", getInvoiceDrafts().filter(x => x.id !== opts.draftId));
    toast("تم حذف المسودة");
    closeModal();
    if (opts.onSaved) opts.onSaved(null);
  };

  // يبني الفاتورة من النموذج (أو null مع رسالة إن كانت البيانات ناقصة)
  const buildEntry = () => {
    const c = getCompanyProfile();
    if (!isValidVatNumber(c.taxNumber)) { toast("أدخل الرقم الضريبي الصحيح للمؤسسة (15 رقماً) من الإعدادات أولاً"); return null; }
    if (!String(c.name || "").trim()) { toast("أدخل اسم المؤسسة من الإعدادات أولاً"); return null; }
    const clientName = $("#iv_client").value.trim();
    if (!clientName) { toast("يرجى إدخال اسم العميل"); return null; }
    const buyerVat = $("#iv_vat").value.trim();
    if (buyerVat && !isValidVatNumber(buyerVat)) { toast("الرقم الضريبي للعميل يجب أن يكون 15 رقماً يبدأ وينتهي بالرقم 3"); return null; }
    const a = compute();
    if (a.base <= 0) { toast("يرجى إدخال مبلغ صحيح"); return null; }
    const date = $("#iv_date").value || todayISO();
    const now = new Date();
    const [y, m, d] = date.split("-").map(Number);
    const issuedAt = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds()).toISOString().replace(/\.\d{3}Z$/, "Z");
    const p = currentProject();
    const rec = invoiceClientRecord(clientName, p && p.clientId);
    const invoiceNumber = nextInvoiceNumber();
    const seller = { name: c.name.trim(), vatNumber: c.taxNumber.trim(), address: c.address || "", crNumber: c.crNumber || "" };
    const entry = {
      id: uid("inv"), projectId: p ? p.id : "", projectName: p ? p.name : "",
      type: INVOICE_TYPE, invoiceKind: buyerVat ? "standard" : "simplified",
      client: clientName, clientId: rec ? rec.id : "", taxNumber: buyerVat, buyerAddress: $("#iv_addr").value.trim(),
      description: $("#iv_desc").value.trim() || defaultDesc(), notes: $("#iv_notes").value.trim(),
      scope: scope(), amountBeforeTax: a.base, vatAmount: a.vat, amount: a.total, vatApplicable: true,
      invoiceNumber, date, issuedAt, seller,
      issuedBy: (getCurrentUser() || {}).name || "",
    };
    entry.qr = zatcaTlvBase64({ sellerName: seller.name, vatNumber: seller.vatNumber, timestamp: issuedAt, total: a.total, vat: a.vat });
    return entry;
  };

  const issue = (entry) => {
    const a = { total: entry.amount, base: entry.amountBeforeTax };
    if (remainingBase !== null && entry.scope === "partial" && a.base > remainingBase + 0.01 &&
        !confirm(`المبلغ (${fmtMoney(a.base)}) يتجاوز المتبقي من قيمة المشروع (${fmtMoney(remainingBase)}). هل تريد المتابعة؟`)) return false;
    // الرقم النهائي يُحجز لحظة الإصدار
    entry.invoiceNumber = nextInvoiceNumber();
    const entries = dbGet("accProjects", []);
    entries.push(entry);
    dbSet("accProjects", entries);
    if (opts.draftId) dbSet("invoiceDrafts", getInvoiceDrafts().filter(x => x.id !== opts.draftId));
    logActivity(`تم إصدار فاتورة ضريبية "${entry.invoiceNumber}" للعميل "${entry.client}" بقيمة ${fmtMoney(a.total)}`);
    toast("تم إصدار الفاتورة الضريبية");
    closeModal();
    if (opts.onSaved) opts.onSaved(entry);
    openInvoiceView(entry.id);
    return true;
  };

  $("#iv_save").onclick = () => {
    const entry = buildEntry();
    if (entry) issue(entry);
  };

  // معاينة الفاتورة كما ستُطبع دون حفظها — فوق النموذج حتى لا تضيع المدخلات
  $("#iv_preview_btn").onclick = () => {
    const entry = buildEntry();
    if (!entry) return;
    const layer = document.createElement("div");
    layer.className = "modal-overlay";
    layer.id = "invPreviewOverlay";
    layer.innerHTML = `<div class="modal wide">
      <div class="modal-head"><h3>معاينة الفاتورة — لم تُصدر بعد</h3><button class="modal-close" id="pvClose">×</button></div>
      <div class="hint" style="margin-bottom:8px">هذه معاينة فقط: لا تُحفظ الفاتورة ولا يُحجز رقمها حتى تضغط «إصدار الفاتورة».</div>
      <div style="background:#fff;border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:12px;max-height:60vh;overflow:auto;color:#111">${invoiceHtml(entry)}</div>
      <div class="flex gap wrap">
        <button class="btn primary" id="pvIssue">إصدار الفاتورة</button>
        <button class="btn" id="pvBack">رجوع للتعديل</button>
      </div></div>`;
    document.body.appendChild(layer);
    const back = () => layer.remove();
    layer.querySelector("#pvClose").onclick = back;
    layer.querySelector("#pvBack").onclick = back;
    layer.addEventListener("mousedown", (e) => { if (e.target === layer) back(); });
    layer.querySelector("#pvIssue").onclick = () => { layer.remove(); const fresh = buildEntry(); if (fresh) issue(fresh); };
  };
}

/* ربط زر "إصدار فاتورة ضريبية" وطباعة الفاتورة في صفحة محاسبة المشاريع بالنموذج الجديد */
function openInvoiceModal(el) {
  openInvoiceIssueModal({ projectId: ACC_SELECTED_PROJECT, onSaved: () => renderAccProjects(el) });
}
function printInvoice(id) { openInvoiceView(id); }

/* ---------- صفحة الفواتير ---------- */
function invoicesTableHtml() {
  const q = INV_SEARCH.trim().toLowerCase();
  const list = getInvoices().filter(i => {
    if (INV_PROJECT_FILTER && i.projectId !== INV_PROJECT_FILTER) return false;
    if (!q) return true;
    return [i.invoiceNumber, i.client, i.projectName, i.description, i.taxNumber].some(v => String(v || "").toLowerCase().includes(q));
  }).sort((a, b) => (b.date || "") < (a.date || "") ? -1 : (b.date || "") > (a.date || "") ? 1 : String(b.invoiceNumber || "").localeCompare(String(a.invoiceNumber || ""), "en", { numeric: true }));
  if (!list.length) return `<div class="empty-state"><div class="ic">${svgIcon("file-text", 40)}</div>لا توجد فواتير مطابقة</div>`;
  const sum = list.reduce((s, i) => { const a = invoiceAmounts(i); s.base += a.base; s.vat += a.vat; s.total += a.total; return s; }, { base: 0, vat: 0, total: 0 });
  return `
    <div class="grid cols-3" style="margin-bottom:14px">
      <div class="stat-card"><div class="label">إجمالي الفواتير قبل الضريبة (${list.length})</div><div class="value">${fmtMoney(sum.base)}</div></div>
      <div class="stat-card"><div class="label">إجمالي الضريبة</div><div class="value">${fmtMoney(sum.vat)}</div></div>
      <div class="stat-card"><div class="label">الإجمالي شامل الضريبة</div><div class="value success">${fmtMoney(sum.total)}</div></div>
    </div>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>رقم الفاتورة</th><th>التاريخ</th><th>العميل</th><th>المشروع</th><th>الوصف</th><th>قبل الضريبة</th><th>الضريبة</th><th>الإجمالي</th><th></th></tr></thead>
      <tbody>${list.map(i => {
        const a = invoiceAmounts(i);
        return `<tr>
          <td><strong dir="ltr">${escHtml(i.invoiceNumber || "")}</strong>${i.taxNumber ? "" : ` <span class="badge gray" style="font-size:10.5px">مبسّطة</span>`}</td>
          <td>${fmtDate(i.date)}</td>
          <td>${escHtml(i.client || "-")}</td>
          <td>${escHtml(i.projectName || "-")}</td>
          <td class="text-muted">${escHtml(i.description || "-")}</td>
          <td>${fmtMoney(a.base)}</td><td>${fmtMoney(a.vat)}</td><td><strong>${fmtMoney(a.total)}</strong></td>
          <td><button class="btn-icon" data-invview="${i.id}" title="عرض / طباعة">${ICON_VIEW}</button></td>
        </tr>`;
      }).join("")}</tbody>
    </table></div>`;
}

function invoiceDraftsHtml() {
  const list = getInvoiceDrafts().filter(d => !INV_PROJECT_FILTER || d.projectId === INV_PROJECT_FILTER)
    .sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")));
  if (!list.length) return "";
  const canAdd = hasPermission((getCurrentUser() || {}).role, "invoices_add");
  return `
    <div class="card">
      <h3 class="mt-0">${svgIcon("save", 18)} مسودات الفواتير (${list.length})</h3>
      <div class="hint" style="margin-bottom:8px">مسودات محفوظة بدون رقم فاتورة ولا تدخل في المحاسبة — اطبعها متى احتجت، أو أكملها وأصدرها.</div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>العميل</th><th>المشروع</th><th>الوصف</th><th>الإجمالي شامل الضريبة</th><th>آخر حفظ</th><th></th></tr></thead>
        <tbody>${list.map(d => {
          const a = draftAmounts(d);
          const p = d.projectId ? dbGet("projects", []).find(x => x.id === d.projectId) : null;
          return `<tr>
            <td><strong>${escHtml(d.client || "-")}</strong> <span class="badge orange" style="font-size:10.5px">مسودة</span></td>
            <td>${escHtml(p ? p.name : (d.projectName || "-"))}</td>
            <td class="text-muted">${escHtml(d.desc || "-")}</td>
            <td><strong>${fmtMoney(a.total)}</strong></td>
            <td class="text-muted">${d.savedAt ? fmtDate(d.savedAt.slice(0, 10)) : "-"}${d.savedBy ? " — " + escHtml(d.savedBy) : ""}</td>
            <td style="white-space:nowrap">
              <button class="btn-icon" data-draftview="${d.id}" title="عرض / طباعة">${svgIcon("printer")}</button>
              ${canAdd ? `<button class="btn-icon" data-draftedit="${d.id}" title="تعديل / إصدار">${ICON_EDIT}</button>
              <button class="btn-icon danger" data-draftdel="${d.id}" title="حذف">${ICON_DELETE}</button>` : ""}
            </td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>
    </div>`;
}

function renderInvoices(el) {
  const canAdd = hasPermission((getCurrentUser() || {}).role, "invoices_add");
  const projects = dbGet("projects", []);
  el.innerHTML = `
    <div class="section-title-row">
      <div><h2>الفواتير</h2><p>الفواتير الضريبية الصادرة للعملاء — بدفعة أو بكامل المبلغ — وعليها رمز QR وفق متطلبات هيئة الزكاة والضريبة والجمارك</p></div>
      ${canAdd ? `<button class="btn primary" id="newInvoiceBtn">+ إصدار فاتورة ضريبية</button>` : ""}
    </div>
    <div id="invDraftsWrap">${invoiceDraftsHtml()}</div>
    <div class="card">
      <div class="flex gap wrap" style="margin-bottom:12px">
        <input id="invSearch" placeholder="بحث برقم الفاتورة أو العميل أو الوصف..." value="${escHtml(INV_SEARCH)}" style="flex:1;min-width:200px;padding:9px 12px;border:1px solid var(--border);border-radius:8px">
        <select id="invProject" style="padding:9px 12px;border:1px solid var(--border);border-radius:8px">
          <option value="">كل المشاريع</option>${projects.map(p => `<option value="${p.id}" ${INV_PROJECT_FILTER === p.id ? "selected" : ""}>${escHtml(p.name)}</option>`).join("")}
        </select>
      </div>
      <div id="invTableWrap">${invoicesTableHtml()}</div>
    </div>`;
  const bindRows = () => el.querySelectorAll("[data-invview]").forEach(b => b.onclick = () => openInvoiceView(b.dataset.invview));
  const rerender = () => renderInvoices(el);
  const bindDrafts = () => {
    el.querySelectorAll("[data-draftview]").forEach(b => b.onclick = () => openInvoiceDraftView(b.dataset.draftview, rerender));
    el.querySelectorAll("[data-draftedit]").forEach(b => b.onclick = () => openInvoiceIssueModal({ draftId: b.dataset.draftedit, onSaved: rerender }));
    el.querySelectorAll("[data-draftdel]").forEach(b => b.onclick = () => {
      if (!confirm("حذف هذه المسودة؟")) return;
      dbSet("invoiceDrafts", getInvoiceDrafts().filter(x => x.id !== b.dataset.draftdel));
      toast("تم حذف المسودة");
      rerender();
    });
  };
  const refresh = () => { el.querySelector("#invTableWrap").innerHTML = invoicesTableHtml(); el.querySelector("#invDraftsWrap").innerHTML = invoiceDraftsHtml(); bindRows(); bindDrafts(); };
  el.querySelector("#invSearch").oninput = (e) => { INV_SEARCH = e.target.value; refresh(); };
  el.querySelector("#invProject").onchange = (e) => { INV_PROJECT_FILTER = e.target.value; refresh(); };
  const nb = el.querySelector("#newInvoiceBtn");
  if (nb) nb.onclick = () => openInvoiceIssueModal({ projectId: INV_PROJECT_FILTER || "", onSaved: () => renderInvoices(el) });
  bindRows();
  bindDrafts();
}

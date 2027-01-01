/* =====================================================================
   فواتير ضريبية خارجية (المحاسبة)
   فواتير مشتريات باسم الشركة ليست تابعة لمشروع (وليست مصروفاً مسجلاً في
   المحاسبة العامة)، تُسجَّل هنا لاحتساب ضريبتها كضريبة مدخلات قابلة
   للاسترداد في الإقرار الربع سنوي.
   البيانات: dbGet("extInvoices") ← [{
     id, supplierName, supplierVat, invoiceNumber, date, description, category,
     amountBeforeTax, vatAmount, total, attachment, note, createdAt, createdBy
   }]
   ===================================================================== */

const EXT_INVOICE_CATEGORIES = ["مواد وأدوات", "معدات وأجهزة", "سيارات ووقود وصيانة", "خدمات", "أثاث ومكتب", "اتصالات وتقنية", "أخرى"];
let EXT_INV_YEAR = null, EXT_INV_QUARTER = null; // null للربع = كل السنة
let EXT_INV_SEARCH = "";

function getExtInvoices() { return dbGet("extInvoices", []); }
function extQuarterOf(dateStr) { const m = new Date(dateStr).getMonth(); return isNaN(m) ? 0 : Math.floor(m / 3) + 1; }
function extInvoicesInQuarter(year, quarter) {
  return getExtInvoices().filter(x => x.date && new Date(x.date).getFullYear() === year && (!quarter || extQuarterOf(x.date) === quarter));
}
// بشكل حركة محاسبية لدمجها في حساب ضريبة المدخلات
function extInvoiceAsVatEntry(x) {
  return { id: x.id, date: x.date, amount: Number(x.amountBeforeTax) || 0, vatAmount: Number(x.vatAmount) || 0, vatApplicable: true, isExtInvoice: true,
    label: "فاتورة خارجية — " + (x.supplierName || "") + (x.invoiceNumber ? " (رقم " + x.invoiceNumber + ")" : "") };
}
const EXT_Q_LABELS = ["يناير - مارس", "أبريل - يونيو", "يوليو - سبتمبر", "أكتوبر - ديسمبر"];

function renderExtInvoices(el) {
  const now = new Date();
  if (!EXT_INV_YEAR) EXT_INV_YEAR = now.getFullYear();
  if (EXT_INV_QUARTER === null) EXT_INV_QUARTER = Math.ceil((now.getMonth() + 1) / 3);
  const year = EXT_INV_YEAR, quarter = EXT_INV_QUARTER;
  const q = EXT_INV_SEARCH.trim().toLowerCase();
  const list = extInvoicesInQuarter(year, quarter)
    .filter(x => !q || [x.supplierName, x.supplierVat, x.invoiceNumber, x.description, x.category].some(v => String(v || "").toLowerCase().includes(q)))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const sumBase = round2(list.reduce((s, x) => s + (Number(x.amountBeforeTax) || 0), 0));
  const sumVat = round2(list.reduce((s, x) => s + (Number(x.vatAmount) || 0), 0));
  const sumTotal = round2(sumBase + sumVat);
  const periodLabel = quarter ? `الربع ${quarter} (${EXT_Q_LABELS[quarter - 1]}) ${year}` : `سنة ${year} كاملة`;

  // ملخص الأرباع للسنة
  const byQ = [1, 2, 3, 4].map(n => { const l = extInvoicesInQuarter(year, n); return { n, count: l.length, vat: round2(l.reduce((s, x) => s + (Number(x.vatAmount) || 0), 0)) }; });

  el.innerHTML = `
    <div class="section-title-row">
      <div><h2>فواتير ضريبية خارجية</h2><p>فواتير مشتريات باسم الشركة غير تابعة لمشروع — تُحتسب ضريبتها كضريبة مدخلات مستردة في إقرار الربع</p></div>
      <button class="btn primary" id="extAdd">+ إضافة فاتورة</button>
    </div>

    <div class="card">
      <div class="flex gap wrap" style="align-items:flex-end">
        <div class="field" style="margin-bottom:0"><label>السنة</label><input type="number" id="extYear" value="${year}" style="width:110px"></div>
        <div class="field" style="margin-bottom:0"><label>فترة الاسترداد</label>
          <select id="extQuarter" style="width:190px">
            ${[1, 2, 3, 4].map(n => `<option value="${n}" ${n === quarter ? "selected" : ""}>الربع ${n} (${EXT_Q_LABELS[n - 1]})</option>`).join("")}
            <option value="0" ${!quarter ? "selected" : ""}>كل السنة</option>
          </select>
        </div>
        <div class="field" style="margin-bottom:0;flex:1;min-width:200px"><label>بحث</label><input id="extSearch" value="${escHtml(EXT_INV_SEARCH)}" placeholder="المورد، الرقم الضريبي، رقم الفاتورة..."></div>
        <button class="btn" id="extPrint">${svgIcon("printer")} طباعة كشف الفترة</button>
      </div>
      <div class="ext-quarters">
        ${byQ.map(b => `<div class="ext-q ${b.n === quarter ? "on" : ""}" data-extq="${b.n}"><div class="l">الربع ${b.n}</div><div class="v">${fmtMoney(b.vat)}</div><div class="c">${b.count} فاتورة</div></div>`).join("")}
      </div>
    </div>

    <div class="grid cols-3" style="margin-bottom:18px">
      <div class="stat-card"><div class="label">عدد الفواتير — ${periodLabel}</div><div class="value">${list.length}</div></div>
      <div class="stat-card"><div class="label">إجمالي المشتريات قبل الضريبة</div><div class="value">${fmtMoney(sumBase)}</div><div class="text-muted" style="font-size:11.5px;margin-top:4px">الإجمالي شامل الضريبة: ${fmtMoney(sumTotal)}</div></div>
      <div class="stat-card"><div class="label">الضريبة القابلة للاسترداد</div><div class="value" style="color:var(--primary)">${fmtMoney(sumVat)}</div><div class="text-muted" style="font-size:11.5px;margin-top:4px">تُضاف تلقائياً لضريبة المدخلات في صفحة ضريبة القيمة المضافة</div></div>
    </div>

    <div class="card">
      <h3 class="mt-0">الفواتير — ${periodLabel}</h3>
      ${list.length ? `
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>التاريخ</th><th>المورد</th><th>الرقم الضريبي للمورد</th><th>رقم الفاتورة</th><th>البيان</th><th>قبل الضريبة</th><th>الضريبة</th><th>الإجمالي</th><th>المرفق</th><th></th></tr></thead>
        <tbody>
          ${list.map(x => `<tr>
            <td>${fmtDate(x.date)}</td>
            <td><strong>${escHtml(x.supplierName || "-")}</strong></td>
            <td dir="ltr" style="text-align:right">${escHtml(x.supplierVat || "-")}</td>
            <td dir="ltr" style="text-align:right">${escHtml(x.invoiceNumber || "-")}</td>
            <td class="text-muted">${escHtml(x.category || "")}${x.description ? (x.category ? " — " : "") + escHtml(x.description) : ""}</td>
            <td>${fmtMoney(x.amountBeforeTax)}</td>
            <td><strong style="color:var(--primary)">${fmtMoney(x.vatAmount)}</strong></td>
            <td><strong>${fmtMoney(round2((Number(x.amountBeforeTax) || 0) + (Number(x.vatAmount) || 0)))}</strong></td>
            <td>${x.attachment ? `<a href="${x.attachment.url}" target="_blank" rel="noopener" class="badge blue" style="text-decoration:none">${svgIcon("paperclip", 14)} عرض</a>` : `<span class="badge orange" title="يفضّل إرفاق صورة الفاتورة لإثبات الاسترداد">بدون مرفق</span>`}</td>
            <td style="white-space:nowrap">
              <button class="btn-icon" data-extedit="${x.id}" title="تعديل">${ICON_EDIT}</button>
              <button class="btn-icon danger" data-extdel="${x.id}" title="حذف">${ICON_DELETE}</button>
            </td>
          </tr>`).join("")}
          <tr style="font-weight:800"><td colspan="5">الإجمالي</td><td>${fmtMoney(sumBase)}</td><td style="color:var(--primary)">${fmtMoney(sumVat)}</td><td>${fmtMoney(sumTotal)}</td><td colspan="2"></td></tr>
        </tbody>
      </table></div>` : `<div class="empty-state"><div class="ic">${svgIcon("file-text", 40)}</div>لا توجد فواتير خارجية في ${periodLabel}${q ? " تطابق البحث" : ""}</div>`}
      <p class="text-muted" style="font-size:12px;margin:10px 0 0">لا تسجّل هنا فاتورة مسجّلة أصلاً كمصروف (في محاسبة المشروع أو المصاريف الإدارية) وعليها ضريبة — حتى لا تُحتسب ضريبتها مرتين.</p>
    </div>
  `;

  const rerender = () => renderExtInvoices(el);
  el.querySelector("#extAdd").onclick = () => openExtInvoiceModal(null, rerender);
  el.querySelector("#extYear").onchange = (e) => { EXT_INV_YEAR = Number(e.target.value) || now.getFullYear(); rerender(); };
  el.querySelector("#extQuarter").onchange = (e) => { EXT_INV_QUARTER = Number(e.target.value); rerender(); };
  el.querySelectorAll("[data-extq]").forEach(b => b.onclick = () => { EXT_INV_QUARTER = Number(b.dataset.extq); rerender(); });
  const search = el.querySelector("#extSearch");
  let t;
  search.oninput = () => { clearTimeout(t); t = setTimeout(() => { EXT_INV_SEARCH = search.value; rerender(); const s2 = el.querySelector("#extSearch"); s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); }, 300); };
  el.querySelectorAll("[data-extedit]").forEach(b => b.onclick = () => openExtInvoiceModal(getExtInvoices().find(x => x.id === b.dataset.extedit), rerender));
  el.querySelectorAll("[data-extdel]").forEach(b => b.onclick = () => {
    const x = getExtInvoices().find(y => y.id === b.dataset.extdel);
    if (!x || !confirm(`حذف فاتورة ${x.supplierName || ""} ${x.invoiceNumber ? "رقم " + x.invoiceNumber : ""}؟`)) return;
    dbSet("extInvoices", getExtInvoices().filter(y => y.id !== x.id));
    logActivity(`تم حذف فاتورة ضريبية خارجية: ${x.supplierName || ""} (${fmtMoney(x.vatAmount)} ضريبة)`);
    toast("تم حذف الفاتورة");
    rerender();
  });
  el.querySelector("#extPrint").onclick = () => printExtInvoices(list, periodLabel, { sumBase, sumVat, sumTotal });
}

function openExtInvoiceModal(existing, onSaved) {
  const isEdit = !!existing;
  const x = existing || {};
  const suppliers = [...new Set(getExtInvoices().map(i => i.supplierName).filter(Boolean))];
  const html = `
    <div class="modal-head"><h3>${isEdit ? "تعديل فاتورة ضريبية خارجية" : "إضافة فاتورة ضريبية خارجية"}</h3><button class="modal-close" id="mClose">×</button></div>
    <div class="grid cols-2">
      <div class="field"><label>اسم المورد <span style="color:var(--danger)">*</span></label><input id="x_supplier" list="x_suppliers" value="${escHtml(x.supplierName || "")}">
        <datalist id="x_suppliers">${suppliers.map(s => `<option value="${escHtml(s)}">`).join("")}</datalist></div>
      <div class="field"><label>الرقم الضريبي للمورد <span style="color:var(--danger)">*</span> <span class="text-muted" style="font-weight:500;font-size:11px">(15 رقماً يبدأ وينتهي بـ 3)</span></label><input id="x_vatno" inputmode="numeric" maxlength="15" dir="ltr" style="text-align:right" value="${escHtml(x.supplierVat || "")}"></div>
      <div class="field"><label>رقم الفاتورة</label><input id="x_number" dir="ltr" style="text-align:right" value="${escHtml(x.invoiceNumber || "")}"></div>
      <div class="field"><label>تاريخ الفاتورة <span style="color:var(--danger)">*</span></label><input type="date" id="x_date" value="${x.date || todayISO()}"></div>
      <div class="field"><label>التصنيف</label><select id="x_cat"><option value="">—</option>${EXT_INVOICE_CATEGORIES.map(c => `<option ${x.category === c ? "selected" : ""}>${c}</option>`).join("")}</select></div>
      <div class="field"><label>البيان</label><input id="x_desc" value="${escHtml(x.description || "")}" placeholder="مثال: شراء طابعة للمكتب"></div>
      <div class="field"><label>طريقة إدخال المبلغ</label>
        <select id="x_mode"><option value="incl">المبلغ شامل الضريبة</option><option value="excl" ${isEdit ? "selected" : ""}>المبلغ قبل الضريبة</option></select></div>
      <div class="field"><label>المبلغ (ر.س) <span style="color:var(--danger)">*</span></label><input type="number" min="0" step="0.01" id="x_amount" value="${isEdit ? (Number(x.amountBeforeTax) || 0) : ""}"></div>
      <div class="field"><label>قيمة الضريبة (ر.س) <span class="text-muted" style="font-weight:500;font-size:11px">تُحسب 15% تلقائياً — عدّلها إن اختلفت في الفاتورة</span></label><input type="number" min="0" step="0.01" id="x_vat" value="${isEdit ? (Number(x.vatAmount) || 0) : ""}"></div>
      <div class="field"><label>الإجمالي شامل الضريبة</label><input id="x_total" disabled></div>
    </div>
    <div class="field"><label>صورة الفاتورة</label><input type="file" id="x_file" accept="image/*,.pdf,application/pdf">
      ${x.attachment ? `<div style="margin-top:6px"><a href="${x.attachment.url}" target="_blank" rel="noopener" class="badge blue" style="text-decoration:none">${svgIcon("paperclip", 14)} ${escHtml(x.attachment.name || "المرفق الحالي")}</a></div>` : ""}</div>
    <div class="field"><label>ملاحظات</label><textarea id="x_note">${escHtml(x.note || "")}</textarea></div>
    <div class="flex gap"><button class="btn primary" id="x_save">حفظ</button><button class="btn" id="x_cancel">إلغاء</button></div>
  `;
  const ov = openModalShell(html, true);
  const $ = (s) => ov.querySelector(s);
  $("#mClose").onclick = closeModal;
  $("#x_cancel").onclick = closeModal;
  let vatTouched = isEdit;
  const calc = () => {
    const amt = Number($("#x_amount").value) || 0;
    const incl = $("#x_mode").value === "incl";
    const base = incl ? round2(amt / (1 + VAT_RATE)) : round2(amt);
    if (!vatTouched) $("#x_vat").value = amt ? round2(incl ? amt - base : base * VAT_RATE) : "";
    const vat = Number($("#x_vat").value) || 0;
    const baseFinal = incl ? round2(amt - vat) : base;
    $("#x_total").value = amt ? fmtMoney(round2(baseFinal + vat)) : "";
    return { base: baseFinal, vat: round2(vat) };
  };
  $("#x_amount").oninput = calc;
  $("#x_mode").onchange = () => { vatTouched = false; calc(); };
  $("#x_vat").oninput = () => { vatTouched = true; calc(); };
  calc();

  $("#x_save").onclick = async () => {
    const supplierName = $("#x_supplier").value.trim();
    const supplierVat = (typeof toLatinDigits === "function" ? toLatinDigits($("#x_vatno").value) : $("#x_vatno").value).trim();
    const date = $("#x_date").value;
    const amt = Number($("#x_amount").value) || 0;
    if (!supplierName) { toast("أدخل اسم المورد"); return; }
    if (!/^3\d{13}3$/.test(supplierVat)) { toast("الرقم الضريبي للمورد يجب أن يكون 15 رقماً يبدأ وينتهي بالرقم 3 — لا تُسترد الضريبة بدون فاتورة ضريبية صحيحة"); return; }
    if (!date) { toast("أدخل تاريخ الفاتورة"); return; }
    if (amt <= 0) { toast("أدخل مبلغ الفاتورة"); return; }
    const { base, vat } = calc();
    if (vat <= 0) { toast("قيمة الضريبة صفر — هذه الفاتورة لا تحتوي ضريبة قابلة للاسترداد"); return; }
    const num = $("#x_number").value.trim();
    const dup = num && getExtInvoices().find(i => i.id !== x.id && i.supplierVat === supplierVat && String(i.invoiceNumber).trim() === num);
    if (dup && !confirm(`توجد فاتورة مسجّلة بنفس رقم الفاتورة (${num}) لنفس المورد. حفظ على أي حال؟`)) return;

    let attachment = x.attachment || null;
    const f = $("#x_file").files && $("#x_file").files[0];
    if (f) { const url = await fileToAttachmentURL(f); if (url) attachment = { name: f.name, type: f.type, url }; }

    const list = getExtInvoices();
    const data = {
      supplierName, supplierVat, invoiceNumber: num, date, category: $("#x_cat").value, description: $("#x_desc").value.trim(),
      amountBeforeTax: base, vatAmount: vat, total: round2(base + vat), attachment, note: $("#x_note").value.trim(),
    };
    if (isEdit) { const it = list.find(i => i.id === x.id); if (it) Object.assign(it, data); }
    else list.push(Object.assign({ id: uid("xinv"), createdAt: new Date().toISOString(), createdBy: (getCurrentUser() || {}).name || "" }, data));
    dbSet("extInvoices", list);
    logActivity(`${isEdit ? "تم تعديل" : "تمت إضافة"} فاتورة ضريبية خارجية: ${supplierName} — ضريبة ${fmtMoney(vat)}`);
    toast(isEdit ? "تم حفظ التعديل" : "تمت إضافة الفاتورة");
    // انتقال لربع الفاتورة حتى تظهر مباشرة
    EXT_INV_YEAR = new Date(date).getFullYear();
    if (EXT_INV_QUARTER) EXT_INV_QUARTER = extQuarterOf(date);
    closeModal();
    if (onSaved) onSaved();
  };
}

function printExtInvoices(list, periodLabel, sums) {
  const c = getCompanyProfile();
  const rows = list.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const html = `
    <div style="direction:rtl;color:#111">
      ${companyHeaderHtml()}
      <h2 style="text-align:center;margin:8px 0 4px">كشف الفواتير الضريبية الخارجية (ضريبة المدخلات)</h2>
      <div style="text-align:center;margin-bottom:12px;font-weight:700">${periodLabel}${c.taxNumber ? ` — الرقم الضريبي للشركة: <span dir="ltr">${escHtml(c.taxNumber)}</span>` : ""}</div>
      <table class="data-table" style="width:100%;border-collapse:collapse">
        <thead><tr><th>#</th><th>التاريخ</th><th>المورد</th><th>الرقم الضريبي</th><th>رقم الفاتورة</th><th>البيان</th><th>قبل الضريبة</th><th>الضريبة</th><th>الإجمالي</th></tr></thead>
        <tbody>
          ${rows.map((x, i) => `<tr><td>${i + 1}</td><td>${fmtDate(x.date)}</td><td>${escHtml(x.supplierName || "")}</td><td dir="ltr">${escHtml(x.supplierVat || "")}</td><td dir="ltr">${escHtml(x.invoiceNumber || "")}</td>
            <td>${escHtml([x.category, x.description].filter(Boolean).join(" — "))}</td><td>${fmtMoney(x.amountBeforeTax)}</td><td>${fmtMoney(x.vatAmount)}</td><td>${fmtMoney(round2((Number(x.amountBeforeTax) || 0) + (Number(x.vatAmount) || 0)))}</td></tr>`).join("")}
          <tr style="font-weight:800"><td colspan="6">الإجمالي (${rows.length} فاتورة)</td><td>${fmtMoney(sums.sumBase)}</td><td>${fmtMoney(sums.sumVat)}</td><td>${fmtMoney(sums.sumTotal)}</td></tr>
        </tbody>
      </table>
      <p style="margin-top:14px;font-weight:700">إجمالي ضريبة المدخلات القابلة للاسترداد: ${fmtMoney(sums.sumVat)}</p>
    </div>`;
  printIsolated(html, "فواتير ضريبية خارجية - " + periodLabel);
}

/* =========================================================
   عروض الأسعار
   ========================================================= */

let QUOTES_VIEW = "list"; // list | builder | view
let DRAFT_QUOTE = null;
let VIEW_QUOTE_ID = null;
let QUOTE_CLIENT_SEARCH = "";
let QUOTE_SHOW_ADD_CLIENT = false;
let DRAG_ITEM_SRC = null; // {ci, ii} أثناء سحب بند
let DRAG_CAT_SRC = null; // ci أثناء سحب تصنيف كامل
let QUOTE_EDIT_RETURN = "list"; // الوجهة بعد حفظ/إلغاء تعديل عرض سعر محفوظ: list | view

const DEFAULT_NOTE_VALIDITY = "هذا العرض صالح لمدة أسبوعين من تاريخه";
const DEFAULT_NOTE_PAYMENT = "يتم تحويل الدفعة الأولى على حساب الشركة - شركة زهى الاعمال - البنك الأهلي - SA42 1000 0023 1000 0089 8800";

function newDraftQuote() {
  return {
    id: null,
    client: null, // { id?, name, phone, email, taxNumber }
    projectName: "",
    location: "",
    date: todayISO(),
    showCompanyHeader: true,
    noteValidity: DEFAULT_NOTE_VALIDITY,
    notePayment: DEFAULT_NOTE_PAYMENT,
    categories: [], // {catId, catName, items:[{itemId,name,unit,qty,supply:{included,price},install:{included,price}}]}
  };
}

function itemCostUnit(it) {
  // سعر التكلفة للوحدة (توريد + تركيب المفعّلين) — لا يظهر للعميل أبداً
  const s = it.supply && it.supply.included ? Number(it.supply.price) || 0 : 0;
  const i = it.install && it.install.included ? Number(it.install.price) || 0 : 0;
  return s + i;
}

function itemMargin(it) {
  // العروض المحفوظة قبل إضافة ميزة الربح لا تملك هذا الحقل إطلاقاً — تُعامل كنسبة 0%
  // حتى لا يتغيّر إجمالي عرض سعر صادر مسبقاً بأثر رجعي. أي بند جديد يُضاف بعد هذا التحديث
  // يحمل القيمة صراحة (افتراضياً 30%).
  if (it.profitMargin === undefined || it.profitMargin === null || it.profitMargin === "") return 0;
  const m = Number(it.profitMargin);
  return isNaN(m) ? 0 : m;
}

function itemSellUnit(it) {
  // سعر البيع النهائي للوحدة = سعر التكلفة + نسبة الربح
  return itemCostUnit(it) * (1 + itemMargin(it) / 100);
}

function itemUnitPrice(it) {
  // السعر النهائي للوحدة كما يظهر للعميل. التعديل اليدوي (priceOverride) — إن وُجد — له
  // الأولوية دائماً (يُستخدم عند تعديل السعر مباشرة من صفحة إصدار العرض)، ثم بنية
  // التوريد/تركيب + الربح، ثم البنية القديمة (سعر واحد) للتوافق مع بيانات سابقة.
  if (it.priceOverride !== undefined && it.priceOverride !== null && it.priceOverride !== "") {
    return Number(it.priceOverride) || 0;
  }
  if (it.supply || it.install) return itemSellUnit(it);
  return Number(it.price) || 0;
}

function itemTotal(it) {
  return (Number(it.qty) || 0) * itemUnitPrice(it);
}

/* بند بسعر نهائي ثابت (مقطوعية، أو بند عُدّل سعره يدوياً، أو بند قديم بسعر واحد) — لا يُحسب من تكلفة التوريد/التركيب والربح */
function isFixedPriceItem(it) {
  if (it.lumpSum) return true;
  if (it.priceOverride !== undefined && it.priceOverride !== null && it.priceOverride !== "") return true;
  return !(it.supply || it.install);
}

function supplyInstallLabel(it) {
  const s = it.supply && it.supply.included;
  const i = it.install && it.install.included;
  if (s && i) return "توريد وتركيب";
  if (s) return "توريد فقط";
  if (i) return "تركيب فقط";
  return "";
}

/* ---------- عرض مقطوعية بمواصفات عامة (بدل البنود التفصيلية) ---------- */
// q.pricingMode = "specs" ← q.specs: [{title, text, plain}] (كل سطر في text مواصفة؛ plain = الأسطر كلها شرح لبند واحد بدون ترقيم) + q.lumpAmount مبلغ المقطوعية
const QUOTE_SPEC_PRESETS = ["نطاق الأعمال", "البلاط والأرضيات", "المواد المستخدمة", "الدهانات", "السباكة", "الكهرباء"];
function isSpecsQuote(q) { return !!q && q.pricingMode === "specs"; }
function specLines(text) { return String(text || "").split("\n").map(s => s.trim()).filter(Boolean); }
function quoteSpecGroups(q) { return (q.specs || []).filter(g => specLines(g.text).length); }

// مجموع البنود كما أُدخلت (قبل أي معالجة للضريبة) — أو مبلغ المقطوعية
function quoteItemsSum(q) {
  if (isSpecsQuote(q)) return Number(q.lumpAmount) || 0;
  return q.categories.reduce((s, c) => s + c.items.reduce((si, it) => si + itemTotal(it), 0), 0);
}

// الضريبة المختارة لعرض السعر (q.vatMode): none (بدون — الافتراضي) | included (الأسعار شاملة) | excluded (الأسعار غير شاملة وتُضاف)
const QUOTE_VAT_MODES = [
  { key: "none", label: "بدون ضريبة (لا تظهر الضريبة في العرض)" },
  { key: "included", label: "الأسعار شاملة الضريبة (توضيح قيمة الضريبة والإجمالي)" },
  { key: "excluded", label: "الأسعار غير شاملة — تُضاف الضريبة على الإجمالي" },
];

// الخصم على عرض السعر (q.discountType): none | percent (نسبة من مجموع البنود) | fixed (مبلغ مقطوع)
// يُطبَّق على مجموع البنود بنفس أساس الأسعار المُدخلة (قبل الضريبة، أو شامل الضريبة إن كانت الأسعار شاملة) ثم تُحسب الضريبة
const QUOTE_DISCOUNT_TYPES = [
  { key: "none", label: "بدون خصم" },
  { key: "percent", label: "نسبة مئوية (%)" },
  { key: "fixed", label: "مبلغ مقطوع (ر.س)" },
];

function quoteDiscountInfo(q, sum) {
  const type = q.discountType || "none";
  const val = Math.max(0, Number(q.discountValue) || 0);
  if (type === "percent") { const pct = Math.min(val, 100); return { type, pct, amount: sum * pct / 100 }; }
  if (type === "fixed") return { type, pct: 0, amount: Math.min(val, Math.max(sum, 0)) };
  return { type: "none", pct: 0, amount: 0 };
}

function quoteAmounts(q) {
  const sum = quoteItemsSum(q);
  const mode = q.vatMode || "none";
  const d = quoteDiscountInfo(q, sum);
  const after = sum - d.amount;
  const common = { sum, discount: d.amount, discountType: d.type, discountPct: d.pct, afterDiscount: after };
  if (mode === "included") { const base = after / (1 + VAT_RATE); return Object.assign({ mode, base, vat: after - base, grand: after }, common); }
  if (mode === "excluded") return Object.assign({ mode, base: after, vat: after * VAT_RATE, grand: after * (1 + VAT_RATE) }, common);
  return Object.assign({ mode: "none", base: after, vat: 0, grand: after }, common);
}

// الإجمالي النهائي المستحق على العميل (بعد الخصم وشامل الضريبة عند اختيارها)
function quoteTotal(q) {
  return quoteAmounts(q).grand;
}

// صندوق الإجماليات أسفل العرض: مجموع البنود والخصم (إن وُجد) ثم الضريبة (إن اختيرت) ثم الإجمالي النهائي
function quoteTotalsCoreHtml(q, numId) {
  const a = quoteAmounts(q);
  const hasDisc = a.discount > 0;
  if (a.mode === "none" && !hasDisc) {
    return `<div class="grand-total-box"><div>الإجمالي الكلي لعرض السعر</div><div class="num" id="${numId}">${fmtMoney(a.grand)}</div></div>`;
  }
  const rows = [];
  if (hasDisc) {
    rows.push(`<div class="row"><span>${isSpecsQuote(q) ? "قيمة الأعمال المقطوعية قبل الخصم" : "مجموع البنود قبل الخصم"}</span><strong>${fmtMoney(a.sum)}</strong></div>`);
    rows.push(`<div class="row"><span>الخصم${a.discountType === "percent" ? " (" + Number(a.discountPct.toFixed(2)) + "%)" : " (مبلغ مقطوع)"}</span><strong style="color:var(--danger)">- ${fmtMoney(a.discount)}</strong></div>`);
  }
  let finalLabel = "الإجمالي بعد الخصم";
  if (a.mode !== "none") {
    const pct = Math.round(VAT_RATE * 100);
    const baseLabel = a.mode === "included" ? (hasDisc ? "الإجمالي بعد الخصم قبل الضريبة" : "الإجمالي قبل الضريبة") + " (بعد استخراج الضريبة من الأسعار الشاملة)" : (hasDisc ? "الإجمالي بعد الخصم قبل الضريبة" : "الإجمالي قبل الضريبة");
    rows.push(`<div class="row"><span>${baseLabel}</span><strong>${fmtMoney(a.base)}</strong></div>`);
    rows.push(`<div class="row"><span>ضريبة القيمة المضافة (${pct}%)</span><strong>${fmtMoney(a.vat)}</strong></div>`);
    finalLabel = "الإجمالي بعد الضريبة";
  }
  return `<div class="quote-vat-box">${rows.join("")}</div>
    <div class="grand-total-box"><div>${finalLabel}</div><div class="num" id="${numId}">${fmtMoney(a.grand)}</div></div>`;
}

/* ---------- إجمالي الربح (للعرض على الشاشة فقط — لا يُطبع) ---------- */
let QUOTE_PROFIT_VISIBLE = false; // يبدأ مخفياً في كل جلسة ويُظهره المستخدم بزر

// الربح بدون الضريبة: البنود المبنية على تكلفة (توريد/تركيب) فقط، والخصم يُنقص من الربح.
// البنود ذات السعر الثابت بلا تكلفة مسجلة لا تُحتسب (تكلفتها غير معروفة) ويُنبَّه على عددها.
function quoteProfitInfo(q) {
  const a = quoteAmounts(q);
  const factor = a.mode === "included" ? 1 / (1 + VAT_RATE) : 1;
  let revenue = 0, cost = 0, uncosted = 0;
  q.categories.forEach(c => c.items.forEach(it => {
    const unitCost = itemCostUnit(it);
    if ((it.supply || it.install) && unitCost > 0) {
      const qty = Number(it.qty) || 0;
      revenue += qty * itemUnitPrice(it) * factor;
      cost += qty * unitCost;
    } else if (itemTotal(it) > 0) uncosted++;
  }));
  const discount = a.discount * factor;
  const net = revenue - discount;
  return { cost, revenue, discount, profit: net - cost, margin: net > 0 ? (net - cost) / net * 100 : 0, uncosted };
}

function toggleQuoteProfit(btn) {
  QUOTE_PROFIT_VISIBLE = !QUOTE_PROFIT_VISIBLE;
  const body = btn.closest(".quote-profit-box").querySelector(".qprofit-body");
  if (body) body.style.display = QUOTE_PROFIT_VISIBLE ? "block" : "none";
  btn.textContent = QUOTE_PROFIT_VISIBLE ? "إخفاء" : "إظهار";
}

function quoteProfitHtml(q) {
  if (isSpecsQuote(q)) return ""; // المقطوعية بلا تكلفة مسجلة
  const p = quoteProfitInfo(q);
  const neg = p.profit < 0;
  return `<div class="quote-profit-box no-print">
    <div class="qprofit-head"><strong>إجمالي الربح</strong> <span class="text-muted">(للاطلاع الداخلي فقط — لا يظهر في الطباعة)</span>
      <button type="button" class="btn sm" onclick="toggleQuoteProfit(this)">${QUOTE_PROFIT_VISIBLE ? "إخفاء" : "إظهار"}</button></div>
    <div class="qprofit-body" style="display:${QUOTE_PROFIT_VISIBLE ? "block" : "none"}">
      <div class="row"><span>إجمالي التكلفة (توريد + تركيب)</span><strong>${fmtMoney(p.cost)}</strong></div>
      <div class="row"><span>إجمالي الربح${p.discount > 0 ? " (بعد الخصم)" : ""}</span><strong style="color:var(--${neg ? "danger" : "success"})">${neg ? "- " : ""}${fmtMoney(Math.abs(p.profit))}</strong></div>
      <div class="row"><span>نسبة الربح من سعر البيع (بدون ضريبة)</span><strong>${Number(p.margin.toFixed(2))}%</strong></div>
      ${p.uncosted ? `<div class="text-muted" style="font-size:11.5px;margin-top:4px">لا تشمل ${p.uncosted} بند/بنود بسعر ثابت بلا تكلفة مسجلة.</div>` : ""}
    </div>
  </div>`;
}

function quoteTotalsHtml(q, numId) {
  return quoteTotalsCoreHtml(q, numId) + quoteProfitHtml(q);
}

function renderQuotes(el) {
  if (QUOTES_VIEW === "builder") return renderQuoteBuilder(el);
  if (QUOTES_VIEW === "view") return renderQuoteView(el);
  renderQuotesList(el);
}

function renderQuotesList(el) {
  const quotes = dbGet("quotes", []).slice().sort((a, b) => (b.date > a.date ? 1 : -1));
  const role = (getCurrentUser() || {}).role;
  const canAddQuote = hasPermission(role, "quotes_add");
  const canDeleteQuote = hasPermission(role, "quotes_delete");
  el.innerHTML = `
    <div class="section-title-row">
      <div><h2>عروض الأسعار</h2><p>إدارة عروض الأسعار المرسلة للعملاء</p></div>
      ${canAddQuote ? `<button class="btn primary" id="newQuoteBtn">+ عرض سعر جديد</button>` : ""}
    </div>
    <div class="card">
      ${quotes.length ? `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>رقم العرض</th><th>العميل</th><th>المشروع</th><th>الموقع</th><th>الإجمالي</th><th>التاريخ</th><th></th></tr></thead>
          <tbody>
            ${quotes.map(q => `
              <tr>
                <td>${q.number}</td>
                <td>${q.client.name}</td>
                <td>${q.projectName}</td>
                <td>${locationDisplay(q.location)}</td>
                <td><strong>${fmtMoney(quoteTotal(q))}</strong></td>
                <td>${fmtDate(q.date)}</td>
                <td>
                  <button class="btn-icon" data-view="${q.id}" title="عرض">${ICON_VIEW}</button>
                  ${canAddQuote ? `<button class="btn-icon" data-editq="${q.id}" title="تعديل العرض (إضافة/حذف/تعديل البنود)">${ICON_EDIT}</button>` : ""}
                  ${canAddQuote ? `<button class="btn-icon" data-dupq="${q.id}" title="نسخ العرض كعرض جديد للتعديل عليه">${svgIcon("copy")}</button>` : ""}
                  <button class="btn-icon" data-xlq="${q.id}" title="تصدير إلى Excel (بمعادلات)">${ICON_GRID}</button>
                  ${canDeleteQuote ? `<button class="btn-icon danger" data-del="${q.id}" title="حذف">${ICON_DELETE}</button>` : ""}
                </td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>` : `<div class="empty-state"><div class="ic">${svgIcon("file-text", 40)}</div>لا توجد عروض أسعار محفوظة بعد</div>`}
    </div>
  `;

  const newQuoteBtn = document.getElementById("newQuoteBtn");
  if (newQuoteBtn) newQuoteBtn.onclick = () => {
    DRAFT_QUOTE = newDraftQuote();
    QUOTE_CLIENT_SEARCH = "";
    QUOTE_SHOW_ADD_CLIENT = false;
    QUOTES_VIEW = "builder";
    router();
  };
  el.querySelectorAll("[data-view]").forEach(b => b.onclick = () => {
    VIEW_QUOTE_ID = b.dataset.view; QUOTES_VIEW = "view"; router();
  });
  el.querySelectorAll("[data-editq]").forEach(b => b.onclick = () => startEditQuote(b.dataset.editq, "list"));
  el.querySelectorAll("[data-dupq]").forEach(b => b.onclick = () => duplicateQuote(b.dataset.dupq));
  el.querySelectorAll("[data-xlq]").forEach(b => b.onclick = () => {
    const target = dbGet("quotes", []).find(x => x.id === b.dataset.xlq);
    if (target) exportQuoteXlsx(target);
  });
  el.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
    if (!confirm("هل تريد حذف عرض السعر؟")) return;
    const target = quotes.find(q => q.id === b.dataset.del);
    dbSet("quotes", dbGet("quotes", []).filter(q => q.id !== b.dataset.del));
    logActivity(`تم حذف عرض السعر "${target ? target.number : ""}"`);
    router();
  });
}

/* فتح عرض سعر محفوظ في المنشئ لتعديله (إضافة/حذف/تعديل البنود والتصنيفات وبيانات المشروع) */
function startEditQuote(id, returnTo) {
  const saved = dbGet("quotes", []).find(x => x.id === id);
  if (!saved) return;
  DRAFT_QUOTE = JSON.parse(JSON.stringify(saved));
  DRAFT_QUOTE.editingId = id;
  QUOTE_EDIT_RETURN = returnTo || "list";
  QUOTE_CLIENT_SEARCH = "";
  QUOTE_SHOW_ADD_CLIENT = false;
  QUOTES_VIEW = "builder";
  router();
}

/* نسخ عرض سعر محفوظ إلى مسودة جديدة (رقم وتاريخ جديدان عند الحفظ) للتعديل عليها دون المساس بالأصل */
function duplicateQuote(id) {
  const saved = dbGet("quotes", []).find(x => x.id === id);
  if (!saved) return;
  const copy = JSON.parse(JSON.stringify(saved));
  ["id", "editingId", "number", "updatedAt", "createdAt"].forEach(k => delete copy[k]);
  copy.id = null;
  copy.date = todayISO();
  DRAFT_QUOTE = copy;
  QUOTE_EDIT_RETURN = "list";
  QUOTE_CLIENT_SEARCH = "";
  QUOTE_SHOW_ADD_CLIENT = false;
  QUOTES_VIEW = "builder";
  router();
  toast("تم نسخ العرض " + (saved.number || "") + " — عدّل ما تريد ثم احفظه كعرض جديد");
}

/* ---------- منتقي العميل داخل عرض السعر ---------- */
function clientPickerHtml(q) {
  if (q.client) {
    return `
      <div class="flex between" style="align-items:center;background:#f8f9fb;border:1px solid var(--border);border-radius:8px;padding:12px 14px">
        <div>
          <strong>${q.client.name}</strong>
          <div class="text-muted" style="font-size:12px">${q.client.phone || "بدون رقم جوال"}${q.client.email ? " — " + q.client.email : ""}</div>
        </div>
        <button class="btn sm" id="changeClientBtn" type="button">تغيير العميل</button>
      </div>`;
  }
  return `
    <div class="field" style="margin-bottom:10px;position:relative">
      <label>البحث عن عميل (بالاسم أو رقم الجوال)</label>
      <input id="clientSearchInput" placeholder="اكتب للبحث في العملاء المسجلين..." autocomplete="off" value="${QUOTE_CLIENT_SEARCH}">
      <div id="clientSearchResults" class="client-suggest-box"></div>
    </div>
    <button class="btn sm" id="toggleAddClientBtn" type="button">+ إضافة عميل جديد</button>
    <div id="addClientInline">${QUOTE_SHOW_ADD_CLIENT ? addClientInlineHtml() : ""}</div>
  `;
}

function addClientInlineHtml() {
  return `
    <div class="card" style="margin-top:12px;background:#fafbfc">
      <div class="grid cols-2">
        <div class="field" style="grid-column:span 2"><label>اسم العميل</label><input id="nqc_name"></div>
        <div class="field"><label>رقم الجوال</label><input id="nqc_phone"></div>
        <div class="field"><label>البريد الإلكتروني</label><input id="nqc_email"></div>
        <div class="field"><label>الرقم الضريبي</label><input id="nqc_tax"></div>
        <div class="field"><label>العنوان</label><input id="nqc_address"></div>
      </div>
      <div class="flex gap"><button class="btn sm primary" id="nqc_add" type="button">إضافة العميل واختياره</button><button class="btn sm" id="nqc_cancel" type="button">إلغاء</button></div>
    </div>
  `;
}

function renderClientSearchResults(container, query) {
  if (!container) return;
  const q = (query || "").trim().toLowerCase();
  if (!q) { container.innerHTML = ""; return; }
  const clients = dbGet("clients", []).filter(c => (c.name || "").toLowerCase().includes(q) || (c.phone || "").includes(q));
  if (!clients.length) {
    container.innerHTML = `<div class="text-muted" style="font-size:12px;padding:8px 4px">لا يوجد عملاء مطابقون — يمكنك إضافة عميل جديد</div>`;
    return;
  }
  container.innerHTML = clients.slice(0, 8).map(c => `
    <div class="client-suggest" data-pickclient="${c.id}">
      <strong>${c.name}</strong> <span class="text-muted" style="font-size:11.5px">${c.phone || ""}</span>
    </div>`).join("");
  container.querySelectorAll("[data-pickclient]").forEach(row => row.onclick = () => {
    const client = dbGet("clients", []).find(x => x.id === row.dataset.pickclient);
    DRAFT_QUOTE.client = { id: client.id, name: client.name, phone: client.phone, email: client.email, taxNumber: client.taxNumber };
    QUOTE_CLIENT_SEARCH = "";
    renderQuoteBuilder(document.getElementById("content"));
  });
}

function bindClientPickerEvents(el, q) {
  const changeBtn = document.getElementById("changeClientBtn");
  if (changeBtn) { changeBtn.onclick = () => { q.client = null; renderQuoteBuilder(el); }; return; }

  const searchInput = document.getElementById("clientSearchInput");
  if (searchInput) {
    renderClientSearchResults(document.getElementById("clientSearchResults"), QUOTE_CLIENT_SEARCH);
    searchInput.oninput = () => {
      QUOTE_CLIENT_SEARCH = searchInput.value;
      renderClientSearchResults(document.getElementById("clientSearchResults"), QUOTE_CLIENT_SEARCH);
    };
  }

  const toggleBtn = document.getElementById("toggleAddClientBtn");
  if (toggleBtn) toggleBtn.onclick = () => { QUOTE_SHOW_ADD_CLIENT = !QUOTE_SHOW_ADD_CLIENT; renderQuoteBuilder(el); };

  if (QUOTE_SHOW_ADD_CLIENT) {
    document.getElementById("nqc_add").onclick = () => {
      const name = document.getElementById("nqc_name").value.trim();
      if (!name) { toast("يرجى إدخال اسم العميل"); return; }
      const clients = dbGet("clients", []);
      const newClient = {
        id: uid("cl"), name,
        phone: document.getElementById("nqc_phone").value.trim(),
        email: document.getElementById("nqc_email").value.trim(),
        taxNumber: document.getElementById("nqc_tax").value.trim(),
        address: document.getElementById("nqc_address").value.trim(),
        notes: "", createdAt: new Date().toISOString(),
      };
      clients.push(newClient);
      dbSet("clients", clients);
      q.client = { id: newClient.id, name: newClient.name, phone: newClient.phone, email: newClient.email, taxNumber: newClient.taxNumber };
      QUOTE_SHOW_ADD_CLIENT = false;
      QUOTE_CLIENT_SEARCH = "";
      toast("تمت إضافة العميل");
      renderQuoteBuilder(el);
    };
    document.getElementById("nqc_cancel").onclick = () => { QUOTE_SHOW_ADD_CLIENT = false; renderQuoteBuilder(el); };
  }
}

/* ---------- تصنيف جديد (مشترك مع صفحة الإعدادات) ---------- */
function openNewCategoryModal(onSaved) {
  const html = `
    <div class="modal-head"><h3>تصنيف جديد</h3><button class="modal-close" id="mClose">×</button></div>
    <div class="field"><label>اسم التصنيف</label><input id="nc_catname" placeholder="مثال: الأعمال الخرسانية"></div>
    <div class="flex gap"><button class="btn primary" id="nc_catsave">إضافة</button><button class="btn" id="nc_catcancel">إلغاء</button></div>
  `;
  const ov = openModalShell(html);
  ov.querySelector("#mClose").onclick = closeModal;
  ov.querySelector("#nc_catcancel").onclick = closeModal;
  ov.querySelector("#nc_catsave").onclick = () => {
    const name = ov.querySelector("#nc_catname").value.trim();
    if (!name) { toast("يرجى إدخال اسم التصنيف"); return; }
    closeModal();
    onSaved(name);
  };
}

/* ---------- بند جديد داخل عرض السعر (يُضاف أيضاً للكتالوج) ---------- */
function openNewQuoteItemModal(onSaved) {
  const html = `
    <div class="modal-head"><h3>بند جديد</h3><button class="modal-close" id="mClose">×</button></div>
    <div class="field"><label>اسم البند</label><input id="ni_name" placeholder="مثال: دهان جدران وجهين شامل معجون وصنفرة وأساس"></div>
    <div class="field"><label>وحدة القياس</label><input id="ni_unit" value="م²"></div>
    <div class="grid cols-2">
      <div class="field">
        <label><input type="checkbox" id="ni_supchk" style="width:auto;display:inline-block"> توريد</label>
        <input type="number" min="0" step="0.01" id="ni_supprice" placeholder="سعر التوريد للوحدة" disabled>
      </div>
      <div class="field">
        <label><input type="checkbox" id="ni_inschk" style="width:auto;display:inline-block"> تركيب</label>
        <input type="number" min="0" step="0.01" id="ni_insprice" placeholder="سعر التركيب للوحدة" disabled>
      </div>
    </div>
    <div class="field"><label>نسبة الربح % (على سعر التكلفة أعلاه، لا تظهر للعميل)</label><input type="number" min="0" step="0.1" id="ni_margin" value="30"></div>
    <div class="flex gap"><button class="btn primary" id="ni_save">إضافة البند</button><button class="btn" id="ni_cancel">إلغاء</button></div>
  `;
  const ov = openModalShell(html);
  ov.querySelector("#mClose").onclick = closeModal;
  ov.querySelector("#ni_cancel").onclick = closeModal;
  ov.querySelector("#ni_supchk").onchange = (e) => { ov.querySelector("#ni_supprice").disabled = !e.target.checked; };
  ov.querySelector("#ni_inschk").onchange = (e) => { ov.querySelector("#ni_insprice").disabled = !e.target.checked; };
  ov.querySelector("#ni_save").onclick = () => {
    const name = ov.querySelector("#ni_name").value.trim();
    const unit = ov.querySelector("#ni_unit").value.trim() || "م²";
    const supEnabled = ov.querySelector("#ni_supchk").checked;
    const supPrice = Number(ov.querySelector("#ni_supprice").value) || 0;
    const insEnabled = ov.querySelector("#ni_inschk").checked;
    const insPrice = Number(ov.querySelector("#ni_insprice").value) || 0;
    const marginVal = Number(ov.querySelector("#ni_margin").value);
    const margin = isNaN(marginVal) ? 30 : marginVal;
    if (!name) { toast("يرجى إدخال اسم البند"); return; }
    if (!supEnabled && !insEnabled) { toast("يرجى اختيار توريد أو تركيب على الأقل"); return; }
    closeModal();
    onSaved({ name, unit, supEnabled, supPrice, insEnabled, insPrice, margin });
  };
}

/* ---------- بند مقطوعية: سعر ثابت يظهر للعميل بدون توضيح توريد أو تركيب ---------- */
function openLumpSumItemModal(onSaved) {
  const html = `
    <div class="modal-head"><h3>بند مقطوعية</h3><button class="modal-close" id="mClose">×</button></div>
    <div class="field"><label>اسم / وصف البند</label><input id="ls_name" placeholder="مثال: أعمال التشطيبات العامة للمدخل"></div>
    <div class="grid cols-3">
      <div class="field"><label>الوحدة</label><input id="ls_unit" value="مقطوعية"></div>
      <div class="field"><label>الكمية</label><input type="number" min="0" step="0.01" id="ls_qty" value="1"></div>
      <div class="field"><label>السعر (للوحدة)</label><input type="number" min="0" step="0.01" id="ls_price" value="0"></div>
    </div>
    <p class="text-muted" style="font-size:12px;margin-top:-6px">يظهر البند في عرض السعر بهذا السعر مباشرة، بدون أي توضيح أنه توريد أو تركيب.</p>
    <div class="flex gap"><button class="btn primary" id="ls_save">إضافة البند</button><button class="btn" id="ls_cancel">إلغاء</button></div>
  `;
  const ov = openModalShell(html);
  ov.querySelector("#mClose").onclick = closeModal;
  ov.querySelector("#ls_cancel").onclick = closeModal;
  ov.querySelector("#ls_save").onclick = () => {
    const name = ov.querySelector("#ls_name").value.trim();
    const unit = ov.querySelector("#ls_unit").value.trim() || "مقطوعية";
    const qty = Number(ov.querySelector("#ls_qty").value) || 0;
    const price = Number(ov.querySelector("#ls_price").value) || 0;
    if (!name) { toast("يرجى إدخال اسم البند"); return; }
    closeModal();
    onSaved({ itemId: null, name, unit, qty, priceOverride: price, lumpSum: true });
  };
}

/* ---------- منشئ عرض السعر ---------- */
function renderQuoteBuilder(el) {
  const catalog = dbGet("priceCatalog", []);
  const q = DRAFT_QUOTE;
  const total = quoteTotal(q);

  const isEdit = !!q.editingId;
  el.innerHTML = `
    <div class="breadcrumb"><a id="bcQuotesB">عروض الأسعار</a>${svgIcon("chevron-left")}<span>${isEdit ? "تعديل عرض سعر رقم " + q.number : "عرض سعر جديد"}</span></div>
    <div class="section-title-row">
      <div><h2>${isEdit ? "تعديل عرض سعر رقم " + q.number : "عرض سعر جديد"}</h2><p>${isEdit ? "أضف بنوداً أو احذفها أو عدّلها، ثم احفظ التعديلات" : "اختر العميل ثم أدخل بيانات المشروع واختر البنود"}</p></div>
      <button class="btn" id="backList">إلغاء والرجوع</button>
    </div>

    <div class="card">
      <h3>${svgIcon("users", 22)} العميل</h3>
      ${clientPickerHtml(q)}
    </div>

    <div class="card">
      <h3>${svgIcon("folder", 22)} بيانات المشروع</h3>
      <div class="grid cols-2">
        <div class="field"><label>اسم المشروع</label><input id="f_projectName" value="${q.projectName}"></div>
        <div class="field"><label>تاريخ عرض السعر</label>
          <div class="flex gap">
            <input type="date" id="f_date" value="${q.date || todayISO()}" style="flex:1">
            <button class="btn sm" id="f_dateToday" type="button" title="تعيين تاريخ اليوم">اليوم</button>
          </div>
          <div class="hint">الافتراضي تاريخ اليوم — يمكنك اختيار أي تاريخ آخر</div>
        </div>
        <div class="field"><label>الضريبة (ضريبة القيمة المضافة)</label>
          <select id="f_vatMode">${QUOTE_VAT_MODES.map(m => `<option value="${m.key}" ${(q.vatMode || "none") === m.key ? "selected" : ""}>${m.label}</option>`).join("")}</select>
          <div class="hint">عند اختيار «شاملة الضريبة» تظهر قيمة الضريبة والإجمالي بعد الضريبة أسفل العرض</div>
        </div>
        <div class="field">
          <label>موقع المشروع (رابط خرائط جوجل)</label>
          <div class="flex gap">
            <input id="f_location" placeholder="https://maps.app.goo.gl/... أو عنوان نصي" value="${q.location}" style="flex:1">
            <button class="btn sm" id="f_useMyLocation" type="button" title="استخدام موقعي الحالي">${svgIcon("pin")} موقعي الحالي</button>
          </div>
          <div class="hint">افتح الموقع في خرائط جوجل، اضغط "مشاركة"، ثم انسخ الرابط والصقه هنا — أو اكتب العنوان نصاً</div>
        </div>
      </div>
      <label class="chk" style="font-weight:700">
        <input type="checkbox" id="f_showHeader" ${q.showCompanyHeader !== false ? "checked" : ""}>
        إظهار بيانات المؤسسة والشعار في ترويسة عرض السعر النهائي
      </label>
      <div style="${isSpecsQuote(q) ? "display:none" : ""}">
      <label class="chk" style="font-weight:700;margin-top:8px">
        <input type="checkbox" id="f_hideQty" ${q.hideQty ? "checked" : ""}>
        إخفاء عمود الكمية عند طباعة العرض النهائي (إظهار البند فقط)
      </label>
      <label class="chk" style="font-weight:700;margin-top:8px">
        <input type="checkbox" id="f_hidePrice" ${q.hidePrice ? "checked" : ""}>
        إخفاء عمود السعر والإجمالي لكل بند عند طباعة العرض النهائي (يبقى الإجمالي الكلي ظاهراً)
      </label>
      <label class="chk" style="font-weight:700;margin-top:8px">
        <input type="checkbox" id="f_hideUnit" ${q.hideUnit ? "checked" : ""}>
        إخفاء عمود الوحدة / نوع الحساب لكل بند عند طباعة العرض النهائي (مقطوعية، م²...)
      </label>
      <label class="chk" style="font-weight:700;margin-top:8px">
        <input type="checkbox" id="f_hideCatTotal" ${q.hideCatTotal ? "checked" : ""}>
        إخفاء صف إجمالي البنود (المجموع) أسفل كل تصنيف عند طباعة العرض النهائي
      </label>
      </div>
    </div>

    <div class="card">
      <h3>${svgIcon("dollar", 22)} طريقة التسعير</h3>
      <div class="pill-group">
        <div class="pill ${isSpecsQuote(q) ? "" : "active"}" data-pmode="items">بنود تفصيلية (كميات وأسعار)</div>
        <div class="pill ${isSpecsQuote(q) ? "active" : ""}" data-pmode="specs">أعمال مقطوعية (مواصفات عامة)</div>
      </div>
    </div>

    ${isSpecsQuote(q) ? specsBuilderHtml(q) : `
    <div class="card">
      <h3>${svgIcon("layers", 22)} تصنيفات البنود</h3>
      <div class="pill-group" id="catPills">
        ${catalog.map(c => `<div class="pill ${q.categories.find(qc => qc.catId === c.id) ? "active" : ""}" data-catpill="${c.id}">${c.name}</div>`).join("")}
        <div class="pill" id="addCatPill" style="border-style:dashed">+ تصنيف جديد</div>
      </div>
    </div>

    <div id="catBlocks">
      ${q.categories.map((qc, idx) => renderCatBlock(qc, catalog, idx, q.categories.length)).join("") || `<div class="card empty-state"><div class="ic">${svgIcon("box", 40)}</div>اختر تصنيفاً أعلاه للبدء بإضافة البنود</div>`}
    </div>`}

    <div class="card">
      <h3>${svgIcon("dollar", 22)} الخصم على عرض السعر</h3>
      <div class="grid cols-2">
        <div class="field"><label>نوع الخصم</label>
          <select id="f_discType">${QUOTE_DISCOUNT_TYPES.map(m => `<option value="${m.key}" ${(q.discountType || "none") === m.key ? "selected" : ""}>${m.label}</option>`).join("")}</select>
        </div>
        <div class="field"><label id="f_discLabel">قيمة الخصم</label>
          <input type="number" min="0" step="0.01" id="f_discValue" value="${q.discountValue || ""}" ${(q.discountType || "none") === "none" ? "disabled" : ""}>
        </div>
      </div>
      <div class="hint">يُخصم من مجموع البنود قبل احتساب الضريبة، ويظهر الخصم في العرض النهائي والطباعة.</div>
    </div>
    <div id="grandTotalWrap">${quoteTotalsHtml(q, "grandTotal")}</div>

    <div class="card">
      <h3>${svgIcon("file-text", 22)} ملاحظات عرض السعر (تظهر أسفل العرض النهائي)</h3>
      <div class="field"><label>ملاحظة الصلاحية</label><textarea id="f_noteValidity">${q.noteValidity}</textarea></div>
      <div class="field"><label>ملاحظة الدفع / التحويل البنكي</label><textarea id="f_notePayment">${q.notePayment}</textarea></div>
    </div>

    <div class="flex gap" style="margin-top:16px">
      <button class="btn primary" id="saveQuoteBtn">${svgIcon("save")} ${isEdit ? "حفظ التعديلات" : "حفظ عرض السعر"}</button>
      <button class="btn" id="cancelQuoteBtn">إلغاء</button>
    </div>
  `;

  bindClientPickerEvents(el, q);
  bindQuoteBuilderEvents(el);
}

function renderCatBlock(qc, catalog, catIdx, catCount) {
  const cat = catalog.find(c => c.id === qc.catId);
  const catItems = cat ? cat.items : [];
  const alreadyIds = qc.items.map(i => i.itemId).filter(Boolean);
  const availableToPick = catItems.filter(it => !alreadyIds.includes(it.id));
  const blockTotal = qc.items.reduce((s, it) => s + itemTotal(it), 0);

  return `
    <div class="cat-block" data-block="${qc.catId}">
      <div class="cat-head">
        <span class="cat-head-side">
          <span class="drag-handle" data-dragcat="${qc.catId}" title="اسحب لإعادة ترتيب التصنيف">${svgIcon("grip", 14)}</span>
          <strong>${qc.catName}</strong>
        </span>
        <span class="cat-head-side">
          <span class="cat-total">إجمالي التصنيف: ${fmtMoney(blockTotal)}</span>
          <button class="btn-icon" data-catup="${qc.catId}" title="نقل التصنيف لأعلى" ${catIdx === 0 ? "disabled" : ""}>${svgIcon("chevron-up", 14)}</button>
          <button class="btn-icon" data-catdown="${qc.catId}" title="نقل التصنيف لأسفل" ${catIdx === catCount - 1 ? "disabled" : ""}>${svgIcon("chevron-down", 14)}</button>
        </span>
      </div>

      ${qc.items.map((it, idx) => renderQuoteItemRow(qc, it, idx)).join("")}

      <div class="flex gap wrap" style="margin-top:10px">
        ${availableToPick.length ? `
          <select data-pickitem="${qc.catId}" style="padding:8px 10px;border:1px solid var(--border);border-radius:7px;font-size:12.5px">
            <option value="">اختر بنداً من القائمة المسجلة…</option>
            ${availableToPick.map(it => `<option value="${it.id}">${it.name} (${it.unit}${it.supply && it.supply.enabled ? " — توريد " + fmtMoney(it.supply.price) : ""}${it.install && it.install.enabled ? " — تركيب " + fmtMoney(it.install.price) : ""})</option>`).join("")}
          </select>
          <button class="btn sm" data-addpicked="${qc.catId}">إضافة البند</button>` : `<span class="text-muted" style="font-size:12px">تمت إضافة جميع بنود هذا التصنيف</span>`}
        <button class="btn sm" data-newitem="${qc.catId}">+ بند جديد</button>
        <button class="btn sm" data-newlump="${qc.catId}" title="بند بسعر ثابت بدون توضيح توريد أو تركيب">+ بند مقطوعية</button>
        <button class="btn sm danger" data-rmcat="${qc.catId}" style="margin-inline-start:auto">حذف التصنيف من العرض</button>
      </div>
    </div>
  `;
}

function renderQuoteItemRow(qc, it, idx) {
  const key = qc.catId + ":" + idx;
  const supIncluded = !!(it.supply && it.supply.included);
  const insIncluded = !!(it.install && it.install.included);

  if (isFixedPriceItem(it)) {
    const hasSI = !!(it.supply || it.install);
    return `
    <div class="qitem-row" data-item-row="${key}">
      <div class="qitem-name">
        <span class="drag-handle" title="اسحب لإعادة ترتيب البند">${svgIcon("grip", 14)}</span>
        <input value="${it.name}" data-itemname="${key}" style="font-weight:700;border:1px solid var(--border);border-radius:6px;padding:5px 8px;width:100%;margin-bottom:5px">
        <div class="flex" style="align-items:center;gap:6px">
          <span class="text-muted" style="font-size:11.5px">الوحدة:</span>
          <input value="${it.unit}" data-itemunit="${key}" style="border:1px solid var(--border);border-radius:6px;padding:3px 7px;width:80px;font-size:11.5px">
          ${it.lumpSum ? `<span class="badge orange">مقطوعية</span>` : ""}
        </div>
      </div>
      <div class="qitem-controls">
        ${hasSI ? `
        <label class="chk"><input type="checkbox" ${supIncluded ? "checked" : ""} data-fsupchk="${key}"> توريد</label>
        <label class="chk"><input type="checkbox" ${insIncluded ? "checked" : ""} data-finschk="${key}"> تركيب</label>` : ""}
        <input type="number" min="0" step="0.01" value="${itemUnitPrice(it).toFixed(2)}" data-fprice="${key}" placeholder="السعر" title="السعر النهائي للوحدة كما يظهر للعميل">
        <input type="number" min="0" step="0.01" value="${it.qty}" data-qty="${key}" placeholder="الكمية" title="الكمية">
        <div class="total-cell" data-total="${key}" title="الإجمالي">${fmtMoney(itemTotal(it))}</div>
        <button class="btn sm" data-dupqitem="${key}" title="عمل نسخة من هذا البند">${svgIcon("copy")} نسخ</button>
        <button class="btn-icon danger" data-rmitem="${key}" title="حذف">${ICON_DELETE}</button>
      </div>
    </div>`;
  }

  return `
    <div class="qitem-row" data-item-row="${key}">
      <div class="qitem-name">
        <span class="drag-handle" title="اسحب لإعادة ترتيب البند">${svgIcon("grip", 14)}</span>
        <input value="${it.name}" data-itemname="${key}" style="font-weight:700;border:1px solid var(--border);border-radius:6px;padding:5px 8px;width:100%;margin-bottom:5px">
        <div class="flex" style="align-items:center;gap:6px">
          <span class="text-muted" style="font-size:11.5px">الوحدة:</span>
          <input value="${it.unit}" data-itemunit="${key}" style="border:1px solid var(--border);border-radius:6px;padding:3px 7px;width:80px;font-size:11.5px">
        </div>
      </div>
      <div class="qitem-controls">
        <label class="chk"><input type="checkbox" ${supIncluded ? "checked" : ""} data-supchk="${key}"> توريد</label>
        <input type="number" min="0" step="0.01" value="${it.supply ? it.supply.price : 0}" data-supprice="${key}" ${supIncluded ? "" : "disabled"} placeholder="تكلفة التوريد" title="سعر تكلفة التوريد للوحدة (لا يظهر للعميل)">
        <label class="chk"><input type="checkbox" ${insIncluded ? "checked" : ""} data-inschk="${key}"> تركيب</label>
        <input type="number" min="0" step="0.01" value="${it.install ? it.install.price : 0}" data-insprice="${key}" ${insIncluded ? "" : "disabled"} placeholder="تكلفة التركيب" title="سعر تكلفة التركيب للوحدة (لا يظهر للعميل)">
        <label class="chk" title="نسبة الربح — تُضاف على سعر التكلفة لتكوين السعر النهائي للعميل">ربح% <input type="number" min="0" step="0.1" value="${it.profitMargin !== undefined ? it.profitMargin : 30}" data-margin="${key}" style="width:60px"></label>
        <input type="number" min="0" step="0.01" value="${it.qty}" data-qty="${key}" placeholder="الكمية" title="الكمية">
        <div class="total-cell" data-total="${key}" title="السعر النهائي شامل الربح">${fmtMoney(itemTotal(it))}</div>
        <button class="btn sm" data-dupqitem="${key}" title="عمل نسخة من هذا البند">${svgIcon("copy")} نسخ</button>
        <button class="btn-icon danger" data-rmitem="${key}" title="حذف">${ICON_DELETE}</button>
      </div>
    </div>
  `;
}

function bindQuoteBuilderEvents(el) {
  const q = DRAFT_QUOTE;
  const catalog = dbGet("priceCatalog", []);

  const leaveBuilder = () => { QUOTES_VIEW = (q.editingId && QUOTE_EDIT_RETURN === "view") ? "view" : "list"; router(); };
  document.getElementById("backList").onclick = leaveBuilder;
  document.getElementById("bcQuotesB").onclick = leaveBuilder;
  document.getElementById("cancelQuoteBtn").onclick = leaveBuilder;

  ["f_projectName", "f_location"].forEach(id => {
    const input = document.getElementById(id);
    input.oninput = () => {
      if (id === "f_projectName") q.projectName = input.value;
      else if (id === "f_location") q.location = input.value;
    };
  });
  document.getElementById("f_useMyLocation").onclick = () => {
    if (!navigator.geolocation) { toast("المتصفح لا يدعم تحديد الموقع"); return; }
    toast("جارٍ تحديد الموقع...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const link = `https://www.google.com/maps?q=${pos.coords.latitude},${pos.coords.longitude}`;
        q.location = link;
        document.getElementById("f_location").value = link;
        toast("تم تحديد الموقع الحالي");
      },
      () => toast("تعذّر تحديد الموقع — تأكد من السماح بالوصول للموقع الجغرافي"),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };
  document.getElementById("f_date").onchange = (e) => { q.date = e.target.value || todayISO(); e.target.value = q.date; };
  document.getElementById("f_dateToday").onclick = () => { q.date = todayISO(); document.getElementById("f_date").value = q.date; };
  const refreshDiscountUi = () => {
    const t = q.discountType || "none";
    const inp = document.getElementById("f_discValue");
    inp.disabled = t === "none";
    document.getElementById("f_discLabel").textContent = t === "percent" ? "نسبة الخصم (%)" : t === "fixed" ? "مبلغ الخصم (ر.س)" : "قيمة الخصم";
    const wrap = document.getElementById("grandTotalWrap");
    if (wrap) wrap.innerHTML = quoteTotalsHtml(q, "grandTotal");
  };
  document.getElementById("f_discType").onchange = (e) => {
    q.discountType = e.target.value;
    if (q.discountType === "none") { q.discountValue = 0; document.getElementById("f_discValue").value = ""; }
    refreshDiscountUi();
  };
  document.getElementById("f_discValue").oninput = (e) => {
    let v = Math.max(0, Number(e.target.value) || 0);
    if ((q.discountType || "none") === "percent" && v > 100) { v = 100; e.target.value = 100; }
    q.discountValue = v;
    refreshDiscountUi();
  };
  refreshDiscountUi();
  document.getElementById("f_vatMode").onchange = (e) => {
    q.vatMode = e.target.value;
    const wrap = document.getElementById("grandTotalWrap");
    if (wrap) wrap.innerHTML = quoteTotalsHtml(q, "grandTotal");
  };
  document.getElementById("f_showHeader").onchange = (e) => { q.showCompanyHeader = e.target.checked; };
  document.getElementById("f_hideQty").onchange = (e) => { q.hideQty = e.target.checked; };
  document.getElementById("f_hidePrice").onchange = (e) => { q.hidePrice = e.target.checked; };
  document.getElementById("f_hideUnit").onchange = (e) => { q.hideUnit = e.target.checked; };
  document.getElementById("f_hideCatTotal").onchange = (e) => { q.hideCatTotal = e.target.checked; };
  document.getElementById("f_noteValidity").oninput = (e) => { q.noteValidity = e.target.value; };
  document.getElementById("f_notePayment").oninput = (e) => { q.notePayment = e.target.value; };

  el.querySelectorAll("[data-catpill]").forEach(p => {
    p.onclick = () => {
      const catId = p.dataset.catpill;
      const cat = catalog.find(c => c.id === catId);
      const exists = q.categories.find(qc => qc.catId === catId);
      if (exists) {
        q.categories = q.categories.filter(qc => qc.catId !== catId);
      } else {
        q.categories.push({ catId, catName: cat.name, items: [] });
      }
      renderQuoteBuilder(el);
    };
  });

  bindSpecsBuilderEvents(el, q);

  const addCatPill = document.getElementById("addCatPill");
  if (addCatPill) addCatPill.onclick = () => {
    openNewCategoryModal((name) => {
      const newCat = { id: uid("cat"), name, items: [] };
      const cats = dbGet("priceCatalog", []);
      cats.push(newCat);
      dbSet("priceCatalog", cats);
      q.categories.push({ catId: newCat.id, catName: newCat.name, items: [] });
      renderQuoteBuilder(el);
    });
  };

  el.querySelectorAll("[data-rmcat]").forEach(b => b.onclick = () => {
    q.categories = q.categories.filter(qc => qc.catId !== b.dataset.rmcat);
    renderQuoteBuilder(el);
  });

  el.querySelectorAll("[data-addpicked]").forEach(b => b.onclick = () => {
    const catId = b.dataset.addpicked;
    const select = el.querySelector(`select[data-pickitem="${catId}"]`);
    const itemId = select.value;
    if (!itemId) return;
    const cat = catalog.find(c => c.id === catId);
    const item = cat.items.find(i => i.id === itemId);
    const qc = q.categories.find(c => c.catId === catId);
    const hasSup = !!(item.supply && item.supply.enabled);
    const hasIns = !!(item.install && item.install.enabled);
    qc.items.push({
      itemId: item.id, name: item.name, unit: item.unit, qty: 1,
      supply: { included: hasSup, price: item.supply ? item.supply.price : 0 },
      install: { included: hasIns || (!hasSup && !hasIns), price: item.install ? item.install.price : (item.price || 0) },
      profitMargin: item.profitMargin !== undefined ? item.profitMargin : 30,
    });
    renderQuoteBuilder(el);
  });

  el.querySelectorAll("[data-newitem]").forEach(b => b.onclick = () => {
    const catId = b.dataset.newitem;
    openNewQuoteItemModal((data) => {
      // أضف البند إلى القائمة المسجلة مسبقاً (الكتالوج) ليكون متاحاً لاحقاً
      const cats = dbGet("priceCatalog", []);
      const cat = cats.find(c => c.id === catId);
      const newItem = {
        id: uid("it"), name: data.name, unit: data.unit,
        supply: { enabled: data.supEnabled, price: data.supPrice },
        install: { enabled: data.insEnabled, price: data.insPrice },
        profitMargin: data.margin,
      };
      cat.items.push(newItem);
      dbSet("priceCatalog", cats);

      const qc = q.categories.find(c => c.catId === catId);
      qc.items.push({
        itemId: newItem.id, name: newItem.name, unit: newItem.unit, qty: 1,
        supply: { included: data.supEnabled, price: data.supPrice },
        install: { included: data.insEnabled, price: data.insPrice },
        profitMargin: data.margin,
      });
      renderQuoteBuilder(el);
    });
  });

  el.querySelectorAll("[data-newlump]").forEach(b => b.onclick = () => {
    const catId = b.dataset.newlump;
    openLumpSumItemModal((item) => {
      const qc = q.categories.find(c => c.catId === catId);
      qc.items.push(item);
      renderQuoteBuilder(el);
    });
  });

  el.querySelectorAll("[data-rmitem]").forEach(b => b.onclick = () => {
    const [catId, idx] = b.dataset.rmitem.split(":");
    const qc = q.categories.find(c => c.catId === catId);
    qc.items.splice(Number(idx), 1);
    renderQuoteBuilder(el);
  });

  el.querySelectorAll("[data-dupqitem]").forEach(b => b.onclick = () => {
    const [catId, idx] = b.dataset.dupqitem.split(":");
    const qc = q.categories.find(c => c.catId === catId);
    const copy = JSON.parse(JSON.stringify(qc.items[Number(idx)]));
    copy.name = copy.name + " (نسخة)";
    qc.items.splice(Number(idx) + 1, 0, copy);
    toast("تم نسخ البند — يمكنك الآن تعديله");
    renderQuoteBuilder(el);
  });

  function getItemRef(key) {
    const [catId, idx] = key.split(":");
    const qc = q.categories.find(c => c.catId === catId);
    return { catId, idx: Number(idx), it: qc.items[Number(idx)] };
  }

  el.querySelectorAll("[data-itemname]").forEach(inp => inp.oninput = () => {
    const { it } = getItemRef(inp.dataset.itemname);
    it.name = inp.value;
  });
  el.querySelectorAll("[data-itemunit]").forEach(inp => inp.oninput = () => {
    const { it } = getItemRef(inp.dataset.itemunit);
    it.unit = inp.value;
  });

  el.querySelectorAll("[data-qty]").forEach(inp => inp.oninput = () => {
    const { catId, idx, it } = getItemRef(inp.dataset.qty);
    it.qty = Number(inp.value) || 0;
    updateRowAndTotals(el, catId, idx);
  });
  el.querySelectorAll("[data-supprice]").forEach(inp => inp.oninput = () => {
    const { catId, idx, it } = getItemRef(inp.dataset.supprice);
    it.supply.price = Number(inp.value) || 0;
    updateRowAndTotals(el, catId, idx);
  });
  el.querySelectorAll("[data-insprice]").forEach(inp => inp.oninput = () => {
    const { catId, idx, it } = getItemRef(inp.dataset.insprice);
    it.install.price = Number(inp.value) || 0;
    updateRowAndTotals(el, catId, idx);
  });
  el.querySelectorAll("[data-margin]").forEach(inp => inp.oninput = () => {
    const { catId, idx, it } = getItemRef(inp.dataset.margin);
    it.profitMargin = Number(inp.value) || 0;
    updateRowAndTotals(el, catId, idx);
  });
  el.querySelectorAll("[data-fprice]").forEach(inp => inp.oninput = () => {
    const { catId, idx, it } = getItemRef(inp.dataset.fprice);
    it.priceOverride = Number(inp.value) || 0;
    updateRowAndTotals(el, catId, idx);
  });
  el.querySelectorAll("[data-fsupchk]").forEach(chk => chk.onchange = () => {
    const { it } = getItemRef(chk.dataset.fsupchk);
    if (!it.supply) it.supply = { included: false, price: 0 };
    it.supply.included = chk.checked;
  });
  el.querySelectorAll("[data-finschk]").forEach(chk => chk.onchange = () => {
    const { it } = getItemRef(chk.dataset.finschk);
    if (!it.install) it.install = { included: false, price: 0 };
    it.install.included = chk.checked;
  });

  el.querySelectorAll("[data-supchk]").forEach(chk => chk.onchange = () => {
    const { catId, idx, it } = getItemRef(chk.dataset.supchk);
    it.supply.included = chk.checked;
    const priceInput = el.querySelector(`[data-supprice="${chk.dataset.supchk}"]`);
    if (priceInput) priceInput.disabled = !chk.checked;
    updateRowAndTotals(el, catId, idx);
  });
  el.querySelectorAll("[data-inschk]").forEach(chk => chk.onchange = () => {
    const { catId, idx, it } = getItemRef(chk.dataset.inschk);
    it.install.included = chk.checked;
    const priceInput = el.querySelector(`[data-insprice="${chk.dataset.inschk}"]`);
    if (priceInput) priceInput.disabled = !chk.checked;
    updateRowAndTotals(el, catId, idx);
  });

  function moveCategoryB(fromIdx, toIdx) {
    if (fromIdx < 0 || toIdx < 0 || toIdx >= q.categories.length || fromIdx === toIdx) return;
    const [moved] = q.categories.splice(fromIdx, 1);
    q.categories.splice(toIdx, 0, moved);
    renderQuoteBuilder(el);
  }
  el.querySelectorAll("[data-catup]").forEach(b => b.onclick = () => {
    const idx = q.categories.findIndex(c => c.catId === b.dataset.catup);
    moveCategoryB(idx, idx - 1);
  });
  el.querySelectorAll("[data-catdown]").forEach(b => b.onclick = () => {
    const idx = q.categories.findIndex(c => c.catId === b.dataset.catdown);
    moveCategoryB(idx, idx + 1);
  });
  el.querySelectorAll("[data-block]").forEach(block => {
    const handle = block.querySelector("[data-dragcat]");
    if (handle) {
      handle.draggable = true;
      handle.ondragstart = (e) => {
        DRAG_CAT_SRC = block.dataset.block;
        DRAG_ITEM_SRC = null;
        e.dataTransfer.effectAllowed = "move";
        block.classList.add("dragging");
      };
      handle.ondragend = () => block.classList.remove("dragging");
    }
    block.ondragover = (e) => { if (DRAG_CAT_SRC !== null) e.preventDefault(); };
    block.ondrop = (e) => {
      if (DRAG_CAT_SRC === null) return;
      e.preventDefault();
      const fromIdx = q.categories.findIndex(c => c.catId === DRAG_CAT_SRC);
      const toIdx = q.categories.findIndex(c => c.catId === block.dataset.block);
      moveCategoryB(fromIdx, toIdx);
      DRAG_CAT_SRC = null;
    };
  });

  function moveItemB(catId, fromIdx, toIdx) {
    const qc = q.categories.find(c => c.catId === catId);
    const arr = qc.items;
    if (toIdx < 0 || toIdx >= arr.length || fromIdx === toIdx) return;
    const [moved] = arr.splice(fromIdx, 1);
    arr.splice(toIdx, 0, moved);
    renderQuoteBuilder(el);
  }
  el.querySelectorAll("[data-item-row]").forEach(row => {
    const handle = row.querySelector(".drag-handle");
    if (handle) {
      handle.draggable = true;
      handle.ondragstart = (e) => {
        const [catId, idx] = row.dataset.itemRow.split(":");
        DRAG_ITEM_SRC = { catId, idx: Number(idx) };
        DRAG_CAT_SRC = null;
        e.dataTransfer.effectAllowed = "move";
        row.classList.add("dragging");
      };
      handle.ondragend = () => row.classList.remove("dragging");
    }
    row.ondragover = (e) => { if (DRAG_ITEM_SRC) e.preventDefault(); };
    row.ondrop = (e) => {
      if (!DRAG_ITEM_SRC) return;
      e.preventDefault();
      const [catId, idx] = row.dataset.itemRow.split(":");
      if (catId !== DRAG_ITEM_SRC.catId) { toast("لا يمكن نقل بند بين تصنيفات مختلفة بالسحب"); DRAG_ITEM_SRC = null; return; }
      moveItemB(catId, DRAG_ITEM_SRC.idx, Number(idx));
      DRAG_ITEM_SRC = null;
    };
  });

  document.getElementById("saveQuoteBtn").onclick = () => {
    if (!q.client) { toast("يرجى اختيار العميل"); return; }
    if (!q.projectName.trim()) { toast("يرجى إدخال اسم المشروع"); return; }
    const hasItems = q.categories.some(c => c.items.length);
    if (isSpecsQuote(q)) {
      if (!quoteSpecGroups(q).length) { toast("يرجى كتابة مواصفة واحدة على الأقل"); return; }
      if (!(Number(q.lumpAmount) > 0)) { toast("يرجى إدخال مبلغ المقطوعية"); return; }
      if (hasItems && !confirm("سيُحفظ العرض كأعمال مقطوعية وتُحذف البنود التفصيلية المضافة إليه. هل تريد المتابعة؟")) return;
      q.specs = quoteSpecGroups(q);
      q.categories = [];
    } else if (!hasItems) { toast("يرجى إضافة بند واحد على الأقل"); return; }

    const quotes = dbGet("quotes", []);

    if (q.editingId) {
      const idx = quotes.findIndex(x => x.id === q.editingId);
      if (idx === -1) { toast("تعذّر العثور على عرض السعر المراد تعديله"); return; }
      const updated = JSON.parse(JSON.stringify(q));
      delete updated.editingId;
      updated.updatedAt = new Date().toISOString();
      quotes[idx] = updated;
      dbSet("quotes", quotes);
      logActivity(`تم تعديل عرض السعر "${updated.number}" للعميل "${updated.client.name}" — الإجمالي بعد التعديل ${fmtMoney(quoteTotal(updated))}`);
      toast("تم حفظ تعديلات عرض السعر");
      VIEW_QUOTE_ID = updated.id;
      QUOTES_VIEW = QUOTE_EDIT_RETURN === "view" ? "view" : "list";
      router();
      return;
    }

    q.id = uid("q");
    q.number = "Q-" + (1000 + quotes.length + 1);
    q.date = q.date || todayISO();
    quotes.push(q);
    dbSet("quotes", quotes);
    logActivity(`تم إنشاء عرض سعر "${q.number}" للعميل "${q.client.name}" بقيمة ${fmtMoney(quoteTotal(q))}`);
    toast("تم حفظ عرض السعر بنجاح");
    QUOTES_VIEW = "list";
    router();
  };
}

function specsBuilderHtml(q) {
  const groups = q.specs || [];
  return `
    <div class="card">
      <h3>${svgIcon("layers", 22)} المواصفات العامة للأعمال</h3>
      <div class="hint" style="margin-bottom:10px">اكتب كل مواصفة في سطر مستقل (مثال: بلاط بورسلان 60×120)، وتظهر في العرض كأسطر مرقمة. وإذا كانت الأسطر كلها شرحاً لبند واحد فعّل «بدون ترقيم» للقسم.</div>
      ${groups.map((g, i) => `
        <div class="spec-group">
          <div class="flex gap">
            <input data-spectitle="${i}" value="${escHtml(g.title || "")}" placeholder="عنوان القسم (مثال: البلاط والأرضيات)" style="flex:1;font-weight:700">
            <button type="button" class="btn sm" data-specup="${i}" title="تحريك للأعلى" ${i === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="btn sm" data-specdown="${i}" title="تحريك للأسفل" ${i === groups.length - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="btn-icon danger" data-specdel="${i}" title="حذف القسم">${ICON_DELETE}</button>
          </div>
          <textarea data-spectext="${i}" rows="5" placeholder="${g.plain ? "اكتب شرح البند على عدة أسطر — تظهر كفقرة واحدة بدون ترقيم" : "كل سطر مواصفة مستقلة"}">${escHtml(g.text || "")}</textarea>
          <label class="spec-plain"><input type="checkbox" data-specplain="${i}" ${g.plain ? "checked" : ""}> بدون ترقيم — الأسطر كلها شرح لبند واحد</label>
        </div>`).join("")}
      <div class="pill-group">
        ${QUOTE_SPEC_PRESETS.filter(n => !groups.some(g => g.title === n)).map(n => `<div class="pill" data-specadd="${n}">+ ${n}</div>`).join("")}
        <div class="pill" data-specadd="" style="border-style:dashed">+ قسم آخر</div>
      </div>
    </div>
    <div class="card">
      <div class="field" style="max-width:320px;margin:0"><label>مبلغ الأعمال المقطوعية (ر.س)</label>
        <input type="number" min="0" step="0.01" id="f_lumpAmount" value="${q.lumpAmount || ""}" placeholder="0">
      </div>
      <div class="hint">مبلغ واحد لكامل الأعمال المذكورة أعلاه — تُطبَّق عليه خيارات الخصم والضريبة.</div>
    </div>`;
}

function bindSpecsBuilderEvents(el, q) {
  el.querySelectorAll("[data-pmode]").forEach(p => p.onclick = () => {
    q.pricingMode = p.dataset.pmode;
    if (isSpecsQuote(q) && !(q.specs && q.specs.length)) q.specs = [{ title: QUOTE_SPEC_PRESETS[0], text: "" }];
    renderQuoteBuilder(el);
  });
  el.querySelectorAll("[data-spectitle]").forEach(i => i.oninput = () => { q.specs[i.dataset.spectitle].title = i.value; });
  el.querySelectorAll("[data-spectext]").forEach(t => t.oninput = () => { q.specs[t.dataset.spectext].text = t.value; });
  el.querySelectorAll("[data-specplain]").forEach(c => c.onchange = () => {
    const g = q.specs[c.dataset.specplain];
    if (c.checked) g.plain = true; else delete g.plain;
    const t = el.querySelector(`[data-spectext="${c.dataset.specplain}"]`);
    if (t) t.placeholder = c.checked ? "اكتب شرح البند على عدة أسطر — تظهر كفقرة واحدة بدون ترقيم" : "كل سطر مواصفة مستقلة";
  });
  el.querySelectorAll("[data-specadd]").forEach(p => p.onclick = () => {
    q.specs = q.specs || [];
    q.specs.push({ title: p.dataset.specadd, text: "" });
    renderQuoteBuilder(el);
    const areas = el.querySelectorAll("[data-spectext]");
    if (areas.length) areas[areas.length - 1].focus();
  });
  const moveSpec = (from, to) => {
    const [g] = q.specs.splice(from, 1);
    q.specs.splice(to, 0, g);
    renderQuoteBuilder(el);
  };
  el.querySelectorAll("[data-specup]").forEach(b => b.onclick = () => moveSpec(Number(b.dataset.specup), Number(b.dataset.specup) - 1));
  el.querySelectorAll("[data-specdown]").forEach(b => b.onclick = () => moveSpec(Number(b.dataset.specdown), Number(b.dataset.specdown) + 1));
  el.querySelectorAll("[data-specdel]").forEach(b => b.onclick = () => {
    const g = q.specs[b.dataset.specdel];
    if (specLines(g.text).length && !confirm("حذف هذا القسم ومواصفاته؟")) return;
    q.specs.splice(Number(b.dataset.specdel), 1);
    renderQuoteBuilder(el);
  });
  const amount = document.getElementById("f_lumpAmount");
  if (amount) amount.oninput = () => {
    q.lumpAmount = Math.max(0, Number(amount.value) || 0);
    const wrap = document.getElementById("grandTotalWrap");
    if (wrap) wrap.innerHTML = quoteTotalsHtml(q, "grandTotal");
  };
}

/* جدول المواصفات في صفحة العرض النهائي (على الشاشة وفي الطباعة) */
function quoteSpecsViewHtml(q) {
  return `<div class="quote-specs">${quoteSpecGroups(q).map((g, gi) => `
    <table class="print-cat-table">
      <thead>
        <tr class="print-cat-title-row"><th colspan="2">${toArabicNum(gi + 1)}. ${escHtml(g.title || "المواصفات العامة")}</th></tr>
      </thead>
      <tbody>
        ${g.plain
          ? `<tr><td class="pc-desc spec-plain-cell" colspan="2">${specLines(g.text).map(escHtml).join("<br>")}</td></tr>`
          : specLines(g.text).map((line, i) => `<tr><td class="pc-num">${toArabicNum(i + 1)}</td><td class="pc-desc">${escHtml(line)}</td></tr>`).join("")}
      </tbody>
    </table>`).join("")}
    <p class="quote-specs-note">الأعمال المذكورة أعلاه بنظام المقطوعية.</p>
  </div>`;
}

function updateRowAndTotals(el, catId, idx) {
  const q = DRAFT_QUOTE;
  const qc = q.categories.find(c => c.catId === catId);
  const it = qc.items[idx];
  const rowTotal = itemTotal(it);
  const totalCell = el.querySelector(`[data-total="${catId}:${idx}"]`);
  if (totalCell) totalCell.textContent = fmtMoney(rowTotal);

  const blockTotal = qc.items.reduce((s, x) => s + itemTotal(x), 0);
  const block = el.querySelector(`[data-block="${catId}"] .cat-total`);
  if (block) block.textContent = "إجمالي التصنيف: " + fmtMoney(blockTotal);

  const wrap = el.querySelector("#grandTotalWrap");
  if (wrap) wrap.innerHTML = quoteTotalsHtml(q, "grandTotal");
}

/* ---------- عرض/طباعة عرض السعر ---------- */
function companyHeaderHtml() {
  const c = getCompanyProfile();
  const contactUser = c.contactUserId ? dbGet("users", []).find(u => u.id === c.contactUserId) : null;
  return `
    <div class="card quote-header-card">
      <div class="quote-logo-box">${c.logo ? `<img src="${c.logo}">` : "الشعار"}</div>
      <div>
        <h2>${c.name || "شركة زهى الاعمال للمقاولات"}${c.taxNumber ? ` <span class="tax-inline">— الرقم الضريبي: ${c.taxNumber}</span>` : ""}</h2>
        ${c.address ? `<div class="cline">${c.address}</div>` : ""}
        ${(c.phone || c.email) ? `<div class="cline">${[c.phone, c.email].filter(Boolean).join(" — ")}</div>` : ""}
        ${c.crNumber ? `<div class="cline">س.ت: ${c.crNumber}</div>` : ""}
        ${contactUser ? `<div class="cline">المسؤول: ${contactUser.name}</div>` : ""}
      </div>
      <img class="quote-landcode-logo" src="landcode-logo.svg" alt="LAND CODE">
    </div>
  `;
}

function renderQuoteView(el) {
  const quotes = dbGet("quotes", []);
  const q = quotes.find(x => x.id === VIEW_QUOTE_ID);
  if (!q) { QUOTES_VIEW = "list"; router(); return; }
  const total = quoteTotal(q);
  const catalog = dbGet("priceCatalog", []);
  const missingCats = catalog.filter(c => !q.categories.find(qc => qc.catId === c.id));

  el.innerHTML = `
    <div class="breadcrumb no-print"><a id="bcQuotes">عروض الأسعار</a>${svgIcon("chevron-left")}<span>عرض سعر رقم ${q.number}</span></div>
    <div class="section-title-row no-print">
      <div><h2>عرض سعر رقم ${q.number}</h2><p>${fmtDate(q.date)} — ${isSpecsQuote(q) ? "أعمال مقطوعية بمواصفات عامة — للتعديل اضغط «تعديل العرض»" : "يمكنك تعديل الكميات والأسعار وإضافة بنود مباشرة قبل الطباعة"}</p></div>
      <div class="flex gap">
        <button class="btn" id="backList2">رجوع</button>
        ${hasPermission((getCurrentUser() || {}).role, "quotes_add") ? `<button class="btn" id="editQuoteBtn">${ICON_EDIT} تعديل العرض</button>` : ""}
        ${hasPermission((getCurrentUser() || {}).role, "quotes_add") ? `<button class="btn" id="dupQuoteBtn">${svgIcon("copy")} نسخ العرض</button>` : ""}
        <button class="btn" id="xlQuoteBtn">${ICON_GRID} تصدير Excel</button>
        <button class="btn primary" id="printQuote">${svgIcon("printer")} طباعة</button>
      </div>
    </div>

    ${q.showCompanyHeader !== false ? companyHeaderHtml() : ""}

    <div class="card quote-info-card">
      <div class="quote-info-grid">
        <div>
          <h3 class="mt-0">${svgIcon("users", 22)} بيانات العميل <span class="text-muted no-print" style="font-size:11px;font-weight:400">(قابلة للتعديل)</span></h3>
          <div class="kv-1col">
          <div class="kv-row"><span class="k">الاسم</span><textarea class="kv-input kv-wrap" id="vc_name" rows="1">${escHtml(q.client.name || "")}</textarea></div>
          <div class="kv-row${q.client.phone ? "" : " kv-empty"}"><span class="k">الجوال</span><textarea class="kv-input kv-wrap" id="vc_phone" rows="1" placeholder="أضف الجوال">${escHtml(q.client.phone || "")}</textarea></div>
          <div class="kv-row${q.client.email ? "" : " kv-empty"}"><span class="k">البريد</span><textarea class="kv-input kv-wrap" id="vc_email" rows="1" placeholder="أضف البريد">${escHtml(q.client.email || "")}</textarea></div>
          <div class="kv-row${q.client.taxNumber ? "" : " kv-empty"}"><span class="k">الرقم الضريبي للعميل</span><textarea class="kv-input kv-wrap" id="vc_tax" rows="1" placeholder="أضف الرقم الضريبي">${escHtml(q.client.taxNumber || "")}</textarea></div>
          </div>
        </div>
        <div>
          <h3 class="mt-0">${svgIcon("folder", 22)} بيانات المشروع</h3>
          <div class="kv-1col">
          ${q.projectName ? `<div class="kv-row"><span class="k">اسم المشروع</span><span class="v">${q.projectName}</span></div>` : ""}
          <div class="kv-row"><span class="k">تاريخ العرض</span><span class="v">${fmtDate(q.date)}</span></div>
          ${q.location && String(q.location).trim() ? `<div class="kv-row"><span class="k">الموقع</span><span class="v">${locationDisplay(q.location)}</span></div>` : ""}
          </div>
        </div>
      </div>
    </div>

    ${isSpecsQuote(q) ? quoteSpecsViewHtml(q) : `
    <div class="pill-group no-print" style="margin-bottom:14px">
      ${missingCats.map(c => `<div class="pill" data-vaddcat="${c.id}">+ ${c.name}</div>`).join("")}
      <div class="pill" id="vAddCatPill" style="border-style:dashed">+ تصنيف جديد</div>
    </div>

    <div id="vCatBlocks">
      ${q.categories.length ? renderViewItemsTable(q) : `<div class="card empty-state"><div class="ic">${svgIcon("box", 40)}</div>لا توجد بنود بعد — أضف تصنيفاً من الأعلى</div>`}
    </div>

    <div class="print-only">${buildQuotePrintTables(q)}</div>`}

    <div id="vGrandTotalWrap">${quoteTotalsHtml(q, "vGrandTotal")}</div>

    <div class="card">
      <h3>${svgIcon("file-text", 22)} ملاحظات</h3>
      <p style="font-size:13.5px;margin:0 0 10px">${(q.noteValidity !== undefined ? q.noteValidity : DEFAULT_NOTE_VALIDITY) || ""}</p>
      <p style="font-size:13.5px;margin:0">${(q.notePayment !== undefined ? q.notePayment : DEFAULT_NOTE_PAYMENT) || ""}</p>
    </div>
  `;

  document.getElementById("backList2").onclick = () => { QUOTES_VIEW = "list"; router(); };
  document.getElementById("bcQuotes").onclick = () => { QUOTES_VIEW = "list"; router(); };
  document.getElementById("printQuote").onclick = () => {
    // اسم ملف PDF الافتراضي يؤخذ من عنوان الصفحة → نضع اسم المشروع مؤقتاً أثناء الطباعة
    const prevTitle = document.title;
    const fileName = (q.projectName || q.number || "عرض سعر").replace(/[\/:*?"<>|]+/g, " ").trim();
    document.title = fileName;
    const restore = () => { document.title = prevTitle; window.removeEventListener("afterprint", restore); };
    window.addEventListener("afterprint", restore);
    window.print();
    setTimeout(restore, 1000);
  };
  const dupQuoteBtn = document.getElementById("dupQuoteBtn");
  if (dupQuoteBtn) dupQuoteBtn.onclick = () => duplicateQuote(q.id);
  document.getElementById("xlQuoteBtn").onclick = () => exportQuoteXlsx(q);
  const editQuoteBtn = document.getElementById("editQuoteBtn");
  if (editQuoteBtn) editQuoteBtn.onclick = () => startEditQuote(q.id, "view");

  bindQuoteViewEvents(el, q, quotes, catalog);
}

/* ---------- جدول طباعة عرض السعر — تصميم جدول منفصل مرقّم بالأرقام العربية الشرقية لكل تصنيف ---------- */
const ARABIC_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
function toArabicNum(n, pad) {
  let s = String(n);
  if (pad) s = s.padStart(pad, "0");
  return s.replace(/[0-9]/g, d => ARABIC_DIGITS[+d]);
}
function plainMoney(n) {
  n = Number(n) || 0;
  const hasHalalas = Math.round(n * 100) % 100 !== 0;
  return n.toLocaleString("ar-SA", { minimumFractionDigits: hasHalalas ? 2 : 0, maximumFractionDigits: 2 });
}

function buildQuotePrintTables(q) {
  const showQty = !q.hideQty;
  const showPrice = !q.hidePrice;
  const showUnit = !q.hideUnit;
  const showCatTotal = !q.hideCatTotal;
  const totalCols = 2 + (showUnit ? 1 : 0) + (showQty ? 1 : 0) + (showPrice ? 2 : 0); // رقم + الوصف + الوحدة؟ + الكمية؟ + السعر/المجموع؟
  return q.categories.map((qc, ci) => {
    const catNum = toArabicNum(ci + 1, 2);
    const blockTotal = qc.items.reduce((s, it) => s + itemTotal(it), 0);
    return `
      <table class="print-cat-table">
        <thead>
          <tr class="print-cat-title-row"><th colspan="${totalCols}">${catNum}-٠٠ &nbsp; ${escHtml(qc.catName)}</th></tr>
          <tr class="print-cat-head-row">
            <th class="pc-num">رقم</th>
            <th class="pc-desc">الوصف</th>
            ${showUnit ? `<th class="pc-unit">الوحدة</th>` : ""}
            ${showQty ? `<th class="pc-qty">الكمية</th>` : ""}
            ${showPrice ? `<th class="pc-price">السعر</th><th class="pc-total">المجموع</th>` : ""}
          </tr>
        </thead>
        <tbody>
          ${qc.items.map((it, ii) => {
            return `
            <tr>
              <td class="pc-num">${catNum}-${toArabicNum(ii + 1, 2)}</td>
              <td class="pc-desc">${escHtml(it.name)}</td>
              ${showUnit ? `<td class="pc-unit">${escHtml(it.unit)}</td>` : ""}
              ${showQty ? `<td class="pc-qty">${plainMoney(it.qty)}</td>` : ""}
              ${showPrice ? `<td class="pc-price">${plainMoney(itemUnitPrice(it))}</td><td class="pc-total">${plainMoney(itemTotal(it))}</td>` : ""}
            </tr>`;
          }).join("") || `<tr><td class="pc-desc" colspan="${totalCols}" style="text-align:center">لا توجد بنود في هذا التصنيف</td></tr>`}
        </tbody>
        ${qc.items.length && showCatTotal ? `
        <tfoot>
          <tr class="print-cat-total-row">
            <td colspan="${totalCols - 1}">المجموع</td>
            <td>${plainMoney(blockTotal)}</td>
          </tr>
        </tfoot>` : ""}
      </table>
    `;
  }).join("");
}

function renderViewItemsTable(q) {
  const categories = q.categories;
  const tableClasses = ["data-table", "quote-final-table"];
  if (q.hideQty) tableClasses.push("print-hide-qty");
  if (q.hidePrice) tableClasses.push("print-hide-price");
  return `
    <div class="card quote-items-card no-print">
      <p class="text-muted no-print" style="font-size:11.5px;margin:-4px 0 10px">${svgIcon("bulb", 14)} اسحب صف بند أو تصنيف من مقبض السحب (${svgIcon("grip", 14)}) وأفلته في مكان آخر لإعادة الترتيب — تُعاد ترقيم البنود تلقائياً.${q.hideQty || q.hidePrice ? ` عند الطباعة لن يظهر${q.hideQty ? " عمود الكمية" : ""}${q.hideQty && q.hidePrice ? " و" : ""}${q.hidePrice ? " عمود السعر/الإجمالي" : ""} (يمكن تغيير ذلك من "تعديل العرض").` : ""}</p>
      <div class="table-wrap">
        <table class="${tableClasses.join(" ")}">
          <thead><tr><th>#</th><th>البند</th><th class="qty-col">الكمية</th><th>الوحدة</th><th class="price-col">السعر</th><th class="price-col">الإجمالي</th><th class="no-print"></th></tr></thead>
          <tbody>
            ${categories.map((qc, ci) => `
              <tr class="cat-header-row" data-vcat="${ci}">
                <td colspan="6"><span class="drag-handle no-print" title="اسحب لإعادة ترتيب التصنيف">${svgIcon("grip", 14)}</span> <strong>${ci + 1}. ${qc.catName}</strong></td>
                <td class="no-print">
                  <button class="btn sm" data-vadditem="${ci}">+ إضافة بند</button>
                  <button class="btn sm" data-vaddlump="${ci}" title="بند بسعر ثابت بدون توضيح توريد أو تركيب">+ بند مقطوعية</button>
                  <button class="btn sm danger" data-vrmcat="${ci}">حذف التصنيف</button>
                </td>
              </tr>
              ${qc.items.map((it, ii) => {
                const label = supplyInstallLabel(it);
                const key = ci + ":" + ii;
                const hasSupplyInstall = !!(it.supply || it.install);
                const supIncluded = !!(it.supply && it.supply.included);
                const insIncluded = !!(it.install && it.install.included);
                return `<tr data-vrow="${key}">
                  <td>${ci + 1}-${ii + 1}</td>
                  <td>
                    <span class="drag-handle no-print" title="اسحب لإعادة ترتيب البند">${svgIcon("grip", 14)}</span>
                    ${hasSupplyInstall ? `
                      <span class="no-print supply-install-toggle">
                        <label class="chk"><input type="checkbox" data-vsupchk="${key}" ${supIncluded ? "checked" : ""}> توريد</label>
                        <label class="chk"><input type="checkbox" data-vinschk="${key}" ${insIncluded ? "checked" : ""}> تركيب</label>
                      </span>
                      <span class="print-only-inline">${label ? label + " - " : ""}</span>
                    ` : ""}
                    ${it.name}
                  </td>
                  <td class="qty-col"><input type="number" min="0" step="0.01" value="${it.qty}" data-vqty="${key}" style="width:80px"></td>
                  <td>${it.unit}</td>
                  <td class="price-col"><input type="number" min="0" step="0.01" value="${itemUnitPrice(it).toFixed(2)}" data-vprice="${key}" style="width:100px"></td>
                  <td class="price-col" data-vtotal="${key}"><strong>${fmtMoney(itemTotal(it))}</strong></td>
                  <td class="no-print">
                    <button class="btn-icon danger" data-vrmitem="${key}" title="حذف">${ICON_DELETE}</button>
                  </td>
                </tr>`;
              }).join("") || `<tr><td colspan="7" class="text-muted" style="text-align:center;padding:14px">لا توجد بنود في هذا التصنيف</td></tr>`}
            `).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function openAddFinalItemModal(catItems, onSaved) {
  const html = `
    <div class="modal-head"><h3>إضافة بند</h3><button class="modal-close" id="mClose">×</button></div>
    ${catItems.length ? `
    <div class="field">
      <label>اختيار من القائمة المسجلة (اختياري)</label>
      <select id="afi_pick">
        <option value="">— بند جديد يدوياً —</option>
        ${catItems.map(it => `<option value="${it.id}">${it.name}</option>`).join("")}
      </select>
    </div>` : ""}
    <div class="field"><label>اسم البند</label><input id="afi_name"></div>
    <div class="grid cols-3">
      <div class="field"><label>الوحدة</label><input id="afi_unit" value="م²"></div>
      <div class="field"><label>الكمية</label><input type="number" min="0" step="0.01" id="afi_qty" value="1"></div>
      <div class="field"><label>السعر النهائي للوحدة</label><input type="number" min="0" step="0.01" id="afi_price" value="0"></div>
    </div>
    <div class="flex gap"><button class="btn primary" id="afi_save">إضافة البند</button><button class="btn" id="afi_cancel">إلغاء</button></div>
  `;
  const ov = openModalShell(html);
  ov.querySelector("#mClose").onclick = closeModal;
  ov.querySelector("#afi_cancel").onclick = closeModal;

  const pickSel = ov.querySelector("#afi_pick");
  if (pickSel) pickSel.onchange = () => {
    const item = catItems.find(x => x.id === pickSel.value);
    if (!item) return;
    ov.querySelector("#afi_name").value = item.name;
    ov.querySelector("#afi_unit").value = item.unit;
    const cost = (item.supply && item.supply.enabled ? Number(item.supply.price) || 0 : 0) + (item.install && item.install.enabled ? Number(item.install.price) || 0 : 0);
    const margin = item.profitMargin !== undefined ? Number(item.profitMargin) || 0 : 30;
    ov.querySelector("#afi_price").value = (cost * (1 + margin / 100)).toFixed(2);
  };

  ov.querySelector("#afi_save").onclick = () => {
    const name = ov.querySelector("#afi_name").value.trim();
    const unit = ov.querySelector("#afi_unit").value.trim() || "م²";
    const qty = Number(ov.querySelector("#afi_qty").value) || 0;
    const price = Number(ov.querySelector("#afi_price").value) || 0;
    if (!name) { toast("يرجى إدخال اسم البند"); return; }
    closeModal();
    const pickedItem = pickSel ? catItems.find(x => x.id === pickSel.value) : null;
    onSaved({ itemId: pickedItem ? pickedItem.id : null, name, unit, qty, priceOverride: price });
  };
}

function bindQuoteViewEvents(el, q, quotes, catalog) {
  function persist() { dbSet("quotes", quotes); }

  function syncClientField(field, value) {
    q.client[field] = value;
    persist();
    // مزامنة نفس التعديل مع سجل العميل الرئيسي في صفحة العملاء (إن كان العميل مرتبطاً بسجل فعلي)
    if (q.client.id) {
      const clients = dbGet("clients", []);
      const rec = clients.find(c => c.id === q.client.id);
      if (rec) {
        rec[field] = value;
        dbSet("clients", clients);
      }
    }
  }

  const clientFieldMap = { vc_name: "name", vc_phone: "phone", vc_email: "email", vc_tax: "taxNumber" };
  Object.keys(clientFieldMap).forEach(inputId => {
    const inp = document.getElementById(inputId);
    if (!inp) return;
    // حقل يتمدد مع النص حتى يظهر كاملاً بدون إخفاء (Enter لا يضيف سطراً)
    const fit = () => { inp.style.height = "auto"; inp.style.height = inp.scrollHeight + "px"; };
    inp.addEventListener("input", fit);
    // الحقل الفارغ يظهر على الشاشة للتعبئة فقط، ويُخفى من العرض المطبوع للعميل
    inp.addEventListener("input", () => { if (inputId !== "vc_name") inp.closest(".kv-row").classList.toggle("kv-empty", !inp.value.trim()); });
    inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } });
    requestAnimationFrame(fit);
    inp.onchange = () => {
      const field = clientFieldMap[inputId];
      if (field === "name" && !inp.value.trim()) { toast("اسم العميل مطلوب"); inp.value = q.client.name; return; }
      syncClientField(field, inp.value.trim());
      toast("تم حفظ بيانات العميل");
    };
  });

  function updateRowTotals(ci, ii) {
    const it = q.categories[ci].items[ii];
    const priceInput = el.querySelector(`[data-vprice="${ci}:${ii}"]`);
    if (priceInput && document.activeElement !== priceInput) priceInput.value = itemUnitPrice(it).toFixed(2);
    const cell = el.querySelector(`[data-vtotal="${ci}:${ii}"]`);
    if (cell) cell.innerHTML = `<strong>${fmtMoney(itemTotal(it))}</strong>`;
    const row = el.querySelector(`tr[data-vrow="${ci}:${ii}"]`);
    const labelSpan = row ? row.querySelector(".print-only-inline") : null;
    if (labelSpan) { const lbl = supplyInstallLabel(it); labelSpan.textContent = lbl ? lbl + " - " : ""; }
    const wrap = el.querySelector("#vGrandTotalWrap");
    if (wrap) wrap.innerHTML = quoteTotalsHtml(q, "vGrandTotal");
  }

  el.querySelectorAll("[data-vqty]").forEach(inp => inp.oninput = () => {
    const [ci, ii] = inp.dataset.vqty.split(":").map(Number);
    q.categories[ci].items[ii].qty = Number(inp.value) || 0;
    persist();
    updateRowTotals(ci, ii);
  });

  el.querySelectorAll("[data-vprice]").forEach(inp => inp.oninput = () => {
    const [ci, ii] = inp.dataset.vprice.split(":").map(Number);
    q.categories[ci].items[ii].priceOverride = Number(inp.value) || 0;
    persist();
    updateRowTotals(ci, ii);
  });

  el.querySelectorAll("[data-vsupchk]").forEach(chk => chk.onchange = () => {
    const [ci, ii] = chk.dataset.vsupchk.split(":").map(Number);
    const it = q.categories[ci].items[ii];
    if (!it.supply) it.supply = { included: false, price: 0 };
    it.supply.included = chk.checked;
    persist();
    updateRowTotals(ci, ii);
  });
  el.querySelectorAll("[data-vinschk]").forEach(chk => chk.onchange = () => {
    const [ci, ii] = chk.dataset.vinschk.split(":").map(Number);
    const it = q.categories[ci].items[ii];
    if (!it.install) it.install = { included: false, price: 0 };
    it.install.included = chk.checked;
    persist();
    updateRowTotals(ci, ii);
  });

  el.querySelectorAll("[data-vrmitem]").forEach(btn => btn.onclick = () => {
    const [ci, ii] = btn.dataset.vrmitem.split(":").map(Number);
    q.categories[ci].items.splice(ii, 1);
    persist();
    renderQuoteView(el);
  });

  el.querySelectorAll("[data-vadditem]").forEach(btn => btn.onclick = () => {
    const ci = Number(btn.dataset.vadditem);
    const cat = catalog.find(c => c.id === q.categories[ci].catId);
    openAddFinalItemModal(cat ? cat.items : [], (newItem) => {
      q.categories[ci].items.push(newItem);
      persist();
      toast("تم إضافة البند");
      renderQuoteView(el);
    });
  });

  el.querySelectorAll("[data-vaddlump]").forEach(btn => btn.onclick = () => {
    const ci = Number(btn.dataset.vaddlump);
    openLumpSumItemModal((item) => {
      q.categories[ci].items.push(item);
      persist();
      toast("تم إضافة بند المقطوعية");
      renderQuoteView(el);
    });
  });

  el.querySelectorAll("[data-vrmcat]").forEach(btn => btn.onclick = () => {
    if (!confirm("حذف هذا التصنيف وجميع بنوده من عرض السعر؟")) return;
    const ci = Number(btn.dataset.vrmcat);
    q.categories.splice(ci, 1);
    persist();
    renderQuoteView(el);
  });

  function moveItem(ci, ii, targetIi) {
    const arr = q.categories[ci].items;
    if (targetIi < 0 || targetIi >= arr.length || targetIi === ii) return;
    const [moved] = arr.splice(ii, 1);
    arr.splice(targetIi, 0, moved);
    persist();
    renderQuoteView(el);
  }
  function moveCategory(ci, targetCi) {
    if (targetCi < 0 || targetCi >= q.categories.length || targetCi === ci) return;
    const [moved] = q.categories.splice(ci, 1);
    q.categories.splice(targetCi, 0, moved);
    persist();
    renderQuoteView(el);
  }

  el.querySelectorAll("tr[data-vrow]").forEach(row => {
    row.draggable = true;
    row.ondragstart = (e) => {
      const [ci, ii] = row.dataset.vrow.split(":").map(Number);
      DRAG_ITEM_SRC = { ci, ii };
      DRAG_CAT_SRC = null;
      e.dataTransfer.effectAllowed = "move";
      row.classList.add("dragging");
    };
    row.ondragend = () => row.classList.remove("dragging");
    row.ondragover = (e) => { if (DRAG_ITEM_SRC) e.preventDefault(); };
    row.ondrop = (e) => {
      if (!DRAG_ITEM_SRC) return;
      e.preventDefault();
      const [ci, ii] = row.dataset.vrow.split(":").map(Number);
      if (ci !== DRAG_ITEM_SRC.ci) { toast("لا يمكن نقل بند بين تصنيفات مختلفة بالسحب"); DRAG_ITEM_SRC = null; return; }
      moveItem(ci, DRAG_ITEM_SRC.ii, ii);
      DRAG_ITEM_SRC = null;
    };
  });

  el.querySelectorAll("tr.cat-header-row").forEach(row => {
    row.draggable = true;
    row.ondragstart = (e) => {
      DRAG_CAT_SRC = Number(row.dataset.vcat);
      DRAG_ITEM_SRC = null;
      e.dataTransfer.effectAllowed = "move";
      row.classList.add("dragging");
    };
    row.ondragend = () => row.classList.remove("dragging");
    row.ondragover = (e) => { if (DRAG_CAT_SRC !== null) e.preventDefault(); };
    row.ondrop = (e) => {
      if (DRAG_CAT_SRC === null) return;
      e.preventDefault();
      const targetCi = Number(row.dataset.vcat);
      moveCategory(DRAG_CAT_SRC, targetCi);
      DRAG_CAT_SRC = null;
    };
  });

  el.querySelectorAll("[data-vaddcat]").forEach(pill => pill.onclick = () => {
    const cat = catalog.find(c => c.id === pill.dataset.vaddcat);
    q.categories.push({ catId: cat.id, catName: cat.name, items: [] });
    persist();
    renderQuoteView(el);
  });

  const addCatPill = document.getElementById("vAddCatPill");
  if (addCatPill) addCatPill.onclick = () => {
    openNewCategoryModal((name) => {
      const newCat = { id: uid("cat"), name, items: [] };
      const cats = dbGet("priceCatalog", []);
      cats.push(newCat);
      dbSet("priceCatalog", cats);
      q.categories.push({ catId: newCat.id, catName: newCat.name, items: [] });
      persist();
      renderQuoteView(el);
    });
  };
}

/* ================= تصدير عرض السعر إلى Excel (.xlsx) بمعادلات حيّة =================
   لا مكتبات خارجية: نبني حزمة OOXML ونضغطها بـ ZIP بدون ضغط (stored). الإجماليات معادلات Excel حقيقية:
   إجمالي البند = الكمية × السعر، ثم إجمالي التصنيف، ثم المجموع والخصم والضريبة — فتتغير كلها بتعديل الكمية أو السعر. */

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32Bytes(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC32_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// files: [{ name, data: string }] → Uint8Array لحزمة ZIP
function zipStored(files) {
  const enc = new TextEncoder();
  const chunks = [], central = [];
  let offset = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255];
  const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  files.forEach(file => {
    const nameB = enc.encode(file.name), dataB = enc.encode(file.data), crc = crc32Bytes(dataB);
    const local = Uint8Array.from([0x50, 0x4B, 0x03, 0x04, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(dataB.length), ...u32(dataB.length), ...u16(nameB.length), ...u16(0)]);
    chunks.push(local, nameB, dataB);
    central.push(Uint8Array.from([0x50, 0x4B, 0x01, 0x02, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(dataB.length), ...u32(dataB.length), ...u16(nameB.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), nameB);
    offset += local.length + nameB.length + dataB.length;
  });
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = Uint8Array.from([0x50, 0x4B, 0x05, 0x06, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(centralSize), ...u32(offset), ...u16(0)]);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0; all.forEach(c => { out.set(c, p); p += c.length; });
  return out;
}

function xlsxEsc(v) { return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function xlsxCol(i) { return String.fromCharCode(65 + i); } // A..F فقط

// أنماط الخلايا (فهارس cellXfs في styles.xml أدناه)
const XS = { def: 0, title: 1, head: 2, text: 3, qty: 4, money: 5, inMoney: 6, inQty: 7, cat: 8, totLabel: 9, totMoney: 10, inPct: 11, label: 12, bold: 13, headInt: 14, pctCalc: 15 };

function xlsxStylesXml() {
  const border = '<border><left style="thin"><color rgb="FF999999"/></left><right style="thin"><color rgb="FF999999"/></right><top style="thin"><color rgb="FF999999"/></top><bottom style="thin"><color rgb="FF999999"/></bottom><diagonal/></border>';
  const xf = (num, font, fill, bord, align) => `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="${bord}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${align || "right"}" vertical="center" wrapText="1" readingOrder="2"/></xf>`;
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.##"/><numFmt numFmtId="166" formatCode="General&quot;%&quot;"/></numFmts>'
    + '<fonts count="4"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="14"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts>'
    + '<fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FF1D6FE8"/><bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFE9E4DA"/><bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFF3F1EC"/><bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF7CC"/><bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFC77700"/><bgColor indexed="64"/></patternFill></fill></fills>'
    + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${border}</borders>`
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="16">'
    + xf(0, 0, 0, 0) + xf(0, 1, 0, 0, "center") + xf(0, 3, 2, 1, "center") + xf(0, 0, 0, 1) + xf(165, 0, 0, 1, "center")
    + xf(164, 0, 0, 1, "center") + xf(164, 0, 5, 1, "center") + xf(165, 0, 5, 1, "center") + xf(0, 2, 3, 1)
    + xf(0, 2, 4, 1) + xf(164, 2, 4, 1, "center") + xf(166, 0, 5, 1, "center") + xf(0, 0, 0, 0) + xf(0, 2, 0, 0)
    + xf(0, 3, 6, 1, "center") + xf(166, 0, 0, 1, "center")
    + '</cellXfs></styleSheet>';
}

// يبني ملف xlsx لعرض السعر ويعيد { bytes, fileName }
// الأعمدة A–F للعميل (البند/الوحدة/الكمية/السعر/الإجمالي)، والأعمدة G–J داخلية (التكلفة والربح) في آخر الورقة:
//  - بند مبني على تكلفة (توريد/تركيب) بلا تعديل يدوي: السعر = التكلفة × (1 + نسبة الربح) فتعديل النسبة يعيد حساب السعر
//  - غير ذلك (سعر ثابت/معدّل يدوياً): السعر مُدخَل، ونسبة الربح تُحسب من السعر والتكلفة المُدخلة
function buildQuoteXlsx(q) {
  const rows = {};          // r → [{ c, xml }]
  const merges = [];
  const cell = (r, c, s, xml) => { (rows[r] = rows[r] || []).push({ c, xml: `<c r="${xlsxCol(c)}${r}" s="${s}"${xml}` }); };
  const text = (r, c, s, v) => cell(r, c, s, ` t="inlineStr"><is><t xml:space="preserve">${xlsxEsc(v)}</t></is></c>`);
  const num = (r, c, s, v) => cell(r, c, s, `><v>${Number(v) || 0}</v></c>`);
  const fml = (r, c, s, formula, cached) => cell(r, c, s, `><f>${xlsxEsc(formula)}</f><v>${Number(cached) || 0}</v></c>`);
  const merge = (r, c1, c2) => merges.push(`${xlsxCol(c1)}${r}:${xlsxCol(c2)}${r}`);
  const fillRow = (r, c1, c2, s) => { for (let c = c1; c <= c2; c++) if (!(rows[r] || []).some(x => x.c === c)) cell(r, c, s, "/>"); };

  let r = 1;
  text(r, 0, XS.title, "عرض سعر رقم " + (q.number || "")); merge(r, 0, 5); fillRow(r, 0, 5, XS.title);
  r++;
  text(r, 0, XS.bold, "العميل: " + ((q.client && q.client.name) || "")); merge(r, 0, 2);
  text(r, 3, XS.bold, "التاريخ: " + (q.date || "")); merge(r, 3, 5);
  r++;
  text(r, 0, XS.bold, "المشروع: " + (q.projectName || "")); merge(r, 0, 2);
  text(r, 3, XS.bold, "الموقع: " + (q.location || "")); merge(r, 3, 5);
  r++;
  const specs = isSpecsQuote(q);
  if (!specs) {
    text(r, 6, XS.bold, "أعمدة داخلية (التكلفة والربح) — احذفها قبل إرسال الملف للعميل"); merge(r, 6, 9);
    r++;
    ["#", "البند", "الوحدة", "الكمية", "سعر الوحدة", "الإجمالي"].forEach((h, i) => text(r, i, XS.head, h));
    ["تكلفة الوحدة", "نسبة الربح %", "إجمالي التكلفة", "الربح"].forEach((h, i) => text(r, 6 + i, XS.headInt, h));
  }
  r++;

  const subtotalRows = [], subtotalVals = [], costSubRows = [], profitSubRows = [];
  let totalCostVal = 0, totalProfitVal = 0;
  q.categories.forEach((qc, ci) => {
    if (!qc.items.length) return;
    text(r, 0, XS.cat, (ci + 1) + " — " + (qc.name || "")); merge(r, 0, 5); fillRow(r, 0, 5, XS.cat);
    r++;
    const first = r; let catSum = 0, catCost = 0, catProfit = 0;
    qc.items.forEach((it, ii) => {
      const qty = Number(it.qty) || 0, price = itemUnitPrice(it), unitCost = itemCostUnit(it);
      const hasCost = (it.supply || it.install) && unitCost > 0;
      const overridden = it.priceOverride !== undefined && it.priceOverride !== null && it.priceOverride !== "";
      const priceFromCost = hasCost && !overridden;
      text(r, 0, XS.text, (ci + 1) + "-" + (ii + 1));
      text(r, 1, XS.text, it.name || "");
      text(r, 2, XS.text, it.unit || "");
      num(r, 3, XS.inQty, qty);
      if (priceFromCost) fml(r, 4, XS.money, `G${r}*(1+H${r}/100)`, price);
      else num(r, 4, XS.inMoney, Number(price.toFixed(4)));
      fml(r, 5, XS.money, `D${r}*E${r}`, qty * price);
      if (hasCost) num(r, 6, XS.inMoney, unitCost); else cell(r, 6, XS.inMoney, "/>");
      if (priceFromCost) num(r, 7, XS.inPct, itemMargin(it));
      else fml(r, 7, XS.pctCalc, `IF(G${r}>0,(E${r}-G${r})/G${r}*100,0)`, hasCost ? (price - unitCost) / unitCost * 100 : 0);
      fml(r, 8, XS.money, `D${r}*G${r}`, hasCost ? qty * unitCost : 0);
      const profit = hasCost ? qty * (price - unitCost) : 0;
      fml(r, 9, XS.money, `IF(G${r}>0,F${r}-I${r},0)`, profit);
      catSum += qty * price; catCost += hasCost ? qty * unitCost : 0; catProfit += profit;
      r++;
    });
    text(r, 0, XS.totLabel, "إجمالي " + (qc.name || "")); merge(r, 0, 4); fillRow(r, 0, 4, XS.totLabel);
    fml(r, 5, XS.totMoney, `SUM(F${first}:F${r - 1})`, catSum);
    cell(r, 6, XS.totLabel, "/>"); cell(r, 7, XS.totLabel, "/>");
    fml(r, 8, XS.totMoney, `SUM(I${first}:I${r - 1})`, catCost);
    fml(r, 9, XS.totMoney, `SUM(J${first}:J${r - 1})`, catProfit);
    subtotalRows.push(r); subtotalVals.push(catSum);
    costSubRows.push(r); profitSubRows.push(r);
    totalCostVal += catCost; totalProfitVal += catProfit;
    r++;
  });

  if (specs) {
    quoteSpecGroups(q).forEach((g, gi) => {
      text(r, 0, XS.cat, (gi + 1) + " — " + (g.title || "المواصفات العامة")); merge(r, 0, 5); fillRow(r, 0, 5, XS.cat);
      r++;
      specLines(g.text).forEach((line, i) => {
        if (g.plain) { text(r, 0, XS.text, line); merge(r, 0, 5); fillRow(r, 0, 5, XS.text); r++; return; }
        text(r, 0, XS.text, (gi + 1) + "-" + (i + 1));
        text(r, 1, XS.text, line); merge(r, 1, 5); fillRow(r, 1, 5, XS.text);
        r++;
      });
    });
    r++;
    const amount = Number(q.lumpAmount) || 0;
    text(r, 0, XS.label, "قيمة الأعمال المقطوعية"); merge(r, 0, 4);
    num(r, 5, XS.inMoney, amount);
    subtotalRows.push(r); subtotalVals.push(amount);
    r++;
  }

  r++;
  const sum = subtotalVals.reduce((a, b) => a + b, 0);
  const a = quoteAmounts(q);
  const sumRow = r;
  text(r, 0, XS.totLabel, specs ? "الإجمالي (مقطوعية)" : "مجموع البنود"); merge(r, 0, 4); fillRow(r, 0, 4, XS.totLabel);
  fml(r, 5, XS.totMoney, subtotalRows.length ? subtotalRows.map(x => `F${x}`).join("+") : "0", sum);
  r++;
  let baseRow = sumRow, discRow = 0, includedVatRow = 0;
  if (a.discount > 0) {
    discRow = r;
    if (a.discountType === "percent") {
      text(r, 0, XS.label, "الخصم (نسبة %)"); merge(r, 0, 3);
      num(r, 4, XS.inPct, a.discountPct);
      fml(r, 5, XS.money, `F${sumRow}*E${r}/100`, a.discount);
    } else {
      text(r, 0, XS.label, "الخصم (مبلغ مقطوع)"); merge(r, 0, 4);
      num(r, 5, XS.inMoney, a.discount);
    }
    r++;
    text(r, 0, XS.totLabel, "الإجمالي بعد الخصم"); merge(r, 0, 4); fillRow(r, 0, 4, XS.totLabel);
    fml(r, 5, XS.totMoney, `F${sumRow}-F${discRow}`, a.afterDiscount);
    baseRow = r; r++;
  }
  const rate = Math.round(VAT_RATE * 100);
  if (a.mode === "excluded") {
    text(r, 0, XS.label, "ضريبة القيمة المضافة (نسبة %)"); merge(r, 0, 3);
    num(r, 4, XS.inPct, rate);
    fml(r, 5, XS.money, `F${baseRow}*E${r}/100`, a.vat);
    const vatRow = r; r++;
    text(r, 0, XS.totLabel, "الإجمالي بعد الضريبة"); merge(r, 0, 4); fillRow(r, 0, 4, XS.totLabel);
    fml(r, 5, XS.totMoney, `F${baseRow}+F${vatRow}`, a.grand);
  } else if (a.mode === "included") {
    const vatRow = r + 1;
    includedVatRow = vatRow;
    text(r, 0, XS.label, "الإجمالي قبل الضريبة (الأسعار شاملة الضريبة)"); merge(r, 0, 4);
    fml(r, 5, XS.money, `F${baseRow}-F${vatRow}`, a.base);
    r++;
    text(r, 0, XS.label, "ضريبة القيمة المضافة (نسبة %)"); merge(r, 0, 3);
    num(r, 4, XS.inPct, rate);
    fml(r, 5, XS.money, `F${baseRow}-F${baseRow}/(1+E${r}/100)`, a.vat);
    r++;
    text(r, 0, XS.totLabel, "الإجمالي بعد الضريبة"); merge(r, 0, 4); fillRow(r, 0, 4, XS.totLabel);
    fml(r, 5, XS.totMoney, `F${baseRow}`, a.grand);
  } else if (a.discount > 0) {
    text(r, 0, XS.totLabel, "الإجمالي الكلي"); merge(r, 0, 4); fillRow(r, 0, 4, XS.totLabel);
    fml(r, 5, XS.totMoney, `F${baseRow}`, a.grand);
  }

  // ملخص داخلي في آخر الورقة: التكلفة والربح (الربح بدون ضريبة، والخصم يُنقص منه)
  if (!specs) {
  r += 2;
  text(r, 0, XS.headInt, "ملخص التكلفة والربح (داخلي — بدون ضريبة)"); merge(r, 0, 5); fillRow(r, 0, 5, XS.headInt);
  r++;
  const costRow = r;
  text(r, 0, XS.totLabel, "إجمالي التكلفة"); merge(r, 0, 4); fillRow(r, 0, 4, XS.totLabel);
  fml(r, 5, XS.totMoney, costSubRows.length ? costSubRows.map(x => `I${x}`).join("+") : "0", totalCostVal);
  r++;
  const grossProfitRow = r;
  text(r, 0, XS.label, "إجمالي الربح قبل الخصم"); merge(r, 0, 4);
  fml(r, 5, XS.money, profitSubRows.length ? profitSubRows.map(x => `J${x}`).join("+") : "0", totalProfitVal);
  r++;
  const factor = a.mode === "included" ? 1 / (1 + VAT_RATE) : 1;
  let netProfitRow = grossProfitRow, netProfitVal = totalProfitVal;
  if (discRow) {
    text(r, 0, XS.label, "الخصم (بدون ضريبة)"); merge(r, 0, 4);
    fml(r, 5, XS.money, includedVatRow ? `F${discRow}/(1+E${includedVatRow}/100)` : `F${discRow}`, a.discount * factor);
    const discExRow = r; r++;
    text(r, 0, XS.totLabel, "صافي الربح بعد الخصم"); merge(r, 0, 4); fillRow(r, 0, 4, XS.totLabel);
    netProfitVal = totalProfitVal - a.discount * factor;
    fml(r, 5, XS.totMoney, `F${grossProfitRow}-F${discExRow}`, netProfitVal);
    netProfitRow = r; r++;
  }
  text(r, 0, XS.label, "نسبة الربح على التكلفة"); merge(r, 0, 3);
  fml(r, 4, XS.pctCalc, `IF(F${costRow}>0,F${netProfitRow}/F${costRow}*100,0)`, totalCostVal > 0 ? netProfitVal / totalCostVal * 100 : 0);
  r += 2;
  text(r, 0, XS.label, "الخلايا الصفراء قابلة للتعديل (الكمية والسعر والتكلفة ونسب الربح والخصم والضريبة) وتتحدث الإجماليات والأرباح تلقائياً. للبنود المبنية على تكلفة: السعر = التكلفة × (1 + نسبة الربح)؛ ولبنود السعر الثابت أدخل التكلفة ليُحسب الربح."); merge(r, 0, 9);
  }

  const lastRow = r;
  const sheetData = Object.keys(rows).map(Number).sort((x, y) => x - y)
    .map(rn => `<row r="${rn}">${rows[rn].sort((x, y) => x.c - y.c).map(x => x.xml).join("")}</row>`).join("");
  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<dimension ref="A1:J${lastRow}"/><sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews>`
    + '<cols><col min="1" max="1" width="8" customWidth="1"/><col min="2" max="2" width="48" customWidth="1"/><col min="3" max="3" width="14" customWidth="1"/><col min="4" max="4" width="12" customWidth="1"/><col min="5" max="5" width="16" customWidth="1"/><col min="6" max="6" width="18" customWidth="1"/><col min="7" max="10" width="16" customWidth="1"/></cols>'
    + `<sheetData>${sheetData}</sheetData><mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>`
    + '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>';
  const files = [
    { name: "[Content_Types].xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: "xl/workbook.xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView rightToLeft="1"/></bookViews><sheets><sheet name="عرض السعر" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>' },
    { name: "xl/_rels/workbook.xml.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: "xl/styles.xml", data: xlsxStylesXml() },
    { name: "xl/worksheets/sheet1.xml", data: sheet },
  ];
  const fileName = ((q.projectName || q.number || "عرض سعر") + "").replace(/[\\/:*?"<>|]+/g, " ").trim() + ".xlsx";
  return { bytes: zipStored(files), fileName };
}

function exportQuoteXlsx(q) {
  const { bytes, fileName } = buildQuoteXlsx(q);
  const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = fileName;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast("تم تصدير عرض السعر إلى Excel");
}

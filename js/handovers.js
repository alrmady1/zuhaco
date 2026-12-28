/* =====================================================================
   أوراق الاستلام (للاستشاري) — داخل صفحة المشروع
   ورقة ببنود محددة تُقدَّم للاستشاري، يُرفق معها مخطط أو أكثر،
   وتُطبع نسختين (للاستشاري وللمقاول) ليوقّعها الاستشاري عند إتمام المهام
   مع ملاحظاته إن وجدت.
   البيانات: dbGet("handovers") ← [{
     id, projectId, number, date, subject, area, consultantName, consultantOffice,
     items: [{ text, status: "pending"|"done"|"notdone", note }],
     notes, plans: [{name, type, url}], signedCopy: {name, type, url} | null,
     status: "draft"|"submitted"|"accepted"|"rejected", submittedDate, signedDate, createdAt
   }]
   ===================================================================== */

let HANDOVER_EDIT_ID = null;

const HANDOVER_STATUSES = [
  { key: "draft", label: "مسودة", badge: "gray" },
  { key: "submitted", label: "مُقدَّمة للاستشاري", badge: "orange" },
  { key: "accepted", label: "تم الاستلام", badge: "green" },
  { key: "rejected", label: "مرفوضة / ملاحظات", badge: "red" },
];
const HANDOVER_ITEM_STATUSES = [
  { key: "pending", label: "بانتظار الاستلام" },
  { key: "done", label: "تم" },
  { key: "notdone", label: "لم يتم" },
];

function getHandovers() { return dbGet("handovers", []); }
function projectHandovers(projectId) {
  return getHandovers().filter(h => h.projectId === projectId).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}
function handoverStatusInfo(key) { return HANDOVER_STATUSES.find(s => s.key === key) || HANDOVER_STATUSES[0]; }
function nextHandoverNumber(projectId) {
  const nums = getHandovers().filter(h => h.projectId === projectId).map(h => parseInt(String(h.number || "").replace(/\D/g, ""), 10) || 0);
  return "HO-" + String(Math.max(0, ...nums) + 1).padStart(3, "0");
}
function handoverItemLines(h) { return (h.items || []).filter(it => String(it.text || "").trim()); }

/* ---------- بطاقة أوراق الاستلام داخل صفحة المشروع ---------- */
function projectHandoversCardHtml(p) {
  const list = projectHandovers(p.id);
  return `
    <div class="card">
      <div class="flex between" style="align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px">
        <h3 class="mt-0">${svgIcon("clipboard", 20)} أوراق الاستلام (للاستشاري)</h3>
        <button class="btn sm primary" id="newHandoverBtn">+ ورقة استلام جديدة</button>
      </div>
      ${list.length ? `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>الرقم</th><th>الموضوع</th><th>التاريخ</th><th>الاستشاري</th><th>البنود</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            ${list.map(h => {
              const st = handoverStatusInfo(h.status);
              const items = handoverItemLines(h);
              const done = items.filter(it => it.status === "done").length;
              return `<tr>
                <td><strong>${escHtml(h.number || "")}</strong></td>
                <td>${escHtml(h.subject || "-")}</td>
                <td>${fmtDate(h.date)}</td>
                <td>${escHtml(h.consultantName || "-")}</td>
                <td>${done}/${items.length}</td>
                <td><span class="badge ${st.badge}">${st.label}</span>${h.signedCopy ? ` <span class="badge blue" title="النسخة الموقّعة مرفقة">${svgIcon("paperclip", 12)} موقّعة</span>` : ""}</td>
                <td style="white-space:nowrap">
                  <button class="btn-icon" data-openho="${h.id}" title="فتح / تعديل">${ICON_EDIT}</button>
                  <button class="btn-icon" data-printho="${h.id}" title="طباعة نسختين">${svgIcon("printer")}</button>
                </td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>` : `<p class="text-muted" style="font-size:13px">لا توجد أوراق استلام لهذا المشروع — أنشئ ورقة ببنود الأعمال المطلوب استلامها من الاستشاري، وأرفق المخطط، ثم اطبعها نسختين للتوقيع.</p>`}
    </div>`;
}

function bindProjectHandoversCard(el, p) {
  const btn = el.querySelector("#newHandoverBtn");
  if (btn) btn.onclick = () => {
    const list = getHandovers();
    const last = projectHandovers(p.id)[0];
    const h = {
      id: uid("ho"), projectId: p.id, number: nextHandoverNumber(p.id), date: todayISO(),
      subject: "", area: "",
      consultantName: last ? last.consultantName || "" : "", consultantOffice: last ? last.consultantOffice || "" : "",
      items: [{ text: "", status: "pending", note: "" }], notes: "", plans: [], signedCopy: null,
      status: "draft", createdAt: new Date().toISOString(),
    };
    list.push(h);
    dbSet("handovers", list);
    HANDOVER_EDIT_ID = h.id;
    PROJECTS_VIEW = "handover";
    router();
  };
  el.querySelectorAll("[data-openho]").forEach(b => b.onclick = () => { HANDOVER_EDIT_ID = b.dataset.openho; PROJECTS_VIEW = "handover"; router(); });
  el.querySelectorAll("[data-printho]").forEach(b => b.onclick = () => {
    const h = getHandovers().find(x => x.id === b.dataset.printho);
    if (h) printHandover(h);
  });
}

/* ---------- صفحة ورقة الاستلام (إنشاء / تعديل) ---------- */
function renderHandoverEditor(el) {
  const list = getHandovers();
  const h = list.find(x => x.id === HANDOVER_EDIT_ID);
  const p = h ? dbGet("projects", []).find(x => x.id === h.projectId) : null;
  if (!h || !p) { PROJECTS_VIEW = p ? "detail" : "list"; router(); return; }
  const persist = () => dbSet("handovers", list);
  h.items = h.items || [];
  h.plans = h.plans || [];

  const fileChip = (f, attr) => `<span class="file-chip">${svgIcon("paperclip", 14)} <a href="${f.url}" target="_blank" rel="noopener">${escHtml(f.name || "ملف")}</a> <span ${attr} style="cursor:pointer;color:var(--danger);margin-inline-start:6px" title="حذف">${svgIcon("close", 12)}</span></span>`;

  el.innerHTML = `
    <div class="breadcrumb"><a id="hoBcProjects">المشاريع</a>${svgIcon("chevron-left")}<a id="hoBcProject">${escHtml(p.name)}</a>${svgIcon("chevron-left")}<span>ورقة استلام ${escHtml(h.number || "")}</span></div>
    <div class="section-title-row">
      <div><h2>ورقة استلام ${escHtml(h.number || "")} — ${escHtml(p.name)}</h2><p>تُقدَّم للاستشاري ببنود محددة، وتُطبع نسختين ليوقّعها عند إتمام المهام. الحفظ تلقائي.</p></div>
      <div class="flex gap" style="flex-wrap:wrap">
        <button class="btn" id="hoBack">رجوع للمشروع</button>
        <button class="btn danger" id="hoDelete">${ICON_DELETE} حذف</button>
        <button class="btn primary" id="hoPrint">${svgIcon("printer")} طباعة نسختين</button>
      </div>
    </div>

    <div class="card">
      <h3>بيانات الاستلام</h3>
      <div class="grid cols-2">
        <div class="field"><label>موضوع الاستلام</label><input id="ho_subject" value="${escHtml(h.subject || "")}" placeholder="مثال: استلام حديد سقف الدور الأول"></div>
        <div class="field"><label>الموقع داخل المشروع / المرحلة</label><input id="ho_area" value="${escHtml(h.area || "")}" placeholder="مثال: الدور الأول — الجهة الشمالية"></div>
        <div class="field"><label>اسم الاستشاري / المهندس المشرف</label><input id="ho_cname" value="${escHtml(h.consultantName || "")}"></div>
        <div class="field"><label>المكتب الاستشاري</label><input id="ho_coffice" value="${escHtml(h.consultantOffice || "")}"></div>
        <div class="field"><label>تاريخ الطلب</label><input type="date" id="ho_date" value="${h.date || ""}"></div>
        <div class="field"><label>رقم الورقة</label><input id="ho_number" value="${escHtml(h.number || "")}"></div>
      </div>
    </div>

    <div class="card">
      <div class="flex between" style="align-items:center;margin-bottom:8px">
        <h3 class="mt-0">بنود الاستلام</h3>
        <button class="btn sm" id="ho_addItem">+ إضافة بند</button>
      </div>
      <div class="hint" style="margin-bottom:10px">اكتب كل مهمة مطلوب استلامها في بند مستقل. حالة البند وملاحظة الاستشاري تُعبَّأ بعد الاستلام — وإن تُركت فارغة تُطبع خانات فارغة يعبّئها الاستشاري بخط اليد.</div>
      <div class="ho-items">
        ${h.items.map((it, i) => `
          <div class="ho-item">
            <div class="ho-item-num">${i + 1}</div>
            <div class="ho-item-body">
              <textarea data-hotext="${i}" rows="2" placeholder="وصف البند / المهمة">${escHtml(it.text || "")}</textarea>
              <div class="flex gap" style="flex-wrap:wrap;align-items:center">
                <select data-hostatus="${i}" style="width:auto">
                  ${HANDOVER_ITEM_STATUSES.map(s => `<option value="${s.key}" ${(it.status || "pending") === s.key ? "selected" : ""}>${s.label}</option>`).join("")}
                </select>
                <input data-honote="${i}" value="${escHtml(it.note || "")}" placeholder="ملاحظة الاستشاري على هذا البند (إن وجدت)" style="flex:1;min-width:180px">
              </div>
            </div>
            <div class="ho-item-actions">
              <button class="btn sm" data-houp="${i}" ${i === 0 ? "disabled" : ""} title="للأعلى">↑</button>
              <button class="btn sm" data-hodown="${i}" ${i === h.items.length - 1 ? "disabled" : ""} title="للأسفل">↓</button>
              <button class="btn-icon danger" data-hodel="${i}" title="حذف البند">${ICON_DELETE}</button>
            </div>
          </div>`).join("")}
      </div>
    </div>

    <div class="grid cols-2">
      <div class="card">
        <h3>المخططات المرفقة</h3>
        <div class="hint" style="margin-bottom:8px">صورة المخطط (JPG/PNG) تُطبع كصفحة مرفقة مع كل نسخة. ملفات PDF تُذكر في الورقة وتُفتح من هنا.</div>
        <input type="file" id="ho_plans" multiple accept="image/*,.pdf,application/pdf">
        <div class="flex wrap" style="margin-top:8px;gap:6px">${h.plans.map((f, i) => fileChip(f, `data-rmhoplan="${i}"`)).join("")}</div>
      </div>
      <div class="card">
        <h3>حالة الورقة والتوقيع</h3>
        <div class="grid cols-2">
          <div class="field"><label>الحالة</label>
            <select id="ho_status">${HANDOVER_STATUSES.map(s => `<option value="${s.key}" ${h.status === s.key ? "selected" : ""}>${s.label}</option>`).join("")}</select>
          </div>
          <div class="field"><label>تاريخ التوقيع / الاستلام</label><input type="date" id="ho_signed" value="${h.signedDate || ""}"></div>
        </div>
        <label style="font-size:12.5px;font-weight:700;display:block;margin-bottom:6px">رفع النسخة الموقّعة من الاستشاري (صورة أو PDF)</label>
        <input type="file" id="ho_signedFile" accept="image/*,.pdf,application/pdf">
        <div style="margin-top:8px">${h.signedCopy ? fileChip(h.signedCopy, "data-rmhosigned") : ""}</div>
      </div>
    </div>

    <div class="card">
      <h3>ملاحظات عامة</h3>
      <textarea id="ho_notes" placeholder="ملاحظات الاستشاري أو المقاول على الاستلام — إن تُركت فارغة تُطبع أسطر فارغة للكتابة بخط اليد">${escHtml(h.notes || "")}</textarea>
    </div>
  `;

  const rerender = () => renderHandoverEditor(el);
  const backToProject = () => { PROJECT_VIEW_ID = p.id; PROJECTS_VIEW = "detail"; router(); };
  el.querySelector("#hoBcProjects").onclick = () => { PROJECTS_VIEW = "list"; router(); };
  el.querySelector("#hoBcProject").onclick = backToProject;
  el.querySelector("#hoBack").onclick = backToProject;
  el.querySelector("#hoPrint").onclick = () => {
    if (!handoverItemLines(h).length) { toast("أضف بنداً واحداً على الأقل قبل الطباعة"); return; }
    if (h.status === "draft") { h.status = "submitted"; h.submittedDate = h.submittedDate || todayISO(); persist(); rerender(); }
    printHandover(h);
  };
  el.querySelector("#hoDelete").onclick = () => {
    if (!confirm(`حذف ورقة الاستلام ${h.number}؟`)) return;
    dbSet("handovers", getHandovers().filter(x => x.id !== h.id));
    logActivity(`تم حذف ورقة الاستلام ${h.number} من مشروع "${p.name}"`);
    toast("تم حذف ورقة الاستلام");
    backToProject();
  };

  const bindText = (id, field) => { const i = el.querySelector(id); if (i) i.onchange = () => { h[field] = i.value.trim(); persist(); }; };
  bindText("#ho_subject", "subject");
  bindText("#ho_area", "area");
  bindText("#ho_cname", "consultantName");
  bindText("#ho_coffice", "consultantOffice");
  bindText("#ho_number", "number");
  bindText("#ho_notes", "notes");
  el.querySelector("#ho_date").onchange = (e) => { h.date = e.target.value; persist(); };
  el.querySelector("#ho_signed").onchange = (e) => { h.signedDate = e.target.value; persist(); };
  el.querySelector("#ho_status").onchange = (e) => {
    h.status = e.target.value;
    if (h.status === "accepted" && !h.signedDate) h.signedDate = todayISO();
    if (h.status === "submitted" && !h.submittedDate) h.submittedDate = todayISO();
    persist();
    logActivity(`ورقة الاستلام ${h.number} لمشروع "${p.name}": ${handoverStatusInfo(h.status).label}`);
    rerender();
  };

  // البنود
  el.querySelector("#ho_addItem").onclick = () => {
    h.items.push({ text: "", status: "pending", note: "" });
    persist(); rerender();
    const areas = el.querySelectorAll("[data-hotext]");
    if (areas.length) areas[areas.length - 1].focus();
  };
  el.querySelectorAll("[data-hotext]").forEach(t => t.onchange = () => { h.items[t.dataset.hotext].text = t.value.trim(); persist(); });
  el.querySelectorAll("[data-honote]").forEach(t => t.onchange = () => { h.items[t.dataset.honote].note = t.value.trim(); persist(); });
  el.querySelectorAll("[data-hostatus]").forEach(s => s.onchange = () => { h.items[s.dataset.hostatus].status = s.value; persist(); });
  const move = (from, to) => { const [it] = h.items.splice(from, 1); h.items.splice(to, 0, it); persist(); rerender(); };
  el.querySelectorAll("[data-houp]").forEach(b => b.onclick = () => move(Number(b.dataset.houp), Number(b.dataset.houp) - 1));
  el.querySelectorAll("[data-hodown]").forEach(b => b.onclick = () => move(Number(b.dataset.hodown), Number(b.dataset.hodown) + 1));
  el.querySelectorAll("[data-hodel]").forEach(b => b.onclick = () => {
    const i = Number(b.dataset.hodel);
    if (String(h.items[i].text || "").trim() && !confirm("حذف هذا البند؟")) return;
    h.items.splice(i, 1);
    persist(); rerender();
  });

  // المرفقات
  el.querySelector("#ho_plans").onchange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    toast("جارٍ رفع المخطط...");
    for (const f of files) {
      const url = await fileToAttachmentURL(f);
      if (url) h.plans.push({ name: f.name, type: f.type, url });
    }
    persist(); rerender();
    toast("تم إرفاق المخطط");
  };
  el.querySelectorAll("[data-rmhoplan]").forEach(x => x.onclick = () => {
    if (!confirm("إزالة هذا المخطط من الورقة؟")) return;
    h.plans.splice(Number(x.dataset.rmhoplan), 1); persist(); rerender();
  });
  el.querySelector("#ho_signedFile").onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    toast("جارٍ رفع النسخة الموقّعة...");
    const url = await fileToAttachmentURL(f);
    if (!url) return;
    h.signedCopy = { name: f.name, type: f.type, url };
    if (h.status !== "rejected") h.status = "accepted";
    if (!h.signedDate) h.signedDate = todayISO();
    persist();
    logActivity(`تم رفع النسخة الموقّعة لورقة الاستلام ${h.number} لمشروع "${p.name}"`);
    toast("تم حفظ النسخة الموقّعة");
    rerender();
  };
  const rmSigned = el.querySelector("[data-rmhosigned]");
  if (rmSigned) rmSigned.onclick = () => { if (!confirm("إزالة النسخة الموقّعة؟")) return; h.signedCopy = null; persist(); rerender(); };
}

/* ---------- شكل ورقة الاستلام المطبوعة ---------- */
function handoverSheetHtml(h, p, client, copyLabel, planImages) {
  const items = handoverItemLines(h);
  const box = (on) => `<span class="ho-box">${on ? "✓" : ""}</span>`;
  const blankLines = (n) => Array.from({ length: n }, () => `<div class="ho-line"></div>`).join("");
  const pdfPlans = (h.plans || []).filter(f => !String(f.type || "").startsWith("image/"));
  const row = (k, v) => v ? `<tr><th>${k}</th><td>${v}</td></tr>` : "";
  return `
    <div class="ho-sheet">
      ${companyHeaderHtml()}
      <div class="ho-title-row">
        <h2>طلب استلام أعمال</h2>
        <div class="ho-copy">${copyLabel}</div>
      </div>
      <table class="ho-info">
        <tr><th>رقم الطلب</th><td>${escHtml(h.number || "")}</td><th>التاريخ</th><td>${fmtDate(h.date)}</td></tr>
        <tr><th>المشروع</th><td>${escHtml(p.name || "")}</td><th>المالك</th><td>${escHtml(client ? client.name : (p.client || "-"))}</td></tr>
        ${(h.consultantName || h.consultantOffice) ? `<tr><th>الاستشاري</th><td>${escHtml(h.consultantName || "-")}</td><th>المكتب</th><td>${escHtml(h.consultantOffice || "-")}</td></tr>` : ""}
      </table>
      ${(h.subject || h.area) ? `<table class="ho-info" style="margin-top:-1px">${row("موضوع الاستلام", escHtml(h.subject || ""))}${row("الموقع / المرحلة", escHtml(h.area || ""))}</table>` : ""}

      <p class="ho-intro">نأمل التكرم باستلام الأعمال الموضحة أدناه${(h.plans || []).length ? " حسب المخطط المرفق" : ""}، وإفادتنا بملاحظاتكم إن وجدت.</p>

      <table class="ho-items-table">
        <thead><tr><th style="width:34px">#</th><th>البند / المهمة</th><th style="width:44px">تم</th><th style="width:52px">لم يتم</th><th style="width:34%">ملاحظات الاستشاري</th></tr></thead>
        <tbody>
          ${items.map((it, i) => `<tr>
            <td class="c">${i + 1}</td>
            <td>${escHtml(it.text).replace(/\n/g, "<br>")}</td>
            <td class="c">${box(it.status === "done")}</td>
            <td class="c">${box(it.status === "notdone")}</td>
            <td>${escHtml(it.note || "")}</td>
          </tr>`).join("")}
        </tbody>
      </table>

      ${(h.plans || []).length ? `<div class="ho-attach">المرفقات: ${(h.plans || []).map(f => escHtml(f.name || "مخطط")).join("، ")}${pdfPlans.length ? "" : " (مرفقة بالصفحة التالية)"}</div>` : ""}

      <div class="ho-notes">
        <div class="ho-notes-title">ملاحظات عامة:</div>
        ${h.notes ? `<div class="ho-notes-text">${escHtml(h.notes).replace(/\n/g, "<br>")}</div>${blankLines(1)}` : blankLines(3)}
      </div>

      <div class="ho-result">
        نتيجة الاستلام: ${box(h.status === "accepted")} مقبول &nbsp;&nbsp; ${box(false)} مقبول مع الملاحظات &nbsp;&nbsp; ${box(h.status === "rejected")} غير مقبول — يعاد الطلب بعد التصحيح
      </div>

      <div class="ho-signs">
        <div class="ho-sign">
          <div class="ho-sign-title">المقاول</div>
          <div>الاسم: ${escHtml((getCompanyProfile().name) || "")}</div>
          <div>التوقيع: ....................................</div>
          <div>التاريخ: ${fmtDate(h.submittedDate || h.date)}</div>
        </div>
        <div class="ho-sign">
          <div class="ho-sign-title">الاستشاري / المهندس المشرف</div>
          <div>الاسم: ${h.consultantName ? escHtml(h.consultantName) : "...................................."}</div>
          <div>التوقيع: ....................................</div>
          <div>التاريخ: ${h.signedDate ? fmtDate(h.signedDate) : "......../......../........"}</div>
          <div class="ho-stamp">الختم</div>
        </div>
      </div>
    </div>
    ${planImages.map(img => `
      <div class="ho-plan-page">
        <div class="ho-plan-head"><strong>مرفق طلب الاستلام ${escHtml(h.number || "")}</strong> — ${escHtml(img.name || "مخطط")} <span class="ho-copy">${copyLabel}</span></div>
        <img src="${img.src}" alt="">
      </div>`).join("")}
  `;
}

async function printHandover(h) {
  const p = dbGet("projects", []).find(x => x.id === h.projectId) || {};
  const client = p.clientId ? dbGet("clients", []).find(c => c.id === p.clientId) : null;
  const imgs = (h.plans || []).filter(f => String(f.type || "").startsWith("image/"));
  let planImages = [];
  if (imgs.length) {
    toast("جارٍ تجهيز المخططات للطباعة...");
    planImages = (await Promise.all(imgs.map(async f => {
      try { const src = isAttRef(f.url) ? await attLoad(f.url) : f.url; return src ? { name: f.name, src } : null; } catch (e) { return null; }
    }))).filter(Boolean);
  }
  const html = `<div class="ho-print">
    ${handoverSheetHtml(h, p, client, "النسخة الأولى — للاستشاري", planImages)}
    <div class="ho-page-break"></div>
    ${handoverSheetHtml(h, p, client, "النسخة الثانية — للمقاول", planImages)}
  </div>`;
  // فك الصور مسبقاً حتى تظهر المخططات في نافذة الطباعة
  await Promise.all(planImages.map(im => new Promise(r => { const i = new Image(); i.onload = i.onerror = r; i.src = im.src; })));
  printIsolated(html, `طلب استلام ${h.number || ""} - ${p.name || ""}`);
}

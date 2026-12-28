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
  const p = dbGet("projects", []).find(x => x.id === projectId) || {};
  const nums = getHandovers().filter(h => h.projectId === projectId).map(h => { const m = String(h.number || "").match(/(\d+)\s*$/); return m ? parseInt(m[1], 10) : 0; });
  const seq = String(Math.max(0, ...nums) + 1).padStart(4, "0");
  return (p.code ? String(p.code).trim() + "-" : "") + "IR-" + seq;
}
// رموز نتيجة الاستلام حسب نموذج I.R.
const HANDOVER_RESULT_CODES = [
  { key: "A", label: "معتمد" },
  { key: "B", label: "معتمد مع وجود ملاحظات — يمكن للعمل أن يستمر" },
  { key: "C", label: "معتمد مع ملاحظات — بعد التقديم مرة أخرى" },
  { key: "D", label: "مرفوض" },
];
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
        <div class="field"><label>كود الطلب</label><input id="ho_number" value="${escHtml(h.number || "")}" placeholder="XXX-213-IR-0001"></div>
        <div class="field"><label>كود المشروع (يُحفظ للمشروع)</label><input id="ho_pcode" value="${escHtml(p.code || "")}" placeholder="مثال: ZH-213"></div>
        <div class="field"><label>مدير المشروع (المقاول)</label><input id="ho_cmanager" value="${escHtml(h.contractorManager || "")}"></div>
      </div>
    </div>

    <div class="card">
      <h3>الشعارات في رأس النموذج</h3>
      <div class="hint" style="margin-bottom:8px">شعار المقاول يؤخذ من إعدادات الشركة. شعارا المالك والاستشاري يُحفظان للمشروع ويظهران في كل أوراق الاستلام.</div>
      <div class="grid cols-2">
        <div class="field"><label>شعار المالك</label><input type="file" id="ho_ownerLogo" accept="image/*">
          <div style="margin-top:6px">${p.ownerLogo ? fileChip(p.ownerLogo, "data-rmlogo=\"ownerLogo\"") : ""}</div></div>
        <div class="field"><label>شعار الاستشاري</label><input type="file" id="ho_consLogo" accept="image/*">
          <div style="margin-top:6px">${p.consultantLogo ? fileChip(p.consultantLogo, "data-rmlogo=\"consultantLogo\"") : ""}</div></div>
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
        <label class="chk" style="margin-bottom:8px"><input type="checkbox" id="ho_showCodes" ${h.showCodes !== false ? "checked" : ""}> إظهار رموز الاعتماد (A / B / C / D) في الطباعة</label>
        <div class="field" ${h.showCodes === false ? 'style="display:none"' : ""}><label>نتيجة الاستلام (رمز الاعتماد)</label>
          <select id="ho_result"><option value="">— تُترك للاستشاري ليحددها بخط اليد —</option>${HANDOVER_RESULT_CODES.map(r => `<option value="${r.key}" ${h.resultCode === r.key ? "selected" : ""}>${r.key} — ${r.label}</option>`).join("")}</select>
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
  bindText("#ho_cmanager", "contractorManager");
  el.querySelector("#ho_pcode").onchange = (e) => {
    const projects = dbGet("projects", []);
    const pp = projects.find(x => x.id === p.id);
    if (!pp) return;
    const old = String(pp.code || "").trim();
    pp.code = e.target.value.trim();
    p.code = pp.code;
    dbSet("projects", projects);
    // تحديث كود الطلب إن كان بالصيغة التلقائية
    const m = String(h.number || "").match(/IR-(\d+)\s*$/);
    if (m && (!old || String(h.number).indexOf(old + "-") === 0 || String(h.number).indexOf("IR-") === 0)) {
      h.number = (pp.code ? pp.code + "-" : "") + "IR-" + m[1];
      persist(); rerender();
    }
  };
  el.querySelector("#ho_showCodes").onchange = (e) => {
    if (e.target.checked) delete h.showCodes; else h.showCodes = false;
    persist(); rerender();
  };
  el.querySelector("#ho_result").onchange = (e) => {
    h.resultCode = e.target.value;
    if (h.resultCode === "D") h.status = "rejected";
    else if (h.resultCode === "A" || h.resultCode === "B") { h.status = "accepted"; if (!h.signedDate) h.signedDate = todayISO(); }
    else if (h.resultCode === "C") h.status = "rejected";
    persist(); rerender();
  };
  const bindLogo = (inputId, field, label) => {
    el.querySelector(inputId).onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const url = await fileToAttachmentURL(f);
      if (!url) return;
      const projects = dbGet("projects", []);
      const pp = projects.find(x => x.id === p.id);
      if (!pp) return;
      pp[field] = { name: f.name, type: f.type, url };
      dbSet("projects", projects);
      toast("تم حفظ " + label);
      rerender();
    };
  };
  bindLogo("#ho_ownerLogo", "ownerLogo", "شعار المالك");
  bindLogo("#ho_consLogo", "consultantLogo", "شعار الاستشاري");
  el.querySelectorAll("[data-rmlogo]").forEach(x => x.onclick = () => {
    const projects = dbGet("projects", []);
    const pp = projects.find(y => y.id === p.id);
    if (!pp) return;
    pp[x.dataset.rmlogo] = null;
    dbSet("projects", projects);
    rerender();
  });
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

/* ---------- شكل ورقة الاستلام المطبوعة — نموذج I.R. (Inspection Request) ---------- */
function handoverSheetHtml(h, p, client, copyLabel, planImages, logos) {
  const items = handoverItemLines(h);
  const company = getCompanyProfile();
  const dots = (n) => Array.from({ length: Math.max(0, n) }, () => `<div class="ir-dots"></div>`).join("");
  const logoBox = (src, label) => `<div class="ir-logo">${src ? `<img src="${src}" alt="">` : `<span>${label}</span>`}</div>`;
  const loc = p.location ? (/^https?:\/\//i.test(p.location) ? "" : escHtml(p.location)) : "";
  const area = [loc, escHtml(h.area || "")].filter(Boolean).join(" — ");

  // تفاصيل البنود: رقم البند يمين، والوصف بجانبه، ثم أسطر منقطة تكمل الصندوق
  const itemRows = items.map((it, i) => `
    <div class="ir-item-row">
      <div class="ir-item-no">${i + 1}</div>
      <div class="ir-item-text">${escHtml(it.text).replace(/\n/g, "<br>")}${it.status === "done" ? ` <span class="ir-tag">✓ تم</span>` : it.status === "notdone" ? ` <span class="ir-tag">✗ لم يتم</span>` : ""}</div>
    </div>`).join("");
  const itemNotes = items.map((it, i) => it.note ? `<div class="ir-note-line">البند ${i + 1}: ${escHtml(it.note)}</div>` : "").join("");
  const generalNotes = h.notes ? `<div class="ir-note-line">${escHtml(h.notes).replace(/\n/g, "<br>")}</div>` : "";
  const noteCount = (itemNotes ? items.filter(it => it.note).length : 0) + (h.notes ? String(h.notes).split("\n").length : 0);
  const engName = (n) => escHtml(String(n || "").replace(/^\s*(م\.|م\/|مهندس\/?|المهندس)\s*/, ""));
  const resBox = (k) => `<div class="ir-res-letter ${h.resultCode === k ? "on" : ""}">${k}</div>`;

  return `
    <div class="ir-sheet">
      <div class="ir-copy">${copyLabel}</div>
      <div class="ir-logos">
        ${logoBox(logos.consultant, "شعار الاستشاري")}
        ${logoBox(logos.owner, "شعار المالك")}
        ${logoBox(logos.contractor, "شعار المقاول")}
      </div>
      <h2 class="ir-title">نموذج إستلام أعمال موقع <span dir="ltr">[I.R. – INSPECTION REQUEST]</span></h2>

      <table class="ir-tbl">
        <tr>
          <th class="ir-k">كود الطلب:</th><td class="ir-strong" dir="ltr" style="text-align:right">${escHtml(h.number || "")}</td>
          <th class="ir-k">التاريخ :</th><td class="ir-strong">${fmtDate(h.date)}</td>
        </tr>
      </table>

      <table class="ir-tbl">
        <tr><th class="ir-k">اسم المشروع</th><td>${escHtml(p.name || "")}</td><th class="ir-k">كود المشروع</th><td class="ir-strong" dir="ltr" style="text-align:right">${escHtml(p.code || "")}</td></tr>
        <tr><th class="ir-k">موقع المشروع</th><td colspan="3">${area}</td></tr>
        <tr><th class="ir-k">المالك</th><td>${escHtml(client ? client.name : (p.client || ""))}</td><th class="ir-k">المقاول</th><td>${escHtml(company.name || "")}</td></tr>
      </table>

      <table class="ir-tbl">
        <tr><th class="ir-k">مقدم من:</th><td>${escHtml(company.name || "")} <span class="ir-muted">(المقاول)</span></td><th class="ir-k">موجه إلى:</th><td>${escHtml(h.consultantOffice || "")} <span class="ir-muted">(الاستشاري)</span></td></tr>
        <tr><th class="ir-k">مدير المشروع:</th><td>${escHtml(h.contractorManager || "")} <span class="ir-muted">(المقاول)</span></td><th class="ir-k">المهندس المشرف:</th><td>${escHtml(h.consultantName || "")} <span class="ir-muted">(الاستشاري)</span></td></tr>
      </table>

      <div class="ir-box">
        <div class="ir-box-head"><div class="ir-item-no ir-head">رقم البند:</div><div class="ir-head" style="flex:1">تفاصيل البند المراد تسليمه:${h.subject ? ` <span style="font-weight:600">${escHtml(h.subject)}</span>` : ""}</div></div>
        <div class="ir-box-body">
          ${itemRows}
          <div class="ir-item-row ir-fill"><div class="ir-item-no"></div><div class="ir-item-text">${dots(Math.max(2, 9 - items.length))}</div></div>
        </div>
      </div>
      ${(h.plans || []).length ? `<div class="ir-attach">المرفقات: ${(h.plans || []).map(f => escHtml(f.name || "مخطط")).join("، ")}</div>` : ""}

      <div class="ir-box">
        <div class="ir-box-head"><div class="ir-head">ملاحظات الإستلام</div></div>
        <div class="ir-box-body ir-notes">${itemNotes}${generalNotes}${dots(Math.max(2, 8 - noteCount))}</div>
      </div>

      ${h.showCodes === false ? "" : `<div class="ir-result">
        <div class="ir-res"><span>معتمد</span>${resBox("A")}</div>
        <div class="ir-res"><span>معتمد مع وجود ملاحظات<br><small>يمكن للعمل أن يستمر</small></span>${resBox("B")}</div>
        <div class="ir-res"><span>معتمد مع ملاحظات<br><small>بعد التقديم مرة أخرى</small></span>${resBox("C")}</div>
        <div class="ir-res"><span>مرفوض</span>${resBox("D")}</div>
      </div>`}

      <table class="ir-tbl ir-signs">
        <tr><th class="ir-k">إعتماد الإستشاري:<br><span class="ir-muted">مهندس/ ${engName(h.consultantName)}</span></th><td>التوقيع:</td><td style="width:28%">التاريخ: ${h.signedDate ? fmtDate(h.signedDate) : ""}</td></tr>
        <tr><th class="ir-k">إستلام المقاول:<br><span class="ir-muted">مهندس/ ${engName(h.contractorManager)}</span></th><td>التوقيع:</td><td>التاريخ:</td></tr>
      </table>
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
  const loadRef = async (f) => { if (!f || !f.url) return ""; try { return (isAttRef(f.url) ? await attLoad(f.url) : f.url) || ""; } catch (e) { return ""; } };
  const company = getCompanyProfile();
  const logos = { contractor: company.logo || "", owner: await loadRef(p.ownerLogo), consultant: await loadRef(p.consultantLogo) };
  const html = `<div class="ho-print">
    ${handoverSheetHtml(h, p, client, "النسخة الأولى — للاستشاري", planImages, logos)}
    <div class="ho-page-break"></div>
    ${handoverSheetHtml(h, p, client, "النسخة الثانية — للمقاول", planImages, logos)}
  </div>`;
  // فك الصور مسبقاً حتى تظهر المخططات في نافذة الطباعة
  await Promise.all(planImages.concat([logos.owner, logos.consultant].filter(Boolean).map(src => ({ src }))).map(im => new Promise(r => { const i = new Image(); i.onload = i.onerror = r; i.src = im.src; })));
  printIsolated(html, `طلب استلام ${h.number || ""} - ${p.name || ""}`);
}

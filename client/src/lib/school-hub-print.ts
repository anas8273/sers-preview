import type {
  InternalCircular,
  SchoolCommitteeRecord,
  StaffPermissionRecord,
} from "@shared/school-committees";

export interface SchoolHeaderMeta {
  educationDepartment: string;
  schoolName: string;
  principalName: string;
  academicTerm: string;
  hijriDate: string;
}

export function escapeSchoolHubHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function wrapOfficialMoeA4Document(opts: {
  pageTitle: string;
  docCode: string;
  docDate: string;
  header: SchoolHeaderMeta;
  bodyHtml: string;
}): string {
  const dept = escapeSchoolHubHtml(opts.header.educationDepartment || "الإدارة العامة للتعليم");
  const school = escapeSchoolHubHtml(opts.header.schoolName || "المدرسة");
  const term = escapeSchoolHubHtml(opts.header.academicTerm || "الفصل الدراسي الثاني");
  const rawDocDate = String(opts.docDate || opts.header.hijriDate || "").trim();
  const docDate = rawDocDate ? escapeSchoolHubHtml(rawDocDate) : "";
  const docCode = escapeSchoolHubHtml(opts.docCode);
  const title = escapeSchoolHubHtml(opts.pageTitle);

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: 'Tajawal', 'Cairo', Tahoma, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      direction: rtl;
      line-height: 1.6;
    }
    .sheet {
      width: 100%;
      max-width: 186mm;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 4mm;
    }
    .moe-header {
      display: grid;
      grid-template-columns: 1.2fr 0.8fr 1fr;
      align-items: center;
      border-bottom: 2.5px solid #0f766e;
      padding-bottom: 3mm;
      gap: 3mm;
    }
    .moe-right { font-size: 9.5pt; font-weight: 700; color: #0f172a; line-height: 1.5; }
    .moe-center { text-align: center; }
    .moe-center img { max-height: 18mm; max-width: 36mm; object-fit: contain; }
    .moe-left { font-size: 8.8pt; color: #334155; text-align: left; line-height: 1.6; }
    .doc-banner {
      background: #f0fdfa;
      border: 1.5px solid #0f766e;
      border-radius: 6px;
      padding: 3mm 4mm;
      text-align: center;
    }
    .doc-banner h1 {
      margin: 0;
      font-size: 14pt;
      font-weight: 900;
      color: #115e59;
    }
    .doc-banner p {
      margin: 1mm 0 0;
      font-size: 9.5pt;
      color: #334155;
    }
    .box {
      border: 1px solid #cbd5e1;
      border-radius: 5px;
      overflow: hidden;
    }
    .box-title {
      background: #f8fafc;
      border-bottom: 1px solid #cbd5e1;
      padding: 2mm 3mm;
      font-size: 10pt;
      font-weight: 800;
      color: #0f766e;
    }
    .box-body {
      padding: 3mm;
      font-size: 10pt;
    }
    .box-body p { margin: 0 0 2mm; }
    .box-body p:last-child { margin-bottom: 0; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9.2pt;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 2mm 2.5mm;
      text-align: right;
    }
    th {
      background: #f0fdfa;
      color: #115e59;
      font-weight: 800;
    }
    .sign-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8mm;
      margin-top: 6mm;
      padding-top: 4mm;
      border-top: 1px solid #cbd5e1;
      text-align: center;
    }
    .sign-box strong { display: block; font-size: 10pt; color: #0f766e; margin-bottom: 1.5mm; }
    .sign-line { width: 65%; margin: 8mm auto 0; border-bottom: 1px solid #64748b; }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <article class="sheet">
    <header class="moe-header">
      <div class="moe-right">
        <div>المملكة العربية السعودية</div>
        <div>وزارة التعليم</div>
        <div>${dept}</div>
        <div>${school}</div>
      </div>
      <div class="moe-center">
        <img src="/ministry-logo.png" alt="شعار وزارة التعليم" />
      </div>
      <div class="moe-left">
        <div><strong>الرقم:</strong> ${docCode}</div>
        ${docDate ? `<div><strong>التاريخ:</strong> ${docDate}</div>` : ""}
        <div><strong>الفصل:</strong> ${term}</div>
      </div>
    </header>
    ${opts.bodyHtml}
  </article>
  <script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 180); });</script>
</body>
</html>`;
}

export function buildCircularA4Html(
  circular: InternalCircular,
  header: SchoolHeaderMeta,
): string {
  const paragraphs = (circular.body || "—")
    .split(/\r?\n/)
    .map(line => `<p>${escapeSchoolHubHtml(line) || "&nbsp;"}</p>`)
    .join("");

  const rowsHtml = circular.receipts
    .map(
      (r, idx) => `<tr>
        <td>${idx + 1}</td>
        <td>${escapeSchoolHubHtml(r.staffName)}</td>
        <td>${escapeSchoolHubHtml(r.role)}</td>
        <td>${r.acknowledged ? "تم الاطلاع والعلم" : "بانتظار التوقيع"}</td>
        <td></td>
      </tr>`,
    )
    .join("");

  const bodyHtml = `
    <div class="doc-banner">
      <h1>تعميم داخلي رقم (${escapeSchoolHubHtml(circular.number)})</h1>
      <p>الموضوع: ${escapeSchoolHubHtml(circular.title)} — الفئة المستهدفة: ${escapeSchoolHubHtml(circular.targetAudience)}</p>
    </div>
    <section class="box">
      <div class="box-title">نص التعميم والتوجيه الإداري</div>
      <div class="box-body">${paragraphs}</div>
    </section>
    <section class="box">
      <div class="box-title">كشف توقيع المنسوبين بالعلم والاطلاع (${circular.receipts.filter(r => r.acknowledged).length} / ${circular.receipts.length})</div>
      <table>
        <thead>
          <tr>
            <th style="width: 8%">م</th>
            <th style="width: 30%">اسم المنسوب</th>
            <th style="width: 22%">الصفة الوظيفية</th>
            <th style="width: 20%">حالة العلم</th>
            <th style="width: 20%">التوقيع</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml || `<tr><td colspan="5">لا يوجد منسوبون مضافون في الكشف</td></tr>`}
        </tbody>
      </table>
    </section>
    <div class="sign-grid">
      <div class="sign-box">
        <strong>المُعِد / الشؤون الإدارية</strong>
        <span>........................</span>
        <div class="sign-line"></div>
      </div>
      <div class="sign-box">
        <strong>مدير المدرسة</strong>
        <span>${escapeSchoolHubHtml(header.principalName || "........................")}</span>
        <div class="sign-line"></div>
      </div>
    </div>
  `;

  return wrapOfficialMoeA4Document({
    pageTitle: `تعميم داخلي ${circular.number} — ${circular.title}`,
    docCode: circular.number,
    docDate: circular.date,
    header,
    bodyHtml,
  });
}

export function buildCommitteeDecreeA4Html(
  committee: SchoolCommitteeRecord,
  header: SchoolHeaderMeta,
): string {
  const memberRows = committee.members
    .map(
      (member, idx) => `<tr>
        <td>${idx + 2}</td>
        <td>${escapeSchoolHubHtml(member)}</td>
        <td>${idx === 0 ? "أمين اللجنة / عضو" : "عضو"}</td>
        <td></td>
      </tr>`,
    )
    .join("");

  const bodyHtml = `
    <div class="doc-banner">
      <h1>قرار إداري بتشكيل ${escapeSchoolHubHtml(committee.name)}</h1>
      <p>المرجع التنظيمي: ${escapeSchoolHubHtml(committee.regulatoryRef)}</p>
    </div>
    <section class="box">
      <div class="box-title">ديباجة القرار</div>
      <div class="box-body">
        <p>إن مدير مدرسة <strong>${escapeSchoolHubHtml(header.schoolName)}</strong>، وبناءً على الصلاحيات المخولة له نظاماً، واستناداً إلى الدليل التنظيمي لمدارس التعليم العام الصادر من وزارة التعليم، وتماشياً مع مصلحة العمل التعليمي والتربوي، يقرر ما يلي:</p>
        <p><strong>أولاً:</strong> تشكيل <strong>${escapeSchoolHubHtml(committee.name)}</strong> للعام الدراسي الحالي برئاسة <strong>${escapeSchoolHubHtml(committee.chairName || committee.chairRole)}</strong> وعضوية الموضحة أسماؤهم أدناه.</p>
        <p><strong>ثانياً:</strong> تباشر اللجنة مهامها التنظيمية وفق المهام المعتمدة، وتعقد اجتماعاتها الدورية (الحد الموصى به: ${committee.recommendedMeetingsPerTerm} اجتماعات فصلياً — المنفّذ حتى تاريخه: ${committee.meetingsCount}).</p>
      </div>
    </section>
    <section class="box">
      <div class="box-title">مهام واختصاصات اللجنة</div>
      <div class="box-body"><p>${escapeSchoolHubHtml(committee.mandate)}</p></div>
    </section>
    <section class="box">
      <div class="box-title">أعضاء اللجنة وتوقيعهم بالعلم</div>
      <table>
        <thead>
          <tr>
            <th style="width: 8%">م</th>
            <th style="width: 44%">الاسم / الصفة</th>
            <th style="width: 24%">المهمة في اللجنة</th>
            <th style="width: 24%">التوقيع</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td>
            <td><strong>${escapeSchoolHubHtml(committee.chairName || committee.chairRole)}</strong></td>
            <td>رئيس اللجنة</td>
            <td></td>
          </tr>
          ${memberRows}
        </tbody>
      </table>
    </section>
    <div class="sign-grid">
      <div class="sign-box">
        <strong>الختم الرسمي للمدرسة</strong>
        <span>&nbsp;</span>
      </div>
      <div class="sign-box">
        <strong>اعتماد مدير المدرسة</strong>
        <span>${escapeSchoolHubHtml(header.principalName || "........................")}</span>
        <div class="sign-line"></div>
      </div>
    </div>
  `;

  return wrapOfficialMoeA4Document({
    pageTitle: `قرار تشكيل ${committee.name}`,
    docCode: committee.code,
    docDate: committee.lastMeetingDate || header.hijriDate,
    header,
    bodyHtml,
  });
}

export function buildPermissionSlipA4Html(
  record: StaffPermissionRecord,
  header: SchoolHeaderMeta,
): string {
  const bodyHtml = `
    <div class="doc-banner">
      <h1>بطاقة استئذان وتكليف رسمية للمنسوبين</h1>
      <p>نموذج متابعة الاستئذان اليومي وتغطية الحصص الدراسية</p>
    </div>
    <section class="box">
      <div class="box-title">بيانات طلب الاستئذان</div>
      <table>
        <tbody>
          <tr>
            <th style="width: 22%">اسم المنسوب</th>
            <td style="width: 28%">${escapeSchoolHubHtml(record.staffName)}</td>
            <th style="width: 22%">التخصص / العمل</th>
            <td style="width: 28%">${escapeSchoolHubHtml(record.specialty || "معلم")}</td>
          </tr>
          <tr>
            <th>تاريخ الاستئذان</th>
            <td>${escapeSchoolHubHtml(record.date)}</td>
            <th>حالة الطلب</th>
            <td><strong>${escapeSchoolHubHtml(record.status)}</strong></td>
          </tr>
          <tr>
            <th>وقت الخروج</th>
            <td>${escapeSchoolHubHtml(record.exitTime)}</td>
            <th>وقت العودة المتوقع</th>
            <td>${escapeSchoolHubHtml(record.returnTime || "نهاية الدوام")}</td>
          </tr>
          <tr>
            <th>المعلم البديل (الانتظار)</th>
            <td>${escapeSchoolHubHtml(record.substituteTeacher || "لا توجد حصص متعارضة")}</td>
            <th>الحصة / التكليف</th>
            <td>${escapeSchoolHubHtml(record.waitingPeriod || "—")}</td>
          </tr>
        </tbody>
      </table>
    </section>
    <section class="box">
      <div class="box-title">سبب الاستئذان والملاحظات</div>
      <div class="box-body"><p>${escapeSchoolHubHtml(record.reason || "ظرف طارئ / مراجعة رسمية")}</p></div>
    </section>
    <div class="sign-grid">
      <div class="sign-box">
        <strong>توقيع المنسوب المستأذن</strong>
        <span>${escapeSchoolHubHtml(record.staffName)}</span>
        <div class="sign-line"></div>
      </div>
      <div class="sign-box">
        <strong>اعتماد مدير المدرسة / الوكيل</strong>
        <span>${escapeSchoolHubHtml(header.principalName || "........................")}</span>
        <div class="sign-line"></div>
      </div>
    </div>
  `;

  return wrapOfficialMoeA4Document({
    pageTitle: `بطاقة استئذان — ${record.staffName}`,
    docCode: `PERM-${record.id.slice(-4)}`,
    docDate: record.date,
    header,
    bodyHtml,
  });
}

export function openA4PrintWindow(html: string): boolean {
  if (typeof window === "undefined") return false;
  const win = window.open("", "_blank");
  if (!win) return false;
  win.opener = null;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

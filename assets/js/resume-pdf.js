import { DATA_PATHS } from "./config.js";

/* =========================================================
 *  Resume PDF Export (data/resume.{locale}.json -> pdfmake)
 *  Schema: profile / experience / skills (5 buckets) / languages
 *  - Histórico de experiências completo (todas as entradas do JSON)
 *  - Education com fallback hardcoded (IFSP) se JSON vier vazio
 *  - Avatar via Gravatar (graceful fallback se indisponível)
 * ========================================================= */
export function initResumePdfExport({ ui, locale } = {}) {
  const BLUE  = '#3E9BCD';
  const DARK  = '#1f1f1f';
  const MUTED = '#6b6b6b';
  const CHIP  = '#999999';

  const PDF_LABELS = ui?.pdf || {};

  const SECTION_LABELS = {
    experience: PDF_LABELS.sections?.experience || 'Experience',
    education:  PDF_LABELS.sections?.education  || 'Education',
    skills:     PDF_LABELS.sections?.skills     || 'Skills',
    languages:  PDF_LABELS.sections?.languages  || 'Languages'
  };

  const SKILL_LABELS = {
    languages:    ui?.skills?.languages    || 'Languages',
    platforms:    ui?.skills?.platforms    || 'Platforms',
    architecture: ui?.skills?.architecture || 'Architecture',
    tools:        ui?.skills?.tools        || 'Tools',
    practices:    ui?.skills?.practices    || 'Practices'
  };

  const LANG_LEVEL_MAP = {
    'native': 5,
    'fluent': 5,
    'full professional': 4,
    'proficient': 4,
    'professional working': 3,
    'limited working': 2,
    'elementary': 1
  };

  const ICONS = {
    phone: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#1f1f1f" d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.57 3.57.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A18 18 0 0 1 3 3a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.24.2 2.45.57 3.57a1 1 0 0 1-.24 1.02l-2.21 2.2z"/></svg>',
    email: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#1f1f1f" d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 4v10h16V8l-8 5-8-5z"/></svg>',
    link:  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="none" stroke="#1f1f1f" stroke-width="2" stroke-linecap="round" d="M10.6 13.4a3 3 0 0 0 4.24 0l3-3a3 3 0 0 0-4.24-4.24l-1.5 1.5M13.4 10.6a3 3 0 0 0-4.24 0l-3 3a3 3 0 0 0 4.24 4.24l1.5-1.5"/></svg>',
    pin:   '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#1f1f1f" d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"/></svg>'
  };

  const btns = document.querySelectorAll('[data-export-resume]');
  if (!btns.length) return;

  btns.forEach(btn => btn.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    const originalText = b.textContent;
    const restore = (ms = 2000) => setTimeout(() => { b.textContent = originalText; b.disabled = false; }, ms);

    if (typeof pdfMake === 'undefined') {
      b.textContent = ui?.actions?.pdfmakeNotLoaded || 'pdfmake not loaded';
      restore();
      return;
    }
    try {
      b.disabled = true;
      b.textContent = ui?.actions?.buildingPdf || 'building...';
      const cv = await fetchCv(locale);
      const avatar = await resolveAvatar(cv);
      const docDef = buildResumeDocDef(cv, avatar);
      const suffix = PDF_LABELS.filenameSuffix || 'Resume';
      const filename = `${(cv.profile?.name || 'resume').replace(/\s+/g, '_')}_${suffix}.pdf`;
      const pdf = pdfMake.createPdf(docDef);

      // Em dispositivos touch (iOS/Android) usamos o share sheet nativo:
      // o download via <a download> não funciona no iOS Safari — ele abre o
      // PDF como página em vez de oferecer salvar/compartilhar. Com a Web
      // Share API o usuário recebe o fluxo nativo (Arquivos, Mail, AirDrop…).
      if (canShareFiles()) {
        try {
          const blob = await getPdfBlob(pdf);
          const file = new File([blob], filename, { type: 'application/pdf' });
          if (navigator.canShare?.({ files: [file] })) {
            await navigator.share({ files: [file], title: filename });
            b.textContent = ui?.actions?.done || 'done ✓';
            restore();
            return;
          }
        } catch (err) {
          // Usuário fechou o share sheet: não é erro, só restaura o botão.
          if (err?.name === 'AbortError') {
            b.textContent = originalText;
            b.disabled = false;
            return;
          }
          // Qualquer outra falha (ex.: gesto expirado) cai no download abaixo.
          console.warn('[resume-pdf] native share failed, falling back to download', err);
        }
      }

      pdf.download(filename, () => {
        b.textContent = ui?.actions?.done || 'done ✓';
        restore();
      });
    } catch (err) {
      console.error('[resume-pdf]', err);
      b.textContent = ui?.actions?.failed || 'failed — check console';
      restore(2500);
    }
  }));

  // Share sheet nativo apenas em telas touch (mobile/tablet); no desktop o
  // download direto já funciona e é o comportamento esperado.
  function canShareFiles() {
    if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return false;
    return window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  }

  function getPdfBlob(pdf) {
    return new Promise((resolve, reject) => {
      try { pdf.getBlob(resolve); } catch (e) { reject(e); }
    });
  }

  async function fetchCv(currentLocale) {
    const path = DATA_PATHS.cv(currentLocale);
    const res = await fetch(path, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${path} HTTP ${res.status}`);
    return res.json();
  }

  async function resolveAvatar(cv) {
    const email    = cv.profile?.links?.email;
    const fallback = cv.profile?.avatar;

    // 1ª tentativa: Gravatar via hash SHA-256 do email
    if (email && window.crypto?.subtle) {
      try {
        const buf  = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.trim().toLowerCase()));
        const hash = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
        const url  = `https://gravatar.com/avatar/${hash}?s=200&d=404`;
        const img  = await tryFetchAvatar(url);
        if (img) return img;
      } catch (e) {
        console.warn('[avatar] gravatar lookup failed', e.message);
      }
    }

    // 2ª tentativa: profile.avatar do JSON (GitHub avatar URL, p.ex.)
    if (fallback) {
      const img = await tryFetchAvatar(fallback);
      if (img) return img;
    }
    return null;
  }

  /* ---------- avatar (Gravatar + circular mask) ---------- */

  async function tryFetchAvatar(url) {
    try {
      const res = await fetch(url, { mode: 'cors' });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob.type.startsWith('image/')) {
        console.warn('[avatar] response is not an image (got', blob.type, ')');
        return null;
      }
      const raw = await blobToDataUrl(blob);
      return await makeCircularImage(raw, 200);
    } catch (e) {
      console.warn('[avatar fetch failed]', e.message);
      return null;
    }
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload  = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  function makeCircularImage(dataUrl, size) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        // cover-fit (centered crop)
        const ratio = Math.max(size / img.width, size / img.height);
        const w = img.width * ratio;
        const h = img.height * ratio;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  /* ---------- helpers ---------- */

  function fmtDate(iso) {
    if (!iso) return ui?.date?.present || 'present';
    const [y, m] = String(iso).split('-');
    if (!m) return y;

    const monthIndex = parseInt(m, 10) - 1;
    const month = ui?.date?.monthsShort?.[monthIndex];

    return month ? `${month}/${y}` : `${m}/${y}`;
  }

  function educationFallback() {
    const fallback = PDF_LABELS.educationFallback || {};
    return [{
      studyType:   fallback.studyType   || 'Information Technology',
      institution: fallback.institution || 'Instituto Federal de Educação, Ciência e Tecnologia de São Paulo',
      startDate:   fallback.startDate   || '2014-01',
      endDate:     fallback.endDate     || '2017-12',
      location:    fallback.location    || 'São Paulo, Brazil'
    }];
  }

  function languageLevelLabel(level) {
    const key = String(level || '').toLowerCase();
    return PDF_LABELS.languageLevels?.[key] || level || '';
  }

  function sectionTitle(text) {
    return {
      margin: [0, 10, 0, 5],
      table: {
        widths: ['*'],
        body: [[{ text: text.toUpperCase(), fontSize: 11, bold: true, color: DARK }]]
      },
      layout: {
        hLineWidth: (i) => (i === 1 ? 1 : 0),
        vLineWidth: () => 0,
        hLineColor: () => '#000000',
        paddingLeft: () => 0, paddingRight: () => 0,
        paddingTop: () => 0,  paddingBottom: () => 2
      }
    };
  }

  function metaLine(start, end, location, margin = [0, 0, 0, 0]) {
    return {
      columns: [
        { width: 'auto', text: `${start} - ${end}`, fontSize: 7.5, color: MUTED },
        { width: 12, text: '' },
        {
          width: 'auto',
          columns: [
            { width: 8, svg: ICONS.pin, fit: [7, 7], margin: [0, 0.5, 0, 0] },
            { width: 'auto', text: location, fontSize: 7.5, color: MUTED, margin: [3, 0, 0, 0] }
          ]
        }
      ],
      margin
    };
  }

  function workBlock(job, isLast) {
    const stack = [
      { text: job.role || '',    fontSize: 9.5, bold: true, color: DARK },
      { text: job.company || '', fontSize: 9,   bold: true, color: BLUE, margin: [0, 1, 0, 1] },
      metaLine(fmtDate(job.startDate), fmtDate(job.endDate), job.location || '', [0, 0, 0, 2])
    ];
    if (job.companyDescription) {
      stack.push({ text: job.companyDescription, fontSize: 7.0, color: '#444', margin: [0, 0, 0, 2], lineHeight: 1.1 });
    }
    if (Array.isArray(job.highlights) && job.highlights.length) {
      stack.push({
        ul: job.highlights.map(h => ({ text: h, fontSize: 7.0, color: '#222', lineHeight: 1.15 })),
        margin: [0, 1, 0, 0]
      });
    }
    return { stack, margin: [0, 0, 0, isLast ? 0 : 6] };
  }

  function educationBlock(edu) {
    return {
      stack: [
        { text: edu.studyType || edu.area || '', fontSize: 9.5, bold: true, color: DARK },
        { text: edu.institution || '', fontSize: 9, bold: true, color: BLUE, margin: [0, 1, 0, 1] },
        metaLine(fmtDate(edu.startDate), fmtDate(edu.endDate), edu.location || '')
      ],
      margin: [0, 0, 0, 6]
    };
  }

  function chipsTable(chips) {
    const TARGET_W   = 170;  // largura da coluna direita (~ ajuste se mudar layout)
    const H_GAP      = 5;
    const V_GAP      = 4;
    const CHAR_W     = 4.6;  // aproximação Roboto Bold 7.5pt
    const CHIP_EXTRA = 12;   // padding L+R + border

    const estimate = (t) => Math.ceil(t.length * CHAR_W + CHIP_EXTRA);

    // greedy packing
    const rows = [];
    let row = [], used = 0;
    chips.forEach(chip => {
      const w = estimate(chip);
      const cost = row.length === 0 ? w : H_GAP + w;
      if (used + cost > TARGET_W && row.length > 0) {
        rows.push(row);
        row = [chip]; used = w;
      } else {
        row.push(chip); used += cost;
      }
    });
    if (row.length) rows.push(row);

    return {
      stack: rows.map(rowChips => ({
        columns: rowChips
          .flatMap((c, i) => i === 0 ? [chipCell(c)] : [{ width: H_GAP, text: '' }, chipCell(c)])
          .concat([{ width: '*', text: '' }]),  // empurra chips pra esquerda
        margin: [0, 0, 0, V_GAP]
      }))
    };
  }

  function chipCell(text) {
    return {
      width: 'auto',
      table: {
        widths: ['auto'],
        body: [[{ text, fontSize: 7.5, bold: true, alignment: 'center', color: DARK }]]
      },
      layout: {
        hLineWidth: () => 1,
        vLineWidth: () => 1,
        hLineColor: () => CHIP,
        vLineColor: () => CHIP,
        paddingTop:    () => 3,
        paddingBottom: () => 3,
        paddingLeft:   () => 5,
        paddingRight:  () => 5
      }
    };
  }

  function skillsSection(skills) {
    if (!skills || typeof skills !== 'object') return [];
    const blocks = [];
    Object.keys(skills).forEach(key => {
      const chips = skills[key];
      if (!Array.isArray(chips) || !chips.length) return;
      blocks.push({
        stack: [
          { text: SKILL_LABELS[key] || key, fontSize: 10, bold: true, color: BLUE, margin: [0, 4, 0, 6] },
          chipsTable(chips)
        ],
        margin: [0, 0, 0, 8]
      });
    });
    return blocks;
  }

  function languageBlock(lang) {
    const key = String(lang.level || '').toLowerCase();
    const lvl = LANG_LEVEL_MAP[key] || 3;
    return {
      columns: [
        {
          width: '*',
          stack: [
            { text: lang.language || '', fontSize: 10, bold: true, color: DARK },
            { text: languageLevelLabel(lang.level), fontSize: 9, color: MUTED }
          ]
        },
        { width: 'auto', stack: [dotsCanvas(lvl)], alignment: 'right', margin: [0, 9, 0, 0] }
      ],
      margin: [0, 4, 0, 8]
    };
  }

  function dotsCanvas(lvl, total = 5) {
    const r = 2.5;     // raio do dot
    const gap = 3;     // espaço entre dots
    const elems = [];
    for (let i = 0; i < total; i++) {
      const filled = i < lvl;
      elems.push({
        type: 'ellipse',
        x: i * (r * 2 + gap) + r,
        y: r,
        r1: r, r2: r,
        color: filled ? BLUE : '#ffffff',
        lineColor: BLUE,
        lineWidth: 0.8
      });
    }
    return { canvas: elems };
  }

  /* ---------- doc definition ---------- */

  function buildResumeDocDef(cv, avatarDataUrl) {
    const p = cv.profile || {};
    const links = p.links || {};
    const allWork = cv.experience || [];
    const eduSource = (Array.isArray(cv.education) && cv.education.length)
      ? cv.education
      : educationFallback();

    const linkedinShort = links.linkedin ? links.linkedin.replace(/^https?:\/\//, '') : '';

    const headerText = {
      width: '*',
      stack: [
        { text: (p.name || '').toUpperCase(), fontSize: 24, bold: true, color: DARK },
        { text: p.title || '', fontSize: 12, bold: true, color: BLUE, margin: [0, 2, 0, 8] },
        {
          columns: [
            iconText(ICONS.phone, p.phone),
            iconText(ICONS.email, links.email)
          ]
        },
        {
          columns: [
            iconText(ICONS.link, linkedinShort),
            iconText(ICONS.pin,  p.location)
          ],
          margin: [0, 3, 0, 0]
        }
      ]
    };

    const headerCols = [headerText];
    if (avatarDataUrl) {
      headerCols.push({
        width: 80,
        image: avatarDataUrl,
        fit: [72, 72],
        alignment: 'right'
      });
    }

    const header = { columns: headerCols, margin: [0, 0, 0, 14] };

    const body = {
      columns: [
        {
          width: '75%',
          stack: [
            sectionTitle(SECTION_LABELS.experience),
            ...allWork.map((j, i) => workBlock(j, i === allWork.length - 1))
          ]
        },
        { width: 18, text: '' },
        {
          width: '*',
          stack: [
            sectionTitle(SECTION_LABELS.education),
            ...eduSource.map(educationBlock),
            sectionTitle(SECTION_LABELS.skills),
            ...skillsSection(cv.skills),
            sectionTitle(SECTION_LABELS.languages),
            ...(cv.languages || []).map(languageBlock)
          ]
        }
      ]
    };

    return {
      pageSize: 'A4',
      pageMargins: [32, 32, 32, 32],
      content: [header, body],
      defaultStyle: { font: 'Roboto', color: DARK }
    };
  }

  function iconText(svg, text) {
    return {
      width: '*',
      columns: [
        { width: 11, svg, fit: [9, 9], margin: [0, 1, 0, 0] },
        { width: '*', text: text || '', fontSize: 9, color: DARK, margin: [4, 0, 0, 0] }
      ]
    };
  }

}

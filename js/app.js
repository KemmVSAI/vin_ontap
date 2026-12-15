/* =====================================================
   AI20K Quiz App — vanilla JS, data-driven
   Views: dashboard | kb | practice | exam | review
   ===================================================== */
'use strict';

/* ---------- State ---------- */
const state = {
  questions: [],
  index: [],
  kb: [],
  view: 'dashboard',
  // practice
  practice: { queue: [], pos: 0, answers: {}, flags: new Set(), showSolution: 'after', sessionKey: null, label: '', finished: false },
  // exam
  exam: { queue: [], pos: 0, answers: {}, flags: new Set(), endsAt: 0, timerId: null, minutes: 45, submitted: false, result: null },
  // review
  review: { queue: [], pos: 0, answers: {} },
};

const LS_PREFIX = 'ai20k_';
const store = {
  get(k, def) { try { const v = localStorage.getItem(LS_PREFIX + k); return v == null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { localStorage.setItem(LS_PREFIX + k, JSON.stringify(v)); } catch {} },
};

/* ---------- Helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle = arr => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (arr, n) => shuffle(arr).slice(0, n);

const DIFF = {
  nhan_biet: { label: 'Nhận biết', lv: 1 },
  thong_hieu: { label: 'Thông hiểu', lv: 2 },
  van_dung: { label: 'Vận dụng', lv: 3 },
  van_dung_cao: { label: 'Vận dụng cao', lv: 4 },
};
const TYPE = { theory: 'Lý thuyết', calc: 'Tính toán', scenario: 'Tình huống' };

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2400);
}

function math(el) {
  if (window.renderMathInElement) {
    try { renderMathInElement(el, { delimiters: [{ left: '$$', right: '$$', display: true }, { left: '\\(', right: '\\)', display: false }] }); } catch {}
  }
}

function chipType(t) { return `<span class="chip type-${t}">${TYPE[t] || t}</span>`; }
function chipDiff(d) { const x = DIFF[d]; return `<span class="chip diff-${x.lv}">${x.label}</span>`; }
function chipTopic(t) { return `<span class="chip topic">${esc(t)}</span>`; }

/* ---------- History (localStorage) ---------- */
function recordSession(sess) {
  // sess: {mode, date, total, correct, perLesson:{lesson:{total, correct}}}
  const hist = store.get('history', []);
  hist.unshift(sess);
  store.set('history', hist.slice(0, 60));
}
function perLessonOf(ids, isCorrect) {
  const per = {};
  for (const id of ids) {
    const q = state.questions.find(x => x.id === id);
    if (!q) continue;
    per[q.lesson] ??= { total: 0, correct: 0 };
    per[q.lesson].total++;
    if (isCorrect(q.id)) per[q.lesson].correct++;
  }
  return per;
}

/* ---------- Data loading ---------- */
/* Bump DATA_VER (cùng với ?v= ở index.html) khi đổi questions/kb để trình duyệt
   không dùng bản cache cũ. */
const DATA_VER = '20261215a';
const durl = f => `${f}?v=${DATA_VER}`;

async function loadData() {
  const [qRes, iRes] = await Promise.all([fetch(durl('data/questions.json')), fetch(durl('data/index.json'))]);
  if (!qRes.ok || !iRes.ok) throw new Error('Không tải được dữ liệu câu hỏi (questions.json / index.json)');
  state.questions = await qRes.json();
  state.index = await iRes.json();
  const kbFiles = ['kb_days01-04', 'kb_days05-07', 'kb_days08-09', 'kb_days10-15', 'kb_track4'];
  const kbResults = await Promise.all(kbFiles.map(f => fetch(durl(`data/kb/${f}.json`)).then(r => r.ok ? r.json() : [])));
  state.kb = kbResults.flat();
}

/* ---------- Router ---------- */
/* Hash-based navigation (#/dashboard, #/practice, #/exam…) so reload/refresh
   and back/forward buttons keep the current view. Active sessions (practice /
   exam / review) are snapshotted to localStorage and restored on boot. */
function setView(v) {
  state.view = v;
  const targetHash = '#/' + v;
  if (location.hash !== targetHash) {
    try { history.replaceState(null, '', targetHash); } catch {}
  }
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  if (v === 'dashboard') renderDashboard();
  else if (v === 'kb') renderKBList();
  else if (v === 'practice') state.practice.queue.length && !state.practice.finished ? renderPractice() : renderPracticeSetup();
  else if (v === 'exam') renderExamGate();
  else if (v === 'review') renderReviewGate();
  window.scrollTo({ top: 0 });
}

function viewFromHash() {
  const h = (location.hash || '').replace(/^#\/?/, '');
  return ['dashboard', 'kb', 'practice', 'exam', 'review'].includes(h) ? h : 'dashboard';
}

/* ================= DASHBOARD ================= */
function renderDashboard() {
  const qs = state.questions;
  const hist = store.get('history', []);
  const flags = store.get('flags', []);
  const wrong = store.get('wrongBook', {});

  const attempted = new Set(Object.keys(wrong)); // ids ever answered wrong
  const answeredIds = store.get('seenIds', []);
  const seenSet = new Set(answeredIds);

  const totalAnswered = hist.reduce((s, h) => s + (h.total || 0), 0);
  const totalCorrect = hist.reduce((s, h) => s + (h.correct || 0), 0);
  const acc = totalAnswered ? Math.round(100 * totalCorrect / totalAnswered) : null;

  // per-lesson accuracy from history
  const agg = {};
  for (const h of hist) {
    for (const [lesson, p] of Object.entries(h.perLesson || {})) {
      agg[lesson] ??= { total: 0, correct: 0 };
      agg[lesson].total += p.total; agg[lesson].correct += p.correct;
    }
  }
  const weak = Object.entries(agg)
    .filter(([, p]) => p.total >= 3)
    .map(([lesson, p]) => ({ lesson, rate: p.correct / p.total, total: p.total, correct: p.correct }))
    .sort((a, b) => a.rate - b.rate)
    .slice(0, 6);

  const last = hist[0];

  app.innerHTML = `
    <div class="section">
      <h1>Tổng quan</h1>
      <div class="muted">Ngân hàng ${qs.length} câu hỏi · ${state.index.length} bài học · trích nguồn từng slide</div>
    </div>

    <div class="section grid grid-4">
      <div class="stat primary"><div class="num">${qs.length}</div><div class="lbl">Câu hỏi trong ngân hàng</div></div>
      <div class="stat accent"><div class="num">${seenSet.size}</div><div class="lbl">Câu đã từng làm</div></div>
      <div class="stat ${acc == null ? '' : (acc >= 70 ? 'accent' : acc >= 50 ? 'warn' : 'danger')}">
        <div class="num">${acc == null ? '—' : acc + '%'}</div><div class="lbl">Độ chính xác tích lũy</div></div>
      <div class="stat warn"><div class="num">${flags.length + Object.keys(wrong).length}</div><div class="lbl">Cần ôn lại (đánh dấu + sai)</div></div>
    </div>

    <div class="section grid grid-2">
      <div class="card">
        <h2>Chủ đề yếu nhất</h2>
        ${weak.length ? weak.map(w => {
          const pct = Math.round(100 * w.rate);
          const cls = pct < 50 ? 'low' : pct < 70 ? 'mid' : 'high';
          return `<div class="bar-row"><span title="${esc(w.lesson)}">${esc(w.lesson.length > 42 ? w.lesson.slice(0, 42) + '…' : w.lesson)}</span>
            <div class="bar-track"><div class="bar-fill ${cls}" style="width:${pct}%"></div></div>
            <b class="${cls === 'low' ? 'muted' : ''}" style="color:${pct < 50 ? 'var(--danger)' : pct < 70 ? 'var(--warn)' : 'var(--accent)'}">${pct}%</b></div>`;
        }).join('') : `<div class="empty"><div class="icon">📈</div>Chưa đủ dữ liệu.<br>Hãy vào <b>Luyện tập</b> hoặc <b>Thi thử</b> — hệ thống sẽ tự phân tích điểm yếu theo bài học.</div>`}
      </div>

      <div class="card">
        <h2>Lịch sử gần đây</h2>
        ${hist.length ? `
        <table class="result-table"><thead><tr><th>Phiên</th><th>Kết quả</th><th>Chính xác</th></tr></thead><tbody>
        ${hist.slice(0, 8).map(h => `
          <tr><td>${h.mode} <span class="muted">· ${new Date(h.date).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span></td>
          <td>${h.correct}/${h.total}</td><td><b>${h.total ? Math.round(100 * h.correct / h.total) : 0}%</b></td></tr>`).join('')}
        </tbody></table>` : `<div class="empty"><div class="icon">🗂️</div>Chưa có phiên làm bài nào.</div>`}
        ${last ? `<div style="margin-top:12px"><button class="btn small" id="dash-last-wrong">Xem các câu sai của phiên gần nhất</button></div>` : ''}
      </div>
    </div>

    <div class="section grid grid-3">
      <div class="card" style="text-align:center">
        <h3>✏️ Luyện tập</h3>
        <p class="muted" style="margin:8px 0 14px">Chọn bài học / chủ đề / độ khó — làm ngay, có đáp án và giải thích từng câu.</p>
        <button class="btn primary" data-goto="practice">Bắt đầu luyện</button>
      </div>
      <div class="card" style="text-align:center">
        <h3>⏱️ Thi thử</h3>
        <p class="muted" style="margin:8px 0 14px">Đề ngẫu nhiên, đếm giờ, không xem đáp án lúc làm — chấm điểm và phân tích khi nộp.</p>
        <button class="btn primary" data-goto="exam">Vào phòng thi</button>
      </div>
      <div class="card" style="text-align:center">
        <h3>🔁 Ôn lại</h3>
        <p class="muted" style="margin:8px 0 14px">Làm lại các câu đã sai hoặc bạn đã tự đánh dấu cần xem lại.</p>
        <button class="btn primary" data-goto="review">Ôn ngay</button>
      </div>
    </div>
  `;
  $$('[data-goto]', app).forEach(b => b.addEventListener('click', () => setView(b.dataset.goto)));
  const lw = $('#dash-last-wrong');
  if (lw) lw.addEventListener('click', () => {
    const w = last.wrongIds || [];
    if (!w.length) return toast('Phiên gần nhất không có câu sai 🎉');
    state.review.queue = w; state.review.pos = 0; state.review.answers = {};
    renderReview();
  });
}

/* ================= KNOWLEDGE BASE ================= */
function renderKBList() {
  app.innerHTML = `
    <div class="section">
      <h1>Cơ sở kiến thức</h1>
      <div class="muted">Tóm tắt mỗi bài: khái niệm, công thức, ví dụ, bẫy hay gặp, cần nhớ — được tổng hợp từ slide Phase 1.</div>
    </div>
    <div class="kb-list" id="kb-list">
      ${state.kb.map(k => `
        <div class="card kb-card" data-kb="${k.id}">
          <div class="kb-day">Day ${String(k.day).padStart(2, '0')}</div>
          <h3>${esc(k.title)}</h3>
          <div class="muted" style="margin-bottom:10px">${esc((k.summary || '').slice(0, 130))}…</div>
          <div class="pill-list">
            <span class="chip topic">${k.concepts?.length || 0} khái niệm</span>
            <span class="chip topic">${k.formulas?.length || 0} công thức</span>
            <span class="chip topic">${k.examples?.length || 0} ví dụ</span>
          </div>
        </div>`).join('')}
    </div>`;
  $$('[data-kb]', app).forEach(c => c.addEventListener('click', () => renderKBDetail(c.dataset.kb)));
}

function renderKBDetail(id) {
  const k = state.kb.find(x => x.id === id);
  if (!k) return;
  const rel = state.questions.filter(q => q.lesson.startsWith(`Day ${k.day}`)).length;
  app.innerHTML = `
    <div class="section">
      <button class="btn ghost small" id="kb-back">← Tất cả bài học</button>
    </div>
    <div class="section card">
      <div class="kb-day">Day ${String(k.day).padStart(2, '0')} · ${esc(k.source_file)} · ${k.total_pages} trang</div>
      <h1>${esc(k.title)}</h1>
      <p class="muted" style="margin:8px 0 0">${esc(k.summary || '')}</p>
      <div style="margin-top:12px"><span class="chip topic">${rel} câu hỏi liên quan trong ngân hàng</span></div>
    </div>

    ${k.concepts?.length ? `<div class="section card kb-block"><h4>Khái niệm cốt lõi</h4>
      ${k.concepts.map(c => `<div class="kb-concept"><b>${esc(c.name)}</b>${esc(c.explain)}</div>`).join('')}
    </div>` : ''}

    ${k.formulas?.length ? `<div class="section card kb-block"><h4>Công thức</h4>
      ${k.formulas.map(f => `<div class="formula-box"><b>${esc(f.name || '')}</b>$$${esc(f.expr || f.formula || f)}$$${f.meaning ? `<div class="muted" style="margin-top:6px">${esc(f.meaning)}</div>` : ''}</div>`).join('')}
    </div>` : ''}

    ${k.examples?.length ? `<div class="section card kb-block"><h4>Ví dụ từ slide</h4>
      <ul class="steps">${k.examples.map(e => `<li>${esc(typeof e === 'string' ? e : e.text || e.name || JSON.stringify(e))}</li>`).join('')}</ul>
    </div>` : ''}

    ${k.pitfalls?.length ? `<div class="section card kb-block"><h4>⚠️ Bẫy hay gặp</h4>
      <ul class="steps">${k.pitfalls.map(p => `<li>${esc(typeof p === 'string' ? p : p.text || JSON.stringify(p))}</li>`).join('')}</ul>
    </div>` : ''}

    ${k.must_remember?.length ? `<div class="section card kb-block"><h4>📌 Cần nhớ</h4>
      <ul class="steps">${k.must_remember.map(m => `<li>${esc(typeof m === 'string' ? m : m.text || JSON.stringify(m))}</li>`).join('')}</ul>
    </div>` : ''}
  `;
  $('#kb-back').addEventListener('click', renderKBList);
  math(app);
}

/* ================= PRACTICE ================= */
/* Lesson-based practice: pick a lesson -> the session contains ALL questions of
   that lesson. Progress is saved per lesson in localStorage, so the user can
   leave and come back to continue. A side navigator shows every question's
   state (unanswered / answered / correct / wrong / flagged) and allows jumping
   to any question. An "advanced filter" drill (topic/difficulty/type/count)
   is kept as a secondary mode — it does not persist per lesson. */

const PS_KEY = 'practiceState'; // { "lesson:<name>": {answers, pos, sol, ts} }

function loadPracticeRecord(lesson) {
  const all = store.get(PS_KEY, {});
  return all['lesson:' + lesson] || null;
}
function savePracticeRecord(lesson, patch) {
  const all = store.get(PS_KEY, {});
  const rec = all['lesson:' + lesson] || { answers: {}, pos: 0, sol: 'after' };
  Object.assign(rec, patch, { ts: Date.now() });
  all['lesson:' + lesson] = rec;
  store.set(PS_KEY, all);
}
function clearPracticeRecord(lesson) {
  const all = store.get(PS_KEY, {});
  delete all['lesson:' + lesson];
  store.set(PS_KEY, all);
}

function lessonPracticeRows(trackFilter) {
  return state.index
    .filter(i => !trackFilter || trackFilter === 'all' || i.track === trackFilter)
    .map(i => {
      const qs = state.questions.filter(q => q.lesson === i.lesson);
      const rec = loadPracticeRecord(i.lesson);
      const answers = rec ? rec.answers : {};
      const done = Object.keys(answers).length;
      const correct = qs.filter(q => answers[q.id] === q.correct_answer).length;
      const isDone = qs.length > 0 && done >= qs.length;
      const pct = qs.length ? Math.round(100 * done / qs.length) : 0;
      return { lesson: i.lesson, count: qs.length, done, correct, pct, isDone, ts: rec ? rec.ts : 0, track: i.track || 'p1' };
    });
}

function renderPracticeSetup() {
  const currentTrack = state.practiceTrack || 'all';
  const rows = lessonPracticeRows(currentTrack);
  const inProg = rows.filter(r => r.done > 0 && !r.isDone).sort((a, b) => b.ts - a.ts);

  const rowsHtml = rows.map(r => {
    let chip, btns;
    if (r.pct === 0) {
      chip = '<span class="chip topic">Chưa bắt đầu</span>';
      btns = `<button class="btn primary small" data-start="${esc(r.lesson)}">Bắt đầu</button>`;
    } else if (r.isDone) {
      chip = `<span class="chip diff-2">Hoàn thành · ${r.correct}/${r.count} đúng</span>`;
      btns = `<button class="btn small" data-start="${esc(r.lesson)}">Làm lại</button>
              <button class="btn ghost small" data-review="${esc(r.lesson)}">Xem lại câu sai</button>`;
    } else {
      chip = `<span class="chip type-calc">Đang làm · ${r.done}/${r.count}</span>`;
      btns = `<button class="btn primary small" data-start="${esc(r.lesson)}">Tiếp tục</button>
              <button class="btn ghost small" data-reset="${esc(r.lesson)}">Làm lại từ đầu</button>`;
    }
    return `
      <div class="card lesson-card" data-card="${esc(r.lesson)}">
        <div class="lc-title-row">
          <div class="lc-title">${esc(r.lesson)}<span class="lc-count muted"> · ${r.count} câu</span></div>
          ${chip}
        </div>
        <div class="lc-progress">
          <div class="progress"><div style="width:${r.pct}%"></div></div>
          <div class="lc-meta muted">Đúng ${r.correct}/${r.count} · Tiến độ ${r.pct}%</div>
        </div>
        <div class="lc-actions">${btns}</div>
      </div>`;
  }).join('');

  app.innerHTML = `
    <div class="section">
      <h1>Luyện tập</h1>
      <div class="muted">Chọn một bài học — phiên làm bài gồm <b>tất cả</b> câu hỏi của bài đó, tiến độ được lưu tự động theo từng bài: thoát ra rồi quay lại vẫn tiếp tục từ chỗ đang làm dở.</div>
    </div>
    <div class="section track-tabs">
      <button class="track-tab ${currentTrack === 'all' ? 'active' : ''}" data-track="all">Tất cả (${state.questions.length})</button>
      <button class="track-tab ${currentTrack === 'p1' ? 'active' : ''}" data-track="p1">Phase 1 · Day 1–15 (${state.questions.filter(q => (q.track || 'p1') === 'p1').length})</button>
      <button class="track-tab ${currentTrack === 't4' ? 'active' : ''}" data-track="t4">Track 4 · Perception (${state.questions.filter(q => (q.track || 'p1') === 't4').length})</button>
    </div>
    ${inProg.length ? `
    <div class="section card resume-strip">
      <div>
        <b>Đang làm dở ${inProg.length} bài</b>
        <div class="muted">${esc(inProg[0].lesson)} — còn ${(inProg[0].count - inProg[0].done)} câu chưa trả lời</div>
      </div>
      <button class="btn primary" id="pl-resume">Tiếp tục</button>
    </div>` : ''}
    <div class="section" id="lesson-list">${rowsHtml}</div>

    <div class="section card">
      <div class="adv-head">
        <b>Luyện theo bộ lọc</b>
        <button class="btn small ghost" id="adv-toggle">Mở bộ lọc nâng cao</button>
      </div>
      <div id="adv-body" hidden>
        <div class="muted" style="margin:6px 0 12px">Chọn tự do theo chủ đề / độ khó / loại câu hỏi — phiên này không lưu tiến độ theo bài.</div>
        <div class="filters adv-filters">
          <div class="field"><label>Bài học</label>
            <select id="f-lesson"><option value="">Tất cả</option>${state.index.map(i => `<option>${esc(i.lesson)}</option>`).join('')}</select></div>
          <div class="field"><label>Chủ đề</label>
            <select id="f-topic"><option value="">Tất cả</option>${[...new Set(state.questions.map(q => q.topic))].sort().map(t => `<option>${esc(t)}</option>`).join('')}</select></div>
          <div class="field"><label>Độ khó</label>
            <select id="f-diff"><option value="">Tất cả</option>${Object.entries(DIFF).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></div>
          <div class="field"><label>Loại</label>
            <select id="f-type"><option value="">Tất cả</option>${Object.entries(TYPE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
          <div class="field"><label>Số câu</label><input id="f-count" type="number" min="1" max="80" value="10"></div>
          <button class="btn primary" id="adv-start">Bắt đầu</button>
        </div>
        <div class="toggle-row">
          <label><input type="radio" name="p-sol" value="after" checked> Giải thích ngay sau mỗi câu</label>
          <label><input type="radio" name="p-sol" value="end"> Giải thích khi kết thúc</label>
        </div>
        <div class="muted" id="adv-match" style="margin-top:10px"></div>
      </div>
    </div>`;

  const startLesson = lesson => {
    const rec = loadPracticeRecord(lesson);
    const qs = state.questions.filter(q => q.lesson === lesson);
    // resume at the first unanswered question (fall back to saved pos)
    let pos = rec ? Math.min(rec.pos || 0, Math.max(0, qs.length - 1)) : 0;
    if (rec) {
      const firstUn = qs.findIndex(q => rec.answers[q.id] == null);
      pos = firstUn >= 0 ? firstUn : pos;
    }
    state.practice = {
      mode: 'lesson', sessionKey: lesson, label: lesson,
      queue: qs, pos,
      answers: rec ? { ...rec.answers } : {},
      flags: new Set(store.get('flags', [])),
      showSolution: rec ? (rec.sol || 'after') : 'after',
      finished: false,
    };
    renderPractice();
  };

  const bind = () => {
    $$('.track-tab', app).forEach(b => b.addEventListener('click', () => {
      state.practiceTrack = b.dataset.track;
      renderPracticeSetup();
    }));
    $$('.lesson-card', app).forEach(card => card.addEventListener('click', e => {
      if (e.target.closest('button')) return; // buttons handle themselves
      startLesson(card.dataset.card);
    }));
    $$('[data-start]', app).forEach(b => b.addEventListener('click', () => {
      const lesson = b.dataset.start;
      const row = rows.find(r => r.lesson === lesson);
      if (row && row.isDone) clearPracticeRecord(lesson); // "Làm lại" on a finished lesson restarts clean
      startLesson(lesson);
    }));
    $$('[data-reset]', app).forEach(b => b.addEventListener('click', () => {
      clearPracticeRecord(b.dataset.reset);
      startLesson(b.dataset.reset); // "Làm lại từ đầu" restarts immediately with a clean record
    }));
    $$('[data-review]', app).forEach(b => b.addEventListener('click', () => {
      const qs = state.questions.filter(q => q.lesson === b.dataset.review);
      const rec = loadPracticeRecord(b.dataset.review) || { answers: {} };
      const wrongIds = qs.filter(q => rec.answers[q.id] != null && rec.answers[q.id] !== q.correct_answer).map(q => q.id);
      if (!wrongIds.length) return toast('Bài này chưa có câu nào sai 🎉');
      state.review.queue = wrongIds; state.review.pos = 0; state.review.answers = {};
      renderReview();
    }));
    $('#pl-resume')?.addEventListener('click', () => startLesson(inProg[0].lesson));
    // advanced filter drill
    const advMatch = () => {
      const l = $('#f-lesson').value, t = $('#f-topic').value, d = $('#f-diff').value, ty = $('#f-type').value;
      const n = state.questions.filter(q =>
        (!l || q.lesson === l) && (!t || q.topic === t) && (!d || q.difficulty === d) && (!ty || q.question_type === ty)).length;
      $('#adv-match').textContent = `${n} câu khớp bộ lọc.`;
    };
    ['f-lesson', 'f-topic', 'f-diff', 'f-type'].forEach(id => $('#' + id).addEventListener('change', advMatch));
    advMatch();
    $('#adv-toggle').addEventListener('click', () => {
      const el = $('#adv-body'); el.hidden = !el.hidden;
      $('#adv-toggle').textContent = el.hidden ? 'Mở bộ lọc nâng cao' : 'Đóng bộ lọc nâng cao';
    });
    $('#adv-start').addEventListener('click', () => {
      const l = $('#f-lesson').value, t = $('#f-topic').value, d = $('#f-diff').value, ty = $('#f-type').value;
      const count = Math.max(1, Math.min(80, parseInt($('#f-count').value) || 10));
      const pool = state.questions.filter(q =>
        (!l || q.lesson === l) && (!t || q.topic === t) && (!d || q.difficulty === d) && (!ty || q.question_type === ty));
      if (!pool.length) return toast('Không có câu nào khớp bộ lọc — nới lỏng điều kiện nhé.');
      state.practice = {
        mode: 'advanced', sessionKey: null, label: 'Luyện theo bộ lọc',
        queue: pick(pool, count), pos: 0, answers: {}, flags: new Set(store.get('flags', [])),
        showSolution: document.querySelector('input[name=p-sol]:checked').value, finished: false,
      };
      renderPractice();
    });
  };
  bind();
}

function startExamLikeNav(classes) {
  // shared: class list for a sidebar qnav button
  return classes.join(' ');
}

function renderPractice() {
  const p = state.practice;
  if (p.finished || p.pos >= p.queue.length) return renderPracticeResult();
  const q = p.queue[p.pos];
  const answered = p.answers[q.id] != null;
  const revealed = answered && p.showSolution === 'after';

  // sidebar navigator
  const navBtns = p.queue.map((qq, i) => {
    const ans = p.answers[qq.id];
    let cls = 'qnav';
    if (i === p.pos) cls += ' current';
    if (ans != null) {
      if (p.showSolution === 'after') cls += ans === qq.correct_answer ? ' ok' : ' bad';
      else cls += ' answered';
    }
    if (p.flags.has(qq.id)) cls += ' has-flag';
    return `<button class="${cls}" data-jump="${i}" title="Câu ${i + 1}${p.flags.has(qq.id) ? ' · 🚩 đánh dấu' : ''}">${i + 1}</button>`;
  }).join('');
  const doneN = Object.keys(p.answers).length;
  const correctN = p.queue.filter(qq => p.answers[qq.id] === qq.correct_answer).length;

  app.innerHTML = `
    <div class="practice-layout">
      <main class="pl-main">
        <div class="section card">
          <div class="exam-head">
            <div><span class="chip topic">${esc(p.label)}</span></div>
            <div class="muted">Câu ${p.pos + 1}/${p.queue.length} · Đã trả lời <b>${doneN}/${p.queue.length}</b></div>
          </div>
          <div class="progress" style="margin-bottom:14px"><div style="width:${Math.round(100 * doneN / p.queue.length)}%"></div></div>
          <div class="q-meta">${chipType(q.question_type)}${chipDiff(q.difficulty)}${chipTopic(q.topic)}</div>
          <div class="q-text">${esc(q.question)}</div>
          <div id="opts">${Object.entries(q.options).map(([k, v]) => `
            <button class="opt ${revealed ? (k === q.correct_answer ? 'correct' : k === p.answers[q.id] ? 'wrong' : 'missed') : (answered ? 'selected' : '')}"
              data-k="${k}" ${answered ? 'disabled' : ''}><span class="key">${k}</span><span>${esc(v)}</span></button>`).join('')}</div>
          <div id="fb"></div>
          <div class="toggle-row" style="border-top:1px solid var(--line); padding-top:14px; margin-top:16px">
            <button class="btn small" id="p-flag">🚩 ${p.flags.has(q.id) ? 'Bỏ đánh dấu' : 'Đánh dấu ôn lại'}</button>
            ${p.pos > 0 ? '<button class="btn small ghost" id="p-prev">← Câu trước</button>' : ''}
            ${p.pos < p.queue.length - 1 ? '<button class="btn primary" id="p-next" style="margin-left:auto">Câu sau →</button>'
              : '<button class="btn success" id="p-finish" style="margin-left:auto">Kết thúc & xem kết quả</button>'}
          </div>
        </div>
      </main>
      <aside class="pl-side">
        <div class="card side-card">
          <h3>Bảng câu hỏi</h3>
          <div class="qgrid side-grid">${navBtns}</div>
          <div class="legend muted">
            <span><i class="lg lg-ok"></i>đúng</span><span><i class="lg lg-bad"></i>sai</span>
            <span><i class="lg lg-ans"></i>đã làm</span><span><i class="lg lg-cur"></i>đang xem</span>
          </div>
          <div class="muted side-stat">Đúng <b>${correctN}</b> · Đã làm <b>${doneN}/${p.queue.length}</b></div>
          <button class="btn success" id="p-finish-side" style="width:100%">Kết thúc & xem kết quả</button>
          <button class="btn ghost" id="p-exit" style="width:100%">Lưu & thoát về danh sách</button>
        </div>
      </aside>
    </div>`;

  // feedback if revealed
  if (revealed) showPracticeFeedback(q, p.answers[q.id]);

  const persist = () => {
    if (p.mode === 'lesson' && p.sessionKey) {
      savePracticeRecord(p.sessionKey, { answers: p.answers, pos: p.pos, sol: p.showSolution });
    }
  };

  $$('#opts .opt', app).forEach(b => b.addEventListener('click', () => {
    if (p.answers[q.id] != null) return;
    p.answers[q.id] = b.dataset.k;
    const seen = store.get('seenIds', []);
    if (!seen.includes(q.id)) { seen.push(q.id); store.set('seenIds', seen.slice(-800)); }
    if (b.dataset.k !== q.correct_answer) {
      const wb = store.get('wrongBook', {}); wb[q.id] = (wb[q.id] || 0) + 1; store.set('wrongBook', wb);
    }
    persist();
    renderPractice();
  }));
  $('#p-flag').addEventListener('click', () => {
    p.flags.has(q.id) ? p.flags.delete(q.id) : p.flags.add(q.id);
    const fl = store.get('flags', []);
    if (p.flags.has(q.id)) { if (!fl.includes(q.id)) fl.push(q.id); }
    else { const i = fl.indexOf(q.id); if (i >= 0) fl.splice(i, 1); }
    store.set('flags', fl);
    persist();
    renderPractice();
  });
  $('#p-prev')?.addEventListener('click', () => { p.pos--; persist(); renderPractice(); });
  $('#p-next')?.addEventListener('click', () => { p.pos++; persist(); renderPractice(); });
  $$('.qnav[data-jump]', app).forEach(b => b.addEventListener('click', () => { p.pos = +b.dataset.jump; persist(); renderPractice(); }));
  $('#p-finish')?.addEventListener('click', () => { p.finished = true; renderPracticeResult(); });
  $('#p-finish-side').addEventListener('click', () => { p.finished = true; renderPracticeResult(); });
  $('#p-exit').addEventListener('click', () => {
    p.finished = true; p.queue = []; // back to setup; lesson progress already saved
    renderPracticeSetup();
  });
  if (revealed) math($('#fb'));
}

function showPracticeFeedback(q, ans) {
  const ok = ans === q.correct_answer;
  const fb = $('#fb');
  fb.innerHTML = `
    <div class="feedback ${ok ? 'ok' : 'no'}">
      <div class="fb-title">${ok ? '✅ Chính xác!' : `❌ Chưa đúng — đáp án là ${q.correct_answer}`}</div>
      <div>${esc(q.explanation)}</div>
      ${q.formula ? `<div class="formula-box" style="margin-top:10px">$$${esc(q.formula)}$$</div>` : ''}
      ${q.solution_steps?.length ? `<b style="font-size:13.5px">Các bước:</b><ul class="steps">${q.solution_steps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
      <div class="src">📎 Nguồn: ${esc(q.source_file)} — ${esc(q.source_slide)}</div>
    </div>`;
  math(fb);
}

function renderPracticeResult() {
  const p = state.practice;
  const ids = p.queue.map(q => q.id);
  const isCor = id => {
    const q = state.questions.find(x => x.id === id);
    return p.answers[id] === q.correct_answer;
  };
  const correct = ids.filter(isCor).length;
  const answeredN = ids.filter(id => p.answers[id] != null).length;
  const wrongIds = ids.filter(id => p.answers[id] != null && !isCor(id));

  if (ids.length) {
    const per = perLessonOf(ids, isCor);
    recordSession({ mode: `Luyện tập · ${p.label}`, date: Date.now(), total: ids.length, correct,
      perLesson: per, wrongIds });
  }

  app.innerHTML = `
    <div class="section card result-head">
      <h1>Kết quả luyện tập</h1>
      <div class="muted">${esc(p.label)}</div>
      <div class="stat stat-hero"><div class="num" style="font-size:40px; color:${correct / Math.max(1, ids.length) >= .7 ? 'var(--accent)' : 'var(--warn)'}">${correct}/${ids.length}</div><div class="lbl">${Math.round(100 * correct / Math.max(1, ids.length))}% chính xác · trả lời ${answeredN}/${ids.length}</div></div>
      <div>
        ${p.mode === 'lesson' ? '<button class="btn primary" id="r-back-list">Về danh sách bài học</button>' : '<button class="btn primary" id="r-again">Luyện tiếp</button>'}
        <button class="btn" id="r-review">Ôn lại ${wrongIds.length} câu sai</button>
        <button class="btn ghost" id="r-home">Về tổng quan</button>
      </div>
    </div>
    <div class="section card">
      <h2>Chi tiết từng câu</h2>
      ${p.queue.map((q, i) => {
        const ans = p.answers[q.id]; const ok = ans === q.correct_answer;
        return `<div style="border-top:1px solid var(--line); padding:14px 0">
          <div class="q-meta">${chipType(q.question_type)}${chipDiff(q.difficulty)}<span class="muted">Câu ${i + 1}</span></div>
          <div class="q-text" style="font-size:15.5px">${esc(q.question)}</div>
          ${ans == null ? '<div class="feedback no" style="margin:0 0 6px">— Chưa trả lời</div>'
            : ok ? '<div class="feedback ok" style="margin:0 0 6px">✅ Bạn trả lời đúng.</div>'
            : `<div class="feedback no" style="margin:0 0 6px">❌ Bạn chọn ${ans} · Đáp án: <b>${q.correct_answer}</b></div>`}
          <details><summary class="btn small ghost" style="display:inline-flex">Xem giải thích & nguồn</summary>
            <div class="feedback ${ok ? 'ok' : 'no'}" style="margin-top:8px">${esc(q.explanation)}
              ${q.formula ? `<div class="formula-box" style="margin-top:8px">$$${esc(q.formula)}$$</div>` : ''}
              ${q.solution_steps?.length ? `<ul class="steps">${q.solution_steps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
              <div class="src">📎 ${esc(q.source_file)} — ${esc(q.source_slide)}</div></div>
          </details>
        </div>`;
      }).join('')}
    </div>`;
  math(app);

  $('#r-back-list')?.addEventListener('click', () => { p.queue = []; renderPracticeSetup(); });
  $('#r-again')?.addEventListener('click', () => { state.practice = { queue: [], pos: 0, answers: {}, flags: new Set(), showSolution: 'after', sessionKey: null, label: '', finished: false }; renderPracticeSetup(); });
  $('#r-review').addEventListener('click', () => {
    if (!wrongIds.length) return toast('Không có câu nào sai 🎉');
    state.review.queue = wrongIds; state.review.pos = 0; state.review.answers = {}; renderReview();
  });
  $('#r-home').addEventListener('click', () => setView('dashboard'));
}

/* ================= EXAM ================= */
/* ================= EXAM ================= */
function renderExamGate() {
  stopExamTimer();
  if (state.exam.submitted && state.exam.result) return renderExamResult();
  const snap = loadExamSnapshot();
  const resumeBox = snap && !snap.expired ? `
    <div class="section card resume-strip">
      <div>
        <b>Đang có bài thi dở</b>
        <div class="muted">${snap.snap.queue.length} câu · còn ${Math.max(0, Math.round((snap.snap.endsAt - Date.now()) / 60000))} phút · đã trả lời ${Object.keys(snap.snap.answers).length} câu. Tiếp tục nhé — hết giờ hệ thống sẽ tự nộp.</div>
      </div>
      <div>
        <button class="btn primary" id="e-resume">Tiếp tục bài thi</button>
        <button class="btn ghost small" id="e-discard">Bỏ bài thi này</button>
      </div>
    </div>` : '';
  app.innerHTML = `
    ${resumeBox}
    <div class="section"><h1>Thi thử</h1>
      <div class="muted">Đề gồm câu hỏi ngẫu nhiên theo cấu hình. Trong lúc thi không xem được đáp án; hệ thống tự chấm khi hết giờ hoặc nộp bài. Reload giữa chừng: tiến độ và đồng hồ được giữ, quay lại đây để tiếp tục.</div></div>
    <div class="section card">
      <div class="filters" style="grid-template-columns:repeat(4,1fr) auto">
        <div class="field"><label>Bài học</label>
          <select id="e-lesson"><option value="">Trộn tất cả</option>${state.index.map(i => `<option>${esc(i.lesson)}</option>`).join('')}</select></div>
        <div class="field"><label>Số câu</label><input id="e-count" type="number" min="5" max="80" value="20"></div>
        <div class="field"><label>Thời gian (phút)</label><input id="e-min" type="number" min="5" max="180" value="45"></div>
        <div class="field"><label>Độ khó</label>
          <select id="e-diff"><option value="">Tất cả</option>${Object.entries(DIFF).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></div>
        <button class="btn primary" id="e-start">Bắt đầu thi</button>
      </div>
    </div>`;
  $('#e-resume')?.addEventListener('click', () => {
    const s2 = loadExamSnapshot();
    if (!s2 || s2.expired) { toast('Bài thi đã hết giờ — không tiếp tục được.'); clearExamSnapshot(); return renderExamGate(); }
    state.exam = { queue: s2.snap.queue, pos: s2.snap.pos, answers: { ...s2.snap.answers }, flags: new Set(s2.snap.flags), endsAt: s2.snap.endsAt, timerId: null, minutes: s2.snap.minutes, submitted: false, result: null };
    renderExam();
  });
  $('#e-discard')?.addEventListener('click', () => {
    if (!confirm('Bỏ bài thi đang dở? Đáp án đã làm sẽ mất.')) return;
    clearExamSnapshot();
    renderExamGate();
  });
  $('#e-start').addEventListener('click', () => {
    const l = $('#e-lesson').value, d = $('#e-diff').value;
    const n = Math.max(5, Math.min(80, parseInt($('#e-count').value) || 20));
    const m = Math.max(5, Math.min(180, parseInt($('#e-min').value) || 45));
    const pool = state.questions.filter(q => (!l || q.lesson === l) && (!d || q.difficulty === d));
    if (pool.length < Math.min(5, n)) return toast('Pool quá nhỏ — chọn lại phạm vi.');
    clearExamSnapshot();
    state.exam = { queue: pick(pool, n), pos: 0, answers: {}, flags: new Set(), endsAt: Date.now() + m * 60000, timerId: null, minutes: m, submitted: false, result: null };
    renderExam();
  });
}

function renderExam() {
  const e = state.exam;
  if (e.submitted) return renderExamResult();
  if (e.pos >= e.queue.length) e.pos = e.queue.length - 1;
  const q = e.queue[e.pos];
  const answeredCount = Object.keys(e.answers).length;
  app.innerHTML = `
    <div class="section card">
      <div class="exam-head">
        <div class="timer" id="timer">--:--</div>
        <div class="muted">Đã trả lời <b>${answeredCount}/${e.queue.length}</b> · Câu ${e.pos + 1}</div>
        <button class="btn success" id="e-submit">Nộp bài</button>
      </div>
      <div class="progress" style="margin-bottom:14px"><div style="width:${Math.round(100 * answeredCount / e.queue.length)}%"></div></div>
      <div class="q-meta"><span class="chip topic">${esc(q.lesson)}</span></div>
      <div class="q-text">${esc(q.question)}</div>
      <div id="opts">${Object.entries(q.options).map(([k, v]) => `
        <button class="opt ${e.answers[q.id] === k ? 'selected' : ''}" data-k="${k}"><span class="key">${k}</span><span>${esc(v)}</span></button>`).join('')}</div>
      <div class="toggle-row" style="border-top:1px solid var(--line); padding-top:14px; margin-top:16px">
        <button class="btn small" id="e-flag">🚩 Đánh dấu xem lại</button>
        ${e.pos > 0 ? '<button class="btn small ghost" id="e-prev">← Trước</button>' : ''}
        ${e.pos < e.queue.length - 1 ? '<button class="btn primary" id="e-next" style="margin-left:auto">Sau →</button>' : ''}
      </div>
    </div>
    <div class="section card">
      <h3>Bảng câu hỏi</h3>
      <div class="qgrid">${e.queue.map((qq, i) => `
        <button class="qnav ${i === e.pos ? 'current' : ''} ${e.answers[qq.id] != null ? 'answered' : ''} ${e.flags.has(qq.id) ? 'has-flag' : ''}" data-i="${i}" title="Câu ${i + 1}${e.flags.has(qq.id) ? ' · 🚩 đánh dấu' : ''}">${i + 1}</button>`).join('')}</div>
      <div class="muted" style="margin-top:10px">Ô xanh = đã trả lời · chấm vàng = đánh dấu xem lại</div>
    </div>`;
  $$('#opts .opt', app).forEach(b => b.addEventListener('click', () => {
    e.answers[q.id] = b.dataset.k; saveExamSnapshot(); renderExam();
  }));
  $('#e-flag').addEventListener('click', () => { e.flags.has(q.id) ? e.flags.delete(q.id) : e.flags.add(q.id); saveExamSnapshot(); renderExam(); });
  $('#e-prev')?.addEventListener('click', () => { e.pos--; saveExamSnapshot(); renderExam(); });
  $('#e-next')?.addEventListener('click', () => { e.pos++; saveExamSnapshot(); renderExam(); });
  $$('.qnav', app).forEach(b => b.addEventListener('click', () => { e.pos = +b.dataset.i; saveExamSnapshot(); renderExam(); }));
  $('#e-submit').addEventListener('click', () => {
    const remain = e.queue.length - Object.keys(e.answers).length;
    if (remain > 0 && !confirm(`Còn ${remain} câu chưa trả lời. Nộp bài luôn?`)) return;
    submitExam();
  });
  saveExamSnapshot();
  startExamTimer();
}

/* ---------- Exam session snapshot (giữ bài khi reload giữa chừng) ---------- */
const EXAM_SNAP = 'examSnapshot';
function saveExamSnapshot() {
  const e = state.exam;
  if (!e.queue.length || e.submitted) { store.set(EXAM_SNAP, null); return; }
  store.set(EXAM_SNAP, {
    ids: e.queue.map(q => q.id),
    answers: e.answers,
    flags: [...e.flags],
    pos: e.pos,
    endsAt: e.endsAt,
    minutes: e.minutes,
    ts: Date.now(),
  });
}
function loadExamSnapshot() {
  const s = store.get(EXAM_SNAP, null);
  if (!s || !s.ids?.length) return null;
  const qs = s.ids.map(id => state.questions.find(q => q.id === id)).filter(Boolean);
  if (qs.length < s.ids.length * 0.9) return null;   // bank changed → bỏ snapshot cũ
  // hết giờ từ trước → không khôi phục (sẽ tự nộp với đáp án đã chọn)
  if (Date.now() >= s.endsAt) return { expired: true, snap: s };
  return { expired: false, snap: { ...s, queue: qs } };
}
function clearExamSnapshot() { store.set(EXAM_SNAP, null); }

function startExamTimer() {
  stopExamTimer();
  const tick = () => {
    const el = $('#timer'); if (!el) return stopExamTimer();
    const ms = state.exam.endsAt - Date.now();
    if (ms <= 0) { el.textContent = '00:00'; toast('⏰ Hết giờ! Tự động nộp bài.'); stopExamTimer(); return submitExam(); }
    const s = Math.floor(ms / 1000);
    el.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    if (s <= 120) el.classList.add('danger');
  };
  tick();
  state.exam.timerId = setInterval(tick, 1000);
}
function stopExamTimer() { if (state.exam.timerId) { clearInterval(state.exam.timerId); state.exam.timerId = null; } }

function submitExam() {
  const e = state.exam;
  stopExamTimer();
  const isCor = id => e.answers[id] === state.questions.find(q => q.id === id).correct_answer;
  const ids = e.queue.map(q => q.id);
  const correct = ids.filter(isCor).length;
  const per = perLessonOf(ids, isCor);
  const wrongIds = ids.filter(id => !isCor(id));
  const perDiff = {};
  for (const q of e.queue) {
    perDiff[q.difficulty] ??= { total: 0, correct: 0 };
    perDiff[q.difficulty].total++;
    if (isCor(q.id)) perDiff[q.difficulty].correct++;
  }
  recordSession({ mode: `Thi thử (${e.minutes}p)`, date: Date.now(), total: ids.length, correct, perLesson: per, wrongIds });
  const seen = store.get('seenIds', []);
  ids.forEach(id => { if (!seen.includes(id)) seen.push(id); });
  store.set('seenIds', seen.slice(-800));
  const wb = store.get('wrongBook', {});
  wrongIds.forEach(id => { wb[id] = (wb[id] || 0) + 1; });
  store.set('wrongBook', wb);
  e.result = { correct, total: ids.length, per, perDiff, wrongIds, elapsedMs: e.minutes * 60000 - (e.endsAt - Date.now()) };
  e.submitted = true;
  clearExamSnapshot();
  renderExamResult();
}

function renderExamResult() {
  const e = state.exam;
  const r = e.result || { correct: 0, total: 0, per: {}, perDiff: {}, wrongIds: [], elapsedMs: 0 };
  const pct = r.total ? Math.round(100 * r.correct / r.total) : 0;
  const grade = pct >= 90 ? 'Xuất sắc' : pct >= 80 ? 'Giỏi' : pct >= 65 ? 'Khá' : pct >= 50 ? 'Trung bình' : 'Cần ôn thêm';
  app.innerHTML = `
    <div class="section card result-head">
      <h1>Kết quả thi thử</h1>
      <div class="stat stat-hero">
        <div class="num" style="font-size:44px; color:${pct >= 65 ? 'var(--accent)' : pct >= 50 ? 'var(--warn)' : 'var(--danger)'}">${r.correct}/${r.total}</div>
        <div class="lbl">${pct}% — ${grade}</div>
      </div>
      <div class="muted">Thời gian làm bài: ${Math.max(0, Math.round(r.elapsedMs / 60000))} phút</div>
      <div style="margin-top:14px">
        <button class="btn primary" id="er-review">Ôn lại ${r.wrongIds.length} câu sai</button>
        <button class="btn" id="er-again">Thi lại</button>
      </div>
    </div>
    <div class="section grid grid-2">
      <div class="card"><h2>Theo bài học</h2>
        <table class="result-table"><thead><tr><th>Bài học</th><th>Đúng/Tổng</th><th>%</th></tr></thead><tbody>
        ${Object.entries(r.per).map(([l, s]) => `<tr><td>${esc(l)}</td><td>${s.correct}/${s.total}</td><td><b>${Math.round(100 * s.correct / s.total)}%</b></td></tr>`).join('')}
        </tbody></table></div>
      <div class="card"><h2>Theo độ khó</h2>
        <table class="result-table"><thead><tr><th>Độ khó</th><th>Đúng/Tổng</th><th>%</th></tr></thead><tbody>
        ${Object.entries(r.perDiff).map(([d, s]) => `<tr><td>${DIFF[d]?.label || d}</td><td>${s.correct}/${s.total}</td><td><b>${Math.round(100 * s.correct / s.total)}%</b></td></tr>`).join('')}
        </tbody></table></div>
    </div>
    <div class="section card">
      <h2>Chi tiết từng câu</h2>
      ${e.queue.map((q, i) => {
        const ans = e.answers[q.id]; const ok = ans === q.correct_answer;
        return `<div style="border-top:1px solid var(--line); padding:14px 0">
          <div class="q-meta">${chipType(q.question_type)}${chipDiff(q.difficulty)}<span class="muted">Câu ${i + 1}</span></div>
          <div class="q-text" style="font-size:15.5px">${esc(q.question)}</div>
          ${ok ? '<div class="feedback ok" style="margin:0 0 6px">✅ Bạn trả lời đúng.</div>'
            : `<div class="feedback no" style="margin:0 0 6px">❌ Bạn chọn ${ans || '— (bỏ trống)'} · Đáp án: <b>${q.correct_answer}</b></div>`}
          <details><summary class="btn small ghost" style="display:inline-flex">Xem giải thích & nguồn</summary>
            <div class="feedback ${ok ? 'ok' : 'no'}" style="margin-top:8px">${esc(q.explanation)}
              ${q.formula ? `<div class="formula-box" style="margin-top:8px">$$${esc(q.formula)}$$</div>` : ''}
              ${q.solution_steps?.length ? `<ul class="steps">${q.solution_steps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
              <div class="src">📎 ${esc(q.source_file)} — ${esc(q.source_slide)}</div></div>
          </details>
        </div>`;
      }).join('')}
    </div>`;
  math(app);
  $('#er-review').addEventListener('click', () => {
    if (!r.wrongIds.length) return toast('Không có câu nào sai 🎉');
    state.review.queue = r.wrongIds; state.review.pos = 0; state.review.answers = {}; renderReview();
  });
  $('#er-again').addEventListener('click', renderExamGate);
}

/* ================= REVIEW ================= */
/* ---------- Review session snapshot (giữ phiên ôn lại khi reload) ---------- */
const RV_SNAP = 'reviewSession';
function saveReviewSnapshot() {
  const rv = state.review;
  if (!rv.queue.length) { store.set(RV_SNAP, null); return; }
  store.set(RV_SNAP, { queue: rv.queue, pos: rv.pos, answers: rv.answers, ts: Date.now() });
}
function loadReviewSnapshot() {
  const s = store.get(RV_SNAP, null);
  if (!s || !s.queue?.length) return null;
  const queue = s.queue.filter(id => state.questions.some(q => q.id === id));
  if (!queue.length) return null;
  return { queue, pos: Math.min(s.pos || 0, queue.length - 1), answers: s.answers || {} };
}
function clearReviewSnapshot() { store.set(RV_SNAP, null); }

function renderReviewGate() {
  const flags = store.get('flags', []);
  const wrong = store.get('wrongBook', {});
  const wrongIds = Object.keys(wrong).filter(id => state.questions.some(q => q.id === id));
  const rvSnap = loadReviewSnapshot();
  const resumeBox = rvSnap ? `
    <div class="section card resume-strip">
      <div>
        <b>Đang có phiên ôn lại dở</b>
        <div class="muted">${rvSnap.queue.length} câu trong phiên · đã trả lời ${Object.keys(rvSnap.answers).length} câu.</div>
      </div>
      <button class="btn primary" id="rv-resume">Tiếp tục ôn lại</button>
    </div>` : '';
  app.innerHTML = `
    ${resumeBox}
    <div class="section"><h1>Ôn lại</h1>
      <div class="muted">Làm lại các câu đã sai hoặc bạn đã đánh dấu 🚩. Trả lời đúng 2 lần liên tiếp sẽ tự gở khỏi sổ sai.</div></div>
    <div class="section grid grid-2">
      <div class="card" style="text-align:center">
        <h3>❌ Câu đã làm sai</h3>
        <p class="muted" style="margin:8px 0 14px">${wrongIds.length} câu trong sổ sai</p>
        <button class="btn primary" id="rv-wrong" ${wrongIds.length ? '' : 'disabled'}>Ôn câu sai</button>
      </div>
      <div class="card" style="text-align:center">
        <h3>🚩 Câu đã đánh dấu</h3>
        <p class="muted" style="margin:8px 0 14px">${flags.length} câu được đánh dấu</p>
        <button class="btn primary" id="rv-flag" ${flags.length ? '' : 'disabled'}>Ôn câu đánh dấu</button>
      </div>
    </div>
    ${(!wrongIds.length && !flags.length) ? `<div class="empty"><div class="icon">🌿</div>Chưa có câu nào cần ôn.<br>Hãy luyện tập hoặc thi thử trước — sai ở đâu sẽ tự vào đây.</div>` : ''}`;
  $('#rv-resume')?.addEventListener('click', () => {
    const s2 = loadReviewSnapshot();
    if (!s2) return renderReviewGate();
    state.review = { queue: s2.queue, pos: s2.pos, answers: { ...s2.answers } };
    renderReview();
  });
  $('#rv-wrong')?.addEventListener('click', () => {
    state.review.queue = shuffle(wrongIds); state.review.pos = 0; state.review.answers = {}; renderReview();
  });
  $('#rv-flag')?.addEventListener('click', () => {
    state.review.queue = shuffle(flags.filter(id => state.questions.some(q => q.id === id)));
    state.review.pos = 0; state.review.answers = {}; renderReview();
  });
}

function renderReview() {
  const rv = state.review;
  if (!rv.queue.length || rv.pos >= rv.queue.length) return renderReviewResult();
  const q = state.questions.find(x => x.id === rv.queue[rv.pos]);
  const answered = rv.answers[q.id] != null;
  app.innerHTML = `
    <div class="section card">
      <div class="exam-head">
        <span class="chip topic">${esc(q.lesson)}</span>
        <div class="muted">Ôn lại ${rv.pos + 1}/${rv.queue.length}</div>
      </div>
      <div class="q-meta">${chipType(q.question_type)}${chipDiff(q.difficulty)}${chipTopic(q.topic)}</div>
      <div class="q-text">${esc(q.question)}</div>
      <div id="opts">${Object.entries(q.options).map(([k, v]) => `
        <button class="opt ${answered ? (k === q.correct_answer ? 'correct' : k === rv.answers[q.id] ? 'wrong' : 'missed') : ''}"
          data-k="${k}" ${answered ? 'disabled' : ''}><span class="key">${k}</span><span>${esc(v)}</span></button>`).join('')}</div>
      <div id="fb"></div>
      <div class="toggle-row" style="border-top:1px solid var(--line); padding-top:14px; margin-top:16px">
        <button class="btn small ghost" id="rv-unflag">Bỏ khỏi sổ sai</button>
        ${rv.pos > 0 ? '<button class="btn small ghost" id="rv-prev">← Trước</button>' : ''}
        <button class="btn primary" id="rv-next" style="margin-left:auto">${rv.pos < rv.queue.length - 1 ? 'Tiếp →' : 'Xem tổng kết'}</button>
      </div>
    </div>`;
  if (answered) showReviewFeedback(q, rv.answers[q.id]);
  $$('#opts .opt', app).forEach(b => b.addEventListener('click', () => {
    if (rv.answers[q.id] != null) return;
    rv.answers[q.id] = b.dataset.k;
    saveReviewSnapshot();
    renderReview();
  }));
  $('#rv-unflag').addEventListener('click', () => {
    const wb = store.get('wrongBook', {}); delete wb[q.id]; store.set('wrongBook', wb);
    const fl = store.get('flags', []); const i = fl.indexOf(q.id); if (i >= 0) fl.splice(i, 1); store.set('flags', fl);
    toast('Đã gở khỏi sổ ôn lại.');
    rv.queue.splice(rv.pos, 1);
    saveReviewSnapshot();
    if (!rv.queue.length) { clearReviewSnapshot(); return renderReviewResult(); }
    renderReview();
  });
  $('#rv-prev')?.addEventListener('click', () => { rv.pos--; saveReviewSnapshot(); renderReview(); });
  $('#rv-next').addEventListener('click', () => { rv.pos++; saveReviewSnapshot(); renderReview(); });
  if (answered) math($('#fb'));
}

function showReviewFeedback(q, ans) {
  const ok = ans === q.correct_answer;
  $('#fb').innerHTML = `
    <div class="feedback ${ok ? 'ok' : 'no'}">
      <div class="fb-title">${ok ? '✅ Đúng rồi!' : `❌ Chưa đúng — đáp án là ${q.correct_answer}`}</div>
      <div>${esc(q.explanation)}</div>
      ${q.formula ? `<div class="formula-box" style="margin-top:10px">$$${esc(q.formula)}$$</div>` : ''}
      ${q.solution_steps?.length ? `<ul class="steps">${q.solution_steps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
      <div class="src">📎 Nguồn: ${esc(q.source_file)} — ${esc(q.source_slide)}</div>
    </div>`;
}

function renderReviewResult() {
  const rv = state.review;
  const ids = rv.queue.map(id => rv.answers[id] != null ? id : null).filter(Boolean);
  const isCor = id => rv.answers[id] === state.questions.find(q => q.id === id).correct_answer;
  const correct = ids.filter(isCor).length;
  if (ids.length) {
    const per = perLessonOf(ids, isCor);
    recordSession({ mode: 'Ôn lại', date: Date.now(), total: ids.length, correct, perLesson: per, wrongIds: ids.filter(id => !isCor(id)) });
  }
  app.innerHTML = `
    <div class="section card result-head">
      <h1>Tổng kết ôn lại</h1>
      <div class="stat stat-hero">
        <div class="num" style="font-size:40px; color:${ids.length && correct / ids.length >= .7 ? 'var(--accent)' : 'var(--warn)'}">${correct}/${ids.length || 0}</div>
        <div class="lbl">${ids.length ? Math.round(100 * correct / ids.length) + '% chính xác lần này' : 'Không có câu nào được làm'}</div>
      </div>
      <div><button class="btn primary" id="rr-back">Về trang ôn lại</button></div>
    </div>`;
  $('#rr-back').addEventListener('click', () => {
    // auto-remove from wrong book those answered correctly this round
    const wb = store.get('wrongBook', {});
    ids.filter(isCor).forEach(id => { if (wb[id] !== undefined) { wb[id]--; if (wb[id] <= 0) delete wb[id]; } });
    store.set('wrongBook', wb);
    renderReviewGate();
  });
}

/* ---------- Boot ---------- */
document.addEventListener('DOMContentLoaded', async () => {
  $$('.nav-btn').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
  window.addEventListener('hashchange', () => {
    const v = viewFromHash();
    if (v !== state.view) setView(v);
  });
  try {
    await loadData();
    $('#loading').remove();

    // restore an in-progress PRACTICE session: if the user was mid-lesson, jump straight back
    const all = store.get('practiceState', {});
    const inProg = Object.entries(all)
      .filter(([k, r]) => k.startsWith('lesson:') && r && Object.keys(r.answers || {}).length > 0)
      .map(([k, r]) => ({ lesson: k.slice(7), rec: r, ts: r.ts || 0 }))
      .sort((a, b) => b.ts - a.ts);
    const v = viewFromHash();
    if (v === 'practice' && inProg.length) {
      const lesson = inProg[0].lesson;
      const qs = state.questions.filter(q => q.lesson === lesson);
      if (qs.length) {
        const rec = inProg[0].rec;
        const firstUn = qs.findIndex(q => rec.answers[q.id] == null);
        state.practice = {
          mode: 'lesson', sessionKey: lesson, label: lesson,
          queue: qs, pos: firstUn >= 0 ? firstUn : Math.min(rec.pos || 0, qs.length - 1),
          answers: { ...rec.answers },
          flags: new Set(store.get('flags', [])),
          showSolution: rec.sol || 'after',
          finished: false,
        };
        setView('practice');
        toast(`Tiếp tục bài ${lesson} từ câu ${state.practice.pos + 1}.`);
        return;
      }
    }
    setView(v);
  } catch (err) {
    const el = $('#loading'); if (el) el.remove();
    app.innerHTML = `<div class="error-box"><b>⚠️ Lỗi tải dữ liệu:</b> ${esc(err.message)}<br><br>
      Hãy mở trang qua web server (VD: <code>python -m http.server</code>) thay vì mở file trực tiếp.</div>`;
  }
});

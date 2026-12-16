// 관리자 전용 학생 기록 계산 (roster/{id}: profile·memo·lessons·payments·billing)
// 수업료는 회차 묶음(기본 4회) 기준. 남은 회차 = 받은 회차 합 - 차감된 수업 수
(function (root) {
  var STATUS = {
    done:   { label: '수업',        use: true },
    makeup: { label: '보강',        use: true },
    absentc:{ label: '결석(차감)',  use: true },
    absent: { label: '결석(이월)',  use: false },
    cancel: { label: '취소',        use: false }
  };
  function list(obj) {
    return Object.keys(obj || {}).map(function (k) { var v = Object.assign({}, obj[k]); v.key = k; return v; });
  }
  function byDate(a, b) { return String(a.date || '').localeCompare(String(b.date || '')) || String(a.key).localeCompare(String(b.key)); }
  // r: roster/{id} 값 → 요약
  function summary(r) {
    r = r || {};
    var per = parseInt((r.billing && r.billing.per) || 4, 10) || 4;
    var pays = list(r.payments).sort(byDate);
    var lessons = list(r.lessons).sort(byDate);
    var paid = 0;
    pays.forEach(function (p) { paid += Math.max(0, parseInt(p.count, 10) || 0); });
    var used = 0;
    lessons.forEach(function (l) {
      var st = STATUS[l.status] || STATUS.done;
      if (st.use) { used++; l.seq = used; l.inBlock = ((used - 1) % per) + 1; } else { l.seq = null; l.inBlock = null; }
      l.label = st.label;
    });
    var left = paid - used;
    var state = left <= 0 ? 'due' : left <= 1 ? 'soon' : 'ok';
    var last = lessons.length ? lessons[lessons.length - 1] : null;
    return { per: per, paid: paid, used: used, left: left, state: state, lessons: lessons, payments: pays, lastLesson: last };
  }
  // 한 해 수업료 합계 (종합소득세 자료). amount가 있는 기록만 더함
  function yearIncome(rosterAll, names, year) {
    var rows = [], total = 0;
    Object.keys(rosterAll || {}).forEach(function (id) {
      list((rosterAll[id] || {}).payments).forEach(function (p) {
        if (String(p.date || '').slice(0, 4) !== String(year)) return;
        var amt = parseInt(p.amount, 10) || 0;
        total += amt;
        rows.push({ date: p.date, name: (names && names[id]) || id, count: parseInt(p.count, 10) || 0, amount: amt, method: p.method || '', note: p.note || '' });
      });
    });
    rows.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    return { rows: rows, total: total };
  }
  function csvCell(v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function incomeCsv(inc) {
    var out = ['받은 날,학생,회차,금액,방법,메모'];
    inc.rows.forEach(function (r) { out.push([r.date, r.name, r.count, r.amount, r.method, r.note].map(csvCell).join(',')); });
    out.push(['합계', '', '', inc.total, '', ''].map(csvCell).join(','));
    return '﻿' + out.join('\n');
  }
  // 보호자용 한 주 요약 문장 (from~to: YYYY-MM-DD)
  function parentReport(name, r, from, to) {
    var s = summary(r);
    var wk = s.lessons.filter(function (l) { return l.date >= from && l.date <= to; });
    var lines = [name + ' 학생 ' + from.slice(5).replace('-', '/') + '~' + to.slice(5).replace('-', '/') + ' 수업 안내'];
    if (!wk.length) lines.push('- 이번 주 수업 기록이 없습니다.');
    wk.forEach(function (l) {
      lines.push('- ' + l.date.slice(5).replace('-', '/') + ' ' + l.label + (l.note ? ': ' + l.note : ''));
      if (l.next) lines.push('  다음 시험 범위: ' + l.next);
    });
    lines.push('- 남은 수업: ' + Math.max(0, s.left) + '회' + (s.left <= 0 ? ' (다음 수업료 받을 차례입니다)' : ''));
    return lines.join('\n');
  }
  var api = { STATUS: STATUS, summary: summary, yearIncome: yearIncome, incomeCsv: incomeCsv, parentReport: parentReport };
  root.Roster = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);

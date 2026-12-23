/*!
 * app.js — 화면(입력·표·차트·저장·공유)
 * 계산은 모두 calc.js(HFC)의 순수 함수가 맡고, 이 파일은 그리기만 합니다.
 * 사용자가 쓴 글자는 textContent로만 넣어 HTML로 해석되지 않습니다.
 */
(function () {
  'use strict';

  const C = window.HFC;
  const LETTERS = ['A', 'B', 'C'];
  const KEY_AUTO = 'hfc.auto';
  const KEY_SAVES = 'hfc.saves';
  const KEY_THEME = 'hfc.theme';
  const BACKUP_NAME = '이전 작업(자동 백업)';
  const MAX_SAVES = 30;

  const $ = (id) => document.getElementById(id);
  const fmt = C.formatKRW;
  const exact = C.formatExact;
  const pct = (v, d) => (typeof v === 'number' ? Number(v.toFixed(d === undefined ? 2 : d)) + '%' : '—');

  /** 요소 만들기: h('div', {class:'x', onclick:fn}, 자식...) */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    setAttrs(el, attrs);
    append(el, children);
    return el;
  }
  function svg(tag, attrs, ...children) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    setAttrs(el, attrs);
    append(el, children);
    return el;
  }
  function setAttrs(el, attrs) {
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v === null || v === undefined || v === false) return;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
  }
  function append(el, children) {
    children.flat(Infinity).forEach((c) => {
      if (c === null || c === undefined || c === false) return;
      el.append(typeof c === 'object' ? c : String(c));
    });
  }
  const fill = (el, ...children) => {
    el.replaceChildren();
    append(el, children);
  };

  /* ==========================================================
   * 저장소 (막혀 있어도 앱은 계속 동작)
   * ========================================================== */
  const store = {
    get(key) {
      try { return localStorage.getItem(key); } catch (e) { return null; }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
    }
  };

  function readSaves() {
    try {
      const list = JSON.parse(store.get(KEY_SAVES) || '[]');
      return Array.isArray(list) ? list.filter((x) => x && typeof x.name === 'string' && typeof x.code === 'string') : [];
    } catch (e) {
      return [];
    }
  }
  function writeSave(name, code) {
    const list = readSaves().filter((x) => x.name !== name);
    list.unshift({ name, code, at: Date.now() });
    return store.set(KEY_SAVES, JSON.stringify(list.slice(0, MAX_SAVES)));
  }

  /* ==========================================================
   * 상태
   * ========================================================== */
  let state = C.normalizeState(null);
  let view = null; // C.evaluate 결과
  let flowIndex = 0;
  let saveTimer = 0;
  let frame = 0;

  /** 사용자가 값을 바꿀 때마다 호출: 다음 화면 프레임에 한 번만 다시 계산 */
  function changed() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => store.set(KEY_AUTO, C.encodeState(state)), 300);
  }

  /** 상태를 통째로 바꿀 때(불러오기·초기화·되돌리기) */
  function replaceState(next, keepOpen) {
    state = C.normalizeState(next);
    buildCards(keepOpen);
    syncControls();
    render();
    store.set(KEY_AUTO, C.encodeState(state));
  }

  /* ==========================================================
   * 입력 항목 정의
   * ========================================================== */
  const isBuy = (s) => s.type === 'buy';
  const FORM = [
    {
      title: '집과 자금',
      items: [
        { key: 'type', kind: 'seg', wide: true, label: '유형', options: [['buy', '매수'], ['jeonse', '전세 유지']] },
        { key: 'region', kind: 'text', wide: true, label: '지역명', placeholder: '예: 인천 송도' },
        { key: 'zone', kind: 'select', wide: true, label: '규제 구분', options: [['reg', '규제지역(서울 전역·경기 15곳)'], ['cap', '수도권 비규제(인천·그 밖의 경기)'], ['loc', '지방 비규제']] },
        { key: 'price', kind: 'money', label: (s) => (isBuy(s) ? '매매가' : '전세보증금') },
        { key: 'cash', kind: 'money', label: '보유 현금' },
        { key: 'area', kind: 'num', wide: true, label: '전용면적', unit: '㎡', show: isBuy, help: '85㎡를 넘으면 농어촌특별세가 붙습니다.' },
        { key: 'rent', kind: 'money', label: '월세(반전세일 때)', unit: '만원/월', show: (s) => !isBuy(s) }
      ]
    },
    {
      title: '현재 보유 주택',
      items: [
        { key: 'homes', kind: 'select', wide: true, label: '지금 세대의 주택 수', int: true, options: [[0, '무주택'], [1, '1주택'], [2, '2주택'], [3, '3주택 이상']] },
        { key: 'firstTime', kind: 'check', label: '생애최초 구입', help: '본인·배우자 모두 집을 가진 적이 없을 때', show: (s) => isBuy(s) && s.homes === 0 },
        { key: 'firstSmall', kind: 'check', label: '감면 한도 300만 원 대상', help: '60㎡ 이하 소형 비아파트, 인구감소지역 주택', show: (s) => isBuy(s) && s.homes === 0 && s.firstTime },
        { key: 'lowIncome', kind: 'check', label: '서민·실수요자 우대', help: '무주택 세대주, 연 소득 9,000만 원 이하, 주택 8억 원 이하', show: (s) => isBuy(s) && s.homes === 0 && s.zone === 'reg' },
        { key: 'sellOld', kind: 'check', label: '기존 주택 한 채를 처분', help: '처분하고 남는 돈을 자금에 더합니다.', show: (s) => s.homes > 0 },
        { key: 'tempTwo', kind: 'check', label: '새 집을 먼저 산다(일시적 2주택)', help: '기존 집을 3년 안에 처분. 두 집 모두 규제지역이면 2년', show: (s) => isBuy(s) && s.homes === 1 },
        { key: 'oldPrice', kind: 'money', label: '기존 주택 처분가', show: (s) => s.homes > 0 && s.sellOld },
        { key: 'oldDebt', kind: 'money', label: '갚을 대출·돌려줄 보증금', show: (s) => s.homes > 0 && s.sellOld },
        { key: 'oldTax', kind: 'money', label: '기존 주택 양도세(예상)', show: (s) => s.homes > 0 && s.sellOld }
      ]
    },
    {
      title: '대출 조건',
      items: [
        { key: 'loanMode', kind: 'select', wide: true, label: '대출액 정하기', options: [['need', '필요한 만큼(한도 안에서)'], ['max', '한도까지 최대로'], ['manual', '직접 입력']] },
        { key: 'loanWish', kind: 'money', label: '희망 대출액', show: (s) => s.loanMode === 'manual' },
        { key: 'rate', kind: 'num', label: '연 금리', unit: '%', step: 0.1 },
        { key: 'rateType', kind: 'select', label: '금리 유형', options: [['var', '변동형'], ['mix', '혼합형(5년 고정)'], ['per', '주기형(5년 주기)'], ['fix', '전 기간 고정']], show: isBuy },
        { key: 'years', kind: 'int', label: '만기', unit: '년', show: isBuy },
        { key: 'method', kind: 'select', label: '상환 방식', options: [['annuity', '원리금균등'], ['equal', '원금균등'], ['step', '체증식']], show: isBuy },
        { key: 'stepGrowth', kind: 'num', label: '체증식 연 증가율', unit: '%', step: 0.1, show: (s) => isBuy(s) && s.method === 'step' },
        { key: 'income', kind: 'money', label: '연 소득(세전)', unit: '만원/년', show: (s) => isBuy(s) || s.homes === 1 },
        { key: 'debt', kind: 'money', label: '기존 부채의 연 원리금', unit: '만원/년', show: (s) => isBuy(s) || s.homes === 1 },
        { key: 'debtInterest', kind: 'money', nullable: true, label: '그중 이자(DTI용)', unit: '만원/년', auto: '비우면 원리금 전체로 계산', show: (s) => isBuy(s) && s.debt > 0 },
        { key: 'lender', kind: 'select', label: '금융권', options: [['bank', '은행(DSR 40%)'], ['non', '2금융권(DSR 50%)']], show: (s) => isBuy(s) || s.homes === 1 }
      ]
    },
    {
      title: '세금·비용 조건',
      fold: true,
      items: [
        { key: 'live', kind: 'check', label: '이 집에 직접 거주', help: '종부세 공제와 양도세 거주공제에 반영', show: isBuy },
        { key: 'pub', kind: 'money', nullable: true, label: '공시가격', auto: '비우면 매매가 × 아래 비율', show: isBuy },
        { key: 'pubRatio', kind: 'num', label: '공시가격 비율', unit: '%', step: 0.1, show: (s) => isBuy(s) && s.pub === null },
        { key: 'otherPub', kind: 'money', wide: true, label: '다른 보유 주택 공시가격 합계', show: (s) => isBuy(s) && s.homes > 0 },
        { key: 'age', kind: 'int', label: '소유자 만 나이', unit: '세', show: isBuy },
        { key: 'metro', kind: 'check', label: '특별시·광역시 소재', help: '국민주택채권 매입률이 달라집니다.', show: isBuy },
        { key: 'bondDisc', kind: 'num', label: '국민주택채권 할인율', unit: '%', step: 0.1, show: isBuy },
        { key: 'legal', kind: 'money', nullable: true, label: '법무사 보수', auto: '비우면 추정값. 셀프등기는 0', show: isBuy },
        { key: 'brokerPct', kind: 'num', label: '중개보수 협의율(상한 대비)', unit: '%', step: 5 },
        { key: 'etc', kind: 'money', label: '기타 초기비용(이사·수리 등)' },
        { key: 'maint', kind: 'money', label: '연 유지·수선비', unit: '만원/년' },
        { key: 'growthAdj', kind: 'num', wide: true, label: '이 집의 상승률 가감', unit: '%p', step: 0.1, help: '아래 공통 매매가 상승률에 더하거나 뺍니다.', show: isBuy }
      ]
    },
    {
      title: '규제값 직접 수정',
      fold: true,
      note: '규제가 바뀌었거나 은행에서 다른 값을 안내받았을 때만 채우세요.',
      items: [
        { key: 'ovLtv', kind: 'num', nullable: true, label: (s) => (isBuy(s) ? 'LTV' : '보증금 대비 대출 비율'), unit: '%' },
        { key: 'ovDti', kind: 'num', nullable: true, label: 'DTI', unit: '%', show: isBuy },
        { key: 'ovDsr', kind: 'num', nullable: true, label: 'DSR', unit: '%', show: (s) => isBuy(s) || s.homes === 1 },
        { key: 'ovStress', kind: 'num', nullable: true, label: '스트레스 금리', unit: '%p', step: 0.1, show: isBuy }
      ]
    }
  ];

  const labelOf = (item, s) => (typeof item.label === 'function' ? item.label(s) : item.label);

  /* ==========================================================
   * 시나리오 카드
   * ========================================================== */
  const cards = []; // {root, kpis, warns, toggle, form, include, fields:[{item,row,input,label,sync}]}
  const wide = window.matchMedia('(min-width: 901px)');

  function buildCards(keepOpen) {
    const open = keepOpen && cards.length ? cards.map((c) => c.toggle.getAttribute('aria-expanded') === 'true') : LETTERS.map(() => wide.matches);
    cards.length = 0;
    fill($('cards'), state.scenarios.map((s, i) => buildCard(i, open[i])));
  }

  function buildCard(i, open) {
    const s = () => state.scenarios[i];
    const card = { fields: [] };
    const formId = 'form-' + i;

    const name = h('input', {
      type: 'text', class: 'name-input', maxlength: 24, autocomplete: 'off', value: s().name,
      'aria-label': LETTERS[i] + ' 시나리오 이름',
      oninput: (e) => { s().name = e.target.value; changed(); },
      onblur: (e) => { if (!e.target.value.trim()) { s().name = e.target.value = '시나리오 ' + LETTERS[i]; changed(); } }
    });
    card.kpis = h('dl', { class: 'kpis' });
    card.warns = h('ul', { class: 'warns', hidden: true });
    card.toggle = h('button', {
      type: 'button', class: 'toggle', 'aria-expanded': String(open), 'aria-controls': formId,
      onclick: () => {
        const next = card.toggle.getAttribute('aria-expanded') !== 'true';
        card.toggle.setAttribute('aria-expanded', String(next));
        card.form.hidden = !next;
      }
    }, '조건 입력·수정');

    card.include = h('input', {
      type: 'checkbox', checked: s().on,
      onchange: (e) => {
        if (!e.target.checked && state.scenarios.filter((x) => x.on).length === 1) {
          e.target.checked = true;
          toast('비교할 시나리오가 하나는 있어야 합니다.');
          return;
        }
        s().on = e.target.checked;
        changed();
      }
    });

    card.form = h('div', { class: 'form', id: formId, hidden: !open },
      h('label', { class: 'check' }, card.include, h('span', null, '비교에 포함')),
      FORM.map((g) => {
        const rows = g.items.map((item) => buildField(i, item, card));
        return g.fold
          ? h('details', { class: 'adv' }, h('summary', null, g.title), g.note && h('p', { class: 'help' }, g.note), h('div', { class: 'fields' }, rows))
          : h('fieldset', { class: 'group' }, h('legend', null, g.title), h('div', { class: 'fields' }, rows));
      }),
      h('button', { type: 'button', class: 'btn copy', onclick: () => copyMyInfo(i) }, '내 자금·소득·주택 수를 다른 시나리오에도 적용')
    );

    card.root = h('article', { class: 'card', 'data-i': i, 'aria-label': '시나리오 ' + LETTERS[i] },
      h('div', { class: 'card-head' }, h('span', { class: 'badge', 'aria-hidden': 'true' }, LETTERS[i]), name),
      card.kpis, card.warns, card.toggle, card.form);
    cards[i] = card;
    return card.root;
  }

  function copyMyInfo(from) {
    const before = C.normalizeState(state);
    const src = state.scenarios[from];
    const keys = ['cash', 'income', 'debt', 'debtInterest', 'homes', 'firstTime', 'lowIncome', 'sellOld', 'oldPrice', 'oldDebt', 'oldTax', 'otherPub', 'age', 'lender'];
    state.scenarios.forEach((t, i) => { if (i !== from) keys.forEach((k) => (t[k] = src[k])); });
    replaceState(state, true);
    toast('다른 시나리오에도 적용했습니다.', '되돌리기', () => replaceState(before, true));
  }

  function buildField(i, item, card) {
    const s = () => state.scenarios[i];
    const id = 'f' + i + '-' + item.key;
    const f = { item, sync: () => {} };
    const commit = (v) => { s()[item.key] = v; changed(); };

    if (item.kind === 'check') {
      f.input = h('input', { type: 'checkbox', id, checked: s()[item.key], onchange: (e) => commit(e.target.checked) });
      f.row = h('div', { class: 'field' }, h('label', { class: 'check', for: id }, f.input,
        h('span', null, labelOf(item, s()), item.help && h('small', null, item.help))));
    } else if (item.kind === 'seg') {
      const radios = item.options.map(([v, t]) =>
        h('label', { class: s()[item.key] === v ? 'sel' : null },
          h('input', {
            type: 'radio', name: id, value: v, checked: s()[item.key] === v,
            onchange: (e) => {
              commit(v);
              e.target.closest('.seg').querySelectorAll('label').forEach((l) => l.classList.toggle('sel', l.contains(e.target)));
            }
          }), t));
      f.row = h('div', { class: 'field' },
        h('span', { class: 'lab', id: id + '-l' }, labelOf(item, s())),
        h('div', { class: 'seg', role: 'radiogroup', 'aria-labelledby': id + '-l' }, radios));
    } else if (item.kind === 'select') {
      f.input = h('select', { id, onchange: (e) => commit(item.int ? Number(e.target.value) : e.target.value) },
        item.options.map(([v, t]) => h('option', { value: v, selected: s()[item.key] === v }, t)));
      f.row = h('div', { class: 'field' }, h('label', { for: id }, labelOf(item, s())), h('div', { class: 'box' }, f.input));
    } else if (item.kind === 'text') {
      f.input = h('input', { type: 'text', id, maxlength: 24, autocomplete: 'off', placeholder: item.placeholder, value: s()[item.key], oninput: (e) => commit(e.target.value) });
      f.row = h('div', { class: 'field' }, h('label', { for: id }, labelOf(item, s())), h('div', { class: 'box' }, f.input));
    } else {
      buildNumber(f, id, item, () => s()[item.key], commit, labelOf(item, s()));
    }
    f.label = f.row.querySelector('label');
    if (item.wide || item.kind === 'check') f.row.classList.add('full');
    card.fields.push(f);
    return f.row;
  }

  /** 금액(만원)·숫자 입력칸. 잘못된 글자는 표시만 하고 마지막 정상값으로 계산합니다. */
  function buildNumber(f, id, item, get, commit, label) {
    const money = item.kind === 'money';
    const show = (v) => (v === null ? '' : money ? C.toManText(v) : String(v));
    const [lo, hi] = C.LIMITS[item.key];
    const echo = money || item.auto ? h('p', { class: 'echo', id: id + '-e' }) : null;
    const help = item.help ? h('p', { class: 'help', id: id + '-h' }, item.help) : null;

    const parse = (text) => {
      const t = text.normalize('NFKC').replace(/[,\s]/g, '');
      if (!t) return { ok: true, value: item.nullable ? null : 0 };
      if (money) {
        const v = C.parseMoney(text);
        return v === null || v > hi ? { ok: false } : { ok: true, value: v };
      }
      if (!/^-?\d*\.?\d+$/.test(t)) return { ok: false };
      const v = Number(t);
      return v < lo || v > hi || (item.kind === 'int' && !Number.isInteger(v)) ? { ok: false } : { ok: true, value: v };
    };
    const paint = (r) => {
      f.input.setAttribute('aria-invalid', String(!r.ok));
      if (!echo) return;
      echo.classList.toggle('err', !r.ok);
      if (!r.ok) echo.textContent = money ? '숫자로 넣어 주세요. 예: 85000 또는 8억 5000' : lo + '~' + hi + ' 사이로 넣어 주세요.';
      else if (r.value === null) echo.textContent = item.auto || '';
      else echo.textContent = money ? '= ' + fmt(r.value) : '';
    };

    f.input = h('input', {
      type: 'text', id, autocomplete: 'off', inputmode: money || lo >= 0 ? 'decimal' : 'text',
      value: show(get()), 'aria-describedby': [echo && echo.id, help && help.id].filter(Boolean).join(' ') || null,
      oninput: (e) => {
        const r = parse(e.target.value);
        // 빈칸으로 지우는 중인 필수 숫자는 범위 하한 미만일 수 있어 그대로 두고 기다립니다.
        const usable = r.ok && !(r.value !== null && (r.value < lo || r.value > hi));
        paint(usable ? r : { ok: false });
        if (usable) commit(r.value);
      },
      onblur: () => { f.input.value = show(get()); paint({ ok: true, value: get() }); }
    });
    f.row = h('div', { class: 'field' },
      h('label', { for: id }, label),
      h('div', { class: 'box unit' }, f.input, h('span', { class: 'u', 'aria-hidden': 'true' }, item.unit || '만원')),
      echo, help);
    paint({ ok: true, value: get() });
  }

  function refreshCards() {
    cards.forEach((card, i) => {
      const s = state.scenarios[i];
      const r = view.results[i];
      card.root.classList.toggle('off', !s.on);
      card.fields.forEach((f) => {
        f.row.hidden = !!f.item.show && !f.item.show(s);
        if (typeof f.item.label === 'function' && f.label) f.label.textContent = f.item.label(s);
      });
      const auto = autoValues(r);
      card.fields.forEach((f) => { if (f.item.nullable) f.input.placeholder = auto[f.item.key] ? '자동 ' + auto[f.item.key] : '자동'; });
      const list = r.valid ? r.warnings : [(r.buy ? '매매가' : '전세보증금') + '를 입력하면 계산합니다.'];
      card.warns.hidden = !list.length;
      fill(card.warns, list.map((w) => h('li', null, w)));

      const kpi = (label, value, bad) => h('div', { class: 'kpi' + (bad ? ' bad' : '') }, h('dt', null, label), h('dd', null, value));
      if (!r.valid) {
        fill(card.kpis, kpi('상태', '가격 입력 필요'));
        return;
      }
      const p = r.prep;
      fill(card.kpis,
        r.buy ? kpi('월 상환액(첫 달)', fmt(r.repay.first)) : kpi('월 주거비(이자+월세)', fmt(r.repay.first + p.rent)),
        kpi('대출액', fmt(p.loan)),
        p.shortage > 0 ? kpi('부족한 자금', fmt(p.shortage), true) : kpi('남는 자금', p.surplus < C.MAN ? '없음' : fmt(p.surplus)),
        kpi(state.globals.hold + '년 뒤 손익', signed(r.pnl[state.globals.hold - 1])));
    });
  }

  /** 비워 둔 칸에 지금 쓰이는 자동값을 흐리게 보여 줍니다. */
  function autoValues(r) {
    if (!r.valid) return {};
    const L = r.prep.limit;
    const ratio = (key) => { const x = L.items.find((q) => q.key === key); return x && x.ratio !== null ? String(x.ratio) : ''; };
    const line = r.prep.lines.find((x) => x.key === 'legal');
    return {
      pub: C.toManText(r.prep.pub), legal: line ? C.toManText(line.amount) : '', debtInterest: C.toManText(r.s.debt),
      ovLtv: ratio('ltv'), ovDti: ratio('dti'), ovDsr: ratio('dsr'), ovStress: String(L.stress)
    };
  }

  const signed = (v) => (v > 0 ? '+' : '') + fmt(v);

  /* ==========================================================
   * 비교표
   * ========================================================== */
  const active = () => view.results.map((r, i) => ({ r, i })).filter((x) => x.r.s.on);

  /**
   * rows: {group} | {label, get(r), fmt?, text?, note?, sum?, plain?}
   *  - get이 숫자를 주면 최소·최대를 표시하고, text가 있으면 글자만 보여 줍니다.
   */
  function compareTable(target, caption, rows) {
    const cols = active();
    const table = h('table', { class: 'cmp', role: 'table', style: '--n:' + cols.length });
    table.append(
      h('caption', { class: 'visually' }, caption),
      h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' },
        h('th', { role: 'columnheader', scope: 'col' }, '항목'),
        cols.map(({ r, i }) => h('th', { role: 'columnheader', scope: 'col' },
          h('span', { class: 'key', style: 'background:var(--s' + i + ')' }), LETTERS[i] + ' ' + r.s.name))))
    );
    const body = h('tbody', { role: 'rowgroup' });
    rows.filter(Boolean).forEach((row) => {
      if (row.group) {
        body.append(h('tr', { class: 'grp', role: 'row' }, h('th', { role: 'rowheader', scope: 'rowgroup', colspan: cols.length + 1 }, row.group)));
        return;
      }
      const cells = cols.map(({ r, i }) => (r.valid ? row.get(r, i) : null));
      if (row.hideEmpty && cells.every((v) => !v)) return;
      const ex = row.text || row.plain ? { min: [], max: [] } : C.extremes(cells);
      body.append(h('tr', { class: row.sum ? 'sum' : null, role: 'row' },
        h('th', { role: 'rowheader', scope: 'row' }, row.label),
        cells.map((v, k) => {
          const none = v === null || v === undefined;
          const text = none ? '—' : row.text ? v : (row.fmt || fmt)(v);
          return h('td', { role: 'cell', class: [row.text && 'txt', none && 'none', !row.text && v < 0 && 'neg'].filter(Boolean).join(' ') || null },
            text,
            ex.min.includes(k) && h('span', { class: 'tag min' }, h('span', { class: 'w' }, '최소')),
            ex.max.includes(k) && h('span', { class: 'tag max' }, h('span', { class: 'w' }, '최대')));
        })));
    });
    table.append(body);
    fill(target, table);
  }

  const ZONE_TEXT = { reg: '규제지역', cap: '수도권 비규제', loc: '지방 비규제' };
  const METHOD_TEXT = { annuity: '원리금균등', equal: '원금균등', step: '체증식' };
  const RATE_TEXT = { var: '변동', mix: '혼합', per: '주기', fix: '고정' };

  function bepText(b) {
    if (!b) return null;
    if (!b.found) return '10년 안에 없음';
    return (b.immediate ? '1년 이내' : '약 ' + b.years + '년') + (b.reversed ? ' (이후 다시 역전)' : '');
  }

  function mainRows() {
    const g = state.globals;
    const k = g.hold - 1;
    const buy = (fn) => (r) => (r.buy ? fn(r) : null);
    return [
      { group: '자금' },
      { label: '유형 · 지역', text: true, get: (r) => (r.buy ? '매수' : '전세') + ' · ' + (r.s.region || ZONE_TEXT[r.s.zone]) },
      { label: '매매가 / 보증금', get: (r) => r.prep.price },
      { label: '취득·계약 부대비용', get: (r) => r.prep.costs },
      { label: '총 필요 자금', get: (r) => r.prep.need },
      { label: '대출액', get: (r) => r.prep.loan },
      { label: '필요한 자기자금', sum: true, get: (r) => r.prep.selfNeed },
      { label: '가진 자금(현금+처분 순액)', get: (r) => r.prep.funds },
      { label: '남는 돈 / 부족(-)', sum: true, get: (r) => r.prep.funds - r.prep.selfNeed },
      { group: '대출' },
      { label: '추정 대출 한도', get: (r) => r.prep.limit.final },
      { label: '한도를 정한 규제', text: true, get: (r) => r.prep.limit.bottlenecks.join(', ') },
      { label: '금리 · 상환', text: true, get: (r) => pct(r.s.rate) + ' · ' + (r.buy ? RATE_TEXT[r.s.rateType] + ' · ' + METHOD_TEXT[r.s.method] + ' ' + r.prep.limit.years + '년' : '만기일시') },
      { label: '월 상환액(첫 달)', get: (r) => r.repay.first },
      { label: '월 상환액(가장 많은 달)', get: (r) => r.repay.max },
      { label: '월세', hideEmpty: true, get: (r) => (r.buy ? null : r.prep.rent) },
      { label: '총 이자', get: (r) => r.repay.totalInterest },
      { label: '총 상환액', get: (r) => r.repay.totalPay },
      { label: '5년 누적(이자+원금)', get: (r) => r.repay.cum5 },
      { label: '10년 누적(이자+원금)', get: (r) => r.repay.cum10 },
      { group: '세금' },
      { label: '취득 관련 세금', get: buy((r) => r.prep.taxTotal) },
      { label: '연 보유세(2026년 기준)', get: buy((r) => r.holding.y2026.total) },
      { group: g.hold + '년 보유 후' },
      { label: g.hold + '년 뒤 순자산', get: (r) => r.sim.rows[k].netWorth },
      { label: '처음 자금 대비 손익', sum: true, get: (r) => r.pnl[k] },
      { label: 'BEP(같은 집 전세 대비)', text: true, get: buy((r) => bepText(r.bepSame)) }
    ];
  }

  function taxRows() {
    const line = (key, label) => ({
      label, get: (r) => { const x = r.prep.lines.find((l) => l.key === key); return x ? x.amount : null; }, fmt: exact
    });
    const hold = (year, fn) => (r) => (r.buy ? fn(r.holding[year]) : null);
    return [
      { group: '취득할 때 한 번' },
      { label: '적용 취득세율', plain: true, fmt: pct, get: (r) => (r.buy ? r.prep.acq.rate : null) },
      { label: '생애최초 감면액', plain: true, hideEmpty: true, fmt: exact, get: (r) => (r.buy ? r.prep.acq.discount : null) },
      line('acq', '취득세(감면 후)'),
      line('edu', '지방교육세'),
      line('rural', '농어촌특별세(85㎡ 초과)'),
      line('broker', '중개보수(부가세 포함)'),
      line('stamp', '인지세(매매계약)'),
      line('registry', '등기신청수수료'),
      line('bond', '국민주택채권 할인 손실'),
      line('legal', '법무사 보수(추정)'),
      line('loanStamp', '대출약정 인지세(본인 몫)'),
      { ...line('etc', '기타 초기비용'), hideEmpty: true },
      { label: '합계', sum: true, fmt: exact, get: (r) => r.prep.costs },
      { group: '매년 내는 보유세' },
      { label: '공시가격(입력 또는 추정)', plain: true, get: (r) => (r.buy ? r.prep.pub : null) },
      { label: '재산세(도시지역분·교육세 포함)', fmt: exact, get: hold('y2026', (x) => x.prop.total) },
      { label: '종합부동산세 2026(농특세 포함)', fmt: exact, get: hold('y2026', (x) => x.comp) },
      { label: '보유세 합계 2026년 기준', sum: true, fmt: exact, get: hold('y2026', (x) => x.total) },
      { label: '보유세 합계 2027년 개정', fmt: exact, get: hold('y2027', (x) => x.total) },
      { label: '보유세 합계 2028년 이후', fmt: exact, get: hold('y2028', (x) => x.total) },
      { group: state.globals.hold + '년 뒤 팔 때' },
      { label: '매도가(가정)', plain: true, get: (r) => (r.buy ? r.sim.rows[state.globals.hold - 1].value : null) },
      { label: '매도 중개보수', fmt: exact, get: (r) => (r.buy ? r.sim.rows[state.globals.hold - 1].exitCost : null) },
      { label: '양도소득세(지방소득세 포함)', fmt: exact, get: (r) => (r.buy ? r.sim.rows[state.globals.hold - 1].cgt : null) }
    ];
  }

  function bepRows() {
    const g = state.globals;
    const k = g.hold - 1;
    const lease = view.lease >= 0 ? view.results[view.lease] : null;
    const own = (fn) => (r) => (r.buy ? fn(r) : null);
    return [
      { label: '같은 집에 전세로 살 때 대비(전세가율 ' + pct(g.jeonseRatio) + ')', text: true, get: (r) => (r.buy ? bepText(r.bepSame) : '전세 기준') },
      lease && { label: LETTERS[view.lease] + ' ' + lease.s.name + ' 대비', text: true, get: (r) => (r.buy ? bepText(r.bepLease) : r === lease ? '비교 기준' : '전세 기준') },
      { label: g.hold + '년 보유 손익', get: (r) => r.pnl[k] },
      { label: '같은 집 전세의 ' + g.hold + '년 손익', plain: true, get: own((r) => r.sameJeonsePnl[k]) },
      { label: '매수 − 같은 집 전세', sum: true, get: own((r) => r.pnl[k] - r.sameJeonsePnl[k]) },
      {
        label: g.hold + '년 만에 전세와 같아지는 연 상승률', text: true,
        get: own((r) => (r.needGrowth.bound === 'high' ? '연 20% 초과' : r.needGrowth.bound === 'low' ? '연 -10% 이하' : '연 ' + pct(r.needGrowth.value, 1)))
      }
    ];
  }

  /* ==========================================================
   * 대출 한도 막대
   * ========================================================== */
  function renderLimits() {
    fill($('limits'), active().map(({ r, i }) => {
      const L = r.prep.limit;
      const top = Math.max(1, ...L.items.map((x) => x.limit || 0));
      return h('article', { class: 'lim', 'data-i': i }, h('div', { class: 'lim-in' },
        h('div', { class: 'lim-head' }, h('span', { class: 'badge', 'aria-hidden': 'true' }, LETTERS[i]), h('h3', null, r.s.name)),
        !r.valid ? h('p', { class: 'hint' }, '가격을 입력하면 계산합니다.') : [
          h('p', { class: 'lim-final' }, h('span', null, r.buy ? '최종 한도' : '전세대출 한도'), h('strong', null, fmt(L.final))),
          L.items.map((x) => h('div', { class: 'lb' + (x.bind ? ' bind' : '') },
            h('div', { class: 'lb-top' },
              h('b', null, x.label + (x.ratio !== null ? ' ' + pct(x.ratio) : ''), x.bind && [' ', h('span', { class: 'tag max' }, '병목')]),
              h('span', { class: 'v' }, x.limit === null ? '미적용' : fmt(x.limit))),
            x.limit !== null && h('div', { class: 'track', 'aria-hidden': 'true' }, h('div', { class: 'fill', style: 'width:' + ((x.limit / top) * 100).toFixed(2) + '%' })))),
          h('p', { class: 'facts' },
            '실제 대출 ' + fmt(r.prep.loan) + ', ' + (r.buy ? 'LTV ' : '보증금의 ') + pct(r.usedLtv, 1) +
            (r.usedDsr !== null ? ', 스트레스 DSR ' + pct(r.usedDsr, 1) + '. 심사금리 ' + pct(L.reviewRate) + '(약정 ' + pct(r.s.rate) + ' + 스트레스 ' + L.stress + '%p)' : ''))
        ]));
    }));
  }

  /* ==========================================================
   * 손익 가정 조절
   * ========================================================== */
  const CONTROLS = [
    { key: 'hold', label: '보유기간', unit: '년', step: 1, kind: 'int' },
    { key: 'growth', label: '연 매매가 상승률', unit: '%', step: 0.1, from: -5, to: 10 },
    { key: 'jeonseRatio', label: '전세가율', unit: '%', step: 1, from: 30, to: 90, help: '같은 집 전세 보증금 = 매매가 × 전세가율' },
    { key: 'jeonseGrowth', label: '연 전세가 상승률', unit: '%', step: 0.1, from: -5, to: 10 },
    { key: 'rateShift', label: '금리 변동', unit: '%p', step: 0.1, help: '변동형·전세대출은 바로, 혼합·주기형은 6년째부터' },
    { key: 'invest', label: '여유자금 연 수익률(세후)', unit: '%', step: 0.1 },
    { key: 'convert', label: '보증금 중 월세 전환', unit: '%', step: 5 },
    { key: 'convertRate', label: '전월세전환율', unit: '%', step: 0.1 },
    { key: 'jeonseRate', label: '같은 집 전세의 대출 금리', unit: '%', step: 0.1, from: 0, to: 10 }
  ];
  const controls = [];

  function buildControls() {
    controls.length = 0;
    const box = $('controls');
    fill(box, CONTROLS.map((c) => {
      const id = 'g-' + c.key;
      const [lo, hi] = C.LIMITS[c.key];
      const from = c.from === undefined ? lo : c.from;
      const to = c.to === undefined ? hi : c.to;
      const paint = () => range.style.setProperty('--p', C.LIMITS && ((Number(range.value) - from) / (to - from)) * 100 + '%');
      const apply = (v, source) => {
        state.globals[c.key] = v;
        if (source !== range) range.value = v;
        if (source !== input) input.value = String(v);
        input.setAttribute('aria-invalid', 'false');
        paint();
        changed();
      };
      const range = h('input', {
        type: 'range', id: id + '-r', min: from, max: to, step: c.step, 'aria-label': c.label + ' 조절',
        oninput: (e) => apply(Number(e.target.value), range)
      });
      const input = h('input', {
        type: 'text', id, autocomplete: 'off', inputmode: lo < 0 ? 'text' : 'decimal', 'aria-describedby': c.help ? id + '-h' : null,
        oninput: (e) => {
          const t = e.target.value.normalize('NFKC').trim();
          const v = Number(t);
          const ok = t !== '' && Number.isFinite(v) && v >= lo && v <= hi && (c.kind !== 'int' || Number.isInteger(v));
          if (ok) apply(v, input);
          else input.setAttribute('aria-invalid', 'true');
        },
        onblur: () => { input.value = String(state.globals[c.key]); input.setAttribute('aria-invalid', 'false'); }
      });
      controls.push(() => {
        range.value = state.globals[c.key];
        input.value = String(state.globals[c.key]);
        paint();
      });
      return h('div', { class: 'ctl' },
        h('div', { class: 'ctl-top' }, h('label', { for: id }, c.label),
          h('div', { class: 'box unit' }, input, h('span', { class: 'u', 'aria-hidden': 'true' }, c.unit))),
        range, c.help && h('p', { class: 'help', id: id + '-h' }, c.help));
    }));
    const tax = h('select', { id: 'g-tax', onchange: (e) => { state.globals.taxMode = e.target.value; changed(); } },
      h('option', { value: 'reform' }, '연도별 개정 반영(2027년~)'), h('option', { value: '2026' }, '2026년 규정 고정'));
    controls.push(() => (tax.value = state.globals.taxMode));
    box.append(h('div', { class: 'field' }, h('label', { for: 'g-tax' }, '종부세·양도세 규정'), h('div', { class: 'box' }, tax)));
    syncControls();
  }
  const syncControls = () => controls.forEach((f) => f());

  /* ==========================================================
   * 누적 손익 선 그래프 (SVG)
   * ========================================================== */
  const shortMoney = (v) => {
    const a = Math.abs(v);
    const sign = v < 0 ? '-' : '';
    if (a === 0) return '0';
    if (a >= C.EOK) return sign + Number((a / C.EOK).toFixed(2)) + '억';
    return sign + Math.round(a / C.MAN).toLocaleString('ko-KR') + '만';
  };

  function niceStep(span, count) {
    const raw = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
  }

  let chartYear = null; // 툴팁이 떠 있는 연도
  let chartApi = null;

  let printing = false;

  function renderChart() {
    const box = $('chart');
    const series = active().filter((x) => x.r.valid).map(({ r, i }) => ({ i, name: r.s.name, data: r.pnl }));
    fill($('legend'), series.map((x) => h('span', null, h('i', { style: 'background:var(--s' + x.i + ')' }), LETTERS[x.i] + ' ' + x.name)));
    if (!series.length) {
      chartApi = null;
      fill(box, h('p', { class: 'hint' }, '가격을 입력하면 그래프가 나타납니다.'));
      return;
    }
    const W = printing ? 720 : Math.max(280, Math.round(box.clientWidth || 640));
    const H = printing ? 190 : W < 600 ? 270 : 340;
    const m = { l: W < 600 ? 62 : 72, r: 30, t: 26, b: 34 };
    const all = series.flatMap((x) => x.data).concat(0);
    let lo = Math.min(...all);
    let hi = Math.max(...all);
    if (hi - lo < 100 * C.MAN) hi = lo + 100 * C.MAN;
    const step = niceStep(hi - lo, 5);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const n = C.SIM_YEARS;
    const x = (year) => m.l + ((W - m.l - m.r) * (year - 1)) / (n - 1);
    const y = (v) => m.t + ((H - m.t - m.b) * (hi - v)) / (hi - lo);

    const root = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': 'true', focusable: 'false' });
    for (let v = lo; v <= hi + step / 2; v += step) {
      const zero = Math.abs(v) < step / 1e6;
      root.append(svg('line', { class: zero ? 'zero' : 'grid', x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }),
        svg('text', { x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, shortMoney(zero ? 0 : v)));
    }
    for (let t = 1; t <= n; t++) root.append(svg('text', { x: x(t), y: H - 12, 'text-anchor': 'middle' }, t + (W < 420 ? '' : '년')));

    const hold = state.globals.hold;
    root.append(svg('line', { class: 'ref', x1: x(hold), x2: x(hold), y1: m.t, y2: H - m.b }),
      svg('text', { x: x(hold), y: 14, 'text-anchor': hold <= 1 ? 'start' : hold >= n ? 'end' : 'middle' }, '보유 ' + hold + '년'));

    series.forEach((q) => {
      root.append(svg('path', {
        class: 'ln', style: 'stroke:var(--s' + q.i + ')',
        d: q.data.map((v, k) => (k ? 'L' : 'M') + x(k + 1).toFixed(1) + ' ' + y(v).toFixed(1)).join('')
      }), svg('circle', { class: 'dot', r: 4.5, cx: x(hold), cy: y(q.data[hold - 1]), style: 'fill:var(--s' + q.i + ')' }));
    });

    // 선 끝 이름표: 겹치면 벌리고 안내선으로 잇습니다.
    const ends = series.map((q) => ({ i: q.i, at: y(q.data[n - 1]) })).sort((a, b) => a.at - b.at);
    ends.forEach((e, k) => (e.ly = k ? Math.max(e.at, ends[k - 1].ly + 15) : e.at));
    const over = ends[ends.length - 1].ly - (H - m.b);
    if (over > 0) ends.forEach((e) => (e.ly -= over));
    ends.forEach((e) => {
      if (Math.abs(e.ly - e.at) > 2) root.append(svg('path', { class: 'lead', style: 'stroke:var(--s' + e.i + ')', d: 'M' + (W - m.r + 1) + ' ' + e.at + 'L' + (W - m.r + 11) + ' ' + e.ly }));
      root.append(svg('text', { class: 'end', x: W - m.r + 14, y: e.ly + 4 }, LETTERS[e.i]));
    });

    const cross = svg('line', { class: 'cross', y1: m.t, y2: H - m.b, visibility: 'hidden' });
    const dots = series.map((q) => svg('circle', { class: 'dot', r: 4.5, style: 'fill:var(--s' + q.i + ')', visibility: 'hidden' }));
    root.append(cross, ...dots);
    const tip = h('div', { class: 'tip', hidden: true, role: 'status' });
    fill(box, root, tip);

    const show = (year) => {
      chartYear = Math.min(n, Math.max(1, year));
      const px = x(chartYear);
      cross.setAttribute('x1', px);
      cross.setAttribute('x2', px);
      cross.setAttribute('visibility', 'visible');
      series.forEach((q, k) => {
        dots[k].setAttribute('cx', px);
        dots[k].setAttribute('cy', y(q.data[chartYear - 1]));
        dots[k].setAttribute('visibility', 'visible');
      });
      fill(tip, h('b', null, chartYear + '년 보유'), series.map((q) => h('div', null,
        h('i', { style: 'background:var(--s' + q.i + ')' }), h('strong', null, signed(q.data[chartYear - 1])), h('small', null, LETTERS[q.i] + ' ' + q.name))));
      tip.hidden = false;
      const scale = box.clientWidth / W;
      const w = tip.offsetWidth;
      const left = px * scale + 12 + w > box.clientWidth ? px * scale - w - 12 : px * scale + 12;
      tip.style.left = Math.max(0, Math.min(left, box.clientWidth - w)) + 'px';
      tip.style.top = m.t * scale + 'px';
    };
    const hide = () => {
      chartYear = null;
      tip.hidden = true;
      [cross, ...dots].forEach((el) => el.setAttribute('visibility', 'hidden'));
    };
    const nearest = (e) => {
      const b = root.getBoundingClientRect();
      const px = ((e.clientX - b.left) / b.width) * W;
      return Math.round(1 + ((px - m.l) / (W - m.l - m.r)) * (n - 1));
    };
    root.addEventListener('pointerdown', (e) => show(nearest(e)));
    root.addEventListener('pointermove', (e) => show(nearest(e)));
    root.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
    chartApi = { show, hide, width: W };
    if (chartYear !== null) show(chartYear);
  }

  function initChart() {
    const box = $('chart');
    box.addEventListener('keydown', (e) => {
      if (!chartApi) return;
      const at = chartYear === null ? state.globals.hold : chartYear;
      if (e.key === 'ArrowRight') chartApi.show(chartYear === null ? at : at + 1);
      else if (e.key === 'ArrowLeft') chartApi.show(chartYear === null ? at : at - 1);
      else if (e.key === 'Home') chartApi.show(1);
      else if (e.key === 'End') chartApi.show(C.SIM_YEARS);
      else if (e.key === 'Escape') chartApi.hide();
      else return;
      e.preventDefault();
    });
    box.addEventListener('blur', () => chartApi && chartApi.hide());
    document.addEventListener('pointerdown', (e) => { if (chartApi && chartYear !== null && !box.contains(e.target)) chartApi.hide(); });
    if ('ResizeObserver' in window) {
      new ResizeObserver(() => {
        const w = Math.max(280, Math.round(box.clientWidth));
        if (view && chartApi && !printing && w !== chartApi.width) requestAnimationFrame(renderChart);
      }).observe(box);
    } else window.addEventListener('resize', () => view && renderChart());
    // 인쇄할 때는 종이 폭에 맞춰 글자가 읽히는 크기로 다시 그립니다.
    const setPrinting = (on) => () => { printing = on; chartYear = null; if (view) renderChart(); };
    window.addEventListener('beforeprint', setPrinting(true));
    window.addEventListener('afterprint', setPrinting(false));
  }

  /* ==========================================================
   * 연도별 현금흐름
   * ========================================================== */
  function renderFlow() {
    const list = active().filter((x) => x.r.valid);
    if (!list.length) {
      fill($('flowTabs'));
      fill($('tblFlow'), h('p', { class: 'hint' }, '가격을 입력하면 계산합니다.'));
      return;
    }
    if (!list.some((x) => x.i === flowIndex)) flowIndex = list[0].i;
    fill($('flowTabs'), list.map(({ r, i }) => h('button', {
      type: 'button', class: 'btn', 'aria-pressed': String(i === flowIndex),
      onclick: () => { flowIndex = i; renderFlow(); $('flowTabs').querySelector('[aria-pressed="true"]').focus(); }
    }, LETTERS[i] + ' ' + r.s.name)));

    const r = view.results[flowIndex];
    const { head, rows } = flowData(r);
    fill($('tblFlow'), h('table', { class: 'flow', role: 'table' },
      h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, head.map((t) => h('th', { role: 'columnheader', scope: 'col' }, t)))),
      h('tbody', { role: 'rowgroup' }, rows.map((row) => h('tr', { role: 'row' }, row.map((v, k) => {
        if (!k) return h('th', { role: 'rowheader', scope: 'row' }, v);
        const wideCell = k >= row.length - 2;
        const cls = [k === row.length - 3 && 'exit', wideCell && 'wide', !wideCell && !v && 'zero', wideCell && v < 0 && 'neg'].filter(Boolean).join(' ');
        return h('td', { role: 'cell', 'data-label': head[k], class: cls || null }, v === null ? '—' : v === 0 && !wideCell ? '0원' : fmt(v));
      }))))),
      h('p', { class: 'hint' }, '순현금흐름의 -는 내 주머니에서 나가는 돈입니다. ' + state.globals.hold + '년째에 ' + (r.buy ? '집을 팔고 대출을 갚는' : '보증금을 돌려받고 대출을 갚는') + ' 것으로 봅니다. 순현금흐름 합계와 손익의 차이는 여유자금의 운용수익(기회비용)입니다.'));
  }

  function flowData(r) {
    const hold = state.globals.hold;
    const head = ['시점', '대출 이자', '원금 상환', '보유세', r.buy ? '유지·수선비' : '월세·관리', '보증금 증액', r.buy ? '매도 후 받는 돈' : '돌려받는 돈', '순현금흐름', '그때 정리하면 손익'];
    const rows = [['초기 투입', 0, 0, 0, 0, 0, 0, -r.prep.selfNeed, null]];
    const sum = [0, 0, 0, 0, 0, 0, -r.prep.selfNeed];
    r.sim.rows.slice(0, hold).forEach((x) => {
      const exit = x.year === hold ? x.exit : 0;
      const cells = [x.interest, x.principal, x.tax, x.housing, x.depositAdd, exit, exit - x.outflow];
      cells.forEach((v, k) => (sum[k] += v));
      rows.push([x.year + '년째', ...cells, x.pnl]);
    });
    rows.push(['합계', ...sum, null]);
    if (r.buy) {
      head.splice(5, 1);
      rows.forEach((row) => row.splice(5, 1));
    }
    return { head, rows };
  }

  /* ==========================================================
   * 전체 다시 그리기
   * ========================================================== */
  function render() {
    view = C.evaluate(state);
    refreshCards();
    compareTable($('tblMain'), '시나리오 핵심 비교', mainRows());
    renderLimits();
    compareTable($('tblTax'), '세금과 부대비용 항목별 비교', taxRows());
    renderChart();
    compareTable($('tblChart'), '보유기간별 누적 손익', Array.from({ length: C.SIM_YEARS }, (_, k) => ({ label: k + 1 + '년 보유', get: (r) => r.pnl[k] })));
    compareTable($('tblBep'), '손익분기점', bepRows());
    renderFlow();
    $('printMeta').textContent = assumptionText();
  }

  function assumptionText() {
    const g = state.globals;
    return '가정: 보유 ' + g.hold + '년, 매매가 연 ' + pct(g.growth) + ', 전세가 연 ' + pct(g.jeonseGrowth) + ', 전세가율 ' + pct(g.jeonseRatio) +
      ', 금리 변동 ' + g.rateShift + '%p, 여유자금 수익률 ' + pct(g.invest) + ', 월세 전환 ' + pct(g.convert) +
      ', 세법 ' + (g.taxMode === '2026' ? '2026년 규정 고정' : '연도별 개정 반영') + '. ' + C.RULES.basisDate + ' 기준 추정치입니다.';
  }

  /* ==========================================================
   * 알림
   * ========================================================== */
  let toastTimer = 0;
  function toast(message, action, onAction) {
    const el = $('toast');
    fill(el, h('span', null, message), action && h('button', { type: 'button', onclick: () => { el.hidden = true; onAction(); } }, action));
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), action ? 7000 : 3200);
  }

  /* ==========================================================
   * 공유·CSV·저장
   * ========================================================== */
  function openDialog(d) {
    if (typeof d.showModal === 'function') { if (!d.open) d.showModal(); } else d.setAttribute('open', '');
  }
  function closeDialog(d) {
    if (typeof d.close === 'function') d.close();
    else d.removeAttribute('open');
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 아래 방법으로 다시 시도 */ }
    const area = h('textarea', { readonly: true, style: 'position:fixed;top:0;left:0;opacity:0' });
    area.value = text;
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    area.remove();
    return ok;
  }

  function shareUrl() {
    return location.href.split(/[?#]/)[0] + '?s=' + C.encodeState(state);
  }

  async function share() {
    const url = shareUrl();
    if (await copyText(url)) {
      toast(location.protocol === 'file:' ? '복사했습니다. 내 컴퓨터의 파일 주소라 다른 기기에서는 열리지 않습니다.' : '공유 링크를 복사했습니다.');
      return;
    }
    $('linkText').value = url;
    openDialog($('dlgLink'));
    $('linkText').select();
  }

  function csvRows() {
    const list = active();
    const head = ['항목', ...list.map(({ r, i }) => LETTERS[i] + ' ' + r.s.name)];
    const out = [['주택자금·대출·세금 비교 (' + C.RULES.basisDate + ' 기준 추정치)'], [assumptionText()], ['금액 단위: 원'], []];
    const table = (title, rows) => {
      out.push([title], head);
      rows.filter(Boolean).forEach((row) => {
        if (row.group) out.push([row.group]);
        else out.push([row.label, ...list.map(({ r, i }) => (r.valid ? row.get(r, i) : null))]);
      });
      out.push([]);
    };
    table('핵심 비교', mainRows());
    table('대출 한도', ['LTV', '주택가격별 한도', 'DTI', '스트레스 DSR', '보증금 비율', '보증기관 한도', 'DSR(이자분)'].map((label) => ({
      label, get: (r) => { const x = r.prep.limit.items.find((q) => q.label === label); return x ? (x.limit === null ? '미적용' : x.limit) : null; }
    })));
    table('세금·부대비용', taxRows());
    table('손익분기점', bepRows());
    table('보유기간별 누적 손익', Array.from({ length: C.SIM_YEARS }, (_, k) => ({ label: k + 1 + '년', get: (r) => r.pnl[k] })));
    list.filter((x) => x.r.valid).forEach(({ r, i }) => {
      const { head: fh, rows } = flowData(r);
      out.push(['현금흐름 ' + LETTERS[i] + ' ' + r.s.name], fh, ...rows, []);
    });
    out.push(['모든 결과는 추정치입니다. 실제 대출은 금융기관 심사, 세금은 세무사·관할 관청 확인이 필요합니다.']);
    return out;
  }

  function downloadCsv() {
    const url = URL.createObjectURL(new Blob([C.toCsv(csvRows())], { type: 'text/csv;charset=utf-8' }));
    const a = h('a', { href: url, download: '주택자금비교_' + new Date().toLocaleDateString('sv-SE') + '.csv' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast('CSV 파일을 저장했습니다.');
  }

  function renderSaves() {
    const list = readSaves();
    fill($('saveList'), list.length ? list.map((x) => {
      const del = h('button', {
        type: 'button', class: 'btn',
        onclick: () => {
          if (del.dataset.sure !== '1') {
            del.dataset.sure = '1';
            del.classList.add('danger');
            del.textContent = '정말 삭제';
            return;
          }
          store.set(KEY_SAVES, JSON.stringify(readSaves().filter((q) => q.name !== x.name)));
          renderSaves();
          toast('삭제했습니다.');
        }
      }, '삭제');
      return h('li', null, h('strong', null, x.name),
        h('p', { class: 'meta' }, Number.isFinite(x.at) ? new Date(x.at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : ''),
        h('div', { class: 'row' },
          h('button', {
            type: 'button', class: 'btn primary', 'aria-label': x.name + ' 불러오기',
            onclick: () => {
              const d = C.decodeState(x.code);
              if (!d.ok) { toast('저장된 값이 손상되어 불러올 수 없습니다.'); return; }
              const before = C.normalizeState(state);
              replaceState(d.state, true);
              closeDialog($('dlgSaves'));
              toast('불러왔습니다: ' + x.name, '되돌리기', () => replaceState(before, true));
            }
          }, '불러오기'), del));
    }) : h('li', null, h('p', { class: 'meta' }, '아직 저장한 비교가 없습니다.')));
  }

  /* ==========================================================
   * 테마
   * ========================================================== */
  const THEMES = [['auto', '자동'], ['light', '라이트'], ['dark', '다크']];
  function applyTheme(mode) {
    const root = document.documentElement;
    if (mode === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', mode);
    const label = THEMES.find((x) => x[0] === mode)[1];
    $('btnTheme').textContent = '테마: ' + label;
    $('btnTheme').setAttribute('aria-label', '화면 테마 바꾸기, 현재 ' + label);
    $('btnTheme').dataset.mode = mode;
  }

  /* ==========================================================
   * 시작
   * ========================================================== */
  function loadInitial() {
    const query = location.search;
    const params = new URLSearchParams(query);
    const auto = C.decodeState(store.get(KEY_AUTO) || '');
    const code = params.get('s');
    const prefill = code === null ? C.parsePrefill(query) : null;

    if (code !== null || prefill) {
      const linked = prefill ? { ok: true, state: prefill } : C.decodeState(code);
      if (linked.ok) {
        // 내가 하던 작업이 공유 링크 때문에 사라지지 않도록 따로 남깁니다.
        if (auto.ok && C.encodeState(auto.state) !== C.encodeState(linked.state) && C.encodeState(auto.state) !== C.encodeState(null)) {
          writeSave(BACKUP_NAME, C.encodeState(auto.state));
        }
        store.set(KEY_AUTO, C.encodeState(linked.state));
        setTimeout(() => toast(prefill ? '링크의 값을 채웠습니다. 나머지는 예시값입니다.' : '공유받은 비교를 불러왔습니다.'), 0);
      } else {
        setTimeout(() => toast('링크가 손상되어 예시값으로 열었습니다.'), 0);
      }
      cleanUrl(params);
      return linked.state;
    }
    return auto.ok ? auto.state : C.normalizeState(null);
  }

  /** 주소창에서 공유 값만 지웁니다(새로고침하면 고친 값이 유지되도록). file://에서는 건너뜁니다. */
  function cleanUrl(params) {
    if (location.protocol === 'file:') return;
    try {
      [...params.keys()].forEach((k) => { if (k === 's' || /^[npzat][1-3]$/.test(k)) params.delete(k); });
      const q = params.toString();
      history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
    } catch (e) { /* 주소 정리는 실패해도 괜찮습니다. */ }
  }

  function initNav() {
    const links = [...document.querySelectorAll('.nav a')];
    if (!('IntersectionObserver' in window)) return;
    const seen = new Map();
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => seen.set(e.target.id, e.isIntersecting));
      const now = links.find((a) => seen.get(a.hash.slice(1)));
      links.forEach((a) => { if (a === now) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    }, { rootMargin: '-20% 0px -70% 0px' });
    links.forEach((a) => io.observe(document.querySelector(a.hash)));
  }

  function init() {
    state = loadInitial();
    const saved = store.get(KEY_THEME);
    applyTheme(saved === 'light' || saved === 'dark' ? saved : 'auto');
    buildCards(false);
    buildControls();
    initChart();
    render();
    initNav();

    $('btnTheme').addEventListener('click', (e) => {
      const next = THEMES[(THEMES.findIndex((x) => x[0] === e.currentTarget.dataset.mode) + 1) % THEMES.length][0];
      applyTheme(next);
      store.set(KEY_THEME, next);
    });
    $('btnShare').addEventListener('click', share);
    $('btnCsv').addEventListener('click', downloadCsv);
    $('btnPrint').addEventListener('click', () => window.print());
    $('btnReset').addEventListener('click', () => {
      const before = C.normalizeState(state);
      replaceState(null, true);
      toast('예시값으로 되돌렸습니다.', '되돌리기', () => replaceState(before, true));
    });
    $('btnSaves').addEventListener('click', () => { renderSaves(); openDialog($('dlgSaves')); });
    $('btnDlgClose').addEventListener('click', () => closeDialog($('dlgSaves')));
    $('btnLinkClose').addEventListener('click', () => closeDialog($('dlgLink')));
    $('saveForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('saveName').value.trim() || state.scenarios.filter((s) => s.on).map((s) => s.name).join(' vs ').slice(0, 30);
      if (writeSave(name, C.encodeState(state))) {
        $('saveName').value = '';
        renderSaves();
        toast('저장했습니다: ' + name);
      } else toast('이 브라우저에서는 저장할 수 없습니다. 링크 복사를 이용하세요.');
    });
    [$('dlgSaves'), $('dlgLink')].forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) closeDialog(d); }));
  }

  init();
})();

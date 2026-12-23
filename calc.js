/*!
 * calc.js — 주택자금·대출·세금 비교기 계산 모듈
 * ------------------------------------------------------------
 * - DOM·네트워크·저장소에 접근하지 않는 순수 함수만 있습니다.
 * - 브라우저에서는 전역 HFC, Node에서는 require('./calc.js')로 씁니다.
 * - 금액의 내부 단위는 모두 "원"(정수)입니다. 화면 입력만 "만원"입니다.
 * - 기준일: 2026-12-23. 모든 결과는 추정치입니다.
 *
 * 반올림 규칙
 *   세금        : 세목별로 10원 미만 버림
 *   대출 한도   : 1만원 미만 버림
 *   월 이자·상환: 원 단위 반올림(마지막 회차에서 잔액 정리)
 *   그 밖의 금액: 원 단위 반올림
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HFC = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EOK = 100000000; // 1억
  const MAN = 10000; // 1만
  const INF = Infinity;

  /* ==========================================================
   * 1. 규제·세율 기준값 (2026-12-23 기준 가정)
   * ========================================================== */
  const RULES = Object.freeze({
    basisDate: '2026-12-23',
    baseYear: 2026,

    // LTV(%) — 무주택·처분조건부 1주택 / 생애최초 / 서민·실수요자 / 유주택
    ltv: {
      reg: { none: 40, first: 70, low: 60, own: 0 },
      cap: { none: 70, first: 70, low: 70, own: 0 },
      loc: { none: 70, first: 80, low: 70, own: 60 }
    },
    ltvFirstLocCap: 6 * EOK, // 지방 생애최초 80%는 대출 6억까지
    lowIncome: { income: 9000 * MAN, price: 8 * EOK }, // 서민·실수요자 요건

    // 수도권·규제지역 구입 목적 주담대의 주택가격별 한도
    priceCap: [
      [15 * EOK, 6 * EOK],
      [25 * EOK, 4 * EOK],
      [INF, 2 * EOK]
    ],
    maxTermCapital: 30, // 수도권·규제지역 만기 상한(년)

    // DTI(%) — null 이면 미적용
    dti: {
      reg: { base: 40, relaxed: 60 },
      cap: { base: 60, relaxed: 60 },
      loc: { base: null, relaxed: null }
    },
    dsr: { bank: 40, non: 50 },

    // 스트레스 금리(%p) — 30년 만기, 혼합형은 5~9년 고정, 주기형은 5년 주기 기준
    stress: {
      reg: { var: 3.0, mix: 2.4, per: 1.2, fix: 0 },
      cap: { var: 3.0, mix: 2.4, per: 1.2, fix: 0 },
      loc: { var: 0.75, mix: 0.45, per: 0.23, fix: 0 }
    },

    // 전세대출(보증금 대비 %, 보증기관 한도 가정)
    jeonse: {
      ratio: 80,
      cap: { none: { reg: 4 * EOK, cap: 4 * EOK, loc: 3.2 * EOK }, one: 2 * EOK, multi: 0 }
    },

    // 취득세
    acq: {
      low: 6 * EOK,
      high: 9 * EOK,
      heavyRural: { 8: 0.6, 12: 1.0 },
      firstMaxPrice: 12 * EOK,
      firstDiscount: 200 * MAN,
      firstDiscountSmall: 300 * MAN,
      smallPub: { reg: 1 * EOK, cap: 1 * EOK, loc: 2 * EOK } // 이 공시가 이하는 중과 제외
    },

    // 중개보수 상한요율 [미만, 요율%, 한도액]
    broker: {
      sale: [
        [5000 * MAN, 0.6, 25 * MAN],
        [2 * EOK, 0.5, 80 * MAN],
        [9 * EOK, 0.4, INF],
        [12 * EOK, 0.5, INF],
        [15 * EOK, 0.6, INF],
        [INF, 0.7, INF]
      ],
      lease: [
        [5000 * MAN, 0.5, 20 * MAN],
        [1 * EOK, 0.4, 30 * MAN],
        [6 * EOK, 0.3, INF],
        [12 * EOK, 0.4, INF],
        [15 * EOK, 0.5, INF],
        [INF, 0.6, INF]
      ]
    },

    registryFee: 15000, // 소유권이전 등기신청수수료(전자표준양식)

    // 국민주택채권 매입률 [시가표준액 미만, 특별·광역시%, 그 밖%]
    bond: [
      [2000 * MAN, 0, 0],
      [5000 * MAN, 1.3, 1.3],
      [1 * EOK, 1.9, 1.4],
      [1.6 * EOK, 2.1, 1.6],
      [2.6 * EOK, 2.3, 1.8],
      [6 * EOK, 2.6, 2.1],
      [INF, 3.1, 2.6]
    ],

    // 법무사 보수(추정) [이하, 기본액, 구간 시작, 초과분 비율]
    legal: [
      [1000 * MAN, 100000, 0, 0],
      [5000 * MAN, 100000, 1000 * MAN, 0.0011],
      [1 * EOK, 144000, 5000 * MAN, 0.001],
      [3 * EOK, 194000, 1 * EOK, 0.0009],
      [5 * EOK, 374000, 3 * EOK, 0.0008],
      [10 * EOK, 534000, 5 * EOK, 0.0007],
      [20 * EOK, 884000, 10 * EOK, 0.0005],
      [INF, 1384000, 20 * EOK, 0.0004]
    ],

    // 재산세
    prop: {
      fmvOne: [[3 * EOK, 43], [6 * EOK, 44], [INF, 45]],
      fmvEtc: 60,
      specialMax: 9 * EOK,
      std: [[6000 * MAN, 0.1], [15000 * MAN, 0.15], [30000 * MAN, 0.25], [INF, 0.4]],
      special: [[6000 * MAN, 0.05], [15000 * MAN, 0.1], [30000 * MAN, 0.2], [INF, 0.35]],
      urban: 0.14,
      edu: 20
    },

    // 종합부동산세(주택분) 과세표준 구간 상한과 연도별 세율(%)
    comp: {
      brackets: [3 * EOK, 6 * EOK, 12 * EOK, 25 * EOK, 50 * EOK, 94 * EOK, INF],
      rates: {
        2026: { low: [0.5, 0.7, 1.0, 1.3, 1.5, 2.0, 2.7], multi: [0.5, 0.7, 1.0, 2.0, 3.0, 4.0, 5.0] },
        2027: { low: [0.5, 0.7, 1.3, 1.5, 2.0, 2.7, 3.5], multi: [0.5, 0.7, 1.3, 2.0, 3.0, 4.0, 5.0] },
        2028: { low: [0.5, 0.7, 1.3, 2.0, 3.0, 4.0, 5.0], multi: [0.5, 0.7, 1.3, 2.0, 3.0, 4.0, 5.0] }
      },
      rural: 20
    },

    // 양도소득세 기본세율 [과세표준 상한, 세율%, 누진공제]
    cgt: {
      brackets: [
        [1400 * MAN, 6, 0],
        [5000 * MAN, 15, 126 * MAN],
        [8800 * MAN, 24, 576 * MAN],
        [15000 * MAN, 35, 1544 * MAN],
        [30000 * MAN, 38, 1994 * MAN],
        [50000 * MAN, 40, 2594 * MAN],
        [100000 * MAN, 42, 3594 * MAN],
        [INF, 45, 6594 * MAN]
      ],
      exempt: 12 * EOK,
      basic: 250 * MAN,
      basicLong: 2500 * MAN,
      basicLongMax: 30 * EOK
    }
  });

  /* ==========================================================
   * 2. 공통 유틸
   * ========================================================== */
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  // 부동소수 오차(예: 18639999.9999999)를 보정한 뒤 버립니다.
  const floorTo = (v, unit) => (v > 0 ? Math.floor((v + 1e-4) / unit) * unit : 0);
  const floor10 = (v) => floorTo(v, 10);
  const floorMan = (v) => floorTo(v, MAN);
  const won = (v) => {
    const r = Math.round(v);
    return r === 0 ? 0 : r; // -0 방지
  };

  function commas(n) {
    return String(Math.trunc(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /** 억·만 단위 표기. 1만원 이상은 만원 단위로 반올림합니다. 예: 850000000 → "8억 5,000만 원" */
  function formatKRW(value) {
    if (!isNum(value)) return '—';
    const v = Math.round(value);
    if (v === 0) return '0원';
    const sign = v < 0 ? '-' : '';
    const a = Math.abs(v);
    if (a < MAN) return sign + commas(a) + '원';
    const man = Math.round(a / MAN);
    const eok = Math.floor(man / MAN);
    const rest = man % MAN;
    if (eok && rest) return sign + commas(eok) + '억 ' + commas(rest) + '만 원';
    if (eok) return sign + commas(eok) + '억 원';
    return sign + commas(rest) + '만 원';
  }

  /** 원 단위까지 모두 표기. 예: 20504000 → "2,050만 4,000원" */
  function formatExact(value) {
    if (!isNum(value)) return '—';
    const v = Math.round(value);
    if (v === 0) return '0원';
    const a = Math.abs(v);
    const eok = Math.floor(a / EOK);
    const man = Math.floor((a % EOK) / MAN);
    const rest = a % MAN;
    const parts = [];
    if (eok) parts.push(commas(eok) + '억');
    if (man) parts.push(commas(man) + '만');
    let out = parts.join(' ');
    if (rest) out += (out ? ' ' : '') + commas(rest) + '원';
    else out += ' 원';
    return (v < 0 ? '-' : '') + out;
  }

  /**
   * "만원" 입력칸의 글자를 원 단위 정수로 바꿉니다.
   * "85,000" · "8억 5,000" · "8.5억" · "8억5천" · "3,000만원" 을 모두 받습니다.
   * 빈칸이나 해석할 수 없는 글자는 null 입니다.
   */
  function parseMoney(text) {
    if (isNum(text)) return Math.max(0, Math.round(text * MAN));
    if (typeof text !== 'string') return null;
    let t = text.normalize('NFKC').replace(/[\s,₩원]/g, '');
    if (!t) return null;
    let total = 0;
    const eok = t.match(/^(\d+(?:\.\d+)?)억/);
    if (eok) {
      total += parseFloat(eok[1]) * EOK;
      t = t.slice(eok[0].length);
    }
    const cheon = t.match(/^(\d+(?:\.\d+)?)천(?:만)?$/);
    if (cheon) {
      total += parseFloat(cheon[1]) * 1000 * MAN;
      t = '';
    }
    t = t.replace(/만$/, '');
    if (t) {
      if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
      total += parseFloat(t) * MAN;
    }
    return clamp(Math.round(total), 0, 1e13);
  }

  /** 입력칸에 다시 보여줄 만원 단위 글자 */
  function toManText(value) {
    if (!isNum(value)) return '';
    const man = value / MAN;
    const int = Math.trunc(man);
    const frac = Math.round((man - int) * MAN);
    return commas(int) + (frac ? '.' + String(frac).padStart(4, '0').replace(/0+$/, '') : '');
  }

  /** 누진세율 합산 계산. brackets: [[상한, 세율%], ...] */
  function progressive(base, brackets) {
    let tax = 0;
    let prev = 0;
    for (const [limit, rate] of brackets) {
      if (base <= prev) break;
      tax += ((Math.min(base, limit) - prev) * rate) / 100;
      prev = limit;
    }
    return tax;
  }

  /* ==========================================================
   * 3. 시나리오·공통 가정 스키마 (정규화와 공유 링크가 함께 사용)
   * ========================================================== */
  // [이름, 짧은 키, 형식, 기본값, 최소, 최대 | 선택지]
  const SCENARIO_FIELDS = [
    ['on', 'o', 'bool', true],
    ['name', 'n', 'str', '새 시나리오', 0, 24],
    ['type', 't', 'enum', 'buy', ['buy', 'jeonse']],
    ['region', 'r', 'str', '', 0, 24],
    ['zone', 'z', 'enum', 'cap', ['reg', 'cap', 'loc']],
    ['price', 'p', 'money', 0, 0, 1e12],
    ['area', 'a', 'num', 84.9, 10, 500],
    ['cash', 'c', 'money', 0, 0, 1e12],
    ['homes', 'h', 'int', 0, 0, 3],
    ['firstTime', 'ft', 'bool', false],
    ['firstSmall', 'fs', 'bool', false],
    ['lowIncome', 'li', 'bool', false],
    ['tempTwo', 'tt', 'bool', false],
    ['sellOld', 'so', 'bool', false],
    ['oldPrice', 'op', 'money', 0, 0, 1e12],
    ['oldDebt', 'od', 'money', 0, 0, 1e12],
    ['oldTax', 'ox', 'money', 0, 0, 1e12],
    ['loanMode', 'lm', 'enum', 'need', ['need', 'max', 'manual']],
    ['loanWish', 'lw', 'money', 0, 0, 1e12],
    ['rate', 'i', 'num', 4.9, 0, 20],
    ['years', 'y', 'int', 30, 1, 50],
    ['method', 'm', 'enum', 'annuity', ['annuity', 'equal', 'step']],
    ['stepGrowth', 'sg', 'num', 2, 0, 7],
    ['rateType', 'rt', 'enum', 'mix', ['var', 'mix', 'per', 'fix']],
    ['lender', 'ld', 'enum', 'bank', ['bank', 'non']],
    ['income', 'in', 'money', 0, 0, 1e11],
    ['debt', 'db', 'money', 0, 0, 1e11],
    ['debtInterest', 'di', 'money?', null, 0, 1e11],
    ['pub', 'pb', 'money?', null, 0, 1e12],
    ['pubRatio', 'pr', 'num', 69, 10, 100],
    ['otherPub', 'ob', 'money', 0, 0, 1e12],
    ['live', 'lv', 'bool', true],
    ['age', 'ag', 'int', 40, 19, 100],
    ['metro', 'mt', 'bool', true],
    ['brokerPct', 'bp', 'num', 100, 0, 100],
    ['bondDisc', 'bd', 'num', 14.7, 0, 40],
    ['legal', 'lg', 'money?', null, 0, 1e9],
    ['etc', 'et', 'money', 0, 0, 1e11],
    ['maint', 'mn', 'money', 0, 0, 1e10],
    ['rent', 'rn', 'money', 0, 0, 1e9],
    ['growthAdj', 'ga', 'num', 0, -10, 10],
    ['ovLtv', 'xl', 'num?', null, 0, 100],
    ['ovDti', 'xi', 'num?', null, 0, 100],
    ['ovDsr', 'xs', 'num?', null, 0, 100],
    ['ovStress', 'xt', 'num?', null, 0, 10]
  ];

  const GLOBAL_FIELDS = [
    ['hold', 'h', 'int', 5, 1, 10],
    ['growth', 'g', 'num', 3, -10, 15],
    ['jeonseRatio', 'jr', 'num', 55, 10, 100],
    ['jeonseGrowth', 'jg', 'num', 3, -10, 15],
    ['rateShift', 'rs', 'num', 0, -3, 5],
    ['invest', 'iv', 'num', 3, 0, 10],
    ['convert', 'cv', 'num', 0, 0, 100],
    ['convertRate', 'cr', 'num', 5, 0, 12],
    ['jeonseRate', 'jt', 'num', 4.9, 0, 15],
    ['taxMode', 'tm', 'enum', 'reform', ['reform', '2026']]
  ];

  const LIMITS = {};
  SCENARIO_FIELDS.concat(GLOBAL_FIELDS).forEach((f) => {
    if (/num|int|money/.test(f[2])) LIMITS[f[0]] = [f[4], f[5]];
  });

  function defaultsOf(fields) {
    const o = {};
    fields.forEach((f) => (o[f[0]] = f[3]));
    return o;
  }

  function cleanText(v, max) {
    return Array.from(String(v).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ')).slice(0, max).join('');
  }

  function sanitizeField(field, value) {
    const [, , type, def, a, b] = field;
    if (type === 'bool') return typeof value === 'boolean' ? value : value === 1 ? true : value === 0 ? false : def;
    if (type === 'enum') return a.includes(value) ? value : def;
    if (type === 'str') return typeof value === 'string' || isNum(value) ? cleanText(value, b) : def;
    const nullable = type.endsWith('?');
    if (value === null || value === undefined || value === '') return nullable ? null : def;
    const n = Number(value);
    if (typeof value === 'boolean' || typeof value === 'object' || !Number.isFinite(n)) return def;
    const c = clamp(n, a, b);
    if (type === 'int' || type.startsWith('money')) return Math.round(c);
    return Math.round(c * 10000) / 10000;
  }

  function sanitize(fields, raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const o = {};
    fields.forEach((f) => (o[f[0]] = sanitizeField(f, src[f[0]])));
    return o;
  }

  const normalizeScenario = (raw) => sanitize(SCENARIO_FIELDS, raw);
  const normalizeGlobals = (raw) => sanitize(GLOBAL_FIELDS, raw);

  /** 기본 프리셋 3종(예시값). 매번 새 객체를 돌려줍니다. */
  function presets() {
    const house = { cash: 5.5 * EOK, income: 1 * EOK };
    return {
      scenarios: [
        normalizeScenario({ ...house, name: '송도 8억 매수', region: '인천 송도', zone: 'cap', price: 8 * EOK, maint: 100 * MAN }),
        normalizeScenario({ ...house, name: '서울 12억 매수', region: '서울', zone: 'reg', price: 12 * EOK, maint: 100 * MAN }),
        normalizeScenario({ ...house, name: '전세 5억 유지', region: '인천 송도', zone: 'cap', type: 'jeonse', price: 5 * EOK, years: 2 })
      ],
      globals: normalizeGlobals({})
    };
  }

  function normalizeState(raw) {
    const base = presets();
    const src = raw && typeof raw === 'object' ? raw : {};
    const list = Array.isArray(src.scenarios) ? src.scenarios : [];
    const scenarios = base.scenarios.map((d, i) =>
      list[i] && typeof list[i] === 'object' ? normalizeScenario(list[i]) : d
    );
    if (!scenarios.some((s) => s.on)) scenarios[0].on = true;
    return { scenarios, globals: normalizeGlobals(src.globals) };
  }

  /* ==========================================================
   * 4. 주택 수 판정
   * ========================================================== */
  /**
   * homes: 지금 세대가 가진 주택 수(0~3, 3은 3채 이상)
   * sellOld: 새 집을 사기 전(또는 같은 날) 기존 집 한 채를 처분
   * tempTwo: 새 집을 먼저 사고 기한 안에 기존 집을 처분(일시적 2주택)
   */
  function housingStatus(s) {
    const temp = s.tempTwo && s.homes === 1;
    const sellsFirst = s.sellOld && !temp && s.homes > 0;
    const remain = Math.max(0, s.homes - (sellsFirst ? 1 : 0));
    const acqCount = remain + 1; // 취득 직후 세대 주택 수
    return {
      temp,
      remain,
      acqCount,
      holdCount: acqCount - (temp ? 1 : 0), // 보유·매도 시점 주택 수
      firstTime: s.firstTime && s.homes === 0,
      loanClass: remain === 0 || temp ? 'none' : 'own'
    };
  }

  /* ==========================================================
   * 5. 대출
   * ========================================================== */
  /** 원금 1원에 대한 첫 회 상환액(체증식은 1년차 월 상환액) */
  function unitPayment(rate, months, method, growth, startMonth) {
    const r = rate / 1200;
    const g = method === 'step' ? growth / 100 : 0;
    const from = startMonth || 0;
    if (g === 0) return r === 0 ? 1 / months : r / (1 - Math.pow(1 + r, -months));
    let pv = 0;
    let disc = 1;
    for (let k = 0; k < months; k++) {
      disc /= 1 + r;
      pv += Math.pow(1 + g, Math.floor((from + k) / 12)) * disc;
    }
    return 1 / pv; // startMonth 시점의 체증 계수를 곱해 씁니다
  }

  /**
   * 상환 계획표
   * rateAt(m): m번째 달(0부터)의 연 금리(%). 생략하면 rate 고정.
   */
  function amortize(opt) {
    const P = Math.max(0, Math.round(opt.principal || 0));
    const n = Math.max(1, Math.round(opt.years * 12));
    const method = opt.method || 'annuity';
    const growth = opt.growth || 0;
    const rateAt = opt.rateAt || (() => opt.rate);
    const pay = new Array(n).fill(0);
    const interest = new Array(n).fill(0);
    const balance = new Array(n).fill(0);
    let bal = P;
    let q = 0;
    let prevRate = null;
    let negative = false;
    const flat = Math.floor(P / n);
    if (P > 0) {
      for (let k = 0; k < n; k++) {
        const rate = Math.max(0, rateAt(k));
        const r = rate / 1200;
        if (rate !== prevRate) {
          if (method !== 'equal') q = bal * unitPayment(rate, n - k, method, growth, k);
          prevRate = rate;
        }
        const it = Math.round(bal * r);
        let pr;
        if (k === n - 1) pr = bal;
        else if (method === 'equal') pr = flat;
        else {
          const factor = method === 'step' ? Math.pow(1 + growth / 100, Math.floor(k / 12)) : 1;
          pr = Math.round(q * factor) - it;
        }
        if (pr > bal) pr = bal;
        if (pr < 0) negative = true;
        bal -= pr;
        interest[k] = it;
        pay[k] = pr + it;
        balance[k] = bal;
      }
    }
    const sum = (arr, to) => {
      let t = 0;
      for (let k = 0; k < Math.min(to, n); k++) t += arr[k];
      return t;
    };
    let max = 0;
    for (const p of pay) if (p > max) max = p;
    return {
      principal: P,
      months: n,
      pay,
      interest,
      balance,
      first: pay[0],
      max,
      totalInterest: sum(interest, n),
      totalPay: sum(pay, n),
      cumulative: (years) => sum(pay, Math.round(years * 12)),
      cumulativeInterest: (years) => sum(interest, Math.round(years * 12)),
      balanceAt: (years) => {
        const k = Math.round(years * 12);
        return k <= 0 ? P : k >= n ? 0 : balance[k - 1];
      },
      negative
    };
  }

  /**
   * DSR·DTI 심사용: 대출 1원당 연 원리금.
   * 첫해 상환액과 전체 기간 평균 가운데 큰 값(보수적)을 씁니다.
   *  - 원리금균등: 둘이 같음 / 원금균등: 첫해 / 체증식: 평균
   */
  function annualServicePerWon(rate, years, method, growth) {
    const n = Math.max(1, Math.round(years * 12));
    const r = rate / 1200;
    if (method === 'equal') {
      const m = Math.min(12, n);
      let first = 0;
      for (let k = 0; k < m; k++) first += 1 / n + (1 - k / n) * r;
      return first;
    }
    const q = unitPayment(rate, n, method, growth, 0);
    if (method !== 'step') return q * Math.min(12, n);
    let total = 0;
    for (let k = 0; k < n; k++) total += Math.pow(1 + growth / 100, Math.floor(k / 12));
    return Math.max(q * Math.min(12, n), (q * total) / (n / 12));
  }

  const isCapitalZone = (zone) => zone === 'reg' || zone === 'cap';

  /** 매수용 주택담보대출 한도: 규제별 한도와 병목 */
  function mortgageLimit(s) {
    const st = housingStatus(s);
    const notes = [];
    const capital = isCapitalZone(s.zone);
    const years = capital ? Math.min(s.years, RULES.maxTermCapital) : s.years;
    if (years !== s.years) notes.push('수도권·규제지역 주담대 만기는 30년까지라 30년으로 계산했습니다.');

    const lowOk =
      s.lowIncome && st.loanClass === 'none' && s.homes === 0 && s.zone === 'reg' &&
      s.income <= RULES.lowIncome.income && s.price <= RULES.lowIncome.price;
    if (s.lowIncome && !lowOk && s.zone === 'reg') {
      notes.push('서민·실수요자 우대는 무주택, 연 소득 9,000만 원 이하, 주택 8억 원 이하일 때만 반영합니다.');
    }
    const cls = st.loanClass === 'own' ? 'own' : st.firstTime ? 'first' : lowOk ? 'low' : 'none';

    // LTV
    const ltvRatio = isNum(s.ovLtv) ? s.ovLtv : RULES.ltv[s.zone][cls];
    let ltvLimit = floorMan((s.price * ltvRatio) / 100);
    if (!isNum(s.ovLtv) && s.zone === 'loc' && cls === 'first') {
      ltvLimit = Math.max(Math.min(ltvLimit, RULES.ltvFirstLocCap), floorMan((s.price * RULES.ltv.loc.none) / 100));
    }
    if (ltvRatio === 0) notes.push('수도권·규제지역에서는 기존 주택을 처분하지 않는 유주택자의 구입 목적 주담대가 막혀 있습니다.');

    // 주택가격별 한도
    const priceCap = capital ? RULES.priceCap.find((x) => s.price <= x[0])[1] : null;

    if (st.temp && capital) notes.push('주담대는 기존 집을 6개월 안에 처분하는 조건으로 계산했습니다. 취득세의 처분 기한과 다릅니다.');

    // DTI (약정 금리, 신규 원리금 + 기존 부채 이자)
    const relaxed = cls === 'first' || cls === 'low';
    const dtiRatio = isNum(s.ovDti) ? s.ovDti : RULES.dti[s.zone][relaxed ? 'relaxed' : 'base'];
    const debtInterest = isNum(s.debtInterest) ? s.debtInterest : s.debt;
    const dtiUnit = annualServicePerWon(s.rate, years, s.method, s.stepGrowth);
    const dtiLimit = isNum(dtiRatio)
      ? floorMan(Math.max(0, (s.income * dtiRatio) / 100 - debtInterest) / dtiUnit)
      : null;

    // 스트레스 DSR (약정 금리 + 스트레스 금리, 신규 원리금 + 기존 부채 원리금)
    const stress = isNum(s.ovStress) ? s.ovStress : RULES.stress[s.zone][s.rateType];
    const dsrRatio = isNum(s.ovDsr) ? s.ovDsr : RULES.dsr[s.lender];
    const dsrUnit = annualServicePerWon(s.rate + stress, years, s.method, s.stepGrowth);
    const dsrLimit = floorMan(Math.max(0, (s.income * dsrRatio) / 100 - s.debt) / dsrUnit);

    const items = [
      { key: 'ltv', label: 'LTV', ratio: ltvRatio, limit: ltvLimit },
      { key: 'cap', label: '주택가격별 한도', ratio: null, limit: priceCap },
      { key: 'dti', label: 'DTI', ratio: dtiRatio, limit: dtiLimit },
      { key: 'dsr', label: '스트레스 DSR', ratio: dsrRatio, limit: dsrLimit }
    ];
    if (s.income <= 0) notes.push('연 소득을 입력해야 DTI·DSR 한도가 계산됩니다.');
    return finishLimit(items, { years, stress, reviewRate: s.rate + stress, dsrUnit, dsrRatio, cls, notes });
  }

  /** 전세대출 한도(추정) */
  function jeonseLimit(s, deposit) {
    const remain = Math.max(0, s.homes - (s.sellOld && s.homes > 0 ? 1 : 0));
    const notes = [];
    const ratio = isNum(s.ovLtv) ? s.ovLtv : RULES.jeonse.ratio;
    const cap =
      remain === 0 ? RULES.jeonse.cap.none[s.zone] : remain === 1 ? RULES.jeonse.cap.one : RULES.jeonse.cap.multi;
    if (remain === 1) notes.push('1주택자 전세대출은 2억 원 한도로 가정했습니다. 실거주한 적 없는 수도권·규제지역 아파트를 세준 1주택자는 2027년부터 신규·연장이 원칙적으로 막힙니다.');
    if (remain >= 2) notes.push('2주택 이상은 전세대출 보증이 제한됩니다.');
    const items = [
      { key: 'ltv', label: '보증금 비율', ratio, limit: floorMan((deposit * ratio) / 100) },
      { key: 'cap', label: '보증기관 한도', ratio: null, limit: cap }
    ];
    // 수도권·규제지역 1주택자의 전세대출은 이자 상환분이 DSR에 들어갑니다.
    let dsrRatio = null;
    if (remain === 1 && isCapitalZone(s.zone)) {
      dsrRatio = isNum(s.ovDsr) ? s.ovDsr : RULES.dsr[s.lender];
      const room = Math.max(0, (s.income * dsrRatio) / 100 - s.debt);
      items.push({
        key: 'dsr', label: 'DSR(이자분)', ratio: dsrRatio,
        limit: s.rate > 0 ? floorMan(room / (s.rate / 100)) : null
      });
    }
    return finishLimit(items, { years: s.years, stress: 0, reviewRate: s.rate, dsrUnit: s.rate / 100, dsrRatio, cls: 'jeonse', notes });
  }

  function finishLimit(items, extra) {
    const applied = items.filter((x) => isNum(x.limit));
    const final = applied.length ? Math.min(...applied.map((x) => x.limit)) : 0;
    items.forEach((x) => (x.bind = isNum(x.limit) && x.limit === final));
    return { items, final, bottlenecks: items.filter((x) => x.bind).map((x) => x.label), ...extra };
  }

  /* ==========================================================
   * 6. 취득 단계 세금·비용
   * ========================================================== */
  /** 주택 유상취득 표준세율(%) — 6억 초과 9억 이하는 소수점 둘째 자리(%)로 반올림 */
  function standardAcqRate(price) {
    if (price <= RULES.acq.low) return 1;
    if (price > RULES.acq.high) return 3;
    return Math.round(((price * 2) / (3 * EOK) - 3) * 100 + 1e-9) / 100;
  }

  /** 중과 여부를 반영한 취득세율(%) */
  function acquisitionRate(price, zone, acqCount, temp, pub) {
    const base = standardAcqRate(price);
    if (acqCount <= 1) return base;
    if (isNum(pub) && pub > 0 && pub <= RULES.acq.smallPub[zone]) return base;
    if (zone === 'reg') return acqCount >= 3 ? 12 : temp ? base : 8;
    return acqCount >= 4 ? 12 : acqCount === 3 ? 8 : base;
  }

  function acquisitionTax(o) {
    const rate = acquisitionRate(o.price, o.zone, o.acqCount || 1, !!o.temp, o.pub);
    const heavy = rate >= 8;
    const gross = floor10((o.price * rate) / 100);
    const firstOk = !!o.firstTime && !heavy && o.price <= RULES.acq.firstMaxPrice;
    const cap = o.firstSmall ? RULES.acq.firstDiscountSmall : RULES.acq.firstDiscount;
    const discount = firstOk ? Math.min(gross, cap) : 0;
    const edu = floor10((o.price * (heavy ? 0.4 : rate / 10)) / 100);
    const ruralRate = o.area > 85 ? (heavy ? RULES.acq.heavyRural[rate] : 0.2) : 0;
    const rural = floor10((o.price * ruralRate) / 100);
    return { rate, heavy, gross, discount, acq: gross - discount, edu, rural, total: gross - discount + edu + rural, firstOk };
  }

  /** 중개보수(상한요율 × 협의율) + 부가세 10% */
  function brokerFee(amount, kind, pct) {
    if (!(amount > 0)) return { rate: 0, fee: 0, vat: 0, total: 0 };
    const row = RULES.broker[kind].find((x) => amount < x[0]);
    const max = Math.min((amount * row[1]) / 100, row[2]);
    const fee = won((max * (isNum(pct) ? pct : 100)) / 100);
    const vat = won(fee * 0.1);
    return { rate: row[1], fee, vat, total: fee + vat };
  }

  /** 임대차 중개보수 기준 거래금액 */
  function leaseAmount(deposit, monthly) {
    const v = deposit + monthly * 100;
    return v < 5000 * MAN ? deposit + monthly * 70 : v;
  }

  /** 매매계약서 인지세(주택은 1억 이하 비과세) */
  function stampDuty(price) {
    if (price <= 1 * EOK) return 0;
    return price <= 10 * EOK ? 150000 : 350000;
  }

  /** 대출약정 인지세 중 본인 부담(은행과 절반씩) */
  function loanStamp(loan) {
    if (loan <= 5000 * MAN) return 0;
    if (loan <= 1 * EOK) return 35000;
    return loan <= 10 * EOK ? 75000 : 175000;
  }

  /** 국민주택채권 매입액과 즉시 매도 손실 */
  function bondCost(pub, metro, disc) {
    const row = RULES.bond.find((x) => pub < x[0]);
    const amount = Math.round((pub * row[metro ? 1 : 2]) / 100 / MAN + 1e-9) * MAN;
    return { rate: row[metro ? 1 : 2], amount, loss: won((amount * disc) / 100) };
  }

  /** 법무사 보수 추정(부가세 포함) */
  function legalFee(price) {
    if (!(price > 0)) return 0;
    const row = RULES.legal.find((x) => price <= x[0]);
    return won((row[1] + (price - row[2]) * row[3]) * 1.1);
  }

  const publicPrice = (s) => (isNum(s.pub) ? s.pub : won((s.price * s.pubRatio) / 100));

  /* ==========================================================
   * 7. 보유세
   * ========================================================== */
  function propertyTax(pub, oneHome) {
    const R = RULES.prop;
    const fmv = oneHome ? R.fmvOne.find((x) => pub <= x[0])[1] : R.fmvEtc;
    const base = (pub * fmv) / 100;
    const special = oneHome && pub <= R.specialMax;
    const main = floor10(progressive(base, special ? R.special : R.std));
    const urban = floor10((base * R.urban) / 100);
    const edu = floor10((main * R.edu) / 100);
    return { fmv, base, special, main, urban, edu, total: main + urban + edu };
  }

  const seniorCredit = (age) => (age >= 70 ? 40 : age >= 65 ? 30 : age >= 60 ? 20 : 0);
  const termCredit = (y) => (y >= 15 ? 50 : y >= 10 ? 40 : y >= 5 ? 20 : 0);

  /**
   * 주택분 종합부동산세(단독명의)
   * year 2026: 종전 규정 / 2027: 1차 개정 / 2028~: 최종 개정
   */
  function comprehensiveTax(o) {
    const year = o.year <= 2026 ? 2026 : o.year === 2027 ? 2027 : 2028;
    const count = Math.max(1, o.count);
    const oneHome = count === 1;
    const other = oneHome ? 0 : o.other || 0;
    const sum = o.pub + other;
    const zero = { deduction: 0, fmv: 0, base: 0, calc: 0, propCredit: 0, creditRate: 0, credit: 0, tax: 0, rural: 0, total: 0 };

    let deduction;
    if (year === 2026) deduction = oneHome ? 12 * EOK : 9 * EOK;
    else if (oneHome) {
      if (sum <= 14 * EOK) return { ...zero, deduction: 14 * EOK };
      deduction = o.live ? 14 * EOK : 12 * EOK;
    } else deduction = 4 * EOK + (o.live && sum > 0 ? 5 * EOK * (o.pub / sum) : 0);

    let fmv = 60;
    if (year === 2027) fmv = 70;
    if (year === 2028) fmv = !oneHome && (count >= 3 || o.zone === 'reg') ? 80 : 70;

    const excess = Math.max(0, sum - deduction);
    if (excess === 0) return { ...zero, deduction, fmv };
    const base = (excess * fmv) / 100;
    const rates = RULES.comp.rates[year][count >= 3 ? 'multi' : 'low'];
    const calc = progressive(base, RULES.comp.brackets.map((b, i) => [b, rates[i]]));

    // 같은 과세표준에 이미 낸 재산세를 빼 줍니다(시행령 산식의 비율 방식).
    const p1 = propertyTax(o.pub, oneHome);
    const p2 = other > 0 ? propertyTax(other, false) : null;
    const propPaid = p1.main + (p2 ? p2.main : 0);
    const overlap = (base * (p1.fmv / 100) * 0.4) / 100;
    const whole = progressive((sum * p1.fmv) / 100, RULES.prop.std);
    const propCredit = Math.min(calc, whole > 0 ? propPaid * Math.min(1, overlap / whole) : 0);
    const afterProp = calc - propCredit;

    let creditRate = 0;
    let creditCap = INF;
    if (oneHome) {
      const hold = termCredit(o.holdYears || 0);
      const live = termCredit(o.liveYears || 0);
      const term = year === 2026 ? hold : year === 2027 ? Math.max(hold / 2, live) : live;
      creditRate = Math.min(80, seniorCredit(o.age || 0) + term);
      creditCap = year === 2026 ? INF : year === 2027 ? 800 * MAN : 600 * MAN;
    }
    const credit = Math.min((afterProp * creditRate) / 100, creditCap);
    const tax = floor10(afterProp - credit);
    const rural = floor10((tax * RULES.comp.rural) / 100);
    return { deduction, fmv, base, calc, propCredit, creditRate, credit, tax, rural, total: tax + rural };
  }

  /**
   * 이 집을 보유해서 늘어나는 연간 보유세.
   * 다른 주택이 있으면 종부세는 (이 집 포함) − (이 집 제외) 증가분만 셉니다.
   */
  function holdingTax(o) {
    const oneHome = o.count === 1;
    const prop = propertyTax(o.pub, oneHome);
    const full = comprehensiveTax(o);
    let without = 0;
    if (!oneHome && o.other > 0) {
      without = comprehensiveTax({
        ...o, pub: o.other, other: 0, count: o.count - 1, live: !o.live, zone: 'cap', holdYears: 0, liveYears: 0
      }).total;
    }
    const comp = Math.max(0, full.total - without);
    return { prop, comp, compFull: full, total: prop.total + comp };
  }

  /* ==========================================================
   * 8. 양도소득세(지방소득세 포함)
   * ========================================================== */
  function capitalGainsTax(o) {
    const C = RULES.cgt;
    const gain = o.sale - o.purchase - (o.expense || 0);
    const none = { gain, taxable: 0, deductionRate: 0, base: 0, tax: 0, exempt: false, surcharge: 0 };
    if (gain <= 0) return none;
    const oneHome = o.count === 1;
    const h = o.holdYears;
    const l = o.liveYears;
    const exempt = oneHome && h >= 2 && (o.zone !== 'reg' || l >= 2);
    if (exempt && o.sale <= C.exempt) return { ...none, exempt: true };
    const taxable = exempt ? (gain * (o.sale - C.exempt)) / o.sale : gain;

    let surcharge = 0;
    if (!oneHome && o.zone === 'reg' && h >= 2) {
      const three = o.count >= 3;
      if (o.year === 2027) surcharge = three ? 10 : 5;
      else if (o.year === 2028) surcharge = three ? 15 : 10;
      else surcharge = three ? 30 : 20;
    }

    // 장기보유특별공제(2028년부터 장기거주 소득공제)
    let ded = 0;
    let dedCap = INF;
    const y10 = (v) => Math.min(10, Math.floor(v));
    if (h >= 3 && surcharge === 0) {
      if (oneHome && l >= 2) {
        if (o.year <= 2027) ded = 4 * y10(h) + 4 * y10(l);
        else if (o.year === 2028) { ded = 2 * y10(h) + 6 * y10(l); dedCap = 20 * EOK; }
        else { ded = 8 * y10(l); dedCap = 10 * EOK; }
      } else if (o.year <= 2027) ded = Math.min(30, 2 * Math.floor(h));
      // 2028년 이후 비거주·다주택 공제율은 확인하지 못해 0%(보수적)로 둡니다.
    }
    const deduction = Math.min((taxable * ded) / 100, dedCap);
    const longLive = oneHome && l >= 10 && o.year >= 2027 && o.sale <= C.basicLongMax;
    const base = Math.max(0, taxable - deduction - (longLive ? C.basicLong : C.basic));

    let tax;
    if (h < 1) tax = base * 0.7;
    else if (h < 2) tax = base * 0.6;
    else {
      const row = C.brackets.find((x) => base <= x[0]);
      tax = (base * (row[1] + surcharge)) / 100 - row[2];
    }
    const national = floor10(tax);
    const local = floor10(national * 0.1);
    return { gain, taxable, deductionRate: ded, base, tax: national + local, exempt, surcharge };
  }

  /* ==========================================================
   * 9. 시나리오 준비(초기 자금·대출)
   * ========================================================== */
  function oldHomeProceeds(s) {
    if (!s.sellOld || s.homes === 0) return { net: 0, broker: 0 };
    const broker = brokerFee(s.oldPrice, 'sale', s.brokerPct).total;
    return { net: s.oldPrice - s.oldDebt - s.oldTax - broker, broker };
  }

  /** 필요한 만큼만/한도까지/직접 입력에 따라 실제 대출액을 정합니다. */
  function chooseLoan(s, limit, baseNeed, funds) {
    const wish = s.loanMode === 'manual' ? s.loanWish : null;
    if (wish !== null) return Math.min(wish, limit);
    if (s.loanMode === 'max') return limit;
    // 대출약정 인지세도 필요 자금에 들어가므로 몇 번 맞춰 봅니다.
    let loan = 0;
    for (let i = 0; i < 4; i++) {
      const need = baseNeed + loanStamp(loan) - funds;
      loan = clamp(Math.ceil(need / MAN) * MAN, 0, limit);
    }
    return loan;
  }

  function prepare(s, g) {
    const old = oldHomeProceeds(s);
    const funds = s.cash + old.net;
    const status = housingStatus(s);
    const pub = publicPrice(s);
    const lines = [];
    const add = (key, label, amount, group) => lines.push({ key, label, amount, group });
    let limit;
    let price = s.price;
    let rent = 0;
    let acq = null;
    let bond = null;

    if (s.type === 'buy') {
      acq = acquisitionTax({
        price, area: s.area, zone: s.zone, acqCount: status.acqCount, temp: status.temp,
        firstTime: status.firstTime, firstSmall: s.firstSmall, pub
      });
      bond = price > 0 ? bondCost(pub, s.metro, s.bondDisc) : { rate: 0, amount: 0, loss: 0 };
      limit = mortgageLimit(s);
      add('acq', '취득세(감면 후)', acq.acq, 'tax');
      add('edu', '지방교육세', acq.edu, 'tax');
      add('rural', '농어촌특별세', acq.rural, 'tax');
      add('broker', '중개보수(부가세 포함)', brokerFee(price, 'sale', s.brokerPct).total, 'fee');
      add('stamp', '인지세(매매계약)', stampDuty(price), 'reg');
      add('registry', '등기신청수수료', price > 0 ? RULES.registryFee : 0, 'reg');
      add('bond', '국민주택채권 할인 손실', bond.loss, 'reg');
      add('legal', '법무사 보수', isNum(s.legal) ? s.legal : legalFee(price), 'reg');
    } else {
      const conv = g.convert / 100;
      price = won(s.price * (1 - conv));
      rent = s.rent + won((s.price * conv * g.convertRate) / 100 / 12);
      limit = jeonseLimit(s, price);
      add('broker', '중개보수(부가세 포함)', brokerFee(leaseAmount(price, rent), 'lease', s.brokerPct).total, 'fee');
    }
    add('etc', '기타 초기비용', s.etc, 'etc');

    const beforeLoan = price + lines.reduce((t, x) => t + x.amount, 0);
    const loan = s.price > 0 ? chooseLoan(s, limit.final, beforeLoan, funds) : 0;
    add('loanStamp', '대출약정 인지세(절반)', loanStamp(loan), 'reg');

    const costs = lines.reduce((t, x) => t + x.amount, 0);
    const need = price + costs;
    const selfNeed = need - loan;
    const gap = funds - selfNeed;
    const group = (k) => lines.filter((x) => x.group === k).reduce((t, x) => t + x.amount, 0);
    return {
      s, status, old, funds, pub, price, rent, acq, bond, limit, loan, lines, costs, need, selfNeed,
      shortage: Math.max(0, -gap),
      surplus: Math.max(0, gap),
      taxTotal: group('tax'),
      feeTotal: group('fee'),
      regTotal: group('reg'),
      wishOver: s.loanMode === 'manual' ? Math.max(0, s.loanWish - limit.final) : 0
    };
  }

  /** 금리 변동(%p)이 언제부터 적용되는지: 변동형 즉시, 혼합·주기형 6년차, 고정형 미적용 */
  function rateSchedule(s, shift) {
    if (s.rateType === 'fix' || !shift) return () => s.rate;
    const from = s.rateType === 'var' ? 0 : 60;
    return (m) => (m >= from ? Math.max(0, s.rate + shift) : s.rate);
  }

  /* ==========================================================
   * 10. 1~10년 시뮬레이션
   * ==========================================================
   * 총자산 변화 = (매도·반환 후 순자산) − (처음 가진 자금)
   * 여유자금 계좌: 남은 돈은 운용수익률로 불어나고, 매년 주거 지출이 빠져나갑니다.
   * 계좌가 음수이면 그만큼의 기회비용(같은 수익률)을 부담한 것으로 봅니다.
   */
  const SIM_YEARS = 10;

  function simulate(prep, g, growthOverride, schedule) {
    const s = prep.s;
    const inv = g.invest / 100;
    const rows = [];
    let account = prep.funds - prep.selfNeed;
    const yearOf = (t) => (g.taxMode === '2026' ? 2026 : 2026 + t);

    if (s.type === 'buy') {
      const growth = ((isNum(growthOverride) ? growthOverride : g.growth) + s.growthAdj) / 100;
      const plan = schedule || mortgagePlan(prep, g);
      const buyBroker = prep.lines.find((x) => x.key === 'broker').amount;
      const expense = prep.taxTotal + buyBroker + prep.regTotal - prep.lines.find((x) => x.key === 'loanStamp').amount;
      for (let t = 1; t <= SIM_YEARS; t++) {
        const sale = won(s.price * Math.pow(1 + growth, t));
        const interest = plan.cumulativeInterest(t) - plan.cumulativeInterest(t - 1);
        const paid = plan.cumulative(t) - plan.cumulative(t - 1);
        // 공시가격은 그해 1월 1일 시세(전년도 말 가격)를 따라갑니다.
        const pubT = won(prep.pub * Math.pow(1 + growth, t - 1));
        const tax = holdingTax({
          pub: pubT, other: s.otherPub, count: prep.status.holdCount, live: s.live, zone: s.zone,
          age: s.age + t, holdYears: t - 1, liveYears: s.live ? t - 1 : 0, year: yearOf(t)
        });
        const outflow = paid + tax.total + s.maint;
        account = account * (1 + inv) - outflow;
        const sellBroker = brokerFee(sale, 'sale', s.brokerPct).total;
        const cgt = capitalGainsTax({
          sale, purchase: s.price, expense: expense + sellBroker, holdYears: t, liveYears: s.live ? t : 0,
          count: prep.status.holdCount, zone: s.zone, year: yearOf(t)
        });
        const balance = plan.balanceAt(t);
        const exit = sale - balance - sellBroker - cgt.tax;
        rows.push(makeRow({
          year: t, interest, principal: paid - interest, tax: tax.total, housing: s.maint, depositAdd: 0,
          outflow, value: sale, balance, exitCost: sellBroker, cgt: cgt.tax, exit, account, funds: prep.funds
        }));
      }
      return { rows, plan };
    }

    // 전세 유지: 2년마다 시세만큼 보증금을 올려 갱신, 전세대출은 만기일시(이자만)
    const growth = g.jeonseGrowth / 100;
    const rate = Math.max(0, s.rate + g.rateShift) / 100;
    const interest = won(prep.loan * rate);
    let deposit = prep.price;
    let rent = prep.rent;
    for (let t = 1; t <= SIM_YEARS; t++) {
      let depositAdd = 0;
      if (t > 1 && (t - 1) % 2 === 0) {
        const next = won(prep.price * Math.pow(1 + growth, t - 1));
        depositAdd = next - deposit;
        deposit = next;
        rent = won(prep.rent * Math.pow(1 + growth, t - 1));
      }
      const housing = rent * 12 + s.maint;
      const outflow = interest + housing + depositAdd;
      account = account * (1 + inv) - outflow;
      const exit = deposit - prep.loan;
      rows.push(makeRow({
        year: t, interest, principal: 0, tax: 0, housing, depositAdd, outflow, value: deposit,
        balance: prep.loan, exitCost: 0, cgt: 0, exit, account, funds: prep.funds
      }));
    }
    return { rows, plan: null };
  }

  function makeRow(o) {
    const netWorth = won(o.exit + o.account);
    return { ...o, account: won(o.account), netWorth, pnl: netWorth - won(o.funds) };
  }

  function mortgagePlan(prep, g) {
    const s = prep.s;
    return amortize({
      principal: prep.loan, rate: s.rate, years: prep.limit.years, method: s.method, growth: s.stepGrowth,
      rateAt: rateSchedule(s, g.rateShift)
    });
  }

  /** 같은 자금으로 같은 집에 전세로 살 때(전세가율 기준)의 비교 시나리오 */
  function sameHomeJeonse(prep, g) {
    const s = prep.s;
    const remain = prep.status.temp ? 0 : prep.status.remain;
    return normalizeScenario({
      ...s, type: 'jeonse', name: '같은 집 전세', price: won((s.price * g.jeonseRatio) / 100),
      cash: Math.max(0, prep.funds), homes: remain, sellOld: false, tempTwo: false,
      loanMode: 'need', rate: g.jeonseRate, etc: 0, maint: 0, rent: 0, ovLtv: null, ovDsr: null
    });
  }

  /* ==========================================================
   * 11. 손익분기점
   * ========================================================== */
  /** 매수 손익이 전세 손익을 처음 넘는 시점. 연 단위 사이는 직선 보간합니다. */
  function breakEven(buy, ref) {
    const n = Math.min(buy.length, ref.length);
    const diff = [];
    for (let i = 0; i < n; i++) diff.push(buy[i] - ref[i]);
    const idx = diff.findIndex((d) => d >= 0);
    if (idx < 0) return { found: false, years: null, firstYear: null, reversed: false, diff };
    const years = idx === 0 ? 1 : idx + -diff[idx - 1] / (diff[idx] - diff[idx - 1]);
    return {
      found: true,
      immediate: idx === 0,
      years: Math.round(years * 10) / 10,
      firstYear: idx + 1,
      reversed: diff.slice(idx).some((d) => d < 0),
      diff
    };
  }

  /** hold년 보유 때 매수가 전세와 같아지는 연 매매가 상승률(%) */
  function requiredGrowth(prep, g, refPnl, hold) {
    const plan = mortgagePlan(prep, g);
    const diff = (x) => simulate(prep, g, x, plan).rows[hold - 1].pnl - refPnl[hold - 1];
    let lo = -10;
    let hi = 20;
    if (diff(lo) >= 0) return { value: lo, bound: 'low' };
    if (diff(hi) < 0) return { value: hi, bound: 'high' };
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (diff(mid) >= 0) hi = mid;
      else lo = mid;
    }
    return { value: Math.round(hi * 100) / 100, bound: null };
  }

  /* ==========================================================
   * 12. 전체 평가
   * ========================================================== */
  function evaluateScenario(raw, g) {
    const s = normalizeScenario(raw);
    const prep = prepare(s, g);
    const buy = s.type === 'buy';
    const out = { s, valid: s.price > 0, buy, prep, warnings: prep.limit.notes.slice() };

    if (buy) {
      const plan = amortize({ principal: prep.loan, rate: s.rate, years: prep.limit.years, method: s.method, growth: s.stepGrowth });
      out.repay = {
        first: plan.first, max: plan.max, totalInterest: plan.totalInterest, totalPay: plan.totalPay,
        cum5: plan.cumulative(5), cum10: plan.cumulative(10)
      };
      if (plan.negative) out.warnings.push('체증률이 높아 초기 상환액이 이자보다 적습니다. 원금이 한동안 늘어나는 조건이니 체증률을 낮춰 보세요.');
      const base = {
        pub: prep.pub, other: s.otherPub, count: prep.status.holdCount, live: s.live, zone: s.zone,
        age: s.age, holdYears: 0, liveYears: 0
      };
      out.holding = {
        y2026: holdingTax({ ...base, year: 2026 }),
        y2027: holdingTax({ ...base, year: 2027 }),
        y2028: holdingTax({ ...base, year: 2028 })
      };
      if (s.firstTime && s.homes > 0) out.warnings.push('생애최초는 주택을 가진 적이 없어야 하므로 반영하지 않았습니다.');
      if (prep.status.firstTime && s.price > RULES.acq.firstMaxPrice) out.warnings.push('취득가 12억 원 초과라 생애최초 취득세 감면이 없습니다.');
      if (s.tempTwo && s.homes !== 1) out.warnings.push('일시적 2주택은 현재 1주택일 때만 반영합니다.');
      if (prep.status.holdCount > 1 && s.otherPub === 0) out.warnings.push('다른 주택의 공시가격 합계를 넣어야 종부세가 제대로 계산됩니다.');
    } else {
      const m = won((prep.loan * s.rate) / 1200);
      out.repay = { first: m, max: m, totalInterest: null, totalPay: null, cum5: m * 60, cum10: m * 120 };
      out.holding = null;
    }
    if (prep.wishOver > 0) out.warnings.push('희망 대출액이 추정 한도보다 ' + formatKRW(prep.wishOver) + ' 많아 한도까지만 반영했습니다.');
    if (out.valid && prep.shortage > 0) out.warnings.push('자금이 ' + formatKRW(prep.shortage) + ' 부족합니다. 손익은 부족분을 따로 마련했다고 보고 계산한 값입니다.');
    if (prep.old.net < 0) out.warnings.push('기존 주택 처분가보다 갚을 돈이 많습니다.');

    // 실제 대출액 기준 심사 비율
    out.usedLtv = prep.price > 0 ? (prep.loan / prep.price) * 100 : 0;
    out.usedDsr = buy && s.income > 0 ? ((prep.loan * prep.limit.dsrUnit + s.debt) / s.income) * 100 : null;

    out.sim = simulate(prep, g);
    out.pnl = out.sim.rows.map((r) => r.pnl);
    return out;
  }

  function evaluate(rawState) {
    const state = normalizeState(rawState);
    const g = state.globals;
    const results = state.scenarios.map((s) => evaluateScenario(s, g));
    const lease = results.find((r) => r.s.on && r.valid && !r.buy) || null;
    results.forEach((r) => {
      if (!r.buy || !r.valid) return;
      const ref = simulate(prepare(sameHomeJeonse(r.prep, g), g), g).rows.map((x) => x.pnl);
      r.bepSame = breakEven(r.pnl, ref);
      r.sameJeonsePnl = ref;
      r.needGrowth = requiredGrowth(r.prep, g, ref, g.hold);
      r.bepLease = lease ? breakEven(r.pnl, lease.pnl) : null;
    });
    return { state, results, lease: lease ? results.indexOf(lease) : -1 };
  }

  /** 비교표 강조용: 최소·최대 위치(값이 모두 같거나 하나뿐이면 강조하지 않음) */
  function extremes(values) {
    const valid = values.filter(isNum);
    if (valid.length < 2) return { min: [], max: [] };
    const lo = Math.min(...valid);
    const hi = Math.max(...valid);
    if (lo === hi) return { min: [], max: [] };
    const at = (x) => values.reduce((a, v, i) => (v === x ? a.concat(i) : a), []);
    return { min: at(lo), max: at(hi) };
  }

  /* ==========================================================
   * 13. 공유 링크
   * ==========================================================
   * 형식: 1.<본문>.<검사값>
   *  본문 = 기본값과 다른 항목만 짧은 키로 담은 JSON → UTF-8 → base64url
   *  검사값이 맞지 않으면 깨진 링크로 보고 기본 프리셋을 돌려줍니다.
   */
  const CODEC_VERSION = 1;

  function bytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64ToBytes(text) {
    if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('bad base64url');
    const b = text.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  }

  function checksum(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  function pack(fields, obj) {
    const o = {};
    fields.forEach(([key, short, type, def, a]) => {
      const v = obj[key];
      if (v === def) return;
      if (type === 'bool') o[short] = v ? 1 : 0;
      else if (type === 'enum') o[short] = a.indexOf(v);
      else if (type.startsWith('money') && v !== null) o[short] = v / MAN;
      else o[short] = v;
    });
    return o;
  }

  function unpack(fields, raw) {
    const o = {};
    const src = raw && typeof raw === 'object' ? raw : {};
    fields.forEach((f) => {
      const [key, short, type, def, a] = f;
      if (!Object.prototype.hasOwnProperty.call(src, short)) {
        o[key] = def;
        return;
      }
      let v = src[short];
      if (type === 'enum') v = Number.isInteger(v) ? a[v] : undefined;
      else if (type.startsWith('money') && isNum(v)) v = v * MAN;
      o[key] = sanitizeField(f, v);
    });
    return o;
  }

  function encodeState(rawState) {
    const st = normalizeState(rawState);
    const body = { s: st.scenarios.map((x) => pack(SCENARIO_FIELDS, x)) };
    const g = pack(GLOBAL_FIELDS, st.globals);
    if (Object.keys(g).length) body.g = g;
    const text = bytesToB64(new TextEncoder().encode(JSON.stringify(body)));
    return CODEC_VERSION + '.' + text + '.' + checksum(text);
  }

  function decodeState(code) {
    const fail = (reason) => ({ ok: false, reason, state: normalizeState(presets()) });
    try {
      if (typeof code !== 'string' || !code) return fail('empty');
      const parts = code.trim().split('.');
      if (parts.length !== 3 || !/^\d+$/.test(parts[0])) return fail('format');
      if (checksum(parts[1]) !== parts[2]) return fail('checksum');
      const json = new TextDecoder('utf-8', { fatal: true }).decode(b64ToBytes(parts[1]));
      const body = JSON.parse(json);
      if (!body || !Array.isArray(body.s) || !body.s.length) return fail('body');
      const base = presets().scenarios;
      const scenarios = base.map((d, i) => (body.s[i] && typeof body.s[i] === 'object' ? unpack(SCENARIO_FIELDS, body.s[i]) : d));
      return { ok: true, reason: null, state: normalizeState({ scenarios, globals: unpack(GLOBAL_FIELDS, body.g) }) };
    } catch (e) {
      return fail('decode');
    }
  }

  /**
   * 다른 서비스에서 값을 미리 채워 여는 간단 링크.
   * ?n1=단지명&p1=85000(만원)&z1=cap|reg|loc&a1=84.9&t1=buy|jeonse  (1~3)
   * 해당 값이 하나도 없으면 null.
   */
  function parsePrefill(query) {
    const q = new URLSearchParams(query);
    const st = presets();
    let used = false;
    st.scenarios.forEach((s, i) => {
      const get = (k) => q.get(k + (i + 1));
      const price = parseMoney(get('p') || '');
      if (!price) return;
      used = true;
      const name = get('n');
      if (name) s.name = s.region = name;
      s.price = price;
      if (get('z')) s.zone = get('z');
      if (get('a')) s.area = parseFloat(get('a'));
      if (get('t')) s.type = get('t');
      st.scenarios[i] = normalizeScenario(s);
    });
    return used ? normalizeState(st) : null;
  }

  /* ==========================================================
   * 14. CSV
   * ========================================================== */
  /** 콤마·따옴표·줄바꿈 이스케이프 + 엑셀 수식 주입 방지(글자 칸에만) */
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
    let t = String(v);
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }

  /** UTF-8 BOM + CRLF (엑셀에서 한글이 바로 보입니다) */
  function toCsv(rows) {
    return '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  return {
    RULES, EOK, MAN, SIM_YEARS, LIMITS, SCENARIO_FIELDS, GLOBAL_FIELDS,
    formatKRW, formatExact, parseMoney, toManText, progressive,
    normalizeScenario, normalizeGlobals, normalizeState, presets, defaultsOf,
    housingStatus, unitPayment, amortize, annualServicePerWon, mortgageLimit, jeonseLimit,
    standardAcqRate, acquisitionRate, acquisitionTax, brokerFee, leaseAmount, stampDuty, loanStamp, bondCost, legalFee,
    publicPrice, propertyTax, comprehensiveTax, holdingTax, capitalGainsTax,
    prepare, simulate, mortgagePlan, sameHomeJeonse, breakEven, requiredGrowth, evaluateScenario, evaluate, extremes,
    encodeState, decodeState, checksum, parsePrefill, csvCell, toCsv
  };
});

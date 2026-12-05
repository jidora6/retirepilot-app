// 보유 상품 보수 비교 - 화면과 분리한 순수 함수(주문 없음, 참고용).
// 근거: 한국투자증권 퇴직연금 ETF 공식 목록(kis-catalog.js, 기준일은 목록의 asOf)의 분류와 총보수(연 %).
//  - 목록은 분류 칸이 병합 셀이라 빈 칸은 바로 위 상품과 같은 분류다. 같은 분류 안에서 보수가 더 낮은 상품을 찾는다.
//  - 같은 분류에는 다른 지수가 섞여 있다(예: S&P500과 나스닥100, 금현물과 국제금). 그래서 운용사 이름(첫 단어)을 뺀 상품명이 같은 것만 '같은 지수'로 본다.
//    이름 표기가 다르면 같은 지수여도 놓칠 수 있다(빠뜨리는 쪽으로 보수적).
//  - 방식이 다르면(TR=분배금 재투자, 액티브, 환헤지(H), 레버리지, 인버스, 합성) 비교하지 않는다.
//  - 연 보수는 평가금액 x 총보수로 계산한 추정치다. 기타 비용, 매매 비용, 추적 오차, 교체할 때의 매매 차이는 포함하지 않는다.
// 과거 보수와 목록 기준일 이후 변경은 반영하지 않는다. 개인 맞춤 투자 조언이 아니다.
(function (root) {
  const VARIANTS = [
    ['TR', /TR(?![A-Z])/],
    ['액티브', /액티브/],
    ['환헤지', /\(H\)/],
    ['레버리지', /레버리지|2X/i],
    ['인버스', /인버스/],
    ['합성', /합성/],
  ];

  function variantTags(name) {
    const text = String(name || '');
    return VARIANTS.filter(([, re]) => re.test(text)).map(([tag]) => tag);
  }

  function sameVariant(a, b) {
    const x = variantTags(a);
    const y = variantTags(b);
    return x.length === y.length && x.every(tag => y.includes(tag));
  }

  // 운용사 이름(첫 단어)을 뺀 상품명. 'KODEX 200' -> '200', 'TIGER 미국S&P500' -> '미국s&p500'
  function indexKey(name) {
    const parts = String(name || '').trim().split(/\s+/);
    return (parts.length > 1 ? parts.slice(1) : parts).join('').toLocaleLowerCase('ko-KR');
  }

  function sameIndex(a, b) {
    return indexKey(a) === indexKey(b) && sameVariant(a, b);
  }

  // 목록 순서대로 분류를 이어 붙인다(빈 분류 = 바로 위와 같음). 반환: Map(code -> { item, group })
  function indexCatalog(items) {
    const map = new Map();
    let group = '';
    for (const item of items || []) {
      if (item.kind !== 'ETF') continue;
      if (item.category) group = item.category;
      if (item.code && group) map.set(String(item.code), { item, group });
    }
    return map;
  }

  const feeOf = item => (item && Number.isFinite(Number(item.fee)) && item.fee !== null && item.fee !== '' ? Number(item.fee) : null);

  // 보유 상품 하나를 목록과 비교한다. holding: { code, name, value }. 목록에 없으면 null.
  function compareHolding(holding, index, { maxAlternatives = 3 } = {}) {
    const found = index.get(String(holding.code || ''));
    if (!found) return null;
    const fee = feeOf(found.item);
    const value = Number(holding.value) || 0;
    const peers = [];
    for (const { item, group } of index.values()) {
      if (group !== found.group || item.code === found.item.code) continue;
      const peerFee = feeOf(item);
      if (peerFee === null) continue;
      peers.push({ code: item.code, name: item.name, manager: item.manager || '', fee: peerFee, same: sameIndex(item.name, found.item.name) });
    }
    const groupFees = [fee, ...peers.map(p => p.fee)].filter(v => v !== null);
    const cheaper = fee === null ? [] : peers.filter(p => p.same && p.fee < fee).sort((a, b) => a.fee - b.fee || a.name.localeCompare(b.name, 'ko'));
    const alternatives = cheaper.slice(0, maxAlternatives).map(p => ({ ...p, annualSaving: value * (fee - p.fee) / 100 }));
    const sameCount = peers.filter(p => p.same).length + 1;
    const rank = fee === null ? null : peers.filter(p => p.same && p.fee < fee).length + 1;
    return {
      code: found.item.code,
      name: holding.name || found.item.name,
      group: found.group,
      value,
      fee,
      annualCost: fee === null ? null : value * fee / 100,
      rank,
      sameCount,
      groupMin: groupFees.length ? Math.min(...groupFees) : null,
      alternatives,
      bestSaving: alternatives.length ? alternatives[0].annualSaving : 0,
    };
  }

  // 여러 보유 상품의 보수 표. 반환: { rows(절약 가능액 큰 순), unmatched(목록에 없는 상품), totals }
  function feeReport(holdings, items, options = {}) {
    const index = indexCatalog(items);
    const rows = [];
    const unmatched = [];
    for (const holding of holdings || []) {
      const row = compareHolding(holding, index, options);
      if (row) rows.push(row);
      else unmatched.push({ name: holding.name, value: Number(holding.value) || 0, code: holding.code || null });
    }
    rows.sort((a, b) => b.bestSaving - a.bestSaving || b.value - a.value);
    const withFee = rows.filter(r => r.fee !== null);
    const covered = withFee.reduce((sum, r) => sum + r.value, 0);
    const annualCost = withFee.reduce((sum, r) => sum + r.annualCost, 0);
    return {
      rows,
      unmatched,
      totals: {
        covered,
        annualCost,
        weightedFee: covered ? annualCost / covered * 100 : null,
        potentialSaving: rows.reduce((sum, r) => sum + r.bestSaving, 0),
      },
    };
  }

  root.RetirePilotFees = { variantTags, sameVariant, indexKey, sameIndex, indexCatalog, compareHolding, feeReport };
})(typeof window !== 'undefined' ? window : globalThis);

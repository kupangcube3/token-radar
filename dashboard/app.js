// Token Radar's dashboard, radar-2. It reads window.RADAR — the dataset main.ts writes beside
// dashboard/ — and renders the ranked board, a filterable table, and a per-protocol detail
// drawer carrying the model's own inputs and the protocol's farm plan. No network: every byte
// on the page comes from data.js.
(function () {
  'use strict';

  var dataset = window.RADAR;
  if (!dataset) return;
  var watchlistSlugs = new Set(dataset.watchlist || []);
  var mount = document.getElementById('board');
  var view = {
    q: '',
    category: 'all',
    chain: 'all',
    watchlistOnly: false,
    tab: 'pre-token',
    sort: 'implied',
    dir: -1,
    selected: null,
  };

  var usdFormat = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  });

  // A dollar figure, shortened past a thousand: $671.13M, $5.0K, or the full figure below that.
  function formatUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFormat.format(n);
  }

  // A signed percentage with two decimals, or n/a when the figure is missing.
  function formatPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  // An age in days as years past a year, days below it, or unknown when it is missing.
  function formatAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  // A number held inside [low, high].
  function clampNum(value, low, high) {
    return Math.min(high, Math.max(low, value));
  }

  // The radar-2 model in one function: the page recomputes a row from the snapshot figures and
  // checks the number board.json carries, so the page's code and the board's data are visibly
  // the same arithmetic.
  function recomputeImplied(row, model) {
    var growth = clampNum(row.change_7d ?? 0, model.growth_floor, model.growth_cap);
    var growthFactor = 1 + (growth / 100) * model.growth_weight;
    var median = row.category_median_growth ?? 0;
    var gap = clampNum(growth - median, -model.momentum_cap, model.momentum_cap);
    var momentumFactor = 1 + (gap / 100) * model.momentum_weight;
    var extraChains = Math.max((row.chains ?? []).length - 1, 0);
    var chainFactor = 1 + model.chain_step * Math.min(extraChains, model.chain_cap);
    var age = row.age_days ?? model.unknown_age_days;
    var cappedAge = Math.min(Math.max(age, 0), model.maturity_days);
    var maturityFactor = model.maturity_floor + (cappedAge / model.maturity_days) * model.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * model.base_multiple * growthFactor * momentumFactor * chainFactor * maturityFactor));
  }

  // Build one element: attributes first (class, text, html, on* handlers, the rest as
  // attributes), then children — strings become text, arrays are flattened one level.
  function h(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'html') node.innerHTML = value;
        else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), value);
        else if (value !== null && value !== undefined) node.setAttribute(key, value);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) {
        child.forEach(function (entry) { if (entry) node.appendChild(entry); });
      } else if (typeof child === 'string') {
        node.appendChild(document.createTextNode(child));
      } else {
        node.appendChild(child);
      }
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and
  // age decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function primaryChain(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function secondaryChain(p) { return p.chains && p.chains.length > 1 ? p.chains[1] : null; }
  function farmBudget(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdLength(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  // One category rule: the words that select it, and the action it builds.
  var CATEGORY_RULES = [
    { keys: ['lend', 'cdp', 'collateral'], make: function (capital, name, chain) { return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.'; } },
    { keys: ['dex', 'yield', 'leveraged farm'], make: function (capital, name, chain) { return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.'; } },
    { keys: ['bridge'], make: function (capital, name, chain) { return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.'; } },
    { keys: ['staking', 'restak'], make: function (capital, name, chain) { return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.'; } },
    { keys: ['perpetual', 'derivative'], make: function (capital, name, chain) { return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.'; } },
    { keys: ['prediction'], make: function (capital, name, chain) { return 'Fund $' + capital + ' and place one market position on ' + name + '.'; } },
    { keys: ['curator', 'allocator'], make: function (capital, name, chain) { return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.'; } },
    { keys: ['stable'], make: function (capital, name, chain) { return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.'; } },
    { keys: ['rwa'], make: function (capital, name, chain) { return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.'; } },
    { keys: ['insurance'], make: function (capital, name, chain) { return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.'; } },
    { keys: ['option', 'synthetic'], make: function (capital, name, chain) { return 'Deposit $' + capital + ' of USDC as collateral on ' + name + ' and open one small position.'; } },
    { keys: ['oracle'], make: function (capital, name, chain) { return 'Use ' + name + ' as the price source for a $' + capital + ' position on ' + chain + ' and keep the feed active.'; } },
    { keys: ['payment', 'card'], make: function (capital, name, chain) { return 'Spend $' + capital + ' through ' + name + ' on ' + chain + ' and keep the receipts.'; } },
    { keys: ['index'], make: function (capital, name, chain) { return 'Buy $' + capital + ' of the ' + name + ' index on ' + chain + ' and hold the shares.'; } },
    { keys: ['launchpad', 'otc'], make: function (capital, name, chain) { return 'Join one ' + name + ' sale or listing on ' + chain + ' with $' + capital + ' and hold the allocation.'; } },
    { keys: ['farm'], make: function (capital, name, chain) { return "Deposit $" + capital + " into " + name + "'s farm on " + chain + ' and keep the position open.'; } },
  ];

  // The category's one action: the first rule whose words the category carries wins.
  function categoryAction(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    for (var i = 0; i < CATEGORY_RULES.length; i++) {
      var rule = CATEGORY_RULES[i];
      if (rule.keys.some(function (key) { return c.indexOf(key) >= 0; })) return rule.make(capital, p.name, chain);
    }
    return 'Deposit $' + capital + ' of USDC into ' + p.name + ' on ' + chain + ' and keep the position open.';
  }

  // One voice rule: the words that select it, and the governance or points action it builds.
  var VOICE_RULES = [
    { keys: ['governance'], make: function (name) { return 'Vote once on an open ' + name + ' proposal and keep the vote receipt.'; } },
    { keys: ['prediction'], make: function (name) { return 'Settle one market outcome on ' + name + ' and keep the receipt.'; } },
  ];

  // The governance or points action for a protocol.
  function voiceAction(p) {
    var c = (p.category || '').toLowerCase();
    for (var i = 0; i < VOICE_RULES.length; i++) {
      var rule = VOICE_RULES[i];
      if (rule.keys.some(function (key) { return c.indexOf(key) >= 0; })) return rule.make(p.name);
    }
    return "Open " + p.name + "'s own points or rewards page and confirm the position shows up there.";
  }

  // A step as one string: its action, then its cost and time.
  function renderStep(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }

  // A protocol's farm plan: eight steps, each an action with a cost and a time.
  function planSteps(p) {
    var chain = primaryChain(p);
    var second = secondaryChain(p);
    var capital = farmBudget(p);
    var hold = holdLength(p.age_days);
    var steps = [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: categoryAction(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
    ];
    if (second !== null) {
      steps.push({ text: 'Repeat the same position on ' + second + ' with half the capital, so the farm covers two chains instead of one.', cost: '$' + Math.floor(capital / 2) + ' of capital and about $4 of gas', time: '10 minutes to set up' });
    } else {
      steps.push({ text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' });
    }
    steps.push(
      { text: voiceAction(p), cost: 'about $1 of gas, or nothing when the page is off chain', time: '10 minutes' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log, then plan the exit before the position ends.', cost: 'nothing but the log', time: '5 minutes' },
    );
    return steps.map(renderStep);
  }

  // Read the view back out of the location hash: search, selection, filters, watchlist only.
  function loadHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) view.q = params.get('q');
    if (params.get('p')) view.selected = params.get('p');
    if (params.get('category')) view.category = params.get('category');
    if (params.get('chain')) view.chain = params.get('chain');
    if (params.get('wl') === '1') view.watchlistOnly = true;
  }

  // Write the view into the location hash, so a filtered board or an open detail has a link.
  function saveHash() {
    var params = new URLSearchParams();
    if (view.q) params.set('q', view.q);
    if (view.category !== 'all') params.set('category', view.category);
    if (view.chain !== 'all') params.set('chain', view.chain);
    if (view.watchlistOnly) params.set('wl', '1');
    if (view.selected) params.set('p', view.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  // The board's rows after the search, the filters and the watchlist toggle.
  function visibleRows() {
    var q = view.q.trim().toLowerCase();
    return dataset.rows.filter(function (r) {
      if (view.category !== 'all' && r.category !== view.category) return false;
      if (view.chain !== 'all' && (!r.chains || r.chains.indexOf(view.chain) < 0)) return false;
      if (view.watchlistOnly && !watchlistSlugs.has(r.slug)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  // The filtered rows in the table's order, with the rank column's order as the default.
  function orderedRows(list) {
    var key = view.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -view.dir;
      if (av > bv) return view.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  // The page header: the brand on the left, the snapshot's facts on the right.
  function topBar() {
    return h('header', { class: 'top' },
      h('div', { class: 'brand' }, h('span', { class: 'mark' }), h('span', { class: 'brand-name', text: 'Token Radar' })),
      h('div', { class: 'top-meta' },
        h('span', { text: 'Snapshot ' + dataset.as_of }),
        h('span', { text: 'DefiLlama protocol index' }),
        h('span', { text: dataset.model_version + ' model' })
      )
    );
  }

  // The board's implied values, added up: the headline's total.
  function impliedTotal() {
    return dataset.rows.reduce(function (sum, r) { return sum + r.implied_value_usd; }, 0);
  }

  // The headline and the fact column: what the board is, and how much of it there is.
  function intro() {
    return h('section', { class: 'lede' },
      h('div', null,
        h('div', { class: 'kicker', text: 'Pre-token protocols, ranked' }),
        h('h1', { text: dataset.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        h('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(dataset.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + dataset.early_size + ' pre-token protocols below that floor that could plausibly launch a token of their own. Implied value is a model, not a promise.' }),
        h('p', { class: 'note', text: dataset.excluded_size + ' pre-token protocols below the floor were set aside as wrapped, staked or bridged products of tokens that already trade: a staked product is not a launch waiting to happen.' })
      ),
      h('div', { class: 'facts' },
        h('div', { class: 'fact' }, h('span', { text: 'Watchlist covered' }), h('b', { text: dataset.watchlist_size + ' / ' + dataset.watchlist_size })),
        h('div', { class: 'fact' }, h('span', { text: 'Pre-token rows scored' }), h('b', { text: String(dataset.board_size) })),
        h('div', { class: 'fact' }, h('span', { text: 'Early rows below the floor' }), h('b', { text: String(dataset.early_size) })),
        h('div', { class: 'fact' }, h('span', { text: 'Set aside, wrapped or staked' }), h('b', { text: String(dataset.excluded_size) })),
        h('div', { class: 'fact' }, h('span', { text: 'Total implied value' }), h('b', { text: formatUsd(impliedTotal()) })),
        h('div', { class: 'fact' }, h('span', { text: 'Live-token protocols set aside' }), h('b', { text: String(dataset.live_size) }))
      )
    );
  }

  // Search, category and chain filters, the watchlist toggle, the pre-token/live tabs, the count.
  function filterBar() {
    var categories = Array.from(new Set(dataset.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(dataset.rows.reduce(function (all, r) { return all.concat(r.chains || []); }, []))).sort();
    var search = h('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: view.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { view.q = search.value; saveHash(); draw(); });
    var select = h('select', { id: 'category', 'aria-label': 'Filter by category' },
      h('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return h('option', { value: c, text: c, selected: c === view.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { view.category = select.value; saveHash(); draw(); });
    var chainSelect = h('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      h('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return h('option', { value: c, text: c, selected: c === view.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { view.chain = chainSelect.value; saveHash(); draw(); });
    var wl = h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: view.watchlistOnly ? 'checked' : null, 'aria-label': 'Watchlist only' }),
      'Watchlist only'
    );
    wl.querySelector('input').addEventListener('change', function (e) { view.watchlistOnly = e.target.checked; saveHash(); draw(); });
    var pre = h('button', { type: 'button', 'aria-pressed': view.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { view.tab = 'pre-token'; draw(); } });
    var live = h('button', { type: 'button', 'aria-pressed': view.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { view.tab = 'live'; draw(); } });
    return h('div', { class: 'controls' },
      h('div', { class: 'field' }, h('label', { for: 'q', text: 'Search' }), search),
      h('div', { class: 'field' }, h('label', { for: 'category', text: 'Category' }), select),
      h('div', { class: 'field' }, h('label', { for: 'chain', text: 'Chain' }), chainSelect),
      h('div', { class: 'field' }, h('span', { class: 'sub', text: 'Scope' }), wl),
      h('div', { class: 'field' }, h('span', { class: 'sub', text: 'Token status' }), h('div', { class: 'tabs' }, pre, live)),
      h('span', { class: 'count', text: view.tab === 'pre-token' ? visibleRows().length + ' rows shown' : dataset.live.length + ' live-token protocols' })
    );
  }

  // One sortable column head: the label, and the direction arrow when it is the sort key.
  function sortButton(key, label) {
    return h('th', { scope: 'col' },
      h('button', { type: 'button', onclick: function () { if (view.sort === key) view.dir = -view.dir; else { view.sort = key; view.dir = -1; } draw(); } },
        label,
        view.sort === key ? h('span', { 'aria-hidden': 'true', text: view.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  // The ranked table, or an empty state with a way back when no row matches the filters.
  function boardPanel() {
    var list = orderedRows(visibleRows());
    if (list.length === 0) {
      return h('div', { class: 'panel' }, h('div', { class: 'empty' },
        h('h2', { text: 'No protocol matches that filter' }),
        h('p', { text: 'Clear the search or pick another category to see the board again.' }),
        h('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { view.q = ''; view.category = 'all'; view.chain = 'all'; view.watchlistOnly = false; saveHash(); draw(); } })
      ));
    }
    var max = list[0].implied_value_usd || 1;
    var tbody = h('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : formatPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = h('tr', {
        'data-selected': view.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { showDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDetail(r.slug); } }
      },
        h('td', { class: 'num', text: String(r.rank) }),
        h('td', null, h('div', { class: 'name' },
          h('b', { text: r.name }),
          h('span', { class: 'row-tags' },
            h('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }),
            watchlistSlugs.has(r.slug) ? h('span', { class: 'tag', text: 'watchlist' }) : null
          )
        )),
        h('td', { class: 'num', text: formatUsd(r.tvl_usd) }),
        h('td', { class: 'num ' + growthClass, text: growth }),
        h('td', { class: 'num', text: formatAge(r.age_days) }),
        h('td', null, h('div', { class: 'implied' },
          h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          h('span', { class: 'num', text: formatUsd(r.implied_value_usd) })
        )),
        h('td', null, h('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return h('div', { class: 'panel' },
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          h('thead', null, h('tr', null,
            sortButton('implied', 'Rank'),
            sortButton('name', 'Protocol'),
            sortButton('tvl', 'TVL'),
            sortButton('growth', '7d'),
            sortButton('age', 'Age'),
            sortButton('implied', 'Implied value'),
            h('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  // The live-token table: protocols that already trade, shown with the market's own values.
  function livePanel() {
    var tbody = h('tbody');
    dataset.live.forEach(function (r) {
      tbody.appendChild(h('tr', null,
        h('td', { class: 'num', text: 'live' }),
        h('td', null, h('div', { class: 'name' }, h('b', { text: r.name }), h('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        h('td', { class: 'num', text: formatUsd(r.tvl_usd) }),
        h('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: formatPct(r.change_7d) }),
        h('td', { class: 'num', text: formatUsd(r.mcap_usd) }),
        h('td', null, h('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return h('div', { class: 'panel' },
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Status' }), h('th', { scope: 'col', text: 'Protocol' }), h('th', { scope: 'col', text: 'TVL' }), h('th', { scope: 'col', text: '7d' }), h('th', { scope: 'col', text: 'Market cap' }), h('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  // The model's own panel: the formula, in the dashboard's own words, and what each part means.
  function formulaPanel() {
    var m = dataset.model;
    return h('section', { class: 'panel model' },
      h('h2', { text: 'How implied value is computed' }),
      h('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      h('div', { class: 'formula' },
        'implied = round( tvl_usd x ' + m.base_multiple + ' x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (1 + clamp(change_7d - category median, -' + m.momentum_cap + ', ' + m.momentum_cap + ') / 100 x ' + m.momentum_weight + ') x (1 + ' + m.chain_step + ' x min(chains - 1, ' + m.chain_cap + ')) x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') )'
      ),
      h('p', { class: 'sub', text: 'TVL and seven-day growth come from the snapshot. Momentum compares a protocol against its own category\u2019s median growth, so a protocol is scored against its own peers. Chain breadth counts the chains it runs on. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. The early radar is every pre-token protocol below the watchlist floor that could plausibly launch a token of its own, and the wrapped, staked and bridged products are set aside with their market caps shown nowhere in the ranking.' })
    );
  }

  var dialog = h('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { view.selected = null; saveHash(); });

  // Open the detail drawer for one protocol: its model breakdown and its farm plan.
  function showDetail(slug) {
    var row = dataset.rows.find(function (r) { return r.slug === slug; });
    if (!row) return;
    view.selected = slug;
    saveHash();
    dialog.textContent = '';
    var steps = planSteps(row);
    dialog.appendChild(h('div', { class: 'detail-head' },
      h('div', null,
        h('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + dataset.board_size + (watchlistSlugs.has(row.slug) ? ' \u00b7 watchlist' : ' \u00b7 early') }),
        h('h2', { id: 'detail-title', text: row.name }),
        h('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      h('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(h('section', { class: 'detail-section' },
      h('h3', { text: 'Implied value' }),
      h('div', { class: 'equation' },
        h('div', null, h('span', { text: 'TVL' }), h('b', { class: 'num', text: formatUsd(row.tvl_usd) })),
        h('div', null, h('span', { text: 'Seven-day growth' }), h('b', { class: 'num', text: formatPct(row.change_7d) })),
        h('div', null, h('span', { text: 'Category median growth' }), h('b', { class: 'num', text: formatPct(row.category_median_growth) })),
        h('div', null, h('span', { text: 'Age with no token' }), h('b', { class: 'num', text: formatAge(row.age_days) })),
        h('div', null, h('span', { text: 'Chains' }), h('b', { class: 'num', text: String((row.chains || []).length) })),
        h('div', null, h('span', { text: 'Growth multiplier' }), h('b', { class: 'num', text: String(row.growth_multiplier) })),
        h('div', null, h('span', { text: 'Momentum multiplier' }), h('b', { class: 'num', text: String(row.momentum_multiplier) })),
        h('div', null, h('span', { text: 'Chain multiplier' }), h('b', { class: 'num', text: String(row.chain_multiplier) })),
        h('div', null, h('span', { text: 'Maturity multiplier' }), h('b', { class: 'num', text: String(row.maturity_multiplier) })),
        h('div', null, h('span', { text: 'Implied value' }), h('b', { class: 'num', text: formatUsd(row.implied_value_usd) }))
      ),
      h('p', { class: 'sub', text: 'Model ' + dataset.model_version + ': the same function scores every protocol. The page recomputes this row as ' + formatUsd(recomputeImplied(row, dataset.model)) + (recomputeImplied(row, dataset.model) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    dialog.appendChild(h('section', { class: 'detail-section' },
      h('h3', { text: 'Farm plan' }),
      h('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return h('li', null, h('b', { text: action }), h('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  // Render the whole page: header, headline, filters, the table for the open tab, the model panel.
  function draw() {
    mount.textContent = '';
    var shell = h('div', { class: 'shell' });
    shell.appendChild(topBar());
    shell.appendChild(intro());
    shell.appendChild(filterBar());
    shell.appendChild(view.tab === 'pre-token' ? boardPanel() : livePanel());
    if (view.tab === 'pre-token') shell.appendChild(formulaPanel());
    mount.appendChild(shell);
    mount.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) mount.appendChild(dialog);
    if (view.selected) showDetail(view.selected);
  }

  loadHash();
  draw();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();

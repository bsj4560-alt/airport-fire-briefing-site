'use strict';

const PAGE = 30;
const DAY = 86400000;
const $ = (id) => document.getElementById(id);

const DEFAULT_CATEGORIES = [
  { id: 'ems', name: '응급의료' }, { id: 'paramedic', name: '응급구조사' },
  { id: 'airport-fire', name: '공항소방' }, { id: 'impact-factors', name: '공항소방 영향 요인' },
  { id: 'regularization', name: '정규직화 직렬' }, { id: 'airport-safety', name: '공항 안전직' },
];

/* ---------- 이 기기에 저장 (북마크·읽음·테마) ---------- */
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem('briefing.' + key)) || fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('briefing.' + key, JSON.stringify(value)); return true; }
    catch { toast('이 브라우저에 저장하지 못했습니다. 비공개 모드인지 확인해 주세요.'); return false; }
  },
};

// 북마크는 기사 전체를 저장한다. 60일이 지나 목록에서 사라져도 남는다.
let bookmarks = store.get('bookmarks', {});
let read = store.get('read', {});
for (const id in read) if (Date.now() - read[id] > 90 * DAY) delete read[id];

let articles = [];
let meta = {};
let categories = DEFAULT_CATEGORIES;
let loadedAt = 0;
let shown = PAGE;
const state = { tab: 'all', query: '', lang: 'all', days: 0, tag: '', unread: false };

/* ---------- 도우미 ---------- */
// 기사 내용은 외부에서 온 글이므로 innerHTML을 쓰지 않고 항상 텍스트로만 넣는다.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.includes('-')) node.setAttribute(key, value); else node[key] = value;
  }
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== ''));
  return node;
}

function link(url, text, props = {}) {
  if (!/^https?:\/\//i.test(url || '')) return el('span', {}, text);
  return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', ...props }, text);
}

function ago(value) {
  const minutes = Math.floor((Date.now() - Date.parse(value)) / 60000);
  if (Number.isNaN(minutes)) return '';
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}시간 전`;
  if (minutes < 10080) return `${Math.floor(minutes / 1440)}일 전`;
  return kst(value, { month: 'long', day: 'numeric' });
}

function kst(value, options) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', ...options }).format(date);
}

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

/* ---------- 필터 ---------- */
function matches(article, skipTag = false) {
  if (state.lang !== 'all' && article.lang !== state.lang) return false;
  if (state.days && Date.now() - Date.parse(article.published_at) > state.days * DAY) return false;
  if (state.unread && read[article.id]) return false;
  if (!skipTag && state.tag && !(article.impact_tags || []).includes(state.tag)) return false;
  if (state.query) {
    const text = [article.title_ko, article.title_orig, article.summary_ko, article.summary_orig, article.source].join(' ').toLowerCase();
    if (!state.query.split(/\s+/).every((word) => text.includes(word))) return false;
  }
  return true;
}

function inTab(tab) {
  if (tab === 'bookmarks') {
    return Object.values(bookmarks).sort((a, b) => (b.bookmarked_at || 0) - (a.bookmarked_at || 0));
  }
  return tab === 'all' ? articles : articles.filter((a) => (a.categories || []).includes(tab));
}

/* ---------- 그리기 ---------- */
function renderTabs() {
  const tabs = [{ id: 'all', name: '전체' }, ...categories, { id: 'bookmarks', name: '북마크' }];
  const scroll = $('tabs').scrollLeft;
  $('tabs').replaceChildren(...tabs.map((tab) => el('button', {
    type: 'button', className: 'tab', 'aria-pressed': String(state.tab === tab.id),
    onclick: () => {
      state.tab = tab.id;
      update();
      const active = $('tabs').querySelector('[aria-pressed="true"]');
      active.focus({ preventScroll: true });
      active.scrollIntoView({ inline: 'center', block: 'nearest' });
    },
  }, tab.name, el('span', { className: 'n' }, String(inTab(tab.id).filter((a) => matches(a)).length)))));
  $('tabs').scrollLeft = scroll;
}

function renderTags() {
  const names = Object.keys(meta.impact_tag_counts || {});
  const pool = inTab(state.tab).filter((a) => matches(a, true));
  const scroll = $('tags').scrollLeft;
  $('tags').replaceChildren(...names.map((name) => el('button', {
    type: 'button', className: 'chip', 'aria-pressed': String(state.tag === name),
    onclick: () => {
      state.tag = state.tag === name ? '' : name;
      const index = names.indexOf(name);
      update();
      $('tags').children[index].focus({ preventScroll: true });
    },
  }, `${name} ${pool.filter((a) => (a.impact_tags || []).includes(name)).length}`)));
  $('tags').scrollLeft = scroll;
}

function card(article) {
  const foreign = article.lang === 'en';
  const names = (article.categories || []).map((id) => (categories.find((c) => c.id === id) || {}).name).filter(Boolean);
  const node = el('article', { className: 'card' + (read[article.id] ? ' read' : '') });
  const markRead = () => {
    read[article.id] = Date.now();
    store.set('read', read);
    node.classList.add('read');
  };
  const star = el('button', { type: 'button', className: 'star', onclick: () => toggleBookmark(article, star) });
  paintStar(star, article.id);

  node.append(
    el('div', { className: 'cats' },
      ...names.map((name) => el('span', {}, name)),
      foreign ? el('span', { className: 'foreign' }, article.translated ? '해외·번역' : '해외·원문') : null),
    el('h2', {}, link(article.url, article.title_ko || article.title_orig, {
      onclick: markRead,
      onauxclick: (event) => { if (event.button === 1) markRead(); },
    })),
    article.summary_ko ? el('p', { className: 'summary' }, article.summary_ko) : '',
    el('p', { className: 'by' }, `${article.source} · `,
      el('time', { dateTime: article.published_at, title: kst(article.published_at, { dateStyle: 'long', timeStyle: 'short' }) }, ago(article.published_at)),
      read[article.id] ? ' · 읽음' : ''),
  );
  if ((article.impact_tags || []).length) {
    node.append(el('ul', { className: 'card-tags' }, ...article.impact_tags.map((t) => el('li', {}, t))));
  }
  if (foreign && article.translated) {
    node.append(el('details', { className: 'orig' }, el('summary', {}, '원문 보기'),
      el('p', { lang: 'en' }, article.title_orig),
      article.summary_orig ? el('p', { lang: 'en', className: 'summary' }, article.summary_orig) : ''));
  }
  node.append(star);
  return node;
}

function paintStar(button, id) {
  const on = Boolean(bookmarks[id]);
  button.textContent = on ? '★' : '☆';
  button.setAttribute('aria-pressed', String(on));
  button.setAttribute('aria-label', on ? '북마크 해제' : '북마크');
}

function toggleBookmark(article, button) {
  const before = bookmarks[article.id];
  if (before) delete bookmarks[article.id];
  else bookmarks[article.id] = { ...article, bookmarked_at: Date.now() };
  if (!store.set('bookmarks', bookmarks)) {
    if (before) bookmarks[article.id] = before; else delete bookmarks[article.id];
  }
  paintStar(button, article.id);
  renderTabs(); // 북마크 탭에서 해제해도 카드는 남겨 두어 바로 되돌릴 수 있다
}

function renderList() {
  const found = inTab(state.tab).filter((a) => matches(a));
  $('result').textContent = found.length ? `${found.length.toLocaleString()}건` : '';
  $('more').hidden = found.length <= shown;
  $('more').textContent = `더 보기 (${Math.max(0, found.length - shown)}건 남음)`;
  if (found.length) {
    $('list').replaceChildren(...found.slice(0, shown).map(card));
    return;
  }
  const filtered = state.query || state.tag || state.unread || state.days || state.lang !== 'all';
  const message = filtered ? '조건에 맞는 기사가 없습니다.'
    : state.tab === 'bookmarks' ? '북마크한 기사가 없습니다. 카드의 ☆를 누르면 여기에 모입니다.'
      : '아직 게시된 기사가 없습니다. 다음 게시 후 다시 열어 주세요.';
  $('list').replaceChildren(el('div', { className: 'empty' }, el('p', {}, message),
    filtered ? el('button', { type: 'button', className: 'btn', onclick: resetFilters }, '필터 모두 지우기') : ''));
}

function update() {
  shown = PAGE;
  renderTabs();
  renderTags();
  renderList();
}

function resetFilters() {
  Object.assign(state, { query: '', lang: 'all', days: 0, tag: '', unread: false });
  $('search').value = '';
  $('lang').value = 'all';
  $('period').value = '0';
  $('unread').setAttribute('aria-pressed', 'false');
  update();
}

function renderHeader() {
  $('updated').textContent = meta.updated_at_kst ? `${meta.updated_at_kst} 자료 수집 (KST)` : '아직 자료 수집 기록이 없습니다';
  const fresh = articles.filter((a) => Date.now() - Date.parse(a.published_at) <= DAY).length;
  $('new-count').textContent = `최근 24시간 신규 ${fresh}건`;
  $('new-count').hidden = false;

  const health = meta.feed_health || {};
  const failed = (health.feeds || []).filter((f) => !f.ok);
  $('health').querySelector('summary').textContent = `수집 소스 ${health.ok || 0}/${health.total || 0} 정상`;
  $('health-body').replaceChildren(failed.length
    ? el('ul', {}, ...failed.map((f) => el('li', {}, `${f.name}: ${f.error || '실패'}`)))
    : el('p', {}, health.total ? '실패한 소스가 없습니다.' : '아직 수집 기록이 없습니다.'));
}

function briefingCard(briefing, open) {
  const list = (value) => (Array.isArray(value) ? value : []);
  const body = el('div', { className: 'brief-body' }, briefing.summary ? el('p', {}, briefing.summary) : '');
  for (const section of list(briefing.sections)) {
    body.append(el('h3', {}, section.heading || ''));
    if (section.body) body.append(el('p', {}, section.body));
    body.append(el('ul', {}, ...list(section.points).map((point) => el('li', {}, point.text || '',
      point.impact ? el('span', { className: 'impact' }, `국내 영향: ${point.impact}`) : '',
      list(point.sources).length ? el('span', { className: 'sources' },
        ...point.sources.map((s) => link(s.url, s.title || '출처'))) : ''))));
  }
  return el('details', { className: 'brief', open },
    el('summary', {},
      el('span', { className: 'brief-kicker' }, '핵심 브리핑 & 국내 영향 분석'),
      el('span', { className: 'brief-title' }, briefing.title || '브리핑'),
      el('span', { className: 'brief-date' }, kst(briefing.created_at, { dateStyle: 'long', timeStyle: 'short' }))),
    body);
}

function renderBriefings(briefings) {
  const box = $('briefings');
  box.hidden = !briefings.length;
  if (!briefings.length) return;
  const [latest, ...older] = briefings;
  box.replaceChildren(briefingCard(latest, false));
  if (older.length) {
    box.append(el('details', { className: 'older' }, el('summary', {}, `지난 브리핑 ${older.length}건`),
      ...older.slice(0, 20).map((b) => briefingCard(b, false))));
  }
}

/* ---------- 불러오기 ---------- */
async function getJson(path) {
  const response = await fetch(`${path}?t=${Date.now()}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  return response.json();
}

async function load(manual = false) {
  $('refresh').disabled = true;
  try {
    const [list, info, briefings] = await Promise.all([
      getJson('./data/articles.json'),
      getJson('./data/meta.json').catch(() => ({})),
      getJson('./data/briefings.json').catch(() => []),
    ]);
    const changed = info.updated_at !== meta.updated_at;
    articles = Array.isArray(list) ? list : [];
    meta = info;
    categories = (info.categories || []).length ? info.categories : DEFAULT_CATEGORIES;
    loadedAt = Date.now();
    renderHeader();
    renderBriefings(Array.isArray(briefings) ? briefings : []);
    update();
    if (manual) toast(changed ? '새 기사로 갱신했습니다.' : '공개된 자료가 이전과 같습니다.');
  } catch (error) {
    console.error(error);
    if (articles.length) toast('새로 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
    else {
      $('updated').textContent = '기사를 불러오지 못했습니다';
      $('list').replaceChildren(el('div', { className: 'empty' },
        el('p', {}, '기사를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'),
        el('button', { type: 'button', className: 'btn', onclick: () => load() }, '다시 시도')));
    }
  } finally {
    $('refresh').disabled = false;
  }
}

/* ---------- 북마크 백업 ---------- */
function exportBookmarks() {
  const items = Object.values(bookmarks);
  if (!items.length) { toast('내보낼 북마크가 없습니다.'); return; }
  const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, bookmarks: items }, null, 2)], { type: 'application/json' }));
  const a = el('a', { href: url, download: `briefing-bookmarks-${new Date().toLocaleDateString('sv-SE')}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast(`북마크 ${items.length}건을 내보냈습니다.`);
}

async function importBookmarks(file) {
  try {
    const data = JSON.parse(await file.text());
    const items = (Array.isArray(data) ? data : data.bookmarks)
      .filter((a) => a && typeof a.id === 'string' && typeof a.title_ko === 'string' && /^https?:\/\//i.test(a.url || ''));
    if (!items.length) throw new Error('empty');
    const merged = { ...bookmarks };
    let added = 0;
    for (const item of items) if (!merged[item.id]) { merged[item.id] = item; added += 1; }
    if (!store.set('bookmarks', merged)) return;
    bookmarks = merged;
    update();
    toast(`북마크 ${added}건을 가져왔습니다. 이미 있던 ${items.length - added}건은 그대로 두었습니다.`);
  } catch {
    toast('북마크 파일이 아닙니다. 이 사이트에서 내보낸 JSON 파일을 골라 주세요.');
  }
}

/* ---------- 이벤트 ---------- */
let searchTimer;
$('search').addEventListener('input', (event) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.query = event.target.value.trim().toLowerCase(); update(); }, 150);
});
$('lang').addEventListener('change', (event) => { state.lang = event.target.value; update(); });
$('period').addEventListener('change', (event) => { state.days = Number(event.target.value); update(); });
$('unread').addEventListener('click', () => {
  state.unread = !state.unread;
  $('unread').setAttribute('aria-pressed', String(state.unread));
  update();
});
$('more').addEventListener('click', () => { shown += PAGE; renderList(); });
$('refresh').addEventListener('click', () => load(true));
$('export').addEventListener('click', exportBookmarks);
$('import').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', (event) => {
  if (event.target.files[0]) importBookmarks(event.target.files[0]);
  event.target.value = '';
});
$('theme').addEventListener('click', () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('briefing.theme', root.dataset.theme); } catch { /* 저장이 안 되어도 전환은 된다 */ }
});
// 휴대폰에서 오래 열어 둔 탭으로 돌아오면, 읽던 중이 아닐 때만 조용히 갱신한다.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && scrollY < 200 && Date.now() - loadedAt > 30 * 60000) load();
});

load();

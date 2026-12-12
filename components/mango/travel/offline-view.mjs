// Canonical renderer. Run node scripts/sync-offline-view.mjs after editing.
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const list = value => Array.isArray(value) ? value : [];
const periods = ['上午','下午','傍晚'];
const factStatusLabels = {sourced:'原文有对应片段，仍需按出行日核对',published_rule:'公开规则，出发前复核',unverified:'待核实',expired:'已过适用期',conflict:'来源有冲突'};
const factStatus = value => factStatusLabels[value] || '待核实';
const modes = {walk:'步行',bicycle:'骑行',car:'驾车',taxi:'打车',bus:'公交',metro:'地铁',train:'列车',flight:'飞机',ferry:'轮渡'};
const safeImage = value => typeof value === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z\d+/=\s]+$/i.test(value);
function publicUrl(value) { try { const url = new URL(value); return ['https:','http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; } }
function link(url, title) { const href = publicUrl(url); return href ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(title || href)}</a>` : ''; }
function dateText(value) { const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN') : '未提供'; }

export function offlineSummary(record) {
  if (record.formatVersion !== 2) return '这是旧版文字副本。联网后重新保存，可加入已收录图片和已查询路线。';
  const photos = list(record.items).filter(item => item.art && safeImage(record.images?.[item.art.imageId])).length;
  const missing = list(record.items).filter(item => item.imageNote && item.imageState !== 'unavailable').length;
  const unavailable = list(record.items).filter(item => item.imageState === 'unavailable').length;
  const routes = list(record.routes).length;
  return `${photos} 个安排附离线图片 · ${routes} 段已查路线示意${unavailable ? ` · ${unavailable} 个安排尚无对应素材` : ''}${missing ? ` · ${missing} 个安排的图片未保存` : ''}。${record.routesMissing ? `另有 ${record.routesMissing} 段道路没有可用的已查路线。` : ''}${record.scheduledConnections ? `${record.scheduledConnections} 段班次交通不绘制为道路，详情见活动来源与备注。` : ''}${record.routesNotApplicable ? `${record.routesNotApplicable} 段说明、同地或跨日衔接不适用道路示意。` : ''}`;
}
function renderSources(sources) {
  const links = list(sources).map(source => link(source.url, source.title)).filter(Boolean);
  return links.length ? `<details class="sources"><summary>资料来源（联网后打开）</summary>${links.map(value => `<p class="source">${value}</p>`).join('')}</details>` : '';
}
function renderArt(item, record) {
  const art = item.art, data = art && record.images?.[art.imageId];
  if (!art || !safeImage(data)) return item.imageNote ? `<p class="muted">图片：${escape(item.imageNote)}</p>` : '';
  const sprite = art.sprite;
  let visual;
  if (sprite && Number.isInteger(sprite.columns) && Number.isInteger(sprite.rows) && Number.isInteger(sprite.index) && sprite.columns > 0 && sprite.rows > 0 && sprite.index >= 0 && sprite.index < sprite.columns * sprite.rows) {
    const x = sprite.columns > 1 ? (sprite.index % sprite.columns) * 100 / (sprite.columns - 1) : 0;
    const y = sprite.rows > 1 ? Math.floor(sprite.index / sprite.columns) * 100 / (sprite.rows - 1) : 0;
    visual = `<div role="img" aria-label="${escape(art.name)}" class="offline-art sprite" style="background-image:url('${escape(data)}');background-size:${sprite.columns * 100}% ${sprite.rows * 100}%;background-position:${x}% ${y}%"></div>`;
  } else visual = `<img class="offline-art ${art.kind === 'photo' ? 'photo' : 'illustration'}" src="${escape(data)}" alt="${escape(art.name)}" loading="lazy">`;
  const credit = art.attribution || {};
  const credits = [credit.author && `作者：${escape(credit.author)}`, credit.license && `许可：${escape(credit.license)}`, link(credit.sourceUrl, '图片原始来源'), link(credit.licenseUrl, '许可说明'), credit.changes && `处理说明：${escape(credit.changes)}`].filter(Boolean);
  return `<figure>${visual}<figcaption>${escape(art.generic ? '通用行程插画' : art.name)}${credits.length ? `<br>${credits.join(' · ')}` : '<br>素材未提供署名资料。'}</figcaption></figure>`;
}
function validPoint(point) { return Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90; }
function renderRoutes(record, day) {
  const routes = list(record.routes).filter(route => route.day === day && Array.isArray(route.coordinates) && route.coordinates.length >= 2 && route.coordinates.every(validPoint));
  if (!routes.length) return '<details class="route-block"><summary>离线路线示意</summary><p class="muted">这一天没有保存可用的已查询道路。联网核对交通后，再更新离线副本。</p></details>';
  const points = routes.flatMap(route => route.coordinates);
  let minLng=Infinity,maxLng=-Infinity,minLat=Infinity,maxLat=-Infinity;
  for(const [lng,lat] of points){minLng=Math.min(minLng,lng);maxLng=Math.max(maxLng,lng);minLat=Math.min(minLat,lat);maxLat=Math.max(maxLat,lat);}
  const cos=Math.max(.001,Math.cos((minLat+maxLat)/2*Math.PI/180));
  const width=Math.max((maxLng-minLng)*cos,.00001),height=Math.max(maxLat-minLat,.00001),scale=Math.min(620/width,240/height);
  const offsetX=(680-width*scale)/2,offsetY=(300-height*scale)/2;
  const project=point=>[+(offsetX+(point[0]-minLng)*cos*scale).toFixed(2),+(offsetY+(maxLat-point[1])*scale).toFixed(2)];
  const strokes=routes.map((route,index)=>{
    const path=route.coordinates.map(project),start=path[0],end=path[path.length-1];
    return `<polyline points="${path.map(point=>point.join(',')).join(' ')}"/><circle cx="${start[0]}" cy="${start[1]}" r="5"/><circle class="end" cx="${end[0]}" cy="${end[1]}" r="5"/><text x="${start[0]+8}" y="${start[1]-8}">${index+1}</text>`;
  }).join('');
  const legend=routes.map((route,index)=>`<li><b>${index+1}. ${escape(route.fromName)} → ${escape(route.toName)}</b><br>${escape(modes[route.mode] || route.mode)} · 约 ${Math.round(route.durationMinutes)} 分钟${Number.isFinite(route.distanceMeters) ? ` · ${(route.distanceMeters/1000).toFixed(1)} 公里` : ''}<br><small>来源：${escape(route.source)} · 查询：${escape(dateText(route.queriedAt))}</small></li>`).join('');
  return `<details class="route-block" open><summary>${routes.length} 段离线路线示意</summary><p class="muted">仅保留当时查询的道路形状，不含地图底图，不提供实时导航。没有结果的路段不会被连接。</p><svg class="offline-route" viewBox="0 0 680 300" role="img" aria-label="第 ${day+1} 天已查询路线示意，非导航地图">${strokes}</svg><ol class="route-legend">${legend}</ol></details>`;
}
// Saved copies can contain an edited clock followed by the activity
// description, an old period label, or just a sentence.
function itemHeading(item) {
  const text = String(item.time || '').trim();
  const clock = text.match(/^(?:[01]?\d|2[0-3])[:：][0-5]\d(?=\s|$)/)?.[0];
  const label = clock || periods[item.period] || '';
  const note = clock ? text.slice(clock.length).trim() : text === label ? '' : text;
  const meta = [label, item.cityName].filter(Boolean).map(escape).join(' · ');
  return `<div class="item-time">${meta}</div><h3>${escape(item.name)}</h3>${note ? `<p>${escape(note)}</p>` : ''}`;
}

export function renderOfflineContent(record) {
  const days=Array.from({length:record.dayCount},(_,day)=>{
    const items=list(record.items).filter(item=>item.day===day);
    return `<section class="day"><h2>第 ${day+1} 天</h2>${renderRoutes(record,day)}${items.map(item=>`<article class="item">${itemHeading(item)}${item.address?`<p>${escape(item.address)}</p>`:''}${renderArt(item,record)}${list(item.facts).map(fact=>`<p class="fact">${escape(fact.text)}（${escape(factStatus(fact.status))}）</p>`).join('')}${renderSources(item.sources)}</article>`).join('') || '<p class="muted">这一天没有安排。</p>'}</section>`;
  }).join('');
  const overview=list(record.facts).length || list(record.sources).length ? `<section class="day"><h2>行程资料</h2>${list(record.facts).map(fact=>`<p class="fact">${escape(fact.text)}（${escape(factStatus(fact.status))}）</p>`).join('')}${renderSources(record.sources)}</section>` : '';
  return days+overview+'<p class="muted">行程有变化时，记得联网后再保存一次。</p>';
}

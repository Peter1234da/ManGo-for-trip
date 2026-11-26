"use client";
import { useEffect, useState, type MouseEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Composer, EmptyState, IconButton, NavLink, Screen, ScreenBody, ScreenDock, TopBar } from '@/components/mango';
import { Sheet, SheetClose } from '../Sheet';
import type { PlaceCard } from '../travel/types';
import type { ComposerChip } from '../Composer';
import { reducedMotion } from '../motion';
import { Icon } from '../Icon';
import type { ChatImage } from "../travel/types";
import { useTravel } from '../travel/TravelProvider';
import { useTravelCatalog, currentLibraryCard, cardPhoto } from '../travel/catalog';
import { locateCity, LocateError } from '../travel/locate';

/** 一个高德地点，来自 /api/explore。评分和人均是高德的数据。 */
type Place = { id: string; name: string; category: string; district: string; city: string; rating: number | null; cost: number | null; openTime: string; photos: string[]; lng: number; lat: number;
  /** 飞猪住宿才有：起价、去飞猪看详情的链接、一句点评。 */
  priceLabel?: string; link?: string; source?: string; review?: string;
  /** 高德给的：地址、电话（可能几个）、特色标签（「小锅米线」）、商圈。 */
  address?: string; tel?: string; tels?: string[]; tag?: string; businessArea?: string };
type Kind = 'picks' | 'food' | 'sight' | 'stay';
const KINDS: [Kind, string][] = [['picks', '为你推荐'], ['food', '美食'], ['sight', '景点体验'], ['stay', '住宿']];
const CITY_KEY = 'mango-explore-city-v1';
/** 住宿按飞猪的排行来：默认是飞猪综合排行，也可以只看评分或价格。 */
const STAY_SORTS: [string, string][] = [['rank', '综合排行'], ['rating', '评分最高'], ['cheap', '价格最低']];
const STAY_TYPES = ['', '酒店', '民宿', '客栈'];

/** 点「+」的手感：手机轻震一下，照片缩成小圆片飞进下方输入栏，落到那里变成一个可以点 × 去掉的小标签。 */
function flyToComposer(from: Element | null, photo?: string) {
  try { navigator.vibrate?.(12); } catch { /* 不支持震动的手机（iPhone）就只看动画 */ }
  const target = document.querySelector('[data-mg-composer]');
  if (!from || !target || reducedMotion()) return;
  const a = from.getBoundingClientRect(), b = target.getBoundingClientRect();
  const ghost = document.createElement(photo ? 'img' : 'div');
  if (photo) { (ghost as HTMLImageElement).src = photo; (ghost as HTMLImageElement).referrerPolicy = 'no-referrer'; }
  ghost.className = 'mg-fly-ghost';
  Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
  document.body.appendChild(ghost);
  // 落点：输入栏左上角、小标签将要出现的位置。
  const dx = b.left + 24 - (a.left + a.width / 2), dy = b.top + 18 - (a.top + a.height / 2);
  const flight = ghost.animate([
    { transform: 'translate(0, 0) scale(1)', borderRadius: '16px', opacity: 1 },
    { transform: `translate(${dx * 0.55}px, ${dy * 0.35}px) scale(.45)`, borderRadius: '40%', opacity: 1, offset: 0.55 },
    { transform: `translate(${dx}px, ${dy}px) scale(${28 / Math.max(a.width, 1)})`, borderRadius: '50%', opacity: 0.2 },
  ], { duration: 560, easing: 'cubic-bezier(.3,.7,.3,1)' });
  flight.finished.catch(() => {}).finally(() => ghost.remove());
}

/** 地点卡：几张照片左右滑，下面是名字、评分、类型、区域和人均。右上角「+」请团团把它排进行程。 */
const navLink = (place: Place) => `https://uri.amap.com/marker?position=${place.lng},${place.lat}&name=${encodeURIComponent(place.name)}&src=mango&callnative=1`;

function PlaceTile({ place, onAdd, onOpen, busy, added }: { place: Place; onAdd: (event: MouseEvent<HTMLButtonElement>) => void; onOpen: () => void; busy: boolean; added: boolean }) {
  const nav = navLink(place);
  // 点卡片任何地方都打开详情；「+」和外链按钮各管各的。
  return <article className="mg-explore__tile mg-press" onClick={event => { if (!(event.target as Element).closest('button, a')) onOpen(); }}>
    <div className="mg-explore__photos">
      {place.photos.length ? place.photos.map((src, i) => <img key={src} src={src} alt={i ? '' : place.name} loading="lazy" draggable={false} referrerPolicy="no-referrer" />)
        : <span className="mg-explore__nophoto"><Icon name="photo" size={26} /></span>}
      <button type="button" className={`mg-explore__add mg-press${added ? ' is-on' : ''}`} aria-label={added ? `${place.name}已放进输入栏` : `把${place.name}放进输入栏`} aria-pressed={added} disabled={busy} onClick={onAdd}><Icon name={added ? 'check' : 'plus'} size={18} /></button>
      {place.photos.length > 1 && <span className="mg-explore__count">{place.photos.length} 张</span>}
    </div>
    <div className="mg-explore__info">
      <h3><button type="button" className="mg-explore__name mg-ellipsis" onClick={onOpen}>{place.name}</button>{place.rating !== null && <b>★ {place.rating.toFixed(1)}</b>}</h3>
      <p className="mg-ellipsis">{[place.category, place.district].filter(Boolean).join(' · ')}</p>
      {place.source === 'flyai'
        ? <p className="mg-explore__meta">{place.priceLabel && <span className="mg-explore__price">{place.priceLabel}</span>}{place.link && <a href={place.link} target="_blank" rel="noreferrer"><Icon name="external" size={13} />飞猪</a>}</p>
        : <p className="mg-explore__meta">{place.cost !== null && <span>人均 ¥{Math.round(place.cost)}</span>}<a href={nav} target="_blank" rel="noreferrer"><Icon name="pin" size={13} />导航</a></p>}
    </div>
  </article>;
}

/** 点开一个地点：照片、评分、简述、营业时间、地址和电话，下面是导航和「放进输入栏」。
 *  高德开放接口不给评价原文和简介，所以简述用它的特色标签拼一句，评价请人去高德或飞猪自己的页面看；
 *  团团资料库里收录了的地方，另给一个入口看团团写的介绍。 */
function PlaceDetail({ place, card, added, busy, onAdd, onClose }: { place: Place; card: PlaceCard | null; added: boolean; busy: boolean; onAdd: (from: Element | null) => void; onClose: () => void }) {
  const stay = place.source === 'flyai';
  const blurb = [place.category, place.tag && (stay ? place.tag : `特色：${place.tag}`), place.businessArea && `${place.businessArea}商圈`].filter(Boolean).join(' · ');
  const tels = place.tels?.length ? place.tels : place.tel ? [place.tel] : [];
  const reviews = stay ? place.link : `https://www.amap.com/place/${encodeURIComponent(place.id)}`;
  return <Sheet label={place.name} top={72} onClose={onClose} head={<><SheetClose /><span className="mg-sheet__title mg-ellipsis">{place.name}</span></>}
    footer={<div className="mg-poi__actions">
      <a className="mg-btn mg-btn--soft mg-press" href={stay && place.link ? place.link : navLink(place)} target="_blank" rel="noreferrer"><Icon name={stay ? 'external' : 'pin'} size={16} />{stay ? '去飞猪看房型' : '导航过去'}</a>
      <button type="button" className="mg-btn mg-btn--primary mg-press" disabled={busy} onClick={event => onAdd(event.currentTarget.closest('.mg-sheet')?.querySelector('.mg-poi__photos img') ?? null)}>{added ? '已放进输入栏' : '放进输入栏'}</button>
    </div>}>
    <div className="mg-poi">
      {place.photos.length > 0 && <div className="mg-poi__photos">{place.photos.map((src, i) => <img key={src} src={src} alt={i ? '' : place.name} loading={i ? 'lazy' : 'eager'} draggable={false} referrerPolicy="no-referrer" />)}</div>}
      <div className="mg-poi__head">
        <h2 className="mg-h2">{place.name}</h2>
        <p className="mg-poi__score">
          {place.rating !== null ? <b>★ {place.rating.toFixed(1)}</b> : <span>还没有评分</span>}
          {stay ? place.priceLabel && <span>{place.priceLabel}</span> : place.cost !== null && <span>人均 ¥{Math.round(place.cost)}</span>}
          {place.district && <span>{place.district}</span>}
        </p>
        {blurb && <p className="mg-poi__blurb">{blurb}</p>}
        {stay && place.review && <blockquote className="mg-poi__quote">“{place.review}”<cite>飞猪住客</cite></blockquote>}
      </div>
      <dl className="mg-poi__facts">
        <div><dt><Icon name="clock" size={16} />{stay ? '入住' : '营业时间'}</dt><dd>{place.openTime || (stay ? '入住和退房时间以酒店为准，飞猪订房页上写得最清楚' : '高德没有登记，去之前打个电话问问')}</dd></div>
        {place.address && <div><dt><Icon name="pin" size={16} />地址</dt><dd>{place.address}</dd></div>}
        {tels.length > 0 && <div><dt><Icon name="profile" size={16} />电话</dt><dd>{tels.map(tel => <a key={tel} href={`tel:${tel.replace(/[^\d+-]/g, '')}`}>{tel}</a>)}</dd></div>}
      </dl>
      <div className="mg-poi__links">
        {card && <NavLink className="mg-poi__link mg-press" href={`/place?card=${encodeURIComponent(card.id)}`}><Icon name="spark" size={16} /><span><b>团团的介绍</b><small>怎么玩、走多少路、几点去人少</small></span><Icon name="chevron" size={16} /></NavLink>}
        {reviews && <a className="mg-poi__link mg-press" href={reviews} target="_blank" rel="noreferrer"><Icon name="external" size={16} /><span><b>{stay ? '去飞猪看评价' : '去高德看评价'}</b><small>{stay ? '住客评价、房型和实时价格' : '网友评价和照片'}</small></span><Icon name="chevron" size={16} /></a>}
      </div>
      <p className="mg-explore__credit">{stay ? '住宿信息来自飞猪，价格只代表刚才查到的样子' : '地点、营业时间和电话来自高德地图，出发前最好再确认一下'}</p>
    </div>
  </Sheet>;
}

export function DiscoverScreen() {
  const { cards: libraryCards, library } = useTravelCatalog();
  const travel = useTravel(), router = useRouter();
  const [query, setQuery] = useState(''), [saved, setSaved] = useState(false), [kind, setKind] = useState<Kind>('picks');
  const [city, setCity] = useState(''), [editingCity, setEditingCity] = useState(false), [cityInput, setCityInput] = useState('');
  const [places, setPlaces] = useState<Place[]>([]), [page, setPage] = useState(1), [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false), [note, setNote] = useState(''), [locating, setLocating] = useState(false);
  const [staySort, setStaySort] = useState('rank'), [stayType, setStayType] = useState('');
  const [opened, setOpened] = useState<Place | null>(null);
  // 搜索平时只是右上角一个放大镜，点开才在顶栏里变成输入框，把整块地方留给卡片。
  const [searching, setSearching] = useState(false);
  const searchHint = kind === 'food' ? '搜搜想吃的，比如米线、早茶' : kind === 'stay' ? '搜搜住的，比如民宿、古城' : '搜索地点';
  const closeSearch = () => { setSearching(false); if (query) { setQuery(''); setPage(1); } };
  const trip = travel.state.draft || travel.state.trip;
  // 点「+」攒下的地点：先放进输入栏，用户可以再补一句话一起发，也可以点 × 去掉。
  const [picked, setPicked] = useState<(ComposerChip & { city: string; district?: string })[]>([]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 地址栏和本机存储只能在浏览器里读，进页面时读一次。
    setSaved(new URLSearchParams(location.search).get('favorites') === '1');
    // 城市：正在看的行程的目的地优先，其次上次选过的城市。
    let remembered = '';
    try { remembered = localStorage.getItem(CITY_KEY) || ''; } catch { /* 隐身模式下读不到也没关系 */ }
    setCity(trip?.cityName || remembered);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在进页面时决定一次默认城市。
  }, []);
  const chooseCity = (next: string) => {
    const name = next.trim().replace(/市$/, '');
    if (!name) return;
    setCity(name); setPage(1); setEditingCity(false); setCityInput('');
    try { localStorage.setItem(CITY_KEY, name); } catch { /* 记不住就下次再选 */ }
  };
  const locateMe = async () => {
    setLocating(true); setNote('');
    try { chooseCity(await locateCity()); }
    catch (error) { setNote(error instanceof LocateError ? error.message.replace('直接告诉团团从哪出发就好', '手动输入城市就好') : '暂时定位不到，手动输入城市就好。'); }
    finally { setLocating(false); }
  };

  // 换城市、换类别或换关键词，都从第一页重新拉。
  useEffect(() => {
    if (kind === 'picks' || !city) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true); setNote('');
      const params = new URLSearchParams({ city, kind, page: String(page), ...(query.trim() ? { q: query.trim() } : {}), ...(kind === 'stay' ? { sort: staySort, ...(stayType ? { type: stayType } : {}) } : {}) });
      travel.request<{ places: Place[]; more: boolean }>(`/api/explore?${params}`, { signal: controller.signal })
        .then(data => { setPlaces(old => page === 1 ? data.places : [...old, ...data.places.filter(p => !old.some(o => o.id === p.id))]); setMore(data.more); })
        .catch(error => { if (!controller.signal.aborted) setNote((error as Error).message); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, query ? 400 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- travel.request 每次渲染都是新函数，不能作为依赖。
  }, [city, kind, query, page, staySort, stayType]);

  const isFavorite = (id: string) => travel.state.favorites.some(f => f.id === id);
  // 「为你推荐」：团团素材库里有照片的地方，有选城市时只看这座城市。
  const cards = [...new Map([...libraryCards, ...travel.state.cards, ...travel.state.favorites].map(card => [card.id, card])).values()].map(currentLibraryCard)
    .filter(c => (saved ? isFavorite(c.id) : isFavorite(c.id) || !!cardPhoto(c.id)?.src) && `${c.title} ${c.cityName} ${c.subtitle || ''}`.includes(query)
      && (saved || !city || c.cityName.includes(city) || city.includes(c.cityName)));
  // 选城市先选省：省份来自素材库的地区表，每个省下面列它收录了的城市。
  const regionRows = library.regions() as { id: string; name: string; kind?: string; parentId?: string | null }[];
  const shortName = (name: string) => name.replace(/(?:市|省|壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区)$/, '');
  const provinces = regionRows.filter(r => r.kind === 'province').map(p => ({ ...p, cities: regionRows.filter(c => c.kind === 'city' && c.parentId === p.id) }))
    .map(p => ({ ...p, cities: p.cities.length ? p.cities : regionRows.filter(c => c.kind !== 'province' && c.parentId === p.id) }))
    .filter(p => p.cities.length || /市$/.test(p.name));
  const homeProvince = provinces.find(p => p.cities.some(c => shortName(c.name) === city))?.id || provinces[0]?.id || '';
  const [province, setProvince] = useState('');
  const shownProvince = provinces.find(p => p.id === (province || homeProvince));
  const provinceCities = shownProvince ? (shownProvince.cities.length ? shownProvince.cities.map(c => shortName(c.name)) : [shortName(shownProvince.name)]) : [];
  const send = (text: string, images: ChatImage[] = []) => { void travel.send(text, images).catch(() => {}); router.push(travel.chatHref()); };
  // 发出去时把攒下的地点写成一句话，用户补的话接在后面。
  const sendWithPicked = (text: string, images: ChatImage[] = []) => {
    if (!picked.length) { send(text, images); return; }
    const names = picked.map(p => `「${p.label}」${p.district ? `（${p.city}${p.district}）` : ''}`).join('、');
    const ask = trip ? `把${names}加进我现在的行程，看哪天合适。` : `我想去${picked[0].city || city}的${names}，帮我排进行程。`;
    setPicked([]);
    send(text.trim() ? `${ask}${text.trim()}` : ask, images);
  };
  const pick = (chip: ComposerChip & { city: string; district?: string }, from: Element | null) => {
    if (picked.some(p => p.id === chip.id)) { setPicked(picked.filter(p => p.id !== chip.id)); return; }
    flyToComposer(from, chip.photo);
    // 小标签在照片飞到时才出现，像是被接住了。
    window.setTimeout(() => setPicked(old => old.some(p => p.id === chip.id) ? old : [...old, chip]), reducedMotion() ? 0 : 420);
  };
  const addPlace = (place: Place, event: MouseEvent<HTMLButtonElement>) => pick({ id: place.id, label: place.name, photo: place.photos[0], city: place.city || city, district: place.district },
    event.currentTarget.closest('.mg-explore__tile')?.querySelector('.mg-explore__photos') ?? event.currentTarget);
  const placeHref = (id: string) => `/place?card=${encodeURIComponent(id)}`;

  return <Screen name="discover">
    <TopBar
      // 搜索时左边按实际宽度、搜索条占满剩下的地方；平时保持「发现」居中。
      style={searching ? { gridTemplateColumns: 'auto minmax(0, 1fr) 0' } : undefined}
      lead={<IconButton label="返回" icon="back" href="/" />}
      trail={searching ? undefined : <IconButton label="搜索" icon="search" onClick={() => setSearching(true)} />}
      title={searching
        ? <form className="mg-discover__search" role="search" onSubmit={event => { event.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); }}>
          <Icon name="search" size={16} />
          <input type="search" autoFocus aria-label="搜索" placeholder={searchHint} value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} />
          <button type="button" className="mg-press" aria-label="收起搜索" onClick={closeSearch}><Icon name="close" size={14} /></button>
        </form>
        : '发现'} />
    <div className="mg-discover__head">
      <div className="mg-explore__city">
        {editingCity || !city
          ? <form className="mg-explore__cityform" onSubmit={event => { event.preventDefault(); chooseCity(cityInput); }}>
            <input className="mg-field" autoFocus={editingCity} aria-label="城市" placeholder="想看哪座城市？" value={cityInput} onChange={e => setCityInput(e.target.value)} />
            <Button variant="soft" disabled={locating} onClick={() => void locateMe()}>{locating ? '定位中…' : '用我的位置'}</Button>
          </form>
          : <button type="button" className="mg-explore__citybtn mg-press" onClick={() => { setCityInput(''); setEditingCity(true); }}>{city}<Icon name="chevron" size={18} /></button>}
      </div>
      {(editingCity || !city) && provinces.length > 0 && <div className="mg-explore__regions">
        <div className="mg-explore__provinces" role="tablist" aria-label="省份">{provinces.map(p => <button type="button" role="tab" key={p.id} aria-selected={p.id === shownProvince?.id} className={`mg-explore__province mg-press${p.id === shownProvince?.id ? ' is-on' : ''}`} onClick={() => setProvince(p.id)}>{shortName(p.name)}</button>)}</div>
        <div className="mg-chip-row mg-explore__cities" style={{ margin: 0, paddingBottom: 0 }} aria-label={`${shownProvince ? shortName(shownProvince.name) : ''}的城市`}>{provinceCities.map(name => <button type="button" key={name} className={`mg-chip mg-press${name === city ? ' is-on' : ''}`} onClick={() => chooseCity(name)}>{name}</button>)}</div>
      </div>}
    </div>
    <div className="mg-chip-row" style={{ margin: 0 }} role="tablist" aria-label="分类">
      {KINDS.map(([value, label]) => <button type="button" role="tab" key={value} className={`mg-chip mg-press${kind === value ? ' is-on' : ''}`} aria-selected={kind === value} onClick={() => { setKind(value); setPage(1); setSaved(false); }}>{label}</button>)}
      {kind === 'picks' && <button type="button" className="mg-chip mg-press" aria-pressed={saved} onClick={() => setSaved(!saved)}>我的收藏{travel.state.favorites.length ? ` · ${travel.state.favorites.length}` : ''}</button>}
    </div>
    {kind === 'stay' && city && <div className="mg-explore__filters" role="group" aria-label="住宿筛选">
      {STAY_SORTS.map(([value, label]) => <button type="button" key={value} className={`mg-explore__filter mg-press${staySort === value ? ' is-on' : ''}`} aria-pressed={staySort === value} onClick={() => { setStaySort(value); setPage(1); }}>{label}</button>)}
      <span className="mg-explore__divider" aria-hidden="true" />
      {STAY_TYPES.map(value => <button type="button" key={value || 'all'} className={`mg-explore__filter mg-press${stayType === value ? ' is-on' : ''}`} aria-pressed={stayType === value} onClick={() => { setStayType(value); setPage(1); }}>{value || '全部'}</button>)}
    </div>}
    <ScreenBody className="mg-discover__list">
      {note && <p role="status" className="mg-note">{note}</p>}
      {kind === 'picks' ? <>
        {!cards.length && <EmptyState mascot={false} title={saved ? '还没有收藏的地方' : '团团这里还没收录这座城市'} hint={saved ? '看到喜欢的，点一下心形。' : '去「美食」「景点体验」看看，或者直接问团团。'} />}
        {cards.map(card => { const photo = cardPhoto(card.id), favorite = isFavorite(card.id); return <article key={card.id} className="mg-card mg-place-card">
          {photo?.src && <NavLink href={placeHref(card.id)}><img className="mg-place-card__photo" src={photo.src} alt={card.title} loading="lazy" /></NavLink>}
          <div className="mg-place-card__foot"><NavLink href={placeHref(card.id)}><h3 className="mg-h2 mg-ellipsis">{card.title}</h3><p className="mg-lede">{card.cityName}</p></NavLink><div className="mg-place-card__actions"><IconButton icon="heart" variant="plain" className={favorite ? 'mg-heart is-on' : 'mg-heart'} label={favorite ? '取消收藏' : '收藏'} aria-pressed={favorite} onClick={() => travel.toggleFavorite(card)} /><Button variant="soft" disabled={travel.state.busy || travel.state.role === 'viewer'} onClick={event => pick({ id: card.id, label: card.title, photo: photo?.src ?? undefined, city: card.cityName }, (event.currentTarget as HTMLElement).closest('.mg-place-card')?.querySelector('.mg-place-card__photo') ?? event.currentTarget)}>{picked.some(p => p.id === card.id) ? '已放进输入栏' : '排进行程'}</Button></div></div>
        </article>; })}
      </> : !city ? <EmptyState mascot={false} title="先选一座城市" hint="输入城市名，或者用你现在的位置。" />
        : <>
          <div className="mg-explore__grid">{places.map(place => <PlaceTile key={place.id} place={place} busy={travel.state.busy || travel.state.role === 'viewer'} added={picked.some(p => p.id === place.id)} onAdd={event => addPlace(place, event)} onOpen={() => setOpened(place)} />)}</div>
          {loading && <p className="mg-lede" role="status" style={{ textAlign: 'center' }}>{kind === 'stay' ? '正在问飞猪…' : '正在找…'}</p>}
          {!loading && !places.length && !note && <EmptyState mascot={false} title="没找到" hint="换个关键词试试。" />}
          {more && !loading && <Button variant="soft" onClick={() => setPage(page + 1)}>再看一些</Button>}
          {places.length > 0 && <p className="mg-explore__credit">{kind === 'stay' ? '住宿、价格、评分和排行来自飞猪，价格只代表刚才查到的样子，还没预订' : '地点、照片、评分和人均来自高德地图，仅供参考'}</p>}
        </>}
    </ScreenBody>
    {opened && <PlaceDetail key={opened.id} place={opened} added={picked.some(p => p.id === opened.id)} busy={travel.state.busy || travel.state.role === 'viewer'} onClose={() => setOpened(null)}
      card={libraryCards.find(card => (card.title === opened.name || opened.name.startsWith(card.title)) && (!card.cityName || opened.city.includes(card.cityName) || card.cityName.includes(opened.city))) ?? null}
      onAdd={from => pick({ id: opened.id, label: opened.name, photo: opened.photos[0], city: opened.city || city, district: opened.district }, from)} />}
    <ScreenDock><Composer onSend={sendWithPicked} chips={picked} onRemoveChip={id => setPicked(picked.filter(p => p.id !== id))} placeholder={picked.length ? '还想补充点什么？也可以直接发送' : undefined} disabled={travel.state.saving || travel.state.role === 'viewer'} /></ScreenDock>
  </Screen>;
}

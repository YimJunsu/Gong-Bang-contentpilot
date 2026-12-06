'use client';
// 체험단 지도 보기(2026-12-06 사용자 요청: 리뷰노마드처럼 지도에서 근처부터).
// 지도: Leaflet + OpenStreetMap 타일(키 없음). 핀은 방문형만, 배송형·기자단은 지도 밖 목록으로.
import { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';

const CATEGORY = { FOOD: '맛집', CAFE: '카페', BEAUTY: '뷰티', LIFE: '생활', TRAVEL: '여행', KIDS: '육아', PET: '반려', DIGITAL: '디지털', ETC: '기타' };
const SEOUL = { lat: 37.5665, lng: 126.978 };
const SAVE = 'campaign-map-view';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const deadline = (p) => p.status !== 'OPEN' ? '마감' : p.dDay == null ? '마감 미공개' : p.dDay === 0 ? '오늘 마감' : `D-${p.dDay}`;
const km = (d) => d == null ? '' : d < 1 ? `${Math.round(d * 1000)}m` : `${d.toFixed(d < 10 ? 1 : 0)}km`;
function distance(a, b) {
  const r = (d) => d * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
export const savedSpot = () => { try { return JSON.parse(localStorage.getItem('campaign-my-spot') || 'null'); } catch { return null; } };

function popupHtml(p, here) {
  const d = here ? km(distance(here, p)) : '';
  return `<div class="cmap-pop">
    ${p.thumbnailUrl ? `<img src="${esc(p.thumbnailUrl)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
    <div class="cmap-pop-meta"><b>${esc(p.source)}</b> · ${esc(CATEGORY[p.category] || '')} · <span class="${p.dDay != null && p.dDay <= 1 ? 'urgent' : ''}">${esc(deadline(p))}</span></div>
    <h3>${esc(p.title)}</h3>
    ${p.reward ? `<p>${esc(p.reward)}</p>` : ''}
    <div class="cmap-pop-meta">모집 ${p.recruitCount ?? '미공개'} · 신청 ${p.applicantCount ?? '미공개'}${p.point > 0 ? ` · ${p.point.toLocaleString()}P` : ''}</div>
    <div class="cmap-pop-meta">${esc(p.address || p.region)}${p.exact ? '' : ' <small>(대략 위치)</small>'}${d ? ` · 여기서 ${d}` : ''}</div>
    <a class="btn primary" href="${esc(p.goUrl)}" target="_blank" rel="noopener noreferrer">원본 공고 보기 ↗</a>
  </div>`;
}

export default function CampaignMap({ api, query, onShowOffMap, mapStatus }) {
  const box = useRef(null);
  const L = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const markers = useRef(new Map());
  const meMarker = useRef(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [inView, setInView] = useState([]);
  const [here, setHere] = useState(null);
  const [locating, setLocating] = useState(false);
  const [locMsg, setLocMsg] = useState('');
  const [selected, setSelected] = useState(null);
  const hereRef = useRef(null);
  hereRef.current = here;

  // 지도 만들기(Leaflet은 브라우저에서만 불러온다)
  useEffect(() => {
    let dead = false;
    (async () => {
      const mod = await import('leaflet');
      const Lf = mod.default || mod;
      window.L = Lf; // markercluster가 전역 L에 붙는다
      await import('leaflet.markercluster');
      if (dead || !box.current) return;
      L.current = Lf;
      let start = null;
      try { start = JSON.parse(localStorage.getItem(SAVE) || 'null'); } catch { /* 무시 */ }
      const spot = savedSpot();
      const m = Lf.map(box.current, { zoomControl: true, minZoom: 6, maxZoom: 18 }).setView(start ? [start.lat, start.lng] : spot ? [spot.lat, spot.lng] : [SEOUL.lat, SEOUL.lng], start?.zoom || 13);
      Lf.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(m);
      layer.current = Lf.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 48, spiderfyOnMaxZoom: true,
        iconCreateFunction: (c) => Lf.divIcon({ html: `<span>${c.getChildCount()}</span>`, className: 'cmap-cluster', iconSize: [38, 38] }) });
      m.addLayer(layer.current);
      m.on('moveend', () => {
        const c = m.getCenter();
        try { localStorage.setItem(SAVE, JSON.stringify({ lat: c.lat, lng: c.lng, zoom: m.getZoom() })); } catch { /* 무시 */ }
      });
      map.current = m;
      if (spot) showMe(spot, false);
      // 처음 열면 내 위치부터(이미 허락했거나 아직 묻지 않았을 때)
      if (!start) locate(true);
      setData((d) => d ? { ...d } : d); // 데이터가 먼저 왔으면 다시 그리기
    })().catch((e) => setError(`지도를 불러오지 못했습니다: ${e.message}`));
    return () => { dead = true; map.current?.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 공고 불러오기(필터가 바뀔 때)
  useEffect(() => {
    let live = true;
    setError('');
    api(`/api/campaigns?${query}${query ? '&' : ''}map=true`).then((r) => { if (live) setData(r); }).catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [api, query, mapStatus]);

  // 핀 그리기
  useEffect(() => {
    const Lf = L.current;
    if (!Lf || !layer.current || !data) return;
    layer.current.clearLayers();
    markers.current.clear();
    const list = data.points.map((p) => {
      const mk = Lf.marker([p.lat, p.lng], { icon: Lf.divIcon({ className: `cmap-pin cat-${p.category}${p.exact ? '' : ' approx'}`, html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 22], popupAnchor: [0, -20] }), title: p.title });
      mk.bindPopup(() => popupHtml(p, hereRef.current), { maxWidth: 280, minWidth: 240 });
      mk.on('click', () => setSelected(p.id));
      markers.current.set(p.id, mk);
      return mk;
    });
    layer.current.addLayers(list);
    updateList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, L.current]);

  function updateList() {
    const m = map.current;
    if (!m || !data) return;
    const b = m.getBounds(), c = m.getCenter(), from = { lat: c.lat, lng: c.lng };
    setInView(data.points.filter((p) => b.contains([p.lat, p.lng])).map((p) => ({ ...p, d: distance(from, p) })).sort((a, b2) => a.d - b2.d));
  }
  // 지도를 움직이면 오른쪽 목록을 그 영역 공고로(최신 data를 보도록 매번 새 핸들러)
  useEffect(() => { const m = map.current; if (!m) return; const h = () => updateList(); m.on('moveend', h); return () => m.off('moveend', h); });

  function showMe(spot, move = true) {
    const Lf = L.current, m = map.current;
    if (!Lf || !m) return;
    meMarker.current?.remove();
    meMarker.current = Lf.circleMarker([spot.lat, spot.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#2f6feb', fillOpacity: 1 }).addTo(m).bindTooltip('내 위치');
    setHere(spot);
    if (move) m.setView([spot.lat, spot.lng], Math.max(m.getZoom(), 14));
  }
  function locate(quiet = false) {
    if (!navigator.geolocation) { if (!quiet) setLocMsg('이 브라우저는 위치 찾기를 지원하지 않습니다.'); return; }
    if (!window.isSecureContext) { if (!quiet) setLocMsg('같은 와이파이 주소(http)로 열면 브라우저가 위치를 막습니다. 이 PC에서 localhost로 열거나 지도를 직접 옮겨 주세요.'); return; }
    setLocating(true); setLocMsg('');
    navigator.geolocation.getCurrentPosition((pos) => {
      setLocating(false);
      const spot = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      try { localStorage.setItem('campaign-my-spot', JSON.stringify(spot)); } catch { /* 무시 */ }
      showMe(spot);
    }, (e) => {
      setLocating(false);
      if (!quiet) setLocMsg(e.code === 1 ? '위치 권한이 꺼져 있습니다. 주소창 왼쪽 자물쇠에서 위치를 허용하거나, 지도를 직접 옮겨 주세요.' : 'PC 위치를 찾지 못했습니다. 지도를 직접 옮겨 주세요.');
    }, { enableHighAccuracy: false, timeout: 10_000, maximumAge: 600_000 });
  }
  const focus = (p) => {
    const m = map.current, mk = markers.current.get(p.id);
    if (!m || !mk) return;
    setSelected(p.id);
    layer.current.zoomToShowLayer(mk, () => mk.openPopup());
  };

  const off = data?.off || {};
  const ms = mapStatus || {};
  return <div className="cmap">
    <div className="cmap-bar">
      <button className={`btn${locating ? ' is-loading' : ''}`} disabled={locating} onClick={() => locate(false)}><span className="label">내 위치로</span>{locating && <span className="spin" aria-label="위치 찾는 중" />}</button>
      <span className="muted">지도 안 <b>{inView.length.toLocaleString()}</b>곳 · 전체 핀 {data ? data.points.length.toLocaleString() : '—'}곳</span>
      {(off.DELIVERY > 0 || off.REPORTER > 0) && <button className="btn" onClick={() => onShowOffMap('DELIVERY')}>배송형 {off.DELIVERY?.toLocaleString() || 0}개 · 기자단 {off.REPORTER?.toLocaleString() || 0}개는 목록에서</button>}
      {off.noLocation > 0 && <span className="muted cmap-wait">위치 확인 중 {off.noLocation.toLocaleString()}개{ms.geocoding ? ' (주소 변환 중)' : ''}</span>}
    </div>
    {locMsg && <p className="cmap-msg" role="status">{locMsg}</p>}
    {error && <div className="panel campaign-error" role="alert"><b>지도를 불러오지 못했습니다.</b><p>{error}</p></div>}
    <div className="cmap-body">
      <div className="cmap-map" ref={box} aria-label="체험단 지도" />
      <aside className="cmap-list" aria-label="지도 안 체험단 (가까운 순)">
        <div className="cmap-list-head"><b>지도 가운데에서 가까운 순</b><small className="muted">지도를 움직이면 바뀝니다</small></div>
        {inView.slice(0, 80).map((p) => <button key={p.id} className={`cmap-item${selected === p.id ? ' on' : ''}`} onClick={() => focus(p)}>
          {p.thumbnailUrl ? <img src={p.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} /> : <span className="cmap-noimg" />}
          <span className="cmap-item-text">
            <small><b>{p.source}</b> · {CATEGORY[p.category]} · <span className={p.dDay != null && p.dDay <= 1 ? 'campaign-urgent-text' : ''}>{deadline(p)}</span></small>
            <b className="cmap-item-title">{p.title}</b>
            <small className="muted">{km(here ? distance(here, p) : p.d)}{here ? ' · 내 위치에서' : ''}{p.exact ? '' : ' · 대략 위치'} · 모집 {p.recruitCount ?? '?'} / 신청 {p.applicantCount ?? '?'}</small>
          </span>
        </button>)}
        {inView.length > 80 && <p className="muted cmap-more">지도를 확대하면 나머지 {(inView.length - 80).toLocaleString()}곳도 보입니다.</p>}
        {data && !inView.length && <p className="muted cmap-more">이 지도 안에는 공고가 없습니다. 지도를 축소하거나 옮겨 보세요.</p>}
      </aside>
    </div>
    <p className="muted campaign-disclosure">핀 위치는 원본 공고의 가게 위치입니다. 테두리만 있는 핀은 주소를 정확히 못 찾아 동네·시군구 가운데에 둔 '대략 위치'입니다{ms.kakao ? '' : ' (설정 → API 키에 카카오 키를 넣으면 더 정확해집니다)'}. 지도 © OpenStreetMap.</p>
  </div>;
}

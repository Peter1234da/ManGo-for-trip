"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, EmptyState, IconButton, TopBar } from "@/components/mango";
import { Icon } from "@/components/mango/Icon";
import { useTripCards, type TripCard } from "@/components/mango/TripJournal";
import { useTravel } from "@/components/mango/travel/TravelProvider";

/** 我的行程: every saved trip as one plain row, newest first, under the year it sets off in.
 *  A row shows the trip's own photo, its title and when / how long; tapping it opens the trip on the canvas. */
export function TripsScreen() {
  const { loadTrip } = useTravel(), router = useRouter();
  const { trips, cards } = useTripCards();
  const [notice, setNotice] = useState(""), [opening, setOpening] = useState(false);
  const openTrip = async (id: string) => {
    if (opening) return; setOpening(true); setNotice("");
    try { await loadTrip(id); router.push(`/trip?trip=${encodeURIComponent(id)}`); } catch (e) { setNotice((e as Error).message); setOpening(false); }
  };
  // Cards arrive newest first, so years come out in order as they are first seen.
  const years: { year: string; cards: TripCard[] }[] = [];
  cards.forEach(card => {
    const last = years[years.length - 1];
    if (last?.year === card.year) last.cards.push(card); else years.push({ year: card.year, cards: [card] });
  });
  const meta = (card: TripCard) => [card.date ? `${card.date} 出发` : "日期待定", `${card.days} 天`, card.itemCount ? `${card.itemCount} 个安排` : "", card.cities.length > 1 ? card.cities.join(" → ") : ""].filter(Boolean).join(" · ");
  return (
    <div className="mg mg-screen mgs-trips" style={{ position: "relative", overflowY: "auto", display: "flex", flexDirection: "column", color: "var(--mg-ink)", fontFamily: "var(--mg-font-sans)" }}>
      <TopBar lead={<IconButton label="返回个人主页" icon="back" href="/me" />} style={{ paddingTop: 12 }} />
      <header className="mg-trips__head">
        <h1>我的行程</h1>
        <span>{trips?.length ? `${trips.length} 段` : ""}</span>
      </header>
      {notice && <p role="alert" className="mg-note" style={{ margin: "0 24px 8px" }}>{notice}</p>}
      {trips?.length === 0 && <EmptyState fill title="还没有保存的行程" hint="说个城市和预算，团团帮你挑家好酒店，排第一段。" action={<Button variant="primary" href="/">开始规划</Button>} />}
      {years.map(group => (
        <section key={group.year} className="mg-trips__year" aria-label={group.year || "日期待定"}>
          <h2>{group.year || "日期待定"}<small>{group.cards.length} 段</small></h2>
          <div className="mg-trips__list">
            {group.cards.map(card => (
              <button key={card.id} type="button" className="mg-trips__row" disabled={opening} aria-label={`打开${card.title}`} onClick={() => { void openTrip(card.id); }}>
                {card.photo ? <img className="mg-trips__photo" src={card.photo} alt="" draggable={false} loading="lazy" /> : <span className="mg-trips__photo" aria-hidden="true"><Icon name="map" size={22} /></span>}
                <span className="mg-trips__text"><b>{card.title}</b><span>{meta(card)}</span></span>
                <Icon name="chevron" size={18} />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

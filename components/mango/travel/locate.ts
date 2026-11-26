/** 用我的位置: asks the browser where the user is, once, and turns it into a city name on our server. Nothing is kept:
 *  the coordinates go to /api/geo/city only, rounded there, and only the city comes back. */
export class LocateError extends Error {}

const NOTES: Record<number, string> = {
  1: "没有拿到定位权限，直接告诉团团从哪出发就好。",
  2: "暂时定位不到，直接告诉团团从哪出发就好。",
  3: "定位超时了，直接告诉团团从哪出发就好。",
};

function position(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) { reject(new LocateError("这个浏览器不支持定位，直接告诉团团从哪出发就好。")); return; }
    // A city is all we need: coarse, quick, and a recent fix is fine.
    navigator.geolocation.getCurrentPosition(resolve, error => reject(new LocateError(NOTES[error.code] || NOTES[2])), { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
  });
}

export async function locateCity(): Promise<string> {
  const { coords } = await position();
  let response: Response;
  try {
    response = await fetch("/api/geo/city", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lng: coords.longitude, lat: coords.latitude }) });
  } catch { throw new LocateError("网络不太好，直接告诉团团从哪出发就好。"); }
  const data = await response.json().catch(() => ({})) as { city?: string };
  if (!response.ok || !data.city) throw new LocateError("没能识别所在城市，直接告诉团团从哪出发就好。");
  return data.city;
}

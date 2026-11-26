"use client";

/** The whole app failed to start, so nothing from the app (styles, provider) can be relied on here. */
export default function GlobalError() {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#fffcf6", color: "#3a2306", fontFamily: 'system-ui,-apple-system,"PingFang SC",sans-serif', textAlign: "center" }}>
        <main style={{ padding: 24 }}>
          <img src="/mascot/tuan-avatar-128.png" alt="" width={96} height={96} />
          <h1 style={{ fontSize: 20, margin: "16px 0 8px" }}>走你！暂时没能打开</h1>
          <p style={{ margin: "0 0 24px", color: "#8a6a3d", fontSize: 14 }}>可能是网络抖了一下，刷新一下通常就好了。</p>
          <button type="button" onClick={() => location.reload()} style={{ padding: "12px 28px", border: 0, borderRadius: 999, background: "#ffb21f", color: "#3a2306", fontSize: 16, fontWeight: 600 }}>刷新页面</button>
        </main>
      </body>
    </html>
  );
}

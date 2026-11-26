import type { Metadata, Viewport } from "next";
import { NavTransitionSignal } from "@/components/mango/NavLink";
import "./globals.css";
import { TravelProvider } from "@/components/mango/travel/TravelProvider";

export const metadata: Metadata = {
  title: "走你！",
  description: "不用远行，一晚好酒店，就是一次旅行。团团从飞猪挑预算内的好酒店，围绕酒店排好这一两天。",
  icons: {
    // 团团, the flat figure, on cream (scripts/build-tuan-icons.mjs).
    icon: "/mascot/tuan-icon.png",
    shortcut: "/mascot/tuan-icon.png",
    apple: "/mascot/tuan-avatar-180.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// Follow the system appearance before first paint; tokens.css switches on data-theme.
const themeScript = `try{var m=matchMedia("(prefers-color-scheme: dark)");var s=function(){document.documentElement.dataset.theme=m.matches?"dark":"light"};s();m.addEventListener("change",s)}catch(e){}`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" data-mg-splash="hold" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {/* The opening screen, so its first paint is not waiting on them. */}
        <link rel="preload" as="image" href="/login/wordmark.webp" fetchPriority="high" />
      </head>
      <body className="antialiased">
        <TravelProvider>{children}</TravelProvider>
        <NavTransitionSignal />
      </body>
    </html>
  );
}

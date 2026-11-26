"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { chatRedirectTarget } from "../travel/home-chat-route";

/** Legacy `/chat` bookmarks and links replace straight to `/` with their query intact. */
export function ChatRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace(chatRedirectTarget(window.location.search, window.location.hash));
  }, [router]);
  return <div className="mg mg-screen" aria-busy="true" />;
}

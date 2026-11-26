"use client";

import { Button, EmptyState, Screen } from "@/components/mango";

/** A page that crashed while showing: say so in plain words and offer the two ways out. */
export default function PageError({ reset }: { error: Error; reset: () => void }) {
  return (
    <Screen name="error">
      <EmptyState fill role="alert" title="这一页没能打开" hint="可能是网络抖了一下，再试一次通常就好了。" action={<div style={{ display: "flex", gap: 8 }}><Button variant="soft" href="/">回到首页</Button><Button variant="primary" onClick={() => reset()}>再试一次</Button></div>} />
    </Screen>
  );
}

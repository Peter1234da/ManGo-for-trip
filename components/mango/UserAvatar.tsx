"use client";
/* eslint-disable @next/next/no-img-element -- Private avatars need the browser session cookie; do not send them through a public image optimizer. */
import { AVATAR_PRESETS } from '@/lib/mango/avatar-presets.mjs';
import type { AccountProfile } from './travel/identity';

export function UserAvatar({ avatar, size = 64 }: { avatar?: AccountProfile['avatar']; size?: number }) {
  const preset = AVATAR_PRESETS.find(p => p.id === (avatar?.kind === 'preset' ? avatar.preset : 'mango')) || AVATAR_PRESETS[0];
  const image = avatar?.kind === 'custom' ? avatar.url : preset.image;
  return <span className="mg-user-avatar" style={{ width: size, height: size, background: preset.color, fontSize: size * .53 }} aria-hidden="true">
    {image ? <img src={image} alt="" width={size} height={size} /> : preset.emoji}
  </span>;
}

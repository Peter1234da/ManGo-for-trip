/* Read motion tokens (--mg-dur-*, --mg-ease-*) at runtime, as mango-ui.js `tok()` / `ms()` do,
   so a token change retimes the scripted animations too. */

export function motionToken(name: string, fallback: string) {
  if (typeof document === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(`--mg-${name}`).trim();
  return value || fallback;
}

export function motionMs(name: string, fallback: number) {
  if (reducedMotion()) return 1;
  const value = motionToken(name, "");
  const n = parseFloat(value);
  return Number.isNaN(n) ? fallback : /ms$/.test(value) ? n : n * 1000;
}

/** Whether to run screen changes as view transitions. Not on iPhone or iPad: their WebKit (every browser there, WeChat's
 *  included) sometimes paints the new screen's snapshot blank inside pages that scroll themselves, leaving an empty block
 *  over everything until the change ends. There screens simply switch. */
export function viewTransitions() {
  if (typeof document === "undefined" || !("startViewTransition" in document)) return false;
  const appleTouch = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return !appleTouch;
}

/** 输入框在横条和卡片之间的「拉起」：只给输入框自己的几块起名字，整页不动，iPhone 上也放开（上面的空白问题只出在换整屏）。 */
export function composerMorphs() {
  return typeof document !== "undefined" && "startViewTransition" in document;
}

export function reducedMotion() {
  return (typeof document !== "undefined" && document.documentElement.dataset.mgReduced === "true") || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/** Exit by reversing the actual entrance, including a partially played one.
 * New dismissible components should retain their entrance animations with `both`,
 * reverse the component and its backdrop together, then unmount or navigate.
 * Validate/save before calling this so a failed action keeps its dialog open. */
export async function reverseEntrance(element: Element, animationNames: readonly string[]) {
  const animations = element.getAnimations({ subtree: true }).filter(animation =>
    animation instanceof CSSAnimation && animationNames.includes(animation.animationName));
  await reverseAnimations(animations);
}

/** Keep staggered children and their container on the same clock on the way out. */
export async function reverseAnimations(animations: readonly Animation[]) {
  if (reducedMotion() || !animations.length) return;
  const time = Math.max(...animations.map(animation => Number(animation.currentTime) || 0));
  if (time <= 0) return;
  await Promise.allSettled(animations.map(animation => {
    animation.currentTime = time;
    animation.reverse();
    return animation.finished;
  }));
}

/** Animation.play() rewinds a finished animation; reopening must keep its frame. */
export function resumeAnimations(animations: readonly Animation[]) {
  animations.forEach(animation => {
    const time = animation.currentTime;
    animation.updatePlaybackRate(1);
    animation.play();
    if (time !== null) animation.currentTime = time;
  });
}

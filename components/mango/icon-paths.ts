// Icon paths copied from design/mango-design-system/components/mango-ui.js (PATHS):
// 24-unit grid, 1.8 stroke, round caps and joins, currentColor.
export const ICON_PATHS = {
  // Not in the design package: the tick beside the chosen option in a Select menu.
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  // Not in the design package: ask again (今天's weather).
  // Not in the design package: save a file (下载行程文件).
  download: '<path d="M12 4.5v10M7.5 10l4.5 4.5 4.5-4.5"/><path d="M5 16.5v2A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-2"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/>',
  back: "<path d=\"M15 5l-7 7 7 7\"/>",
  plus: "<path d=\"M12 5v14M5 12h14\"/>",
  close: "<path d=\"M6.5 6.5l11 11M17.5 6.5l-11 11\"/>",
  more: "<circle cx=\"6\" cy=\"12\" r=\"1.5\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"12\" cy=\"12\" r=\"1.5\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"18\" cy=\"12\" r=\"1.5\" fill=\"currentColor\" stroke=\"none\"/>",
  search: "<circle cx=\"11\" cy=\"11\" r=\"6.5\"/><path d=\"M16 16l4 4\"/>",
  grid: "<rect x=\"4\" y=\"4\" width=\"6.5\" height=\"6.5\" rx=\"1.6\"/><rect x=\"13.5\" y=\"4\" width=\"6.5\" height=\"6.5\" rx=\"1.6\"/><rect x=\"4\" y=\"13.5\" width=\"6.5\" height=\"6.5\" rx=\"1.6\"/><path d=\"M16.75 13.5v6.5M13.5 16.75H20\"/>",
  mic: "<rect x=\"9\" y=\"3.5\" width=\"6\" height=\"11\" rx=\"3\"/><path d=\"M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5\"/>",
  voice: "<path d=\"M4.5 10.5v3M8.25 7.5v9M12 4.5v15M15.75 7.5v9M19.5 10.5v3\"/>",
  up: "<path d=\"M12 19V5.5M6 11l6-6 6 6\"/>",
  clock: "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M12 7.5V12l3 2\"/>",
  chevron: "<path d=\"M9.5 5.5l6.5 6.5-6.5 6.5\"/>",
  external: "<path d=\"M8 16L16 8M9.5 8H16v6.5\"/>",
  profile: "<circle cx=\"12\" cy=\"12\" r=\"8.75\"/><circle cx=\"12\" cy=\"10\" r=\"3\"/><path d=\"M6.6 18.1c1.3-1.9 3.1-2.9 5.4-2.9s4.1 1 5.4 2.9\"/>",
  share: "<path d=\"M12 14.5V4M8 8l4-4 4 4\"/><path d=\"M5 11.5v7A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-7\"/>",
  photo: "<rect x=\"3.5\" y=\"5\" width=\"17\" height=\"14\" rx=\"3\"/><circle cx=\"9\" cy=\"10\" r=\"1.6\"/><path d=\"M4 17l5-4.5 3.5 3 3-2.5 4.5 4\"/>",
  camera: "<path d=\"M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2h5.6l1.5 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z\"/><circle cx=\"12\" cy=\"12.5\" r=\"3.5\"/>",
  folder: "<path d=\"M3.5 7A1.5 1.5 0 0 1 5 5.5h4.5l2 2H19A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z\"/>",
  spark: "<path d=\"M12 3.5l2.1 6.4 6.4 2.1-6.4 2.1L12 20.5l-2.1-6.4L3.5 12l6.4-2.1z\" fill=\"currentColor\" stroke=\"none\"/>",
  map: "<path d=\"M9 4.5L3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5 9 4.5zM9 4.5v13M15 6.5v13\"/>",
  pin: "<path d=\"M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z\"/><circle cx=\"12\" cy=\"10\" r=\"2.3\"/>",
  trash: "<path d=\"M4.5 7h15M9.5 7V5h5v2M6.5 7l1 12.5h9l1-12.5\"/>",
} as const;

export type IconName = keyof typeof ICON_PATHS;

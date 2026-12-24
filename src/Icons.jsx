// Line icons used across the app (no emoji). No imports from App.jsx, so load order never matters.
const P = {
  flask: <><path d="M9 3h6M10 3v6.2L4.9 18a2 2 0 0 0 1.75 3h10.7A2 2 0 0 0 19.1 18L14 9.2V3" /><path d="M7.6 14.5h8.8" /></>,
  truck: <><path d="M2.5 6h11.5v10.5H2.5zM14 9.5h4l3.5 3.7v3.3H14z" /><circle cx="7" cy="17.5" r="2" /><circle cx="17.5" cy="17.5" r="2" /></>,
  receipt: <><path d="M5 3v18l2.4-1.6L9.7 21l2.3-1.6 2.3 1.6 2.3-1.6L19 21V3z" /><path d="M9 8h6M9 12h6" /></>,
  tag: <><path d="M3 11.4V4a1 1 0 0 1 1-1h7.4a2 2 0 0 1 1.4.6l7.6 7.6a2 2 0 0 1 0 2.8l-6.4 6.4a2 2 0 0 1-2.8 0L3.6 12.8A2 2 0 0 1 3 11.4z" /><circle cx="7.8" cy="7.8" r="1.2" /></>,
  list: <path d="M8.5 6H21M8.5 12H21M8.5 18H21M3.8 6h.01M3.8 12h.01M3.8 18h.01" />,
  camera: <><path d="M3 8a2 2 0 0 1 2-2h2.2l1.6-2.4h6.4L16.8 6H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><circle cx="12" cy="13" r="3.8" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.6" /><path d="M21 15.5l-5-5L5.5 20" /></>,
  check: <path d="M4.5 12.5l5 5L19.5 7" />,
  alert: <><path d="M12 3.5L2.5 20h19z" /><path d="M12 10v4.5M12 17.3h.01" /></>,
  pin: <><path d="M12 21.5s7-6.1 7-11.5a7 7 0 1 0-14 0c0 5.4 7 11.5 7 11.5z" /><circle cx="12" cy="10" r="2.6" /></>,
  down: <path d="M6 9l6 6 6-6" />,
  up: <path d="M6 15l6-6 6 6" />,
  back: <path d="M15 5l-7 7 7 7" />,
  external: <path d="M8 16L17 7M9.5 7H17v7.5" />,
  edit: <path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-4-4L4 16zM13.5 6.5l4 4" />,
  refresh: <path d="M20 5v5h-5M19.6 10A8 8 0 1 0 20 13.5" />,
  scale: <path d="M12 4v16M7.5 20h9M4 7h16M6.5 7L3.5 14h6zM17.5 7l-3 7h6z" />,
  download: <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  expand: <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />,
  frame: <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8.5 8.5h7v7h-7z" />,
  file: <><path d="M6 3h8l5 5v13H6z" /><path d="M14 3v5h5" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.7h.01" /></>,
};

export function Icon({ name, size = 18, color = "currentColor", width = 1.9, style }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" style={{ display: "block", flexShrink: 0, ...style }}>{P[name]}</svg>
  );
}

// Icon + text on one line, for buttons and small headings
export function IL({ i, size = 16, gap = 7, width, children }) {
  return <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", verticalAlign: "middle", gap }}><Icon name={i} size={size} width={width} /><span>{children}</span></span>;
}

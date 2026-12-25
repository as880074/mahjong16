/** 自製的線條圖示(inline SVG)。 */
const base = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const IconSound = ({ off }: { off: boolean }) => (
  <svg {...base}>
    <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" fill="currentColor" stroke="none" />
    {off ? <path d="M16 9.5l5 5m0-5l-5 5" /> : <path d="M15.5 8.8a4.6 4.6 0 010 6.4M18.2 6.2a8.4 8.4 0 010 11.6" />}
  </svg>
);

export const IconExit = () => (
  <svg {...base}>
    <path d="M10 4H5.5A1.5 1.5 0 004 5.5v13A1.5 1.5 0 005.5 20H10" />
    <path d="M15 8l4 4-4 4M19 12H9.5" />
  </svg>
);

export const IconCopy = () => (
  <svg {...base}>
    <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
    <path d="M15.5 5.5v-1a1 1 0 00-1-1h-9a1 1 0 00-1 1v9a1 1 0 001 1h1" />
  </svg>
);

export const IconBot = () => (
  <svg {...base} width={14} height={14}>
    <rect x="5" y="8" width="14" height="11" rx="3" />
    <path d="M12 8V4.5M9.5 13v1.5M14.5 13v1.5" />
  </svg>
);

/** 品牌標誌:4×4 共十六格,其中一格是硃砂色。 */
export function Logo({ size = 56 }: { size?: number }) {
  const cells = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const hot = r === 1 && c === 2;
      cells.push(
        <rect key={`${r}-${c}`} x={5 + c * 14} y={5 + r * 14} width={11} height={11} rx={2.6} fill={hot ? '#d8492f' : '#f1e8d2'} opacity={hot ? 1 : 0.94 - (r + c) * 0.05} />,
      );
    }
  }
  return (
    <svg width={size} height={size} viewBox="0 0 68 68" role="img" aria-label="十六張">
      <rect width="68" height="68" rx="15" fill="#123229" stroke="#d9a94a" strokeOpacity="0.55" strokeWidth="1.5" />
      {cells}
    </svg>
  );
}

export function IconChat({ off }: { off?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 5h16v11H10l-4 4v-4H4z" />
      {off ? <path d="M3 3l18 18" /> : <path d="M8 9h8M8 12.5h5" />}
    </svg>
  );
}

// The eight realm emblems, drawn by hand on a 24 x 24 grid. Each uses currentColor so it takes the medallion's ink.

import type { ReactElement } from "react";
import type { EmblemKey } from "../strings";

const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;

function Scales() {
  return (
    <g>
      <circle cx="12" cy="3.6" r="1.5" fill="currentColor" />
      <path d="M11.1 5h1.8l.4 13.4h-2.6z" fill="currentColor" />
      <path d="M3.6 7.2h16.8" {...line} strokeWidth={1.8} />
      <path d="M5 7.4 2.6 13.2M5 7.4l2.4 5.8M19 7.4l-2.4 5.8M19 7.4l2.4 5.8" {...line} strokeWidth={1} />
      <path d="M1.8 13.1h6.4c-.5 2-1.7 3-3.2 3s-2.7-1-3.2-3zM15.8 13.1h6.4c-.5 2-1.7 3-3.2 3s-2.7-1-3.2-3z" fill="currentColor" />
      <path d="M7.2 20.6c.6-1.6 2.6-2.4 4.8-2.4s4.2.8 4.8 2.4z" fill="currentColor" />
    </g>
  );
}

function Anvil() {
  return (
    <g fill="currentColor">
      <path d="M2.4 6.6h13.2c3 0 5.4 1.2 6 3.4h-4.4c-1.2 0-2 .8-2 1.9v.6c0 1.1.9 1.9 2 2.1v1.3H6.8v-1.3c1.4-.3 2.3-1.2 2.3-2.4v-.2c0-1.4-1.5-2.4-3.7-2.6-1.6-.2-2.8-1.3-3-2.8z" />
      <path d="M7.4 16.8h9.4l1.6 2.1v1.7H5.8v-1.7z" />
      <path d="M12.8 2.4l1.1 2.2M17.2 3l-.8 2.2M9 3.2l1.3 1.9" {...line} strokeWidth={1.2} />
    </g>
  );
}

function Stag() {
  return (
    <g>
      <path d="M9.6 11.4c.4-.9 1.4-1.4 2.4-1.4s2 .5 2.4 1.4l-.6 3.7-1 4.9c-.2.6-.5.9-.8.9s-.6-.3-.8-.9l-1-4.9z" fill="currentColor" />
      <path d="M9.7 11.6 7.4 10.6M14.3 11.6l2.3-1" {...line} strokeWidth={2} />
      <path d="M10.2 10.4C8.4 8.6 6.8 7.6 5.8 4.6M7.8 8.2 4 7.6M6.4 5.9l.8-3.1M13.8 10.4c1.8-1.8 3.4-2.8 4.4-5.8M16.2 8.2l3.8-.6M17.6 5.9l-.8-3.1" {...line} />
    </g>
  );
}

function Horse() {
  return (
    <g fill="currentColor">
      <path d="M7.2 21.4c-.4-2.4.2-4.6 1.5-6.4-1.6-.3-3.4-.4-4.6.6L2.6 13c1.4-1.8 3.4-3.4 5-5.4 1-1.3 1.6-2.8 1.8-4.4l1.4 1.8 1-2.4 1.1 2.2c3.6.6 6.4 3.6 7.2 7.6.6 3 .2 6.2-.6 9z" />
      <circle cx="9.8" cy="8.6" r=".9" fill="var(--emblem-bg, #000)" />
      <path d="M13.6 5.6c2 1 3.4 3 4 5.6M14.6 8.2c1.6 1 2.6 2.6 2.9 4.6" fill="none" stroke="var(--emblem-bg, #000)" strokeWidth={0.9} strokeLinecap="round" />
    </g>
  );
}

function Lantern() {
  return (
    <g>
      <path d="M12 1.8a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4z" {...line} strokeWidth={1.3} />
      <path d="M7.6 7.6 9 5.4h6l1.4 2.2z" fill="currentColor" />
      <path d="M7.8 8.4h8.4v9.4H7.8z" {...line} strokeWidth={1.5} />
      <path d="M12 10.2c1.3 1.5 2 2.6 2 3.8a2 2 0 0 1-4 0c0-1.2.7-2.3 2-3.8z" fill="currentColor" />
      <path d="M6.6 18.4h10.8l-1 2.6H7.6z" fill="currentColor" />
    </g>
  );
}

function Wave() {
  return (
    <g>
      <path d="M2.6 14.6c2.4 0 3.4-1.6 4.4-4.2 1.2-3.2 3.4-5.6 7-5.6 3.2 0 5.4 2 5.4 4.6 0 1.9-1.4 3.2-3.2 3.2-1.6 0-2.6-1-2.6-2.4 0-.9.6-1.6 1.4-1.8" {...line} strokeWidth={1.9} />
      <path d="M2.4 18.4c1.6 0 2.4-1 3.6-1s2 1 3.6 1 2.4-1 3.6-1 2 1 3.6 1 2.4-1 3.6-1M4 21.6c1.2 0 1.8-.8 2.8-.8s1.6.8 2.8.8 1.8-.8 2.8-.8 1.6.8 2.8.8" {...line} strokeWidth={1.4} />
    </g>
  );
}

function Wheat() {
  const ear = (x: number, y: number, r: number) => (
    <ellipse cx={x} cy={y} rx="1.05" ry="1.9" transform={`rotate(${r} ${x} ${y})`} fill="currentColor" />
  );
  return (
    <g>
      <path d="M12 21.6V7.4M12 15.2 7.4 6.8M12 15.2l4.6-8.4M12 15.2 9 21M12 15.2 15 21" {...line} strokeWidth={1.3} />
      {ear(12, 3.6, 0)}
      {ear(10.4, 6.4, -28)}
      {ear(13.6, 6.4, 28)}
      {ear(6.4, 4.6, -30)}
      {ear(17.6, 4.6, 30)}
      {ear(5.2, 7.4, -62)}
      {ear(18.8, 7.4, 62)}
      <path d="M9.2 14.2h5.6v2H9.2z" fill="currentColor" />
    </g>
  );
}

function Crescent() {
  return (
    <g fill="currentColor">
      <path d="M14.6 2.6a9.6 9.6 0 1 0 6.8 15.2A8 8 0 0 1 14.6 2.6z" />
      <path d="M17.6 5.2l.7 1.7 1.8.2-1.4 1.2.4 1.8-1.5-1-1.6 1 .5-1.8-1.4-1.2 1.8-.2z" />
    </g>
  );
}

export const EMBLEM_GLYPHS: Record<EmblemKey, () => ReactElement> = {
  scales: Scales,
  anvil: Anvil,
  stag: Stag,
  horse: Horse,
  lantern: Lantern,
  wave: Wave,
  wheat: Wheat,
  crescent: Crescent,
};

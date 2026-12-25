import { useId, type ReactNode } from 'react';
import type { CoverColor, CoverIllustration } from '../../../shared/schemas/cover.ts';

/*
 * The built-in covers, drawn here as vector art so that nothing is loaded from outside and no
 * picture has to be stored with the book. Each is 200×300; the upper third stays calm for the title.
 */

export const COLOR_COVERS: Record<CoverColor, { background: string; foreground: string }> = {
  ink: { background: '#262a33', foreground: '#f4efe4' },
  navy: { background: '#243b60', foreground: '#f4efe4' },
  teal: { background: '#1f5e66', foreground: '#f4efe4' },
  pine: { background: '#31513f', foreground: '#f4efe4' },
  ochre: { background: '#9a6a1f', foreground: '#fff8ea' },
  wine: { background: '#76303a', foreground: '#f8ecdf' },
  plum: { background: '#563052', foreground: '#f6ebf0' },
  paper: { background: '#ece3cf', foreground: '#3a2f22' },
};

/** The title colour that reads on each illustration. */
export const ART_TITLE_COLORS: Record<CoverIllustration, string> = {
  lighthouse: '#f6efdd',
  mountains: '#2f3440',
  moon: '#f4eedc',
  forest: '#eef3df',
  city: '#fdf1e2',
  waves: '#1f2f4d',
  desert: '#fff3e0',
  blossom: '#33261f',
};

type Stops = [number, string][];

/** A top-to-bottom wash. Its id is per instance: the same art can be on the page many times. */
function Sky({ id, stops }: { id: string; stops: Stops }) {
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          {stops.map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </linearGradient>
      </defs>
      <rect width="200" height="300" fill={`url(#${id})`} />
    </>
  );
}

function Stars({ points, fill }: { points: [number, number, number][]; fill: string }) {
  return (
    <g fill={fill}>
      {points.map(([x, y, r]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={r} opacity={r > 1 ? 0.95 : 0.6} />
      ))}
    </g>
  );
}

const ART: Record<CoverIllustration, (id: string) => ReactNode> = {
  lighthouse: (id) => (
    <>
      <Sky
        id={id}
        stops={[
          [0, '#101a33'],
          [0.55, '#23405f'],
          [1, '#4b7d86'],
        ]}
      />
      <Stars
        fill="#fdf6de"
        points={[
          [20, 24, 1.2],
          [52, 112, 0.8],
          [172, 30, 1.4],
          [150, 118, 0.8],
          [32, 140, 1],
          [186, 92, 0.9],
          [90, 16, 0.8],
          [14, 80, 0.7],
        ]}
      />
      <path d="M126 150 L-10 112 L-10 196 Z" fill="#ffe9a8" opacity="0.2" />
      <path d="M126 150 L210 128 L210 176 Z" fill="#ffe9a8" opacity="0.14" />
      <rect y="232" width="200" height="68" fill="#1b3350" />
      <path
        d="M0 246 q12 -6 24 0 t24 0 t24 0 t24 0 M18 266 q12 -6 24 0 t24 0 t24 0 M6 286 q12 -6 24 0 t24 0 t24 0 t24 0"
        fill="none"
        stroke="#7fb0b4"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.55"
      />
      <path d="M84 244 C96 214 112 208 130 210 C150 208 166 222 176 244 Z" fill="#0d1526" />
      <path d="M115 212 L120 157 L134 157 L139 212 Z" fill="#f3ead6" />
      <path d="M117.5 185 L136.5 185 L137.7 199 L116.3 199 Z" fill="#b5523f" />
      <rect x="116" y="153" width="22" height="4" fill="#0d1526" />
      <rect x="120" y="141" width="14" height="12" fill="#ffe39a" />
      <path d="M117 141 L127 130 L137 141 Z" fill="#b5523f" />
    </>
  ),
  mountains: (id) => (
    <>
      <Sky
        id={id}
        stops={[
          [0, '#f6ead3'],
          [0.6, '#f1cfae'],
          [1, '#d9b3a2'],
        ]}
      />
      <circle cx="138" cy="140" r="26" fill="#c95a41" />
      <path
        d="M0 190 L34 158 L58 176 L96 134 L140 184 L168 162 L200 188 V300 H0 Z"
        fill="#a9a7b4"
        opacity="0.8"
      />
      <path d="M0 222 L44 180 L78 214 L120 172 L162 218 L200 196 V300 H0 Z" fill="#6f7689" />
      <path d="M0 258 C30 230 56 224 84 246 C112 266 146 216 200 236 V300 H0 Z" fill="#424b60" />
      <path d="M0 278 C52 258 96 292 140 272 C164 262 184 266 200 272 V300 H0 Z" fill="#272e40" />
      <path
        d="M46 134 q5 -6 10 0 q5 -6 10 0 M70 150 q4 -5 8 0 q4 -5 8 0"
        fill="none"
        stroke="#3c4254"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </>
  ),
  moon: (id) => (
    <>
      <Sky
        id={id}
        stops={[
          [0, '#1c1b3a'],
          [0.7, '#3d3a6b'],
          [1, '#6a5c8d'],
        ]}
      />
      <Stars
        fill="#fff8e1"
        points={[
          [24, 36, 1.2],
          [170, 22, 1],
          [182, 130, 1.3],
          [36, 150, 0.8],
          [62, 18, 0.7],
          [16, 110, 0.9],
          [150, 104, 0.7],
        ]}
      />
      <circle cx="104" cy="182" r="58" fill="#f6ebc9" />
      <circle cx="86" cy="166" r="9" fill="#e6d7ab" opacity="0.7" />
      <circle cx="124" cy="190" r="6" fill="#e6d7ab" opacity="0.7" />
      <circle cx="102" cy="208" r="4" fill="#e6d7ab" opacity="0.7" />
      <path d="M0 262 C40 222 92 224 132 246 C158 260 182 252 200 240 V300 H0 Z" fill="#141329" />
      <path
        d="M58 240 C60 220 60 208 57 196 M58 214 C50 208 46 202 44 194 M59 206 C68 200 72 194 74 186"
        fill="none"
        stroke="#141329"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      <g fill="#141329">
        <circle cx="56" cy="190" r="11" />
        <circle cx="43" cy="191" r="8" />
        <circle cx="74" cy="183" r="9" />
        <circle cx="64" cy="180" r="8" />
      </g>
    </>
  ),
  forest: (id) => (
    <>
      <Sky
        id={id}
        stops={[
          [0, '#13271f'],
          [0.6, '#2b5443'],
          [1, '#6f9471'],
        ]}
      />
      <g fill="#5d8566" opacity="0.75">
        <path d="M20 150 L42 224 H-2 Z M66 162 L86 228 H46 Z M112 146 L136 224 H88 Z M160 158 L182 228 H138 Z M196 150 L218 224 H174 Z" />
      </g>
      <g fill="#2f5542">
        <path d="M4 178 L32 262 H-24 Z M54 170 L84 266 H24 Z M146 174 L176 264 H116 Z M192 182 L218 262 H166 Z M100 192 L124 264 H76 Z" />
      </g>
      <g fill="#10241b">
        <path d="M24 206 L58 300 H-10 Z M176 196 L212 300 H140 Z M76 236 L100 300 H52 Z M124 228 L150 300 H98 Z" />
        <rect y="284" width="200" height="16" />
      </g>
      <Stars
        fill="#ffe58a"
        points={[
          [88, 216, 2],
          [110, 244, 1.4],
          [64, 252, 1.6],
          [138, 204, 1.3],
          [100, 176, 1],
          [154, 250, 1.8],
          [40, 190, 0.9],
        ]}
      />
    </>
  ),
  city: (id) => (
    <>
      <Sky
        id={id}
        stops={[
          [0, '#35284f'],
          [0.5, '#8a4a6b'],
          [0.8, '#e58a5e'],
          [1, '#f4b877'],
        ]}
      />
      <circle cx="56" cy="196" r="22" fill="#ffd59a" opacity="0.9" />
      <path
        d="M0 222 h22 v-30 h18 v18 h16 v-44 h10 v-12 h8 v12 h10 v58 h20 v-34 h24 v20 h18 v-48 h22 v34 h14 v-18 h18 V300 H0 Z"
        fill="#5c3658"
      />
      <path
        d="M0 252 h30 v-22 l16 -12 l16 12 v30 h22 v-40 h28 v26 h20 l18 -16 l18 16 v-30 h24 v18 h8 V300 H0 Z"
        fill="#231a33"
      />
      <g fill="#ffd27d">
        <path d="M8 262h6v8h-6z M38 236h6v8h-6z M48 236h6v8h-6z M92 228h6v8h-6z M104 244h6v8h-6z M132 254h6v8h-6z M150 254h6v8h-6z M178 238h6v8h-6z M62 274h6v8h-6z M118 276h6v8h-6z M164 276h6v8h-6z" />
      </g>
    </>
  ),
  waves: (id) => (
    <>
      <Sky
        id={id}
        stops={[
          [0, '#f3ead5'],
          [1, '#eadbbd'],
        ]}
      />
      <circle cx="100" cy="158" r="34" fill="#c4452f" />
      <path
        d="M0 192 C30 172 52 170 78 188 C104 206 128 176 152 176 C172 176 188 188 200 192 V300 H0 Z"
        fill="#7f9cb5"
      />
      <path
        d="M0 224 C26 204 56 206 80 222 C106 240 126 204 156 206 C176 208 190 220 200 224 V300 H0 Z"
        fill="#46688c"
      />
      <path
        d="M0 252 C34 232 60 240 86 256 C114 272 138 234 168 240 C184 242 194 250 200 254 V300 H0 Z"
        fill="#22395c"
      />
      <path
        d="M10 214 q16 -12 34 -2 M112 222 q14 -18 40 -12 M24 270 q20 -16 46 -4 M120 276 q18 -20 48 -14"
        fill="none"
        stroke="#f3ead5"
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.75"
      />
    </>
  ),
  desert: (id) => (
    <>
      <Sky
        id={id}
        stops={[
          [0, '#3b2b52'],
          [0.45, '#a4506a'],
          [0.75, '#e99a63'],
          [1, '#f3c27d'],
        ]}
      />
      <Stars
        fill="#fff3d6"
        points={[
          [28, 28, 1.1],
          [166, 20, 1.3],
          [108, 112, 0.8],
          [184, 100, 0.9],
          [56, 98, 0.7],
          [14, 130, 0.8],
        ]}
      />
      <circle cx="146" cy="164" r="17" fill="#ffe3b0" />
      <path d="M0 214 C44 180 78 186 118 212 C150 232 178 208 200 196 V300 H0 Z" fill="#c9744a" />
      <path d="M0 250 C36 246 66 214 108 224 C146 234 166 262 200 250 V300 H0 Z" fill="#94492f" />
      <path d="M0 282 C52 252 112 262 200 290 V300 H0 Z" fill="#5a2a22" />
      <g fill="#2f1716">
        <circle cx="90" cy="214" r="3.4" />
        <path d="M86 219 q4 -4 8 0 l4 16 h-4 l-2 -7 l-3 8 h-4 l2 -10 z" />
        <path d="M95 221 l5 16 h-1.6 l-4.6 -15 z" />
      </g>
    </>
  ),
  blossom: (id) => (
    <>
      <Sky
        id={id}
        stops={[
          [0, '#f6efe0'],
          [1, '#e9ddc6'],
        ]}
      />
      <circle cx="62" cy="168" r="30" fill="#e7b9a0" opacity="0.55" />
      <g fill="none" stroke="#3a2a24" strokeLinecap="round">
        <path d="M206 290 C160 268 150 236 118 220 C92 207 78 214 52 196" strokeWidth="6" />
        <path d="M140 240 C128 214 132 196 148 170 C154 160 152 150 160 138" strokeWidth="3.6" />
        <path d="M100 213 C92 194 96 184 88 170" strokeWidth="2.6" />
        <path d="M170 262 C150 268 130 266 112 278" strokeWidth="2.6" />
        <path d="M149 170 C166 164 176 168 188 158" strokeWidth="2.2" />
      </g>
      {(
        [
          [52, 196, 7],
          [88, 170, 8],
          [160, 138, 7],
          [188, 158, 6],
          [146, 176, 9],
          [112, 278, 7],
          [118, 222, 9],
          [134, 204, 6],
          [76, 206, 5],
          [166, 262, 6],
        ] as const
      ).map(([x, y, r]) => (
        <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
          {[0, 72, 144, 216, 288].map((turn) => (
            <circle
              key={turn}
              cx="0"
              cy={-r * 0.62}
              r={r * 0.55}
              fill="#bf4a46"
              transform={`rotate(${turn})`}
            />
          ))}
          <circle r={r * 0.28} fill="#f4d27a" />
        </g>
      ))}
      <rect x="20" y="256" width="18" height="18" rx="2" fill="#b03a2e" />
      <path d="M24 261h10 M24 265h10 M24 269h10 M29 259v12" stroke="#f6efe0" strokeWidth="1.3" />
    </>
  ),
};

export function CoverArt({ art, className }: { art: CoverIllustration; className?: string }) {
  const id = useId();
  return (
    <svg
      className={className}
      viewBox="0 0 200 300"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      {ART[art](id)}
    </svg>
  );
}

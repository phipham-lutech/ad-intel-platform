import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";

import type { CSSProperties } from "react";

const SOURCES = [
  { name: "Meta Ads", color: "var(--platform-meta)", spend: "$12.4K", pct: 100, y: 52 },
  { name: "Google Ads", color: "var(--platform-google)", spend: "$8.1K", pct: 65, y: 199 },
  { name: "TikTok Ads", color: "var(--platform-tiktok)", spend: "$5.6K", pct: 45, y: 346 },
];

const CARD_X = 16;
const CARD_W = 200;
const CARD_H = 62;
const TRACK_W = 172;

const MERGE_TO = { x: 268, y: 230 };
const SPLIT_FROM = { x: 412, y: 230 };

const MARK_BLOCKS = [
  { x: 9, y: 1, w: 8, h: 8, fill: "var(--logo-light)", dx: 0, dy: -60 },
  { x: 0, y: 10, w: 8, h: 8, fill: "var(--logo-deep)", dx: -60, dy: 0 },
  { x: 9, y: 10, w: 16, h: 8, fill: "var(--logo-mid)", dx: 60, dy: 0 },
  { x: 9, y: 19, w: 16, h: 7, fill: "var(--logo-deep)", dx: 0, dy: 60 },
];

const BARS = [38, 52, 46, 64, 78, 92];

const delay = (seconds: number): CSSProperties => ({ "--d": `${seconds}s` }) as CSSProperties;

export function LoginScene({ className }: { className?: string }) {
  const { t } = useTranslation("auth");
  return (
    <svg
      viewBox="0 0 680 440"
      className={cn("login-scene", className)}
      role="img"
      aria-label={t("login.scene.label")}
      style={{ fontFamily: "var(--font-ui)" }}
    >
      <defs>
        <filter id="login-card-shadow" x="-20%" y="-20%" width="140%" height="160%">
          <feDropShadow dx="0" dy="6" stdDeviation="9" floodColor="var(--brand-deep)" floodOpacity="0.09" />
        </filter>
      </defs>

      {SOURCES.map((source, index) => {
        const sx = CARD_X + CARD_W;
        const sy = source.y + CARD_H / 2;
        return (
          <path
            key={`merge-${source.name}`}
            className="scene-draw"
            style={delay(0.85 + index * 0.1)}
            d={`M${sx} ${sy} C ${sx + 28} ${sy}, ${MERGE_TO.x - 24} ${MERGE_TO.y}, ${MERGE_TO.x} ${MERGE_TO.y}`}
            pathLength={1}
            fill="none"
            stroke="var(--accent-light)"
            strokeWidth={1.75}
          />
        );
      })}
      <path
        className="scene-draw"
        style={delay(1.9)}
        d={`M${SPLIT_FROM.x} ${SPLIT_FROM.y} L 456 ${SPLIT_FROM.y}`}
        pathLength={1}
        fill="none"
        stroke="var(--accent-light)"
        strokeWidth={1.75}
      />

      {SOURCES.map((source, index) => (
        <g key={source.name} className="scene-pop" style={delay(0.1 + index * 0.15)}>
          <g transform={`translate(${CARD_X} ${source.y})`}>
            <rect
              width={CARD_W}
              height={CARD_H}
              rx="12"
              fill="var(--surface)"
              stroke="var(--primary-soft)"
              filter="url(#login-card-shadow)"
            />
            <circle cx="21" cy="23" r="5" fill={source.color} />
            <text x="34" y="27.5" fontSize="12.5" fontWeight="600" fill="var(--foreground)">
              {source.name}
            </text>
            <text
              x={CARD_W - 14}
              y="27.5"
              textAnchor="end"
              fontSize="11"
              fontWeight="600"
              fill="var(--foreground-muted)"
            >
              {source.spend}
            </text>
            <rect x="14" y="42" width={TRACK_W} height="5" rx="2.5" fill="var(--surface-muted)" />
            <rect
              className="scene-fill"
              style={delay(0.45 + index * 0.15)}
              x="14"
              y="42"
              width={(TRACK_W * source.pct) / 100}
              height="5"
              rx="2.5"
              fill={source.color}
            />
          </g>
        </g>
      ))}

      <circle cx={MERGE_TO.x} cy={MERGE_TO.y} r="4" fill="var(--surface)" stroke="var(--accent)" strokeWidth="1.75" />
      <g transform="translate(286 167) scale(4.85)">
        {MARK_BLOCKS.map((block, index) => (
          <rect
            key={index}
            className="scene-snap"
            style={{ ...delay(1.3 + index * 0.1), "--dx": `${block.dx}px`, "--dy": `${block.dy}px` } as CSSProperties}
            x={block.x}
            y={block.y}
            width={block.w}
            height={block.h}
            fill={block.fill}
          />
        ))}
      </g>
      <circle
        cx={SPLIT_FROM.x}
        cy={SPLIT_FROM.y}
        r="4"
        fill="var(--surface)"
        stroke="var(--accent)"
        strokeWidth="1.75"
      />
      <g className="scene-pop" style={delay(1.75)}>
        <text x="349" y="324" textAnchor="middle" fontSize="13.5" fontWeight="700" fill="var(--foreground)">
          Ads Analytics
        </text>
      </g>

      <g className="scene-pop" style={delay(2.05)}>
        <g transform="translate(456 120)">
          <rect
            width="208"
            height="220"
            rx="16"
            fill="var(--surface)"
            stroke="var(--primary-soft)"
            filter="url(#login-card-shadow)"
          />
          <text x="16" y="34" fontSize="13" fontWeight="700" fill="var(--foreground)">
            {t("login.scene.overview")}
          </text>
          <rect x="128" y="18" width="64" height="22" rx="11" fill="var(--primary-soft)" />
          <text x="160" y="33" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--primary-soft-fg)">
            ROAS D7
          </text>
          <text x="16" y="74" fontSize="24" fontWeight="700" fill="var(--foreground)">
            2.4x
          </text>
          {BARS.map((height, index) => (
            <rect
              key={index}
              className="scene-rise"
              style={delay(2.3 + index * 0.07)}
              x={16 + index * 30}
              y={158 - height * 0.7}
              width="20"
              height={height * 0.7}
              rx="3"
              fill={index === BARS.length - 1 ? "var(--primary)" : "var(--accent-light)"}
            />
          ))}
          <line x1="16" y1="176" x2="192" y2="176" stroke="var(--surface-muted)" />
          <text x="16" y="202" fontSize="11.5" fill="var(--foreground-muted)">
            {t("login.scene.recommendation")}
          </text>
          <rect x="138" y="188" width="54" height="20" rx="4" fill="var(--success-soft)" />
          <text x="165" y="202" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--success)">
            winner
          </text>
        </g>
      </g>
    </svg>
  );
}

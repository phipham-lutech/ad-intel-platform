export function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 -5 132 132" aria-hidden="true" className="shrink-0">
      <rect x="36" y="0" width="32" height="38" fill="var(--logo-light)" />
      <rect x="0" y="42" width="32" height="38" fill="var(--logo-deep)" />
      <rect x="36" y="42" width="64" height="38" fill="var(--logo-mid)" />
      <rect x="36" y="84" width="96" height="38" fill="var(--logo-deep)" />
    </svg>
  );
}

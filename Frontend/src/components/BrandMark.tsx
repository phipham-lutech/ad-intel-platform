export function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true" className="shrink-0">
      <rect x="9" y="1" width="8" height="8" fill="var(--accent-light)" />
      <rect x="0" y="10" width="8" height="8" fill="var(--primary)" />
      <rect x="9" y="10" width="16" height="8" fill="var(--accent)" />
      <rect x="9" y="19" width="16" height="7" fill="var(--primary)" />
    </svg>
  );
}

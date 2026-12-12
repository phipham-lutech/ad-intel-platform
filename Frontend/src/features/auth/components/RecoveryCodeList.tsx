export function RecoveryCodeList({ codes }: { codes: readonly string[] }) {
  return (
    <ul className="grid grid-cols-1 gap-x-6 gap-y-1 rounded-control border border-border bg-surface-muted p-3 font-mono text-table sm:grid-cols-2">
      {codes.map((code) => (
        <li key={code} className="tabular-nums">
          {code}
        </li>
      ))}
    </ul>
  );
}

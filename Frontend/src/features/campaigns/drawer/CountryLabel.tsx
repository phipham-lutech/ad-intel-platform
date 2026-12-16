import { useCountryName } from "./countryName";

export function CountryLabel({ code }: { code: string }) {
  const nameOf = useCountryName();
  const name = nameOf(code);
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <span className="num w-6 shrink-0 !text-left text-caption text-foreground-muted">{code.toUpperCase()}</span>
      <span className="max-w-40 truncate" title={name}>
        {name}
      </span>
    </span>
  );
}

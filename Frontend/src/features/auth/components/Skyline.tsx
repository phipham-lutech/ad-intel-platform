import { cn } from "../../../components/cn";

const HEIGHTS = [2, 3, 2, 4, 3, 5, 4, 6, 7] as const;
const TONES = ["bg-logo-light", "bg-logo-mid", "bg-primary-soft-fg"] as const;
const WHITE_COLUMN = 5;

// Block 0 is the top of a column. The tallest column ends in yellow, the peak in the middle in white.
const toneOf = (column: number, block: number): string => {
  if (block === 0 && column === HEIGHTS.length - 1) return "bg-sun";
  if (block === 0 && column === WHITE_COLUMN) return "bg-white";
  return TONES[(column * 2 + block * 3) % TONES.length] ?? TONES[0];
};

export function Skyline({ className }: { className?: string | undefined }) {
  return (
    <div aria-hidden="true" className={cn("grid grid-cols-9 items-end gap-[7px]", className)}>
      {HEIGHTS.map((height, column) => (
        <div key={column} className="grid gap-[7px]">
          {Array.from({ length: height }, (_, block) => (
            <span key={block} className={cn("aspect-[1.05] rounded-badge", toneOf(column, block))} />
          ))}
        </div>
      ))}
    </div>
  );
}

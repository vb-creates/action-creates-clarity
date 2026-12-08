import Link from "next/link";
import { itemHref, type QueueItem } from "./queue-items";

function PagerLink({ item, label, hotkey }: { item: QueueItem | undefined; label: string; hotkey: string }) {
  const hint = <span className="kbd">{hotkey.toUpperCase()}</span>;
  if (!item) {
    return (
      <button type="button" className="btn btn-sm" disabled>
        {label} {hint}
      </button>
    );
  }
  return (
    <Link href={itemHref(item)} scroll={false} className="btn btn-sm" data-hotkey={hotkey}>
      {label} {hint}
    </Link>
  );
}

/** "3 of 9" with Previous (k) and Next (j), above the selected person. */
export function QueuePager({ items, selected }: { items: QueueItem[]; selected: QueueItem }) {
  return (
    <div className="row-between qu-pager">
      <span className="tiny muted num">
        {selected.index + 1} of {items.length}
      </span>
      <span className="row-tight">
        <PagerLink item={items[selected.index - 1]} label="Previous" hotkey="k" />
        <PagerLink item={items[selected.index + 1]} label="Next" hotkey="j" />
      </span>
    </div>
  );
}

import Link from "next/link";
import { itemHref, nextLabel, SECTION_TITLES, timing, type QueueItem, type QueueSection } from "./queue-items";
import { ScrollToSelected } from "./scroll-to-selected";

const SECTION_ORDER: QueueSection[] = ["hot", "replies", "dms"];

export function QueueAvatar({ name, handle, avatarUrl }: { name: string; handle: string; avatarUrl: string }) {
  if (avatarUrl) {
    // Remote X avatars of any size; next/image would need every host configured.
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="avatar" src={avatarUrl} alt="" referrerPolicy="no-referrer" />;
  }
  return (
    <span className="avatar" aria-hidden="true">
      {(name || handle).charAt(0).toUpperCase()}
    </span>
  );
}

function QueueRow({ item, selected, today }: { item: QueueItem; selected: boolean; today: string }) {
  const { person } = item;
  const hot = item.section === "hot";
  return (
    <Link
      href={itemHref(item)}
      scroll={false}
      className="list-item qu-row"
      aria-current={selected ? "true" : undefined}
      data-queue-item={person.id}
    >
      <QueueAvatar name={person.name} handle={person.handle} avatarUrl={person.avatarUrl} />
      <span className="grow">
        <span className="row-between qu-line">
          <span className="person-name truncate">{person.name || `@${person.handle}`}</span>
          <span className={hot ? "qu-next qu-next-hot" : "qu-next"}>
            {hot && <span className="qu-dot" aria-hidden="true" />}
            {nextLabel(item)}
          </span>
        </span>
        <span className="row-between qu-line">
          <span className="person-handle truncate">@{person.handle}</span>
          <span className="tiny muted num">{timing(item, today)}</span>
        </span>
      </span>
    </Link>
  );
}

export function QueueList({ items, selectedId, today }: { items: QueueItem[]; selectedId: number | null; today: string }) {
  return (
    <section className="card card-flush" aria-label="Queue">
      {SECTION_ORDER.map((section) => {
        const rows = items.filter((item) => item.section === section);
        if (rows.length === 0) return null;
        return (
          <div key={section}>
            <h2 className="section-title qu-group">
              {SECTION_TITLES[section]} <span className={section === "hot" ? "count count-hot" : "count"}>{rows.length}</span>
            </h2>
            <div className="list">
              {rows.map((item) => (
                <QueueRow key={item.person.id} item={item} selected={item.person.id === selectedId} today={today} />
              ))}
            </div>
          </div>
        );
      })}
      <ScrollToSelected id={selectedId} />
    </section>
  );
}

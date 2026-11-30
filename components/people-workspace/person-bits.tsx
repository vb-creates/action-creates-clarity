import { STAGE_LABELS, type Person, type Stage } from "@/lib/people-workspace/types";
const PILL_CLASS: Partial<Record<Stage, string>> = {
    talking: "pill pill-hot",
    in_dms: "pill pill-blue",
    won: "pill pill-good",
};
const AVATAR_SIZE = { sm: "avatar avatar-sm", md: "avatar", lg: "avatar avatar-lg" } as const;
export function Avatar({ person, size = "md", }: {
    person: Pick<Person, "name" | "handle" | "avatarUrl">;
    size?: keyof typeof AVATAR_SIZE;
}) {
    if (person.avatarUrl) {
        return <img className={AVATAR_SIZE[size]} src={person.avatarUrl} alt="" referrerPolicy="no-referrer"/>;
    }
    return (<span className={AVATAR_SIZE[size]} aria-hidden="true">
      {(person.name || person.handle).charAt(0).toUpperCase()}
    </span>);
}
export function stageLabel(stage: Stage, wonLabel: string): string {
    return stage === "won" ? wonLabel : STAGE_LABELS[stage];
}
export function StagePill({ stage, wonLabel }: {
    stage: Stage;
    wonLabel: string;
}) {
    return <span className={PILL_CLASS[stage] ?? "pill"}>{stageLabel(stage, wonLabel)}</span>;
}
/** The key hint shown after a button label. The button itself carries aria-keyshortcuts. */
export function Kbd({ k }: {
    k: string;
}) {
    return (<span className="kbd" aria-hidden="true">
      {k}
    </span>);
}

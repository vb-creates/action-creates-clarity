"use client";
import { useEffect } from "react";
const SIDE_BY_SIDE = "(min-width: 901px)";
/**
 * Keeps the selected row of a list in view as j and k move through it. Only when the
 * list sits beside the detail pane: on phones the selected post is shown above the list.
 */
export function ScrollToCurrent({ listId, selected }: {
    listId: string;
    selected: number | null;
}) {
    useEffect(() => {
        if (selected === null || !window.matchMedia(SIDE_BY_SIDE).matches)
            return;
        document.getElementById(listId)?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
    }, [listId, selected]);
    return null;
}

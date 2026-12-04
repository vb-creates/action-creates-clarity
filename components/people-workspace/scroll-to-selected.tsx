"use client";
import { useEffect } from "react";
/** Keeps the selected queue row on screen as j and k move through the list. */
export function ScrollToSelected({ id }: {
    id: number | null;
}) {
    useEffect(() => {
        if (id === null)
            return;
        document.querySelector(`[data-queue-item="${id}"]`)?.scrollIntoView({ block: "nearest" });
    }, [id]);
    return null;
}

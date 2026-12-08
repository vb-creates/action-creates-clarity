// Small shared shapes for the people screens. No Node imports: client components use this file.

export const DM_KINDS = ["dm1", "dm2", "ask"] as const;

export type DmKind = (typeof DM_KINDS)[number];

/** Result of saving a pasted post link. `error` is empty when it worked. */
export interface AddPostState {
  error: string;
}

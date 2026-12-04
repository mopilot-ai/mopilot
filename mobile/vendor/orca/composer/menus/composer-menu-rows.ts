// Why: the menu is a plain ScrollView right above a streaming transcript, so it mounts a bounded
// number of rows; typing narrows the rest.
export const MENU_ROWS_PER_GROUP = 10

/** A command or skill the `/` menu lists. */
export type ComposerPickerItem =
  | {
      kind: 'command'
      id: string
      name: string
      /** Exactly what a pick inserts — the form the agent invokes. */
      token: string
      description?: string
      /** How the provider says the command is invoked, e.g. `<objective>`. */
      argumentHint?: string
      /** What a screen reader says for the row. */
      label: string
    }
  | {
      kind: 'skill'
      id: string
      name: string
      token: string
      description: string | null
      argumentHint?: string
      /** Distinguishes same-named reported files. */
      location?: string
      label: string
    }

/** A row of the `@` menu: a file or folder of the project, or another chat. */
export type ComposerMentionItem =
  | { kind: 'file'; id: string; path: string; label: string }
  | { kind: 'chat'; id: string; title: string; label: string }

export type ComposerMenuRow = ComposerPickerItem | ComposerMentionItem

export function boundedMenuItems(items: readonly ComposerPickerItem[]): ComposerPickerItem[] {
  const counts = { command: 0, skill: 0 }
  return items.filter((item) => ++counts[item.kind] <= MENU_ROWS_PER_GROUP)
}

// If narrowing leaves no rows, show all: idle chats may report skills as plain commands.
export function narrowedMenuItems(
  items: ComposerPickerItem[],
  kind: ComposerPickerItem['kind'] | null
): ComposerPickerItem[] {
  const narrowed = kind ? items.filter((item) => item.kind === kind) : []
  return narrowed.length > 0 ? narrowed : items
}

export function leadingSkillToken(draft: string, skillTokens: ReadonlySet<string>): string | null {
  const space = draft.indexOf(' ')
  if (space <= 0) {
    return null
  }
  const token = draft.slice(0, space)
  return skillTokens.has(token) ? token : null
}

export function draftAfterSkillEdit(previous: string, next: string, skillToken: string): string {
  const lead = `${skillToken} `
  if (next.startsWith(lead)) {
    return next
  }
  const rest = previous.slice(lead.length)
  return next.length < previous.length && next.endsWith(rest) ? rest : next
}

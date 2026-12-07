// A menu as the backend parses it (MH-10, backend/src/services/menuFormatter.js).
// The menu itself is stored as text with a small Markdown subset:
// **bold**, _italic_, "- item" and "  - sub item" (2 spaces per level)

export type MenuInline =
  | {type: "text"; text: string}
  | {type: "bold" | "italic"; content: MenuInline[]}
  | {type: "line_break"};

export type MenuListItem = {content: MenuInline[]; children: MenuListItem[]};

export type MenuBlock =
  | {type: "paragraph"; content: MenuInline[]}
  | {type: "list"; items: MenuListItem[]};

// GET /api/slots/menus: a menu already used in some slot
export type PreviousMenu = {
  menu: string;
  menu_blocks: MenuBlock[];
  // start of the most recent slot using it
  last_used_at: string;
  used_in_slots: number;
};

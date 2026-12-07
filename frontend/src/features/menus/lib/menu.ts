import type {BookableSlot} from "../../../types";

// a slot has a menu to show when the backend parsed at least one block
export const hasMenu = (slot: Pick<BookableSlot, "menu_blocks">) =>
  (slot.menu_blocks?.length ?? 0) > 0;

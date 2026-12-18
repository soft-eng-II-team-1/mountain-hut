import type {Table} from "./table";
import type {MenuBlock} from "./menu";

// What GET /api/slots returns for each slot (dates are ISO strings)
export type Slot = {
  slot_id: string;
  date_time_start: string;
  date_time_end: string;
  tables: Table[];
  total_seats: number;
  // MH-10: the menu text (null if none) and the same menu parsed for display
  menu?: string | null;
  menu_blocks?: MenuBlock[];
};

// Body of POST / PUT /api/slots. table_ids replaces the whole list
// GET /api/slots/occupancy (MH-12, employees): booked and free seats of a slot
export type SlotOccupancy = {
  slot_id: string;
  date_time_start: string;
  date_time_end: string;
  total_seats: number;
  booked_seats: number;
  remaining_seats: number;
};

export type SlotInput = {
  date_time_start: string;
  date_time_end: string;
  table_ids: string[];
};

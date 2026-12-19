import {request} from "./client";
import type {
  PreviousMenu,
  Slot,
  SlotInput,
  SlotOccupancy,
  Table,
} from "../types";

// Slots that overlap [from, to)
export const getSlots = (from: Date, to: Date) => {
  const params = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
  });
  return request<Slot[]>(`/api/slots?${params}`);
};

// MH-12: booked and remaining seats of the slots that overlap [from, to)
export const getSlotsOccupancy = (from: Date, to: Date) => {
  const params = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
  });
  return request<SlotOccupancy[]>(`/api/slots/occupancy?${params}`);
};

// one slot with its tables and their seats (public)
export const getSlot = (slotId: string) => request<Slot>(`/api/slots/${slotId}`);

export const createSlot = (data: SlotInput) =>
  request<Slot>("/api/slots", "POST", data);

export const updateSlot = (slotId: string, data: SlotInput) =>
  request<Slot>(`/api/slots/${slotId}`, "PUT", data);

// All tables of the hut, to pick from when assigning them to a slot
export const getAllTables = () => request<Table[]>("/api/tables");

// MH-09: replace all the slots of the target week with a copy of the source week.
// Weeks are given by their Monday ("YYYY-MM-DD"); the target must be a future week.
// 409 when the target week has reservations, 422 when the source week has no slots
export const copyWeek = (sourceWeekStart: string, targetWeekStart: string) =>
  request<{week_start: string; slots: Slot[]}>("/api/slots/copy-week", "POST", {
    source_week_start: sourceWeekStart,
    target_week_start: targetWeekStart,
  });

// MH-10: set or replace the menu of a slot that has not started yet
export const saveMenu = (slotId: string, menu: string) =>
  request<Slot>(`/api/slots/${slotId}/menu`, "PUT", {menu});

// MH-10: remove the menu of a slot that has not started yet
export const deleteMenu = (slotId: string) =>
  request<void>(`/api/slots/${slotId}/menu`, "DELETE");

// MH-10: menus already used in some slot, most recently used first
export const getPreviousMenus = () =>
  request<PreviousMenu[]>("/api/slots/menus");

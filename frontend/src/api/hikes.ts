import {request} from "./client";
import type {
  ActiveHike,
  CompletedHike,
  Hike,
  HikeInput,
  HikeNotification,
  HikeParty,
  OverdueHike,
  PopularHike,
} from "../types";

// MH-20: predefined routes of the hut
export const getPopularHikes = () =>
  request<PopularHike[]>("/api/hikes/popular");

// MH-20: register a planned hike. 409 when it overlaps another hike of the hiker
export const registerHike = (data: HikeInput) =>
  request<Hike>("/api/hikes", "POST", data);

// MH-22: the first hike of the hiker not completed yet (started or not), null if none
export const getCurrentHike = () => request<Hike | null>("/api/hikes/current");

// MH-22: confirm the safe arrival. On a hike not started yet it cancels it
export const confirmSafeArrival = (hikeId: string) =>
  request<CompletedHike>(`/api/hikes/${hikeId}/complete`, "PATCH");

// MH-23: update party size and companions, only before departure
export const updateHikeParty = (hikeId: string, data: HikeParty) =>
  request<Hike>(`/api/hikes/${hikeId}/party`, "PATCH", data);

// MH-21 (employees): hikes that have started and are not completed yet,
// the ones expected back first on top
export const getActiveHikes = () => request<ActiveHike[]>("/api/hikes/active");

// MH-25 (wardens): hikes past their expected return, with party and emergency details
export const getOverdueHikes = () =>
  request<OverdueHike[]>("/api/hikes/overdue");

// MH-24 (staff): overdue and safe-return alerts nobody has closed yet
export const getHikeNotifications = () =>
  request<HikeNotification[]>("/api/hikes/notifications");

// MH-24: closing the pop-up marks the alert as read for all the staff
export const markHikeNotificationRead = (notificationId: string) =>
  request<{notification_id: string; read_at: string}>(
    `/api/hikes/notifications/${notificationId}/read`,
    "PATCH",
  );

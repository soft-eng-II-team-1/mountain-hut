import {useEffect, useRef} from "react";
import {useNavigate} from "react-router";
import {getHikeNotifications, markHikeNotificationRead} from "../../../api/hikes";
import {toast} from "../../../components/popup";
import type {HikeNotification} from "../../../types";
import {dateTime} from "./hikeDetails";

// the backend raises an alert at most once a minute, so this is plenty
const POLL_MS = 30_000;

// "overdue_3_hours" -> 3
const overdueHours = (n: HikeNotification) =>
  Number(n.stage.match(/\d+/)?.[0] ?? 0);

const markRead = (ids: string[]) =>
  Promise.allSettled(ids.map(markHikeNotificationRead));

// MH-24: pop-ups for the staff when a hiker is 2, 3, 4, 5 and 6 hours late,
// and when an overdue hiker gets back. The backend decides when an alert is
// due (and emails the warden); this only shows the unread ones.
// Mount once, in the staff layout, so it runs on every staff page.
export function useHikeAlerts(isWarden: boolean) {
  const navigate = useNavigate();
  // alerts already on screen or closed during this visit
  const seen = useRef(new Set<string>());
  // hike_id -> the open overdue pop-up and the alerts it stands for
  const open = useRef(new Map<string, {toastId: number; ids: string[]}>());

  useEffect(() => {
    let active = true;
    const seenIds = seen.current;
    const openAlerts = open.current;

    const closeOverdue = (hikeId: string) => {
      const prev = openAlerts.get(hikeId);
      if (!prev) return [];
      openAlerts.delete(hikeId);
      toast.dismiss(prev.toastId);
      return prev.ids;
    };

    const showOverdue = (alerts: HikeNotification[]) => {
      const {hike} = alerts[0];
      // a newer hour replaces the pop-up still open for the same hike
      const ids = [...closeOverdue(hike.hike_id), ...alerts.map((a) => a.notification_id)];
      const hours = Math.max(...alerts.map(overdueHours));
      const name = `${hike.hiker.name} ${hike.hiker.surname}`;
      const toastId = toast.warning(
        `${name} has not checked in from ${hike.destination}. ` +
          `Expected back ${dateTime(hike.date_time_end)}, now ${hours} hours late.`,
        {
          title: "Overdue hiker",
          duration: null,
          action: {
            label: isWarden ? "View emergency details" : "View active hikes",
            onClick: () =>
              navigate(
                isWarden ? `/admin/hikes/${hike.hike_id}/emergency` : "/admin/hikes",
              ),
          },
          onClose: () => {
            openAlerts.delete(hike.hike_id);
            void markRead(ids);
          },
        },
      );
      openAlerts.set(hike.hike_id, {toastId, ids});
    };

    const showReturned = (returned: HikeNotification, overdueIds: string[]) => {
      const {hike} = returned;
      // the emergency is over: its overdue alerts are no longer needed
      void markRead([...closeOverdue(hike.hike_id), ...overdueIds]);
      toast.success(
        `${hike.hiker.name} ${hike.hiker.surname} is back from ${hike.destination}. ` +
          "The emergency is resolved.",
        {
          title: "Hiker returned",
          duration: null,
          onClose: () => void markRead([returned.notification_id]),
        },
      );
    };

    const load = async () => {
      let alerts: HikeNotification[];
      try {
        alerts = await getHikeNotifications();
      } catch {
        return; // try again on the next round
      }
      if (!active) return;

      const fresh = alerts.filter((a) => !seenIds.has(a.notification_id));
      fresh.forEach((a) => seenIds.add(a.notification_id));

      const byHike = new Map<string, HikeNotification[]>();
      for (const a of fresh) {
        byHike.set(a.hike.hike_id, [...(byHike.get(a.hike.hike_id) ?? []), a]);
      }

      for (const hikeAlerts of byHike.values()) {
        const returned = hikeAlerts.find((a) => a.stage === "returned");
        const overdue = hikeAlerts.filter((a) => a.stage !== "returned");
        if (returned) {
          showReturned(returned, overdue.map((a) => a.notification_id));
        } else if (hikeAlerts[0].hike.completed) {
          // back already, but no "returned" alert was raised: nothing to warn about
          void markRead(overdue.map((a) => a.notification_id));
        } else {
          showOverdue(overdue);
        }
      }
    };

    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
      // leaving the staff area (e.g. logout): close the pop-ups without marking
      // them read, so they show again on the next login
      for (const {toastId} of openAlerts.values()) toast.dismiss(toastId);
      openAlerts.clear();
      seenIds.clear();
    };
  }, [isWarden, navigate]);
}

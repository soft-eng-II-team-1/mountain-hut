import {useEffect} from "react";
import {formatDate, formatTime} from "../../../lib/slotTime";
import type {BookableSlot} from "../../../types";
import MenuView from "./MenuView";

type Props = {
  slot: BookableSlot;
  onClose: () => void;
  // left out when the visitor cannot book (e.g. staff)
  onBook?: () => void;
  booking?: boolean;
};

// Menu of a time slot, opened from the home page availability check
export default function MenuModal({slot, onClose, onBook, booking}: Props) {
  // Escape closes the menu like the Close button
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="menu-title"
        className="flex max-h-[85vh] w-full max-w-md flex-col rounded-2xl bg-white p-6 text-[#23404d] shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-gray-300 pb-2 text-center">
          <h2 id="menu-title" className="text-2xl font-semibold">
            Menu
          </h2>
          <p className="text-xs">
            {formatDate(slot.date_time_start)},{" "}
            {formatTime(slot.date_time_start)} - {formatTime(slot.date_time_end)}
          </p>
        </div>

        <div className="mt-4 overflow-y-auto rounded-lg border border-gray-300 bg-[#e9eaec] p-4">
          <MenuView blocks={slot.menu_blocks ?? []} />
        </div>

        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg border border-[#24414f] px-5 py-1.5 text-sm font-semibold text-[#24414f] transition hover:bg-gray-100"
          >
            Close
          </button>
          {onBook && (
            <button
              type="button"
              onClick={onBook}
              disabled={booking}
              className="cursor-pointer rounded-lg bg-[#cc6000] px-5 py-1.5 text-sm font-semibold text-white shadow-md transition hover:bg-[#b35400] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {booking ? "Booking…" : "Book Now"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}


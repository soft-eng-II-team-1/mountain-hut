import {useEffect, useState} from "react";
import PageHeader from "../../admin/components/PageHeader";
import {
  deleteMenu,
  getPreviousMenus,
  getSlots,
  saveMenu,
} from "../../../api/slots";
import {toast} from "../../../components/popup";
import {
  dayRange,
  formatDate,
  mealOf,
  slotLabel,
  toInputDate,
} from "../../../lib/slotTime";
import type {PreviousMenu, Slot} from "../../../types";
import MenuEditor from "../components/MenuEditor";
import MenuView from "../components/MenuView";

const orangeButton =
  "cursor-pointer rounded-md bg-[#cc6000] px-6 py-2 text-sm font-semibold text-white transition hover:bg-[#b35400] disabled:cursor-not-allowed disabled:opacity-50";
const outlineButton =
  "cursor-pointer rounded-md border border-[#24414f] bg-white px-6 py-2 text-sm font-semibold text-[#24414f] transition hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50";
const dangerOutlineButton =
  "cursor-pointer rounded-md border border-[#8b0d0d] bg-white px-6 py-2 text-sm font-semibold text-[#8b0d0d] transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50";
const menuBox =
  "rounded-md border border-gray-300 bg-white px-4 py-3 shadow-sm";

// MH-10: define, change or delete the menu of each time slot
export default function MenuManagementPage() {
  const [date, setDate] = useState(() => toInputDate(new Date()));
  // slots of the day they were loaded for; a different day means still loading
  const [loaded, setLoaded] = useState<{date: string; slots: Slot[]} | null>(
    null,
  );
  const [chosenSlotId, setChosenSlotId] = useState("");
  // menu being written, kept only for the slot it was started on
  const [draft, setDraft] = useState<{slotId: string; text: string} | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [reusing, setReusing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const loadingSlots = loaded?.date !== date;
  const slots = loadingSlots ? [] : loaded.slots;
  const slot = slots.find((s) => s.slot_id === chosenSlotId) ?? slots[0];

  useEffect(() => {
    if (!date) return;
    let cancelled = false;
    const {from, to} = dayRange(date);
    getSlots(from, to)
      .then((list) => !cancelled && setLoaded({date, slots: list}))
      .catch((err: Error) => {
        if (cancelled) return;
        setLoaded({date, slots: []});
        toast.error(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [date]);

  const hasMenu = !!slot?.menu;
  // the backend only accepts menu changes on slots that have not started yet
  const started = !!slot && new Date(slot.date_time_start) <= new Date();
  const editing =
    !!slot && !started && (!hasMenu || draft?.slotId === slot.slot_id);
  const text = draft && draft.slotId === slot?.slot_id ? draft.text : "";

  const replaceSlot = (updated: Slot) =>
    setLoaded(
      (prev) =>
        prev && {
          ...prev,
          slots: prev.slots.map((s) =>
            s.slot_id === updated.slot_id ? {...s, ...updated} : s,
          ),
        },
    );

  const handleSave = async () => {
    if (!slot) return;
    if (!text.trim()) {
      toast.error("The menu cannot be empty.");
      return;
    }
    setBusy(true);
    try {
      replaceSlot(await saveMenu(slot.slot_id, text));
      setDraft(null);
      toast.success("Menu successfully saved.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!slot) return;
    setBusy(true);
    try {
      await deleteMenu(slot.slot_id);
      replaceSlot({...slot, menu: null, menu_blocks: []});
      setDraft(null);
      toast.success("Menu deleted.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
      setConfirmingDelete(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Menu Management"
        subtitle="Define and manage menus for scheduled time slots."
        action={
          slot &&
          !started && (
            <button
              type="button"
              onClick={() => setReusing(true)}
              disabled={busy}
              className="cursor-pointer rounded-md bg-[#24414f] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1c3440] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Reuse Previous Menu
            </button>
          )
        }
      />

      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm md:p-8">
        <div className="flex flex-wrap gap-x-8 gap-y-4">
          <label className="flex flex-col gap-2">
            <span className="font-medium">Date</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-44 rounded-sm border border-gray-400 px-3 py-1.5 text-sm focus:border-[#24414f] focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-2">
            <span className="font-medium">Time Slot</span>
            <select
              value={slot?.slot_id ?? ""}
              onChange={(e) => setChosenSlotId(e.target.value)}
              disabled={loadingSlots || slots.length === 0}
              className="w-56 cursor-pointer rounded-sm border border-gray-400 bg-white px-3 py-1.5 text-sm focus:border-[#24414f] focus:outline-none disabled:cursor-not-allowed disabled:text-gray-400"
            >
              {loadingSlots ? (
                <option>Loading…</option>
              ) : slots.length === 0 ? (
                <option>No slots on this day</option>
              ) : (
                slots.map((s) => (
                  <option key={s.slot_id} value={s.slot_id}>
                    {slotLabel(s)}
                  </option>
                ))
              )}
            </select>
          </label>
        </div>

        {loadingSlots ? null : !slot ? (
          <p className="mt-8 text-sm text-gray-500">
            There are no time slots on this day. Pick another date or create
            one in Time Slot Management.
          </p>
        ) : (
          <div className="mt-8 flex flex-col gap-3">
            <h2 className="font-medium">Menu Content</h2>

            {started ? (
              <>
                <p className="flex items-center gap-2 rounded-md bg-[#536b75] px-4 py-2 text-xs text-white">
                  <span
                    aria-hidden
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white text-[0.625rem] font-bold text-[#536b75]"
                  >
                    i
                  </span>
                  This time slot has already started or passed. Assigned menus
                  cannot be modified or deleted.
                </p>
                <div className={`${menuBox} bg-[#f1f3f5]`}>
                  {hasMenu ? (
                    <MenuView blocks={slot.menu_blocks ?? []} />
                  ) : (
                    <p className="text-sm text-gray-500">
                      No menu was defined for this time slot.
                    </p>
                  )}
                </div>
              </>
            ) : editing ? (
              <>
                <MenuEditor
                  value={text}
                  onChange={(t) => setDraft({slotId: slot.slot_id, text: t})}
                  disabled={busy}
                />
                <p className="text-xs">
                  Changes apply only to this specific time slot.
                </p>
                <div className="flex justify-end gap-3">
                  {hasMenu && (
                    <button
                      type="button"
                      onClick={() => setDraft(null)}
                      disabled={busy}
                      className={outlineButton}
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={busy}
                    className={orangeButton}
                  >
                    {busy ? "Saving…" : "Save Menu"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs">
                  The menu for this time slot has already been defined.
                </p>
                <div className={menuBox}>
                  <MenuView blocks={slot.menu_blocks ?? []} />
                </div>
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={busy}
                    className={dangerOutlineButton}
                  >
                    Delete Menu
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({slotId: slot.slot_id, text: slot.menu ?? ""})
                    }
                    disabled={busy}
                    className={orangeButton}
                  >
                    Edit Menu
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </section>

      {reusing && slot && (
        <ReuseMenuModal
          onLoad={(menu) => {
            setDraft({slotId: slot.slot_id, text: menu});
            setReusing(false);
          }}
          onClose={() => setReusing(false)}
        />
      )}

      {confirmingDelete && slot && (
        <ConfirmDelete
          slot={slot}
          busy={busy}
          onConfirm={handleDelete}
          onClose={() => setConfirmingDelete(false)}
        />
      )}
    </div>
  );
}

// "Dinner - 29 Nov 2026", from the most recent slot that used the menu
const previousMenuLabel = (m: PreviousMenu) =>
  `${mealOf({date_time_start: m.last_used_at, date_time_end: m.last_used_at})} - ${formatDate(m.last_used_at)}`;

function ReuseMenuModal({
  onLoad,
  onClose,
}: {
  onLoad: (menu: string) => void;
  onClose: () => void;
}) {
  const [menus, setMenus] = useState<PreviousMenu[] | {error: string} | null>(
    null,
  );
  const [chosen, setChosen] = useState(0);

  useEffect(() => {
    let active = true;
    getPreviousMenus()
      .then((list) => active && setMenus(list))
      .catch((err: Error) => active && setMenus({error: err.message}));
    return () => {
      active = false;
    };
  }, []);

  const list = Array.isArray(menus) ? menus : [];
  const selected = list[chosen];

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reuse-title"
        className="w-full max-w-2xl rounded-xl bg-white p-6 text-[#23404d] shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="reuse-title" className="text-xl font-semibold text-[#cc6000]">
          Reuse Previous Menu
        </h3>
        <p className="mt-1 text-sm">
          Select a past menu to preview and copy into this slot. Editing it
          will not affect the original slot.
        </p>

        {!menus ? (
          <p className="py-8 text-center text-sm">Loading…</p>
        ) : !Array.isArray(menus) ? (
          <p className="py-8 text-center text-sm">
            We couldn’t load the previous menus: {menus.error}
          </p>
        ) : list.length === 0 ? (
          <p className="py-8 text-center text-sm">
            No menus have been defined yet.
          </p>
        ) : (
          <div className="mt-5 grid gap-6 md:grid-cols-[2fr_3fr]">
            <div className="flex flex-col gap-2">
              <h4 className="font-medium">Past Menus</h4>
              <div className="flex max-h-72 flex-col gap-3 overflow-y-auto p-0.5">
                {list.map((m, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={i === chosen}
                    onClick={() => setChosen(i)}
                    className={`flex cursor-pointer items-center justify-between rounded-lg border px-4 py-2.5 text-left text-sm transition ${
                      i === chosen
                        ? "border-[#24414f] bg-[#d5dbe0]"
                        : "border-gray-400 bg-white hover:bg-gray-50"
                    }`}
                  >
                    {previousMenuLabel(m)}
                    {i === chosen && <span aria-hidden>✓</span>}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <h4 className="font-medium">Menu Preview</h4>
              <div className="max-h-72 overflow-y-auto rounded-md border border-gray-400 bg-[#e8eaec] px-4 py-3">
                {selected && <MenuView blocks={selected.menu_blocks} />}
              </div>
            </div>
          </div>
        )}

        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onClose} className={outlineButton}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => selected && onLoad(selected.menu)}
            disabled={!selected}
            className={orangeButton}
          >
            Load Menu
          </button>
        </div>
      </div>
    </div>
  );
}

function ConfirmDelete({
  slot,
  busy,
  onConfirm,
  onClose,
}: {
  slot: Slot;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 px-4"
      onClick={busy ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-menu-title"
        className="w-full max-w-md rounded-xl bg-white p-6 text-center text-[#23404d] shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="delete-menu-title" className="text-lg font-semibold">
          Delete Menu?
        </h3>
        <p className="mt-2 text-sm">
          The menu of {slotLabel(slot)} on {formatDate(slot.date_time_start)}{" "}
          will be removed. This cannot be undone.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={outlineButton}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="cursor-pointer rounded-md bg-[#8b0d0d] px-6 py-2 text-sm font-semibold text-white transition hover:bg-[#6f0a0a] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Deleting…" : "Delete Menu"}
          </button>
        </div>
      </div>
    </div>
  );
}

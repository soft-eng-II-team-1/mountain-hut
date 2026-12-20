import trashIcon from "../../../assets/icons/booking/trash.svg";
import {MAX_NAME, newMember, type PartyForm} from "../lib/party";

export const fieldClass =
  "w-full rounded-md border border-gray-400 bg-[#f1f1f1] px-3 py-2 text-sm text-[#23404d] outline-none focus:border-[#24414f]";

export const labelClass = "flex flex-col gap-1 text-sm text-[#23404d]";

export default function PartyFields({
  party,
  onChange,
  disabled,
}: {
  party: PartyForm;
  onChange: (party: PartyForm) => void;
  disabled?: boolean;
}) {
  const setMember = (id: number, key: "name" | "surname" | "phone", value: string) =>
    onChange({
      ...party,
      members: party.members.map((m) => (m.id === id ? {...m, [key]: value} : m)),
    });

  return (
    <fieldset disabled={disabled} className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-semibold">Party Details (Optional)</h2>
          <p className="text-sm">
            Provide party size and known member details. Can be partial; you
            can update this until departure.
          </p>
        </div>
        <label className={`${labelClass} md:w-1/3`}>
          Total Party Size (including you)
          <input
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={party.size}
            onChange={(e) => onChange({...party, size: e.target.value})}
            placeholder="e.g. 4"
            className={fieldClass}
          />
        </label>
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">Known Party Members (Optional)</h2>
        {party.members.map((m, i) => (
          <div
            key={m.id}
            className="grid items-end gap-3 md:grid-cols-[1fr_1fr_1fr_auto]"
          >
            <label className={labelClass}>
              Name
              <input
                type="text"
                maxLength={MAX_NAME}
                value={m.name}
                onChange={(e) => setMember(m.id, "name", e.target.value)}
                className={fieldClass}
              />
            </label>
            <label className={labelClass}>
              Surname
              <input
                type="text"
                maxLength={MAX_NAME}
                value={m.surname}
                onChange={(e) => setMember(m.id, "surname", e.target.value)}
                className={fieldClass}
              />
            </label>
            <label className={labelClass}>
              Phone Number
              <input
                type="tel"
                value={m.phone}
                onChange={(e) => setMember(m.id, "phone", e.target.value)}
                placeholder="e.g. +39 327927791"
                className={fieldClass}
              />
            </label>
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...party,
                  members: party.members.filter((x) => x.id !== m.id),
                })
              }
              aria-label={`Remove party member ${i + 1}`}
              className="flex h-9 w-9 cursor-pointer items-center justify-center self-end rounded-md transition hover:bg-gray-200"
            >
              <img src={trashIcon} alt="" aria-hidden="true" className="h-[1.125rem]" />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            onChange({...party, members: [...party.members, newMember()]})
          }
          className="w-fit cursor-pointer text-sm font-semibold text-[#23404d] hover:underline"
        >
          + Add party member
        </button>
      </div>
    </fieldset>
  );
}

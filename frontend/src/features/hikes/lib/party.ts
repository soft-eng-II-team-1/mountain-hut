import type {HikeParty, HikePerson} from "../../../types";

export type MemberForm = {
  // only used as React key
  id: number;
  name: string;
  surname: string;
  phone: string;
};

export type PartyForm = {
  // kept as text so the field can be emptied while typing
  size: string;
  members: MemberForm[];
};

export const emptyParty: PartyForm = {size: "", members: []};

let nextId = 0;
export const newMember = (person?: HikePerson): MemberForm => ({
  id: nextId++,
  name: person?.name ?? "",
  surname: person?.surname ?? "",
  phone: person?.phone ?? "",
});

export const toPartyForm = (size: number, people: HikePerson[]): PartyForm => ({
  size: String(size),
  members: people.map(newMember),
});

export const MAX_NAME = 50;
const PHONE = /^\+?[0-9 ]{6,20}$/;

// Checks the party section and turns it into the request body.
// Returns an error message when something is wrong.
export function validateParty(party: PartyForm): {data: HikeParty} | {error: string} {
  const sizeText = party.size.trim();
  const members = party.members.filter(
    (m) => m.name.trim() || m.surname.trim() || m.phone.trim(),
  );

  let size: number | undefined;
  if (sizeText) {
    size = Number(sizeText);
    if (!Number.isInteger(size) || size < 1)
      return {error: "The party size must be a whole number of at least 1."};
  }

  for (const [i, m] of members.entries()) {
    const n = i + 1;
    if (!m.name.trim() || !m.surname.trim())
      return {error: `Please enter name and surname of party member ${n}.`};
    if (m.name.trim().length > MAX_NAME || m.surname.trim().length > MAX_NAME)
      return {error: `Name and surname of party member ${n} are too long.`};
    if (m.phone.trim() && !PHONE.test(m.phone.trim()))
      return {error: `The phone number of party member ${n} is not valid.`};
  }

  if (members.length > 0) {
    if (size === undefined)
      return {error: "Please enter the total party size."};
    if (members.length > size - 1)
      return {
        error: `A party of ${size} can have at most ${size - 1} other ${
          size - 1 === 1 ? "member" : "members"
        } besides you.`,
      };
  }

  return {
    data: {
      ...(size === undefined ? {} : {party_size: size}),
      people: members.map((m) => ({
        name: m.name.trim(),
        surname: m.surname.trim(),
        phone: m.phone.trim() || null,
      })),
    },
  };
}

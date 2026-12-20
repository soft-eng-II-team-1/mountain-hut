import {useEffect, useState, type FormEvent} from "react";
import {Link, useNavigate, useParams} from "react-router";
import {getCurrentHike, updateHikeParty} from "../../../api/hikes";
import {toast} from "../../../components/popup";
import PartyFields from "../../hikes/components/PartyFields";
import {toPartyForm, validateParty, type PartyForm} from "../../hikes/lib/party";
import {PageTitle, Panel, outlineButton} from "../components/BookingUi";

// the party form of the hike, or why it cannot be edited
type Loaded = {party: PartyForm} | {error: string};

export default function EditHikePartyPage() {
  const {hikeId} = useParams();
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    // the backend only gives the hiker's current hike
    getCurrentHike()
      .then((hike) => {
        if (!active) return;
        if (!hike || hike.hike_id !== hikeId)
          setLoaded({error: "This hike was not found among your planned hikes."});
        else if (hike.started)
          setLoaded({error: "Party details can only be changed before departure."});
        else setLoaded({party: toPartyForm(hike.party_size, hike.people)});
      })
      .catch((err: Error) => active && setLoaded({error: err.message}));
    return () => {
      active = false;
    };
  }, [hikeId]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!loaded || !("party" in loaded) || !hikeId) return;

    if (!loaded.party.size.trim()) {
      toast.error("Please enter the total party size.");
      return;
    }
    const result = validateParty(loaded.party);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }

    setSaving(true);
    try {
      await updateHikeParty(hikeId, result.data);
      toast.success("Party details updated.");
      navigate("/profile/hikes");
    } catch (err) {
      toast.error((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageTitle title="Edit Party Details">
        Update party size and companion details. Can be modified until
        departure.
      </PageTitle>

      <Panel>
        {!loaded ? (
          <p className="py-6 text-center">Loading...</p>
        ) : "error" in loaded ? (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <p>{loaded.error}</p>
            <Link to="/profile/hikes" className={outlineButton}>
              Back to My Hikes
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col gap-6">
            <PartyFields
              party={loaded.party}
              onChange={(party) => setLoaded({party})}
              disabled={saving}
            />
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => navigate("/profile/hikes")}
                disabled={saving}
                className={outlineButton}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex cursor-pointer items-center justify-center rounded-lg bg-[#cc6000] px-5 py-2 text-sm font-semibold text-white shadow-md transition hover:bg-[#b35400] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          </form>
        )}
      </Panel>
    </div>
  );
}

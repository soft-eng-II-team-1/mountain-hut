// A known companion of the hiker on the hike (MH-23)
export type HikePerson = {
  name: string;
  surname: string;
  phone: string | null;
};

// Party details: total size (hiker included) and the companions known so far
export type HikeParty = {
  party_size?: number;
  people?: HikePerson[];
};

// POST /api/hikes body (MH-20)
export type HikeInput = HikeParty & {
  destination: string;
  route: string;
  waypoints: string[];
  // ISO date-times with timezone, both in the future
  date_time_start: string;
  date_time_end: string;
};

// A hike of the logged-in hiker, as GET /api/hikes/current answers (MH-22)
export type Hike = HikeInput & {
  hike_id: string;
  party_size: number;
  people: HikePerson[];
  completed: boolean;
  // the departure time has passed
  started: boolean;
};

// PATCH /api/hikes/:hikeId/complete answer: a hike completed before it
// started counts as cancelled
export type CompletedHike = Hike & {cancelled: boolean};

// GET /api/hikes/popular: predefined routes the hiker can pick from
export type PopularHike = {
  popular_hike_id: string;
  destination: string;
  route: string;
  waypoints: string[];
};

// GET /api/hikes/active (MH-21, employees): a hike in progress with the hiker on it
export type ActiveHike = HikeInput & {
  hike_id: string;
  hiker: {
    user_id: string;
    name: string;
    surname: string;
    email: string;
    phone: string | null;
    emergency_contact: string | null;
  };
  // total including the hiker; 1 also when it was not given
  party_size: number;
  people: HikePerson[];
};

// GET /api/hikes/overdue (MH-25, wardens): an active hike past its expected
// return, with the hiker's notes too
export type OverdueHike = ActiveHike & {
  hiker: ActiveHike["hiker"] & {notes: string | null};
};

// GET /api/hikes/notifications (MH-24, staff): unread alerts the backend
// raised for a hike, 2 to 6 hours past its expected return or back safe
export type HikeNotificationStage =
  | "overdue_2_hours"
  | "overdue_3_hours"
  | "overdue_4_hours"
  | "overdue_5_hours"
  | "overdue_6_hours"
  | "returned";

export type HikeNotification = {
  notification_id: string;
  stage: HikeNotificationStage;
  created_at: string;
  email_sent_at: string | null;
  read_at: string | null;
  hike: {
    hike_id: string;
    destination: string;
    route: string;
    date_time_start: string;
    date_time_end: string;
    completed: boolean;
    hiker: {name: string; surname: string};
  };
};

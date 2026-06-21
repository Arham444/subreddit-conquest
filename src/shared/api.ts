export interface TileState {
  id: number;
  owner: string | null;    // subreddit name (e.g. "r/funny") or null = neutral
  hp: number;              // current HP (remaining attacks needed to flip)
  shields: number;         // accumulated defense points
  attacks: number;         // accumulated attack points this cycle
}

export interface MapStateResponse {
  tiles: TileState[];
  ap: number;
  username: string;
  faction: string | null;
  leaderboard: { faction: string; score: number }[];
  topContributors: { username: string; score: number }[];
}

export interface ActionResponse {
  success: boolean;
  error?: string;
  tile?: TileState;
  flipped?: boolean;
  ap?: number;
}

export interface JoinFactionResponse {
  success: boolean;
  error?: string;
  faction?: string;
  ap?: number;
}

export interface SessionUser {
  playerId: number;
  playerName: string;
  isAdmin: boolean;
}

export interface PlayerItem {
  id: number;
  name: string;
  isAdmin: boolean;
}

export interface TeamItem {
  id: number;
  name: string;
  shortName: string;
  color: string;
  apiTeamId: number | null;
}

export interface SquadPlayerItem {
  id: number;
  name: string;
  position: string | null;
}

export interface GameweekSummary {
  weekNumber: number;
  season: number;
  deadlineAt: string | null;
  isLocked: boolean;
  manualLocked: boolean;
  isCompleted: boolean;
  lastSyncedAt: string | null;
}

export interface GroundingSource {
  title: string;
  url: string;
}

export interface FixtureItem {
  id: number;
  matchIndex: number;
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string | null;
  status: string;
  actualScore: string;
  actualScorers: string[];
  ownGoals: string[];
  resultSource: string;
  manualOverride: boolean;
}

export interface ScoreBreakdown {
  points: number;
  outcomePoints: number;
  exactBonus: number;
  scorerPoints: number;
  outcomeHit: boolean;
  exactHit: boolean;
  scorerHit: boolean;
  isOverride: boolean;
}

export interface PredictionCell {
  fixtureId: number;
  playerId: number;
  predictedScore: string;
  predictedScorer: string;
  breakdown: ScoreBreakdown | null;
}

export interface WeeklyStanding {
  playerId: number;
  playerName: string;
  points: number;
  exactCount: number;
  outcomeCount: number;
  scorerCount: number;
  submitted: boolean;
  rank: number;
}

export interface SubmissionStatus {
  playerId: number;
  playerName: string;
  submitted: boolean;
  submittedAt: string | null;
}

export interface GameweekDetail {
  gameweek: GameweekSummary;
  fixtures: FixtureItem[];
  mySubmitted: boolean;
  myPredictions: Record<number, PredictionCell>;
  allPredictions: Record<number, Record<number, PredictionCell>> | null;
  submissions: SubmissionStatus[];
  standings: WeeklyStanding[];
}

export interface OverallStanding {
  playerId: number;
  playerName: string;
  totalPoints: number;
  weeklyWins: number;
  exactCount: number;
  bestWeek: number;
  rank: number;
  gapToLeader: number;
  weekPoints: Record<number, number>;
}

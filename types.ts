
export interface ZombieData {
  id: string;
  position: [number, number, number];
  health: number;
}

export interface SurvivalNews {
  title: string;
  url: string;
}

export interface GameState {
  health: number;
  score: number;
  isGameOver: boolean;
  isStarted: boolean;
  wave: number;
}

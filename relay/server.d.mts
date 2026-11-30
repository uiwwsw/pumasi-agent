export function createRelay(options?: {
  file?: string;
  invites?: string[];
  grant?: number;
  now?: () => number;
  open?: boolean;
  joinsPerAddress?: number;
  joinsPerDay?: number;
  trustProxy?: boolean;
  log?: (line: string) => void;
  githubClientId?: string;
  github?: (token: string) => Promise<{ id: number; login: string; clientId: string }>;
  /** Web pages allowed to call from a browser, as exact origins. */
  origins?: string[];
}): { handle: (req: any, res: any) => Promise<void>; db: any; sweep: () => void };

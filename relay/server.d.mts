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
  /** Posting or taking a public request needs a GitHub sign-in. */
  requireAccount?: boolean;
  /** One form post to GitHub's device sign-in endpoints; replaceable in tests. */
  githubDevice?: (url: string, fields: Record<string, string>) => Promise<any>;
  github?: (token: string) => Promise<{ id: number; login: string; clientId: string; name?: string; avatar?: string; bio?: string; repos?: number }>;
  /** Web pages allowed to call from a browser, as exact origins. */
  origins?: string[];
}): { handle: (req: any, res: any) => Promise<void>; db: any; sweep: () => void };

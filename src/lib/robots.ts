// robots.txt handling for the site capture, following RFC 9309: the group for
// our own name wins over the "*" group, and among matching rules the longest
// one decides, with Allow beating Disallow on a tie.

export interface RobotsRules {
  allow: string[];
  disallow: string[];
}

export const NO_RULES: RobotsRules = { allow: [], disallow: [] };

interface Group {
  agents: string[];
  allow: string[];
  disallow: string[];
}

export function parseRobots(text: string, agent = 'plainshot'): RobotsRules {
  const groups: Group[] = [];
  let current: Group | undefined;
  let lastWasAgent = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      // Consecutive User-agent lines share one group.
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }

    lastWasAgent = false;
    if (!current) continue;
    if (field === 'allow' && value) current.allow.push(value);
    if (field === 'disallow' && value) current.disallow.push(value);
  }

  const wanted = agent.toLowerCase();
  const pick = (name: string): Group[] => groups.filter((group) => group.agents.includes(name));
  const own = pick(wanted);
  const chosen = own.length > 0 ? own : pick('*');
  return {
    allow: chosen.flatMap((group) => group.allow),
    disallow: chosen.flatMap((group) => group.disallow),
  };
}

/** Length of the rule if it matches the path, or -1. "*" and "$" are supported. */
function matchLength(rule: string, path: string): number {
  const anchored = rule.endsWith('$');
  const body = anchored ? rule.slice(0, -1) : rule;
  const pattern = body
    .split('*')
    .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  const matcher = new RegExp(`^${pattern}${anchored ? '$' : ''}`);
  return matcher.test(path) ? rule.length : -1;
}

/** `path` is the path with its query string, for example "/search?q=x". */
export function isAllowedByRobots(rules: RobotsRules, path: string): boolean {
  const longest = (list: string[]): number =>
    list.reduce((best, rule) => Math.max(best, matchLength(rule, path)), -1);
  const allowed = longest(rules.allow);
  const disallowed = longest(rules.disallow);
  return disallowed < 0 || allowed >= disallowed;
}

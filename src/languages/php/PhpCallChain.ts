import type { CodeText } from "../shared/CodeText";

/** One call of a chain, e.g. `prefix('admin')`. */
export interface ChainCall {
  name: string;
  arguments: string[];
  /** Offsets of the call's parentheses. */
  open: number;
  close: number;
}

/**
 * A chain of calls on one object:
 *
 *   Route::middleware('auth')->prefix('admin')->group(function () { ... });
 *   $app->get('/users', ListUsers::class);
 */
export interface CallChain {
  /** The class for a static call ("Route"), else the variable or property the chain starts at ("app", "router"). */
  receiver: string;
  /** Offset where the chain starts. */
  offset: number;
  calls: ChainCall[];
}

/** `Route::`, `$app->` and `$this->router->`, when a call follows. */
const CHAIN_START = /(?<![\w$>:\\])(?:\\?(?:\w+\\)*([A-Z]\w*)::|\$(?:\w+->)*?(\w+)->)(?=\w+\s*\()/g;
const CALL = /(\w+)\s*\(/y;
const NEXT_LINK = /\s*(?:\?->|->|::)\s*/y;

/** Reads the call chains whose receiver passes the filter. */
export function readCallChains(code: CodeText, isWanted: (receiver: string) => boolean): CallChain[] {
  const chains: CallChain[] = [];
  for (const start of code.matches(CHAIN_START)) {
    const receiver = start[1] ?? start[2];
    if (!isWanted(receiver)) continue;

    const calls: ChainCall[] = [];
    let offset = start.index + start[0].length;
    for (;;) {
      CALL.lastIndex = offset;
      const call = CALL.exec(code.text);
      if (!call) break;
      const open = CALL.lastIndex - 1;
      const close = code.closingBracket(open);
      if (close === -1) break;
      calls.push({ name: call[1], arguments: code.callArguments(open), open, close });

      NEXT_LINK.lastIndex = close + 1;
      if (!NEXT_LINK.test(code.text)) break;
      offset = NEXT_LINK.lastIndex;
    }
    if (calls.length > 0) chains.push({ receiver, offset: start.index, calls });
  }
  return chains;
}

export function findCall(chain: CallChain, ...names: string[]): ChainCall | undefined {
  return chain.calls.find((call) => names.includes(call.name));
}

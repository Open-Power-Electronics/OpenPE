import {
  routeWholeBoard,
  type WholeBoardInput,
  type BoardRouteResult,
  type RoutingProgress,
} from '../lib/board-autoroute';
import { ownProjectData } from '../lib/immutable-project';
import { MAX_NATIVE_PCB_NODES } from '../lib/project-size-limits';

export type RouterReply =
  { progress: RoutingProgress } | { result: BoardRouteResult } | { error: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WholeBoardInput>) => void) | null;
  postMessage: (reply: RouterReply) => void;
};
scope.onmessage = ({ data }) => {
  try {
    const board = ownProjectData(data.board, undefined, MAX_NATIVE_PCB_NODES);
    const result = routeWholeBoard({ ...data, board }, (progress) =>
      scope.postMessage({ progress }),
    );
    scope.postMessage({ result });
  } catch (e) {
    scope.postMessage({ error: (e instanceof Error ? e.message : String(e)).slice(0, 1200) });
  }
};

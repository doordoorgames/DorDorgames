export type PartyCycleState = {
  questionDistributionMode: "same" | "different";
  roundNumber: number;
  actionNumber: number;
  questionId: string;
  playerOrder: string[];
  usedQuestionIds: string[];
  servedQuestionIds: Record<string, string[]>;
};

export function advancePartyCycle(
  state: PartyCycleState,
  nextUnusedQuestionId?: string,
): PartyCycleState {
  const nextAction = state.actionNumber + 1;
  if (nextAction <= state.playerOrder.length) {
    if (state.questionDistributionMode === "same") return { ...state, actionNumber: nextAction };
    if (!nextUnusedQuestionId) throw new Error("Question category exhausted");
    if (state.usedQuestionIds.includes(nextUnusedQuestionId)) throw new Error("Question ID has already been served");
    const nextPlayer = state.playerOrder[nextAction - 1]!;
    return {
      ...state,
      actionNumber: nextAction,
      questionId: nextUnusedQuestionId,
      usedQuestionIds: [...state.usedQuestionIds, nextUnusedQuestionId],
      servedQuestionIds: {
        ...state.servedQuestionIds,
        [nextPlayer]: [...(state.servedQuestionIds[nextPlayer] || []), nextUnusedQuestionId],
      },
    };
  }
  if (!nextUnusedQuestionId) throw new Error("Question category exhausted");
  if (state.usedQuestionIds.includes(nextUnusedQuestionId)) {
    throw new Error("Question ID has already been served");
  }

  return {
    ...state,
    roundNumber: state.roundNumber + 1,
    actionNumber: 1,
    questionId: nextUnusedQuestionId,
    usedQuestionIds: [...state.usedQuestionIds, nextUnusedQuestionId],
    servedQuestionIds: state.questionDistributionMode === "same"
      ? Object.fromEntries(state.playerOrder.map((name) => [name, [...(state.servedQuestionIds[name] || []), nextUnusedQuestionId]]))
      : { ...state.servedQuestionIds, [state.playerOrder[0]!]: [...(state.servedQuestionIds[state.playerOrder[0]!] || []), nextUnusedQuestionId] },
  };
}

export function turnIdentityMatches(
  current: Pick<PartyCycleState, "roundNumber" | "actionNumber" | "questionId">,
  submitted: Pick<PartyCycleState, "roundNumber" | "actionNumber" | "questionId">,
): boolean {
  return current.roundNumber === submitted.roundNumber
    && current.actionNumber === submitted.actionNumber
    && current.questionId === submitted.questionId;
}

type Turn = { action_number: number; selected_player: string; points_awarded: boolean };
type TurnUpdate = { action_number: number; selected_player?: string; selected_answers?: Record<string, never> };

/** Where the game stands once somebody is removed, so nobody waits for them and nobody loses a turn. */
export function afterRemoval(order: string[], name: string, turn: Turn | null): { order: string[]; round: TurnUpdate | null } {
  const at = order.indexOf(name);
  const left = order.filter((player) => player !== name);
  if (!turn || at === -1 || left.length === 0) return { order: left, round: null };
  const current = turn.action_number - 1;
  // It was their turn: the next player takes the same question.
  if (turn.selected_player === name && !turn.points_awarded) {
    const seat = Math.min(at, left.length - 1);
    return { order: left, round: { action_number: seat + 1, selected_player: left[seat], selected_answers: {} } };
  }
  return { order: left, round: at <= current ? { action_number: turn.action_number - 1 } : null };
}

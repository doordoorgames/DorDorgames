import { useEffect, useRef, useState, useCallback } from 'react';
import { backendUrl, websocketUrl } from '@/lib/backend';

export interface CharadesState {
  isHost: boolean;
  isPerformer: boolean;
  hostId: number;
  performerName: string;
  performerId: number | null;
  nextPerformerName: string;
  wordNumber: number;
  totalWords: number;
  word?: string;
}

export interface DykmQuestion {
  id: number;
  question: string;
  categoryId: number;
  categoryName: string;
}

export interface DykmState {
  askerId: number;
  askerName: string;
  targetScore: number;
  scores: Record<number, number>;
  lastPointTo?: number;
  status: 'playing' | 'finished';
  winnerId?: number;
  winnerName?: string;
  players: Array<{ id: number; name: string; isHost: boolean; connected: boolean }>;
  selectedQuestion?: { id: number; question: string; categoryName: string };
}

export interface RoomState {
  code: string;
  status: 'waiting' | 'countdown' | 'word_display' | 'reveal' | 'finished' | 'character_playing' | 'charades_playing' | 'dykm_playing';
  mode: 'forehead' | 'character' | 'charades' | 'dykm';
  categoryId: number | null;
  categoryName: string | null;
  hostReconnecting?: boolean;
  players: Array<{
    id: number;
    name: string;
    isHost: boolean;
    score: number;
    connected: boolean;
  }>;
}

export interface RoundInfo {
  roundNumber: number;
  myWord: string;
  isImposter: boolean;
  categoryName: string;
  allPlayerWords: Array<{ playerId: number; playerName: string; word: string }>;
}

export interface RevealInfo {
  myWord: string;
  isImposter: boolean;
  imposterName: string;
  normalWord: string;
  imposterWord: string;
  categoryName: string;
  roundNumber: number;
  readyPlayerIds: number[];
}

export interface PlayerGuess {
  playerId: number;
  playerName: string;
  guess: string;
  guessNumber: number;
}

export interface CharacterState {
  // Both admin and player
  isAdmin: boolean;
  currentHintIndex: number;
  answerRevealed: boolean;
  adminId: number;
  // Admin only
  answer?: string;
  hints?: string[];
  totalHints?: number;
  playerGuesses?: PlayerGuess[];
  // Player only
  currentHint?: string | null;
  revealedAnswer?: string;
  myGuessCount?: number;
  myGuesses?: string[];
  isPenalized?: boolean;
}

export interface GtcWinner {
  winnerId: number;
  winnerName: string;
}

interface SocketState {
  isConnected: boolean;
  roomState: RoomState | null;
  countdownSeconds: number;
  roundInfo: RoundInfo | null;
  revealInfo: RevealInfo | null;
  readyPlayerIds: number[];
  characterState: CharacterState | null;
  charadesState: CharadesState | null;
  gtcWinner: GtcWinner | null;
  dykmState: DykmState | null;
  error: string | null;
}

export function useGameSocket(roomCode: string, playerId: number | null, playerName: string | null) {
  const [state, setState] = useState<SocketState>({
    isConnected: false,
    roomState: null,
    countdownSeconds: 7,
    roundInfo: null,
    revealInfo: null,
    readyPlayerIds: [],
    characterState: null,
    charadesState: null,
    gtcWinner: null,
    dykmState: null,
    error: null,
  });

  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldReconnectRef = useRef(true);
  const reconnectAttemptsRef = useRef(0);

  const connect = useCallback(() => {
    if (!roomCode || !playerId || !playerName) return;
    if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) return;

    const wsUrl = websocketUrl();
    const socket = new WebSocket(wsUrl);
    socketRef.current = socket;

    socket.onopen = () => {
      reconnectAttemptsRef.current = 0;
      setState(s => ({ ...s, isConnected: true, error: null }));
      socket.send(JSON.stringify({ type: 'join', payload: { roomCode, playerId, playerName } }));
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        switch (msg.type) {
          case 'roomUpdate':
            setState(s => ({ ...s, roomState: msg.payload as RoomState }));
            break;
          case 'countdownTick':
            setState(s => ({ ...s, countdownSeconds: msg.payload.secondsLeft }));
            break;
          case 'roundStart':
            setState(s => ({ ...s, roundInfo: msg.payload, revealInfo: null, readyPlayerIds: [] }));
            break;
          case 'revealInfo':
            setState(s => ({
              ...s,
              revealInfo: msg.payload,
              readyPlayerIds: msg.payload.readyPlayerIds ?? [],
            }));
            break;
          case 'readyUpdate':
            setState(s => ({ ...s, readyPlayerIds: msg.payload.readyPlayerIds ?? [] }));
            break;
          case 'gameEnd':
            setState(s => ({ ...s, roundInfo: null, revealInfo: null, readyPlayerIds: [], characterState: null }));
            break;
          case 'gtcState':
            setState(s => ({ ...s, characterState: msg.payload as CharacterState }));
            break;
          case 'gtcWinner':
            setState(s => ({ ...s, gtcWinner: msg.payload as GtcWinner }));
            break;
          case 'charadesState':
            setState(s => ({ ...s, charadesState: msg.payload as CharadesState }));
            break;
          case 'dykmState':
            setState(s => ({ ...s, dykmState: msg.payload as DykmState }));
            break;
          case 'ping':
            socket.send(JSON.stringify({ type: 'pong', payload: {} }));
            break;
          case 'error':
            setState(s => ({ ...s, error: msg.payload.message }));
            setTimeout(() => setState(s => ({ ...s, error: null })), 4000);
            break;
        }
      } catch (err) {
        console.error('Failed to parse WebSocket message:', err);
      }
    };

    socket.onclose = () => {
      setState(s => ({ ...s, isConnected: false }));
      if (shouldReconnectRef.current && roomCode && playerId && playerName) {
        const delay = Math.min(1000 * Math.pow(2, reconnectAttemptsRef.current), 15000);
        reconnectAttemptsRef.current++;
        reconnectTimerRef.current = setTimeout(() => {
          if (shouldReconnectRef.current) connect();
        }, delay);
      }
    };

    socket.onerror = () => {
      setState(s => ({ ...s, error: 'Connection lost. Reconnecting...' }));
    };
  }, [roomCode, playerId, playerName]);

  useEffect(() => {
    if (!roomCode || !playerId || !playerName) return;
    shouldReconnectRef.current = true;
    reconnectAttemptsRef.current = 0;
    connect();
    return () => {
      shouldReconnectRef.current = false;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [roomCode, playerId, playerName, connect]);

  const requesting = useRef(false);
  const sendMessage = useCallback(async (type: string, payload: Record<string, unknown>) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const playable = ['startGame','nextRound','newWord','regenPlayerWord','gtcStart','gtcNextCharacter','charadesStart','charadesNext'].includes(type);
    if (!playable || sessionStorage.getItem(`fg_metered_${roomCode}`) !== '1') {
      socket.send(JSON.stringify({ type, payload }));
      return;
    }
    if (requesting.current) return;
    requesting.current = true;
    const ar = document.documentElement.lang === 'ar';
    try {
      const request = async (confirmedCount?: number) => {
        const response = await fetch(backendUrl(`/api/rooms/${roomCode}/token-ticket`), {
          method:'POST', credentials:'include', headers:{'Content-Type':'application/json'},
          body: JSON.stringify({action:type, confirmedCount}), signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      };
      let grant = await request();
      if (grant.confirm !== undefined) {
        const prompt = grant.units === 10
          ? (ar ? 'استخدام رمز واحد لعشر كلمات؟' : 'Use 1 token for 10 Charades words?')
          : grant.units === 4
          ? (ar ? 'استخدام رمز واحد للعب جولتين (أربع شخصيات)؟' : 'Use 1 token for 2 rounds (4 characters)?')
          : (ar ? 'استخدام رمز واحد للعب جولتين (كلمتان)؟' : 'Use 1 token for 2 rounds (2 words)?');
        if (!window.confirm(prompt)) return;
        grant = await request(grant.confirm);
      }
      if (!grant.ticket || socketRef.current !== socket) throw new Error('stale');
      socket.send(JSON.stringify({type, payload:{...payload, tokenTicket:grant.ticket}}));
    } catch (err) {
      const empty = err instanceof Error && err.message === '402';
      setState(s => ({...s, error: empty ? (ar ? 'لا توجد رموز متبقية' : 'No tokens left.')
        : (ar ? 'تعذّر تأكيد اللعب. حاول مجدداً.' : 'Could not authorize play. Please try again.')}));
    } finally { requesting.current = false; }
  }, [roomCode]);

  // ── Forehead game actions ─────────────────────────────────────────────────
  const setCategory = useCallback((categoryName: string, kkCategoryId: number) => {
    sendMessage('setCategory', { roomCode, kkCategoryId, supabaseCategory: categoryName });
  }, [roomCode, sendMessage]);

  const startGame = useCallback(() => {
    sendMessage('startGame', { roomCode });
  }, [roomCode, sendMessage]);

  const endRound = useCallback(() => {
    sendMessage('endRound', { roomCode });
  }, [roomCode, sendMessage]);

  const playerReady = useCallback(() => {
    sendMessage('playerReady', { roomCode });
  }, [roomCode, sendMessage]);

  const nextRound = useCallback(() => {
    sendMessage('nextRound', { roomCode });
  }, [roomCode, sendMessage]);

  const endGame = useCallback(() => {
    sendMessage('endGame', { roomCode });
  }, [roomCode, sendMessage]);

  const playAgain = useCallback(() => {
    sendMessage('playAgain', { roomCode });
  }, [roomCode, sendMessage]);

  const newWord = useCallback(() => {
    sendMessage('newWord', { roomCode });
  }, [roomCode, sendMessage]);

  const regenPlayerWord = useCallback((targetPlayerId: number) => {
    sendMessage('regenPlayerWord', { roomCode, targetPlayerId });
  }, [roomCode, sendMessage]);

  // ── Character game actions ────────────────────────────────────────────────
  const gtcStart = useCallback(() => {
    sendMessage('gtcStart', { roomCode });
  }, [roomCode, sendMessage]);

  const gtcNextHint = useCallback(() => {
    sendMessage('gtcNextHint', { roomCode });
  }, [roomCode, sendMessage]);

  const gtcRevealAnswer = useCallback(() => {
    sendMessage('gtcRevealAnswer', { roomCode });
  }, [roomCode, sendMessage]);

  const gtcNextCharacter = useCallback(() => {
    sendMessage('gtcNextCharacter', { roomCode });
  }, [roomCode, sendMessage]);

  const gtcTransferAdmin = useCallback((targetPlayerId: number) => {
    sendMessage('gtcTransferAdmin', { roomCode, targetPlayerId });
  }, [roomCode, sendMessage]);

  const gtcEndGame = useCallback(() => {
    sendMessage('gtcEndGame', { roomCode });
  }, [roomCode, sendMessage]);

  const gtcBackToLobby = useCallback(() => {
    sendMessage('gtcBackToLobby', { roomCode });
  }, [roomCode, sendMessage]);

  const gtcSubmitGuess = useCallback((guess: string) => {
    sendMessage('gtcSubmitGuess', { roomCode, guess });
  }, [roomCode, sendMessage]);

  const gtcCrownWinner = useCallback((targetPlayerId: number) => {
    sendMessage('gtcCrownWinner', { roomCode, playerId: targetPlayerId });
  }, [roomCode, sendMessage]);

  // ── Charades game actions ─────────────────────────────────────────────────
  const charadesStart = useCallback(() => {
    sendMessage('charadesStart', { roomCode });
  }, [roomCode, sendMessage]);

  const charadesNext = useCallback(() => {
    sendMessage('charadesNext', { roomCode });
  }, [roomCode, sendMessage]);

  const charadesEndGame = useCallback(() => {
    sendMessage('charadesEndGame', { roomCode });
  }, [roomCode, sendMessage]);

  const charadesBackToLobby = useCallback(() => {
    sendMessage('charadesBackToLobby', { roomCode });
  }, [roomCode, sendMessage]);

  // ── DYKM game actions ─────────────────────────────────────────────────────
  const dykmStart = useCallback((targetScore: number, askerId: number) => {
    sendMessage('dykmStart', { roomCode, targetScore, askerId });
  }, [roomCode, sendMessage]);

  const dykmSetAsker = useCallback((askerId: number) => {
    sendMessage('dykmSetAsker', { roomCode, askerId });
  }, [roomCode, sendMessage]);

  const dykmAwardPoint = useCallback((toPlayerId: number) => {
    sendMessage('dykmAwardPoint', { roomCode, toPlayerId });
  }, [roomCode, sendMessage]);

  const dykmUndoPoint = useCallback((toPlayerId: number) => {
    sendMessage('dykmUndoPoint', { roomCode, toPlayerId });
  }, [roomCode, sendMessage]);

  const dykmEndGame = useCallback(() => {
    sendMessage('dykmEndGame', { roomCode });
  }, [roomCode, sendMessage]);

  const dykmBackToLobby = useCallback(() => {
    sendMessage('dykmBackToLobby', { roomCode });
  }, [roomCode, sendMessage]);

  const dykmSelectQuestion = useCallback((question: { id: number; question: string; categoryName: string }) => {
    sendMessage('dykmSelectQuestion', { roomCode, question });
  }, [roomCode, sendMessage]);

  return {
    ...state,
    setCategory,
    startGame,
    endRound,
    playerReady,
    nextRound,
    endGame,
    playAgain,
    newWord,
    regenPlayerWord,
    gtcStart,
    gtcNextHint,
    gtcRevealAnswer,
    gtcNextCharacter,
    gtcTransferAdmin,
    gtcEndGame,
    gtcBackToLobby,
    gtcSubmitGuess,
    gtcCrownWinner,
    charadesStart,
    charadesNext,
    charadesEndGame,
    charadesBackToLobby,
    dykmStart,
    dykmSetAsker,
    dykmAwardPoint,
    dykmUndoPoint,
    dykmEndGame,
    dykmBackToLobby,
    dykmSelectQuestion,
  };
}

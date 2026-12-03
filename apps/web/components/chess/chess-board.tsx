'use client';

import { useState, useCallback, useMemo, useEffect } from 'react';
import { Chessboard } from 'react-chessboard';
import { Square, Chess, fenToPieceMap, getLegalMovesForSquare } from '@chesswise/chess-core';
import { cn } from '@/lib/utils';
import PromotionModal from './promotion-modal';

interface ChessBoardProps {
  fen: string;
  orientation?: 'white' | 'black';
  lastMove?: { from: Square; to: Square } | null;
  onMove?: (from: Square, to: Square, promotion?: string) => void;
  interactive?: boolean;
  showCoordinates?: boolean;
  inCheck?: boolean;
  checkedKingSquare?: Square | null;
  is3D?: boolean;
}

export default function ChessBoard({
  fen,
  orientation = 'white',
  lastMove,
  onMove,
  interactive = true,
  showCoordinates = true,
  checkedKingSquare,
  is3D = false,
}: ChessBoardProps) {
  const [selected, setSelected] = useState<Square | null>(null);
  const [legalTargets, setLegalTargets] = useState<Square[]>([]);
  const [promotionPending, setPromotionPending] = useState<{
    from: Square;
    to: Square;
  } | null>(null);
  const [boardSize, setBoardSize] = useState<number | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('chesswise_board_size');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!Number.isNaN(parsed) && parsed >= 300 && parsed <= 900) {
          setBoardSize(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleResizeStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const parentEl = e.currentTarget.parentElement;
    if (!parentEl) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const startWidth = parentEl.getBoundingClientRect().width;
    let latestSize = startWidth;

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
      latestSize = Math.round(Math.max(300, Math.min(900, startWidth + delta)));
      setBoardSize(latestSize);
    };

    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      try {
        localStorage.setItem('chesswise_board_size', String(latestSize));
      } catch {
        // ignore storage errors
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  }, []);

  const handleResetSize = useCallback(() => {
    setBoardSize(null);
    try {
      localStorage.removeItem('chesswise_board_size');
    } catch {
      // ignore storage errors
    }
  }, []);

  const game = useMemo(() => new Chess(fen), [fen]);
  const pieceMap = useMemo(() => fenToPieceMap(fen), [fen]);

  const handleSquareClick = useCallback(
    ({ square }: { square: string }) => {
      if (!interactive) return;

      const sq = square as Square;
      const pieceStr = pieceMap[sq]; // our internal state

      if (selected && legalTargets.includes(sq)) {
        const movingPiece = pieceMap[selected];
        const isPromotion =
          movingPiece && movingPiece.toUpperCase() === 'P' && (sq[1] === '8' || sq[1] === '1');

        if (isPromotion) {
          setPromotionPending({ from: selected, to: sq });
          setSelected(null);
          setLegalTargets([]);
          return;
        }

        onMove?.(selected, sq);
        setSelected(null);
        setLegalTargets([]);
        return;
      }

      const currentTurn = game.turn();
      const isOwnPiece =
        pieceStr &&
        (currentTurn === 'w'
          ? pieceStr === pieceStr.toUpperCase()
          : pieceStr === pieceStr.toLowerCase());

      if (pieceStr && isOwnPiece) {
        setSelected(sq);
        setLegalTargets(getLegalMovesForSquare(game, sq));
        return;
      }

      setSelected(null);
      setLegalTargets([]);
    },
    [selected, legalTargets, pieceMap, game, interactive, onMove],
  );

  const handlePieceDrop = ({ sourceSquare, targetSquare, piece }: any) => {
    if (!interactive) return false;
    if (!targetSquare) return false;

    const moves = getLegalMovesForSquare(game, sourceSquare as Square);
    if (!moves.includes(targetSquare as Square)) return false;

    const pieceStr = piece.pieceType || '';
    const isPromotion =
      pieceStr.toUpperCase().includes('P') && (targetSquare[1] === '8' || targetSquare[1] === '1');

    if (isPromotion) {
      setPromotionPending({ from: sourceSquare as Square, to: targetSquare as Square });
      return false;
    }

    onMove?.(sourceSquare as Square, targetSquare as Square);
    setSelected(null);
    setLegalTargets([]);
    return true;
  };

  const handlePromotion = useCallback(
    (piece: string) => {
      if (promotionPending) {
        onMove?.(promotionPending.from, promotionPending.to, piece);
        setPromotionPending(null);
      }
    },
    [promotionPending, onMove],
  );

  const customPieces = useMemo(() => {
    const piecesList = ['wP', 'wN', 'wB', 'wR', 'wQ', 'wK', 'bP', 'bN', 'bB', 'bR', 'bQ', 'bK'];
    const comps: any = {};
    piecesList.forEach((p) => {
      comps[p] = () => (
        <div
          style={{
            width: '100%',
            height: '100%',
            transform: is3D ? 'rotateX(-50deg) translateY(-25%) scale(1.4)' : 'none',
            transformOrigin: 'bottom center',
            transition: 'transform 0.5s ease',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <img
            src={`/pieces/${p}.svg`}
            alt={p}
            style={{ width: '100%', height: '100%' }}
            className="pointer-events-none select-none drop-shadow-[0_2px_3px_rgba(0,0,0,0.3)]"
            draggable={false}
          />
        </div>
      );
    });
    return comps;
  }, [is3D]);

  const customSquareStyles = useMemo(() => {
    const styles: Record<string, React.CSSProperties> = {};

    if (lastMove) {
      styles[lastMove.from] = { backgroundColor: 'rgba(245, 246, 130, 0.6)' };
      styles[lastMove.to] = { backgroundColor: 'rgba(245, 246, 130, 0.6)' };
    }

    if (selected) {
      styles[selected] = { ...styles[selected], backgroundColor: 'rgba(245, 246, 130, 0.6)' };
    }

    if (checkedKingSquare) {
      styles[checkedKingSquare] = {
        ...styles[checkedKingSquare],
        backgroundColor: 'rgba(220, 38, 38, 0.6)',
      };
    }

    legalTargets.forEach((sq) => {
      const isOccupied = pieceMap[sq];
      if (isOccupied) {
        styles[sq] = {
          ...styles[sq],
          boxShadow: 'inset 0 0 0 6px rgba(0,0,0,0.15)',
          borderRadius: '50%',
        };
      } else {
        styles[sq] = {
          ...styles[sq],
          background: 'radial-gradient(circle, rgba(0,0,0,0.15) 15%, transparent 16%)',
        };
      }
    });

    return styles;
  }, [lastMove, selected, checkedKingSquare, legalTargets, pieceMap]);

  return (
    <div
      className={cn(
        'relative flex aspect-square w-full items-center justify-center rounded-2xl border border-border/70 bg-card/60 p-2 shadow-2xl backdrop-blur-sm transition-transform duration-500 sm:p-3',
        is3D ? 'shadow-[0_20px_0_0_#222] ring-0' : '',
      )}
      style={{
        width: boardSize ? `${boardSize}px` : undefined,
        maxWidth: '100%',
        transform: is3D ? 'perspective(1200px) rotateX(50deg) translateY(-20px)' : 'none',
        transformStyle: 'preserve-3d',
      }}
    >
      <div className="aspect-square h-full max-h-full w-full max-w-full">
        <Chessboard
          options={{
            position: fen,
            boardOrientation: orientation,
            onPieceDrop: handlePieceDrop,
            onSquareClick: handleSquareClick,
            darkSquareStyle: { backgroundColor: '#739552' },
            lightSquareStyle: { backgroundColor: '#EBECD0' },
            squareStyles: customSquareStyles,
            pieces: customPieces,
            showNotation: showCoordinates,
            animationDurationInMs: 300,
            canDragPiece: ({ piece }) => {
              if (!interactive) return false;
              const turn = game.turn();
              return piece.pieceType.startsWith(turn);
            },
          }}
        />
      </div>

      {promotionPending && (
        <PromotionModal
          color={game.turn()}
          onSelect={handlePromotion}
          onCancel={() => setPromotionPending(null)}
        />
      )}

      {/* Corner Drag-to-Resize Handle */}
      {!is3D && (
        <div
          onPointerDown={handleResizeStart}
          onDoubleClick={handleResetSize}
          title="Drag to resize board (double-click to reset)"
          className="group absolute bottom-1.5 right-1.5 z-20 flex h-5 w-5 cursor-nwse-resize items-end justify-end rounded-br-lg p-1 opacity-40 transition-opacity hover:opacity-100"
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            className="text-muted-foreground transition-colors group-hover:text-primary"
          >
            <path
              d="M9 1L1 9M9 5L5 9"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </div>
      )}
    </div>
  );
}

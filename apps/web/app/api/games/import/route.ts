import { NextRequest, NextResponse } from 'next/server';
import { Chess } from '@chesswise/chess-core';
import { createClient } from '@/lib/supabase/server';
import { prisma } from '@/lib/prisma';
import { Queue } from 'bullmq';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { pgn } = body as { pgn?: string };

  if (!pgn || typeof pgn !== 'string') {
    return NextResponse.json({ error: 'pgn is required' }, { status: 400 });
  }

  // Validate PGN
  const chess = new Chess();
  try {
    chess.loadPgn(pgn.trim());
  } catch (err) {
    console.error('[import] Invalid PGN format error:', err);
    console.error('[import] Failing PGN string:', pgn.trim());
    return NextResponse.json({ error: 'Invalid PGN format' }, { status: 400 });
  }

  if (chess.history().length === 0) {
    console.error('[import] PGN has no moves. PGN string:', pgn.trim());
    return NextResponse.json({ error: 'PGN has no moves' }, { status: 400 });
  }

  // Extract headers
  const headers: Record<string, string> = {};
  const headerLines = pgn.match(/\[(\w+)\s+"([^"]*)"\]/g) ?? [];
  for (const line of headerLines) {
    const match = line.match(/\[(\w+)\s+"([^"]*)"\]/);
    if (match) headers[match[1]!] = match[2]!;
  }

  // Look up or create User row linked to Supabase user
  const dbUser = await prisma.user.upsert({
    where: { supabaseId: user.id },
    update: {},
    create: {
      supabaseId: user.id,
      email: user.email ?? 'unknown@example.com',
      displayName: user.user_metadata?.display_name ?? user.email?.split('@')[0] ?? 'Player',
    },
  });

  // Cache hit: reuse already-analyzed game with identical PGN for this user
  const existingAnalyzed = await prisma.game.findFirst({
    where: {
      userId: dbUser.id,
      pgn: pgn.trim(),
      status: { in: ['ANALYSIS_COMPLETE', 'EXPLANATION_READY', 'PROFILE_UPDATED'] },
    },
    select: { id: true, status: true },
    orderBy: { analyzedAt: 'desc' },
  });

  if (existingAnalyzed) {
    return NextResponse.json(
      { gameId: existingAnalyzed.id, status: existingAnalyzed.status, queued: false, cached: true },
      { status: 200 },
    );
  }

  // Create the game record
  const game = await prisma.game.create({
    data: {
      userId: dbUser.id,
      pgn: pgn.trim(),
      headers,
      status: 'QUEUED',
    },
  });

  // Enqueue analysis job (non-blocking — if Redis is unavailable, game stays QUEUED)
  let queue: Queue | null = null;
  try {
    queue = new Queue('game-analysis', {
      connection: {
        url: REDIS_URL,
        maxRetriesPerRequest: null,
      },
    });

    // Use Promise.race to prevent indefinite hanging if Redis is unreachable
    const addJobPromise = queue.add(
      'analyze',
      { gameId: game.id },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      },
    );

    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Redis connection timeout')), 2000),
    );

    await Promise.race([addJobPromise, timeoutPromise]);
  } catch (err) {
    console.warn('[import] Redis not available — game saved in QUEUED state:', err);
  } finally {
    if (queue) {
      queue.close().catch(() => {});
    }
  }

  // Trigger Render analysis worker via HTTP if configured
  const workerUrl = process.env.ANALYSIS_WORKER_URL;
  if (workerUrl) {
    fetch(`${workerUrl.replace(/\/$/, '')}/analyze`, { method: 'POST' }).catch(() => {});
  }

  return NextResponse.json({ gameId: game.id, status: 'QUEUED' }, { status: 201 });
}
